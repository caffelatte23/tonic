import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

import {
  groupAlbums,
  parseOrThrow,
  parseSmartQuery,
  planScan,
  playEvents,
  phonePlaylistEdits,
  phonePlaylistLinks,
  playlists,
  playlistTracks,
  resolveScan,
  roots,
  syncState,
  tracks,
  type ContentHash,
  type CoverArt,
  type CoverId,
  type IndexedTrack,
  type LibraryOp,
  type PlayEvent,
  type PlaylistId,
  type ReadFile,
  type Seq,
  type SmartQuery,
  type TrackId,
} from '@tonic/core';
import { mergePlaylistEdit } from '@tonic/core/sync';
import Database from 'better-sqlite3';
import { and, asc, eq, isNotNull, isNull, sql, type Column } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as v from 'valibot';

import {
  maxPlaylistName,
  type ImportProgress,
  type LibraryView,
  type TagEdit,
  type TagEditError,
} from '../../preload/bridge.ts';
import { createHasher, type Hashed } from './hash.ts';
import { readTags } from './read.ts';
import { isUnder, walk } from './scan.ts';
import { watchRoot } from './watch.ts';
import { writeTags, type FileTagEdit } from './write.ts';

import type { EditReceipt, PlaylistEdit, SyncTrack } from '@tonic/core/sync';

type Root = { id: number; path: string };

// json_each takes the whole list as one parameter: no limit on its length, unlike `inArray`
const inList = (
  column: Column,
  ids: readonly number[] | readonly ContentHash[],
) => sql`${column} in (select value from json_each(${JSON.stringify(ids)}))`;

const nameLength = `名前は 1〜${maxPlaylistName} 文字にしてください`;
/** A playlist name from the renderer, trimmed, 1 to `maxPlaylistName` characters. */
export const playlistName = v.pipe(
  v.string('a playlist name is text'),
  v.trim(),
  v.minLength(1, nameLength),
  v.maxLength(maxPlaylistName, nameLength),
);
/** Throws the message the renderer shows when the name does not fit. */
export const parsePlaylistName = (name: unknown) =>
  parseOrThrow(playlistName, name);

// resolved at runtime, so it holds both for the TypeScript sources and for the bundled main
const migrationsFolder = join(
  dirname(createRequire(import.meta.url).resolve('@tonic/core/package.json')),
  'drizzle',
);

const parseStored = (rule: string) => {
  try {
    return parseSmartQuery(JSON.parse(rule));
  } catch {
    return null;
  }
};

const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const artworkColumns = ({ cover, tags }: ReadFile) => ({
  coverId: cover?.id ?? null,
  coverColor: cover?.color ?? null,
  sampleRate: tags.sampleRate,
  bitDepth: tags.bitDepth,
  needsMetadataRead: false,
});

const columns = (file: ReadFile) => ({
  relPath: file.relPath,
  size: file.size,
  mtimeMs: file.mtimeMs,
  format: file.format,
  hash: file.hash,
  ...file.tags,
  ...artworkColumns(file),
});

/**
 * The library DB. The only module that writes to it. Every change, from the first scan, the watcher or the
 * catch-up at startup, goes through `reconcile`: walk, plan, read, resolve, apply in one transaction.
 */
export function openLibrary(
  file: string,
  onChange: () => void,
  rememberCover?: (data: Uint8Array) => Promise<CoverArt | null>,
  onImportProgress?: (progress: ImportProgress | null) => void,
) {
  const sqlite = new Database(file);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite);
  migrate(db, { migrationsFolder });

  const hasher = createHasher();
  const unwatch = new Map<number, () => Promise<void>>();
  /** Files that could not be hashed this session; a scan that changes anything gives them another try. */
  const unhashable = new Set<TrackId>();
  let closed = false;
  let hashRun: Promise<void> | undefined;
  let lastCheckedAt: number | null = null;
  // scans run one at a time: two scans planned from the same DB state would both add a new file
  let queue = Promise.resolve();
  const serialize = (task: () => Promise<void>) => {
    const run = queue.then(task);
    queue = run.catch((error: unknown) =>
      console.error('[library] scan failed:', error),
    );
    return run;
  };

  const nextSeq = () =>
    db
      .update(syncState)
      .set({ seq: sql`${syncState.seq} + 1` })
      .returning({ seq: syncState.seq })
      .get().seq;

  /** The live playlist's kind, or undefined when there is no such live playlist. */
  const kindOf = (id: PlaylistId) => {
    const row = db
      .select({ rule: playlists.rule })
      .from(playlists)
      .where(and(eq(playlists.id, id), isNull(playlists.removedAt)))
      .get();
    return row && (row.rule === null ? 'manual' : 'smart');
  };
  const entriesOf = (id: PlaylistId) =>
    db
      .select({ trackId: playlistTracks.trackId })
      .from(playlistTracks)
      .where(eq(playlistTracks.playlistId, id))
      .orderBy(asc(playlistTracks.position))
      .all()
      .map((entry) => entry.trackId);
  const insertEntry = db
    .insert(playlistTracks)
    .values({
      playlistId: sql.placeholder('playlistId'),
      position: sql.placeholder('position'),
      trackId: sql.placeholder('trackId'),
    })
    .prepare();
  /**
   * Rewrites the playlist's songs in this order and gives the playlist the next seq, with `also` set in
   * the same update. Call inside a transaction.
   */
  function writeEntries(
    id: PlaylistId,
    trackIds: readonly TrackId[],
    also: { removedAt?: number; name?: string } = {},
  ) {
    db.delete(playlistTracks).where(eq(playlistTracks.playlistId, id)).run();
    for (const [position, trackId] of trackIds.entries())
      insertEntry.run({ playlistId: id, position, trackId });
    db.update(playlists)
      .set({ ...also, seq: nextSeq() })
      .where(eq(playlists.id, id))
      .run();
  }
  /** Writes nothing for the list the playlist has already. Call inside a transaction. */
  function changeEntries(id: PlaylistId, next: readonly TrackId[]) {
    const current = entriesOf(id);
    if (
      next.length === current.length &&
      next.every((trackId, i) => trackId === current[i])
    )
      return false;
    writeEntries(id, next);
    return true;
  }
  function insertManual(name: string, ids: TrackId[]) {
    const { id } = db
      .insert(playlists)
      .values({ name, createdAt: Date.now(), seq: 0 as Seq })
      .returning({ id: playlists.id })
      .get();
    writeEntries(id, ids);
    return id;
  }
  /** Live songs in order of first appearance. */
  function liveOnly(ids: readonly TrackId[]) {
    const live = new Set(
      db
        .select({ id: tracks.id })
        .from(tracks)
        .where(and(inList(tracks.id, ids), isNull(tracks.removedAt)))
        .all()
        .map((track) => track.id),
    );
    return [...new Set(ids)].filter((id) => live.has(id));
  }

  /** A removed song leaves every playlist; each playlist it was in takes one seq. Call inside a transaction. */
  function leavePlaylists(removed: ReadonlySet<TrackId>) {
    if (removed.size === 0) return;
    const affected = db
      .selectDistinct({ id: playlistTracks.playlistId })
      .from(playlistTracks)
      .where(inList(playlistTracks.trackId, [...removed]))
      .all();
    for (const { id } of affected)
      writeEntries(
        id,
        entriesOf(id).filter((trackId) => !removed.has(trackId)),
      );
  }

  function apply(rootId: number, ops: LibraryOp[]) {
    db.transaction(() => {
      const removed = new Set<TrackId>();
      for (const op of ops) {
        const where = op.type === 'add' ? undefined : eq(tracks.id, op.id);
        switch (op.type) {
          case 'add':
            db.insert(tracks)
              .values({
                rootId,
                ...columns(op.file),
                addedAt: Date.now(),
                seq: op.file.hash ? nextSeq() : undefined,
              })
              .run();
            break;
          case 'update': {
            // A metadata reread is immediately syncable. Keep its seq if the bytes didn't change.
            const hash = op.file.hash;
            const current = hash
              ? db.select({ hash: tracks.hash }).from(tracks).where(where).get()
              : undefined;
            db.update(tracks)
              .set({
                ...columns(op.file),
                seq: hash && hash !== current?.hash ? nextSeq() : undefined,
              })
              .where(where)
              .run();
            break;
          }
          case 'move':
            db.update(tracks)
              .set({
                relPath: op.file.relPath,
                size: op.file.size,
                mtimeMs: op.file.mtimeMs,
                ...artworkColumns(op.file),
                seq: nextSeq(),
              })
              .where(where)
              .run();
            break;
          case 'remove':
            db.update(tracks)
              .set({ removedAt: Date.now(), seq: nextSeq() })
              .where(where)
              .run();
            removed.add(op.id);
            break;
        }
      }
      leavePlaylists(removed);
    });
  }

  /** Records a hash only if the row still describes the file that was hashed. */
  function landHash(id: TrackId, { hash, size, mtimeMs }: Hashed) {
    return db.transaction(() => {
      const current = and(
        eq(tracks.id, id),
        isNull(tracks.hash),
        isNull(tracks.removedAt),
        eq(tracks.size, size),
        eq(tracks.mtimeMs, mtimeMs),
      );
      if (!db.select({ id: tracks.id }).from(tracks).where(current).get())
        return false;
      db.update(tracks).set({ hash, seq: nextSeq() }).where(current).run();
      return true;
    });
  }

  /** Starts the background hashing, unless it runs already; it rereads the pending rows until none is left. */
  function fillHashes() {
    hashRun ??= hashPending().finally(() => {
      hashRun = undefined;
    });
    return hashRun;
  }

  async function hashPending() {
    for (;;) {
      const pending = db
        .select({ id: tracks.id, root: roots.path, relPath: tracks.relPath })
        .from(tracks)
        .innerJoin(roots, eq(roots.id, tracks.rootId))
        .where(and(isNull(tracks.hash), isNull(tracks.removedAt)))
        .orderBy(asc(tracks.id))
        .all()
        .filter((track) => !unhashable.has(track.id));
      if (pending.length === 0) return;
      for (const { id, root, relPath } of pending) {
        if (closed) return;
        if (!isDir(root)) {
          unhashable.add(id);
          continue;
        }
        // oxlint-disable-next-line react-doctor/async-await-in-loop -- one file at a time, see createHasher
        const hashed = await hasher.hash(join(root, relPath));
        if (!hashed || !landHash(id, hashed)) unhashable.add(id);
      }
    }
  }

  async function reconcile(root: Root, dirs: string[], importing = false) {
    // an unplugged drive looks like a folder whose songs were all deleted: do nothing instead
    if (closed || !isDir(root.path) || !isLive(root.id)) return;
    // also re-attaches the watch on a drive that came back
    if (!unwatch.has(root.id)) await watch(root);
    const { files, skipped } = await walk(root.path, dirs);
    const indexed: IndexedTrack[] = db
      .select({
        id: tracks.id,
        relPath: tracks.relPath,
        size: tracks.size,
        mtimeMs: tracks.mtimeMs,
        hash: tracks.hash,
        needsMetadataRead: tracks.needsMetadataRead,
      })
      .from(tracks)
      .where(and(eq(tracks.rootId, root.id), isNull(tracks.removedAt)))
      .all()
      .filter(
        (track) =>
          isUnder(track.relPath, dirs) && !isUnder(track.relPath, skipped),
      );
    const plan = planScan(indexed, files);
    const knownPaths = new Set(indexed.map(({ relPath }) => relPath));
    const read: ReadFile[] = [];
    let nextProgress = 0;
    let processed = 0;
    for (const scanned of plan.toRead) {
      if (closed) return;
      if (importing && performance.now() >= nextProgress) {
        onImportProgress?.({
          folder: dirname(join(root.path, scanned.relPath)),
          fraction: processed / plan.toRead.length,
        });
        nextProgress = performance.now() + 80;
      }
      processed++;
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- reading in parallel only adds seeks on a hard disk
      const file = await readTags(root.path, scanned, rememberCover);
      if (!file) continue;
      if (plan.toHash.has(file.relPath)) {
        // oxlint-disable-next-line react-doctor/async-await-in-loop -- same disk as above
        const hashed = await hasher.hash(join(root.path, file.relPath));
        if (hashed?.size === file.size && hashed.mtimeMs === file.mtimeMs)
          file.hash = hashed.hash;
        // Leave a failed verification pending so it can't hide an existing song from sync.
        else if (knownPaths.has(file.relPath)) continue;
      }
      read.push(file);
    }
    const ops = resolveScan(indexed, read, plan.missing);
    // the drive may have gone while this scan was reading
    if (ops.length === 0 || closed || !isDir(root.path)) return;
    apply(root.id, ops);
    unhashable.clear();
    onChange();
    void fillHashes();
  }

  /** Call inside serialize. */
  async function importRoot(root: Root) {
    onImportProgress?.({ folder: root.path, fraction: null });
    try {
      await reconcile(root, [''], true);
    } finally {
      onImportProgress?.(null);
    }
  }

  const liveRoots = () =>
    db.select().from(roots).where(isNull(roots.removedAt)).all();
  const isLive = (id: number) =>
    db
      .select({ id: roots.id })
      .from(roots)
      .where(and(eq(roots.id, id), isNull(roots.removedAt)))
      .get() !== undefined;

  /**
   * Removing a folder keeps its rows: play events point at them, and the user chose (#81) that adding the
   * same folder again brings its songs back with their play counts. The songs leave playlists for good.
   */
  function removeRoot(path: string) {
    return serialize(async () => {
      const root = liveRoots().find((r) => r.path === path);
      if (!root) return;
      await unwatch.get(root.id)?.();
      unwatch.delete(root.id);
      db.transaction(() => {
        // strictly after any earlier tombstone in this folder, so revive() finds exactly these songs
        const { last } = db
          .select({ last: sql<number | null>`max(${tracks.removedAt})` })
          .from(tracks)
          .where(eq(tracks.rootId, root.id))
          .get()!;
        const now = Math.max(Date.now(), (last ?? 0) + 1);
        db.update(roots)
          .set({ removedAt: now })
          .where(eq(roots.id, root.id))
          .run();
        // The same tombstone a deleted file gets. The songs leave PC playlists.
        leavePlaylists(new Set(restamp(root.id, null, now)));
      });
      onChange();
    });
  }

  /**
   * Moves the root's songs whose removedAt is `from` to `to`, each with its own new seq, in one statement:
   * a row at a time took 1.7 s for 5,000 songs. Returns their ids. Call inside a transaction.
   */
  function restamp(rootId: number, from: number | null, to: number | null) {
    const match = and(
      eq(tracks.rootId, rootId),
      from === null ? isNull(tracks.removedAt) : eq(tracks.removedAt, from),
    );
    const ids = db
      .select({ id: tracks.id })
      .from(tracks)
      .where(match)
      .all()
      .map(({ id }) => id);
    if (ids.length === 0) return ids;
    const { seq: last } = db
      .update(syncState)
      .set({ seq: sql`${syncState.seq} + ${ids.length}` })
      .returning({ seq: syncState.seq })
      .get();
    db.run(
      sql`update ${tracks} set "removedAt" = ${to}, "seq" = ${last - ids.length} + r.n
        from (select "id", row_number() over (order by "id") as n from ${tracks} where ${match}) as r
        where ${tracks.id} = r."id"`,
    );
    return ids;
  }

  /** Undoes removeRoot: the songs it removed come back under their old ids; the scan that follows catches up. */
  function revive(rootId: number, removedAt: number) {
    const ids = db.transaction(() => {
      db.update(roots)
        .set({ removedAt: null })
        .where(eq(roots.id, rootId))
        .run();
      return restamp(rootId, removedAt, null);
    });
    // a hash refused because the song was removed mid-hash gets another try
    for (const id of ids) unhashable.delete(id);
    onChange();
    void fillHashes();
  }

  async function watch(root: Root) {
    const stop = await watchRoot(
      root.path,
      (dirs) => {
        if (!closed) void serialize(() => reconcile(root, dirs));
      },
      () => unwatch.delete(root.id),
    );
    if (stop) unwatch.set(root.id, stop);
  }

  function checkFolders(importing: boolean) {
    return serialize(async () => {
      if (closed) return;
      const folders = liveRoots().filter(({ path }) => isDir(path));
      const errors: unknown[] = [];
      try {
        for (const root of folders) {
          try {
            // oxlint-disable-next-line react-doctor/async-await-in-loop -- same disk as the scans above
            await reconcile(root, [''], importing);
          } catch (error) {
            errors.push(error);
          }
        }
        if (errors.length) throw new AggregateError(errors);
        if (!closed && folders.length) {
          lastCheckedAt = Date.now();
          onChange();
        }
      } finally {
        if (importing) onImportProgress?.(null);
      }
    });
  }

  // catch up with whatever changed while the app was closed; this also starts the watches
  void checkFolders(false);
  void fillHashes();

  return {
    /** Adds a folder and scans it. Resolves with an error message, or null once the songs are in. */
    async addRoot(path: string): Promise<string | null> {
      const target = resolve(path);
      const inside = (a: string, b: string) => {
        const rel = relative(a, b);
        return !rel.startsWith('..') && !isAbsolute(rel);
      };
      let error: string | null = null;
      // queued with the scans, so a removeRoot called just before has already run
      await serialize(async () => {
        if (!isDir(target)) {
          error = `${target} を開けません。フォルダがあるか確かめてください。`;
          return;
        }
        const same = db
          .select()
          .from(roots)
          .all()
          .find((root) => relative(root.path, target) === '');
        // checked before a revive, so a removed folder cannot come back over a live folder inside it
        const overlap = liveRoots().find(
          (root) =>
            root.id !== same?.id &&
            (inside(root.path, target) || inside(target, root.path)),
        );
        if (overlap) {
          error = `${overlap.path} と重なるフォルダは追加できません`;
          return;
        }
        if (same?.removedAt != null) revive(same.id, same.removedAt);
        await importRoot(
          same ?? db.insert(roots).values({ path: target }).returning().get(),
        );
      });
      return error;
    },

    removeRoot,
    checkFolders: () => checkFolders(true),

    /** Appends plays and skips, all or none. A resent event (same id) is kept once, one for an unknown song not at all. */
    record(events: readonly PlayEvent[]) {
      const newPlay = db.transaction(() => {
        const ids = events.map(({ trackId }) => trackId);
        const known = new Set(
          db
            .select({ id: tracks.id })
            .from(tracks)
            .where(inList(tracks.id, ids))
            .all()
            .map(({ id }) => id),
        );
        let played = false;
        for (const event of events) {
          if (!known.has(event.trackId)) continue;
          const { changes } = db
            .insert(playEvents)
            .values(event)
            .onConflictDoNothing()
            .run();
          if (changes > 0 && event.kind === 'play') played = true;
        }
        return played;
      });
      // a skip changes nothing the song list shows
      if (newPlay) onChange();
    },

    importPhonePlaylist(
      id: string,
      name: string,
      trackIds: TrackId[],
      total: number,
    ) {
      const previous = db
        .select()
        .from(phonePlaylistLinks)
        .where(eq(phonePlaylistLinks.id, id))
        .get();
      // a receipt from before the draft was kept has nothing to merge against, so it stays as it was rather than overwrite PC edits
      if (
        previous &&
        (!previous.draft || kindOf(previous.playlistId) !== 'manual')
      )
        return previous;
      const link = db.transaction(() => {
        const live = liveOnly(trackIds);
        const duplicates = trackIds.length - new Set(trackIds).size;
        const playlistId = previous?.playlistId ?? insertManual(name, live);
        const draft = { name, trackIds: live };
        const before = previous?.draft;
        if (before) {
          const next = mergePlaylistEdit(entriesOf(playlistId), {
            before: before.trackIds,
            after: live,
          });
          if (before.name !== name) writeEntries(playlistId, next, { name });
          else changeEntries(playlistId, next);
        }
        const receipt = {
          id,
          playlistId,
          dropped: total - duplicates - live.length,
        };
        db.insert(phonePlaylistLinks)
          .values({ ...receipt, draft })
          .onConflictDoUpdate({
            target: phonePlaylistLinks.id,
            set: { draft, dropped: receipt.dropped },
          })
          .run();
        return receipt;
      });
      onChange();
      return link;
    },

    /** Merges a phone's edit into the playlist, once per edit id. `lacking` counts added songs without an id here. */
    applyPlaylistEdit(
      {
        id,
        playlistId,
        ...edit
      }: Omit<PlaylistEdit, 'before' | 'after'> &
        Record<'before' | 'after', TrackId[]>,
      lacking: number,
    ): EditReceipt {
      const { changed, ...receipt } = db.transaction(() => {
        const previous = db
          .select({ dropped: phonePlaylistEdits.dropped })
          .from(phonePlaylistEdits)
          .where(eq(phonePlaylistEdits.id, id))
          .get();
        if (previous) return { changed: false, applied: true, ...previous };
        if (kindOf(playlistId) !== 'manual')
          return { changed: false, applied: false, dropped: 0 };
        const merged = mergePlaylistEdit(entriesOf(playlistId), edit);
        const live = liveOnly(merged);
        const dropped = lacking + merged.length - live.length;
        db.insert(phonePlaylistEdits).values({ id, dropped }).run();
        const changed = changeEntries(playlistId, live);
        return { changed, applied: true, dropped };
      });
      if (changed) onChange();
      return receipt;
    },
    /** A new playlist holding the live songs among `trackIds`, in that order. */
    createPlaylist(name: string, trackIds: TrackId[] = []): PlaylistId {
      const id = db.transaction(() => insertManual(name, liveOnly(trackIds)));
      onChange();
      return id;
    },

    /**
     * A new smart playlist. Its songs are whatever `query` picks, worked out by the reader, so new plays
     * change them without a write here.
     */
    createSmartPlaylist(name: string, query: SmartQuery): PlaylistId {
      const id = db.transaction(
        () =>
          db
            .insert(playlists)
            .values({
              name,
              createdAt: Date.now(),
              seq: nextSeq(),
              rule: JSON.stringify(query),
            })
            .returning({ id: playlists.id })
            .get().id,
      );
      onChange();
      return id;
    },

    /** A smart playlist's new rule. The same rule again, or a manual playlist, writes nothing. */
    setSmartQuery(id: PlaylistId, query: SmartQuery) {
      const rule = JSON.stringify(query);
      const changed = db.transaction(() => {
        const current = db
          .select({ rule: playlists.rule })
          .from(playlists)
          .where(and(eq(playlists.id, id), isNull(playlists.removedAt)))
          .get();
        if (current?.rule == null || current.rule === rule) return false;
        db.update(playlists)
          .set({ rule, seq: nextSeq() })
          .where(eq(playlists.id, id))
          .run();
        return true;
      });
      if (changed) onChange();
    },

    renamePlaylist(id: PlaylistId, name: string) {
      const renamed = db.transaction(() => {
        if (!kindOf(id)) return false;
        db.update(playlists)
          .set({ name, seq: nextSeq() })
          .where(eq(playlists.id, id))
          .run();
        return true;
      });
      if (renamed) onChange();
    },

    /**
     * The playlist's whole new order: adding, moving and removing songs all send it. Ids that are not
     * live songs are dropped. The same list again, or a smart playlist, writes nothing.
     */
    setPlaylistTracks(id: PlaylistId, trackIds: TrackId[]) {
      const changed = db.transaction(() => {
        if (kindOf(id) !== 'manual') return false;
        return changeEntries(id, liveOnly(trackIds));
      });
      if (changed) onChange();
    },

    /** A tombstone, so the phone learns about the delete; its songs stay in the library. */
    deletePlaylist(id: PlaylistId) {
      const deleted = db.transaction(() => {
        if (!kindOf(id)) return false;
        writeEntries(id, [], { removedAt: Date.now() });
        return true;
      });
      if (deleted) onChange();
    },

    view(): LibraryView {
      const plays = db
        .select({
          trackId: playEvents.trackId,
          count: sql<number>`count(*)`.as('count'),
          last: sql<number>`max(${playEvents.at})`.as('last'),
        })
        .from(playEvents)
        .where(eq(playEvents.kind, 'play'))
        .groupBy(playEvents.trackId)
        .as('plays');
      const entries = Map.groupBy(
        db
          .select({
            playlistId: playlistTracks.playlistId,
            trackId: playlistTracks.trackId,
          })
          .from(playlistTracks)
          .orderBy(asc(playlistTracks.playlistId), asc(playlistTracks.position))
          .all(),
        (entry) => entry.playlistId,
      );
      return {
        lastCheckedAt,
        playlists: db
          .select({
            id: playlists.id,
            name: playlists.name,
            rule: playlists.rule,
          })
          .from(playlists)
          .where(isNull(playlists.removedAt))
          .orderBy(asc(playlists.createdAt), asc(playlists.id))
          .all()
          .map(({ rule, ...playlist }) => ({
            ...playlist,
            trackIds: (entries.get(playlist.id) ?? []).map((e) => e.trackId),
            ...(rule === null
              ? { smart: false as const, rule: null }
              : // a rule that does not parse reads as none, and the screen offers to set a new one
                { smart: true as const, rule: parseStored(rule) }),
          })),
        roots: db
          .select({ path: roots.path })
          .from(roots)
          .where(isNull(roots.removedAt))
          .orderBy(asc(roots.path))
          .all()
          .map((root) => root.path),
        tracks: groupAlbums(
          db
            .select({
              id: tracks.id,
              title: tracks.title,
              artist: tracks.artist,
              albumArtist: tracks.albumArtist,
              album: tracks.album,
              trackNo: tracks.trackNo,
              discNo: tracks.discNo,
              year: tracks.year,
              genre: tracks.genre,
              durationMs: tracks.durationMs,
              sampleRate: tracks.sampleRate,
              bitDepth: tracks.bitDepth,
              coverId: tracks.coverId,
              coverColor: tracks.coverColor,
              format: tracks.format,
              root: roots.path,
              relPath: tracks.relPath,
              playCount: sql<number>`coalesce(${plays.count}, 0)`,
              lastPlayedAt: plays.last,
              addedAt: tracks.addedAt,
              size: tracks.size,
            })
            .from(tracks)
            .innerJoin(roots, eq(roots.id, tracks.rootId))
            .leftJoin(plays, eq(plays.trackId, tracks.id))
            .where(isNull(tracks.removedAt))
            .all()
            // unordered: each browse view sorts its own way in the renderer
            .map(({ relPath, coverId, coverColor, ...track }) => ({
              ...track,
              cover:
                coverId && coverColor
                  ? { id: coverId, color: coverColor }
                  : null,
              folder: relPath.slice(0, Math.max(0, relPath.lastIndexOf('/'))),
            })),
          (track) => track,
        ),
      };
    },

    durationOf(id: TrackId): number {
      return (
        db
          .select({ durationMs: tracks.durationMs })
          .from(tracks)
          .where(eq(tracks.id, id))
          .get()?.durationMs ?? 0
      );
    },

    pathOf(id: TrackId): string | undefined {
      const row = db
        .select({ root: roots.path, relPath: tracks.relPath })
        .from(tracks)
        .innerJoin(roots, eq(roots.id, tracks.rootId))
        .where(eq(tracks.id, id))
        .get();
      return row && join(row.root, row.relPath);
    },

    byHash(hashes: ContentHash[]) {
      const rows = db
        .select({ id: tracks.id, hash: tracks.hash })
        .from(tracks)
        .where(and(isNull(tracks.removedAt), inList(tracks.hash, hashes)))
        .all();
      const ids = new Map(rows.map((row) => [row.hash, row.id]));
      return hashes.map((hash) => ids.get(hash) ?? null);
    },
    async importUpload(folder: string, path: string) {
      let id: TrackId | undefined;
      await serialize(async () => {
        const root = liveRoots().find((row) => row.path === folder);
        if (!root) return;
        const rel = relative(folder, path).replaceAll('\\', '/');
        await reconcile(root, [rel.slice(0, rel.lastIndexOf('/'))]);
        const row = db
          .select({ id: tracks.id, hash: tracks.hash })
          .from(tracks)
          .where(
            and(
              eq(tracks.rootId, root.id),
              eq(tracks.relPath, rel),
              isNull(tracks.removedAt),
            ),
          )
          .get();
        if (!row) return;
        if (!row.hash) {
          const hashed = await hasher.hash(path);
          if (!hashed) return;
          landHash(row.id, hashed);
        }
        id = row.id;
      });
      return id;
    },
    /** The live songs among `ids` as the phone receives them; a song whose hash is not in yet is left out. */
    syncTracks(ids: Iterable<TrackId>): SyncTrack[] {
      return db
        .select({
          id: tracks.id,
          hash: sql<ContentHash>`${tracks.hash}`,
          size: tracks.size,
          format: tracks.format,
          title: tracks.title,
          artist: tracks.artist,
          albumArtist: tracks.albumArtist,
          album: tracks.album,
          trackNo: tracks.trackNo,
          discNo: tracks.discNo,
          year: tracks.year,
          genre: tracks.genre,
          durationMs: tracks.durationMs,
          sampleRate: tracks.sampleRate,
          bitDepth: tracks.bitDepth,
        })
        .from(tracks)
        .where(
          and(
            inList(tracks.id, [...ids]),
            isNull(tracks.removedAt),
            isNotNull(tracks.hash),
          ),
        )
        .orderBy(asc(tracks.id))
        .all();
    },

    hasCover(id: CoverId): boolean {
      return (
        db
          .select({ id: tracks.id })
          .from(tracks)
          .where(and(eq(tracks.coverId, id), isNull(tracks.removedAt)))
          .get() !== undefined
      );
    },

    /**
     * Writes `edit` into each song's file, then rescans their folders right away, so the list changes
     * without waiting for the watcher. Queued with the scans, which never see a file halfway replaced.
     * Resolves with the songs whose files were left as they were.
     */
    async editTags(
      ids: TrackId[],
      { renumberTracks, ...edit }: TagEdit,
    ): Promise<TagEditError[]> {
      return this.editTrackTags(
        new Map(
          ids.map((id, index) => [
            id,
            renumberTracks ? { ...edit, trackNo: index + 1 } : edit,
          ]),
        ),
      );
    },

    async editTrackTags(
      edits: ReadonlyMap<TrackId, FileTagEdit>,
    ): Promise<TagEditError[]> {
      const errors: TagEditError[] = [];
      await serialize(async () => {
        const changed = new Map<number, { root: Root; dirs: Set<string> }>();
        for (const [id, edit] of edits) {
          const row = db
            .select({ id: roots.id, path: roots.path, relPath: tracks.relPath })
            .from(tracks)
            .innerJoin(roots, eq(roots.id, tracks.rootId))
            .where(and(eq(tracks.id, id), isNull(tracks.removedAt)))
            .get();
          if (!row) {
            errors.push({ id, error: '曲が見つかりません' });
            continue;
          }
          const { relPath, ...root } = row;
          try {
            // oxlint-disable-next-line react-doctor/async-await-in-loop -- one file at a time, as the scans read
            await writeTags(join(root.path, relPath), edit);
          } catch (error) {
            errors.push({ id, error: (error as Error).message });
            continue;
          }
          const entry = changed.get(root.id) ?? { root, dirs: new Set() };
          entry.dirs.add(
            relPath.slice(0, Math.max(0, relPath.lastIndexOf('/'))),
          );
          changed.set(root.id, entry);
        }
        for (const { root, dirs } of changed.values())
          // oxlint-disable-next-line react-doctor/async-await-in-loop -- reconcile runs one root at a time
          await reconcile(root, [...dirs]);
      });
      return errors;
    },

    /** Resolves once queued scans finish and every reachable file has a hash. For tests and perf runs. */
    async settled() {
      await queue;
      await hashRun;
    },

    async close() {
      closed = true;
      await queue;
      await Promise.all([...unwatch.values()].map((stop) => stop()));
      await hasher.close();
      sqlite.close();
    },
  };
}

export type Library = ReturnType<typeof openLibrary>;
