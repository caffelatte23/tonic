import {
  isPcId,
  matchingSongs as matchTags,
  mergePlaylistEdit,
  phoneSongKey,
  type SongTags,
} from '@tonic/core/sync';
import { albumKey } from '@tonic/core/tags';
import {
  and,
  asc,
  desc,
  eq,
  isNull,
  max,
  ne,
  or,
  sql,
  type Column,
} from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/expo-sqlite';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import { openDatabaseSync } from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';

import { entry as draftEntry, unique } from '@/library/draft-entry';
import {
  deleteFile,
  keepCovers,
  keepOnly,
  songFileKey,
  type Version,
} from '@/library/files';
import { isSynced, type Song } from '@/library/phone-music';
import {
  drafts,
  deletedSongs,
  lastPlayed,
  tagEdits,
  phonePlays,
  playlistEdits,
  playlists,
  plays,
  songs,
  songStorage,
  type PlaylistSong,
} from '@/library/schema';
import { songKey } from '@/library/song-id';
import {
  requireStorage,
  SdMissing,
  type StorageLocation,
} from '@/library/storage-volume';
import { readSavedPairing } from '@/sync/saved-pairing';

import migrations from '../../drizzle/migrations';

import type { SongId } from '@/library/song-id';
import type {
  PhonePlaylist,
  PlaylistId,
  PcId,
  PlayReport,
  SyncPlaylist,
  SyncTrack,
} from '@tonic/core/sync';

export type StoredSong = SyncTrack & SongId & { location?: StorageLocation };
export type StorageSelection = Omit<typeof songStorage.$inferSelect, 'id'>;
export type StoredPlay = PlayReport['events'][number] & { pcId: PcId | null };
export type DeletedSong = typeof deletedSongs.$inferSelect;
export type StoredPlaylist = typeof playlists.$inferSelect;

// one parameter, because SQLite limits how many a statement can have
const inList = (column: Column, ids: readonly (number | string)[]) =>
  sql`${column} in (select value from json_each(${JSON.stringify(ids)}))`;

function matchingSongs(id: Column, pcId: Column, songs: readonly SongId[]) {
  const known = songs.flatMap((song) =>
    song.pcId === null ? [] : [[song.pcId, song.id]],
  );
  const legacy = songs.flatMap((song) => (song.pcId === null ? [song.id] : []));
  return sql`((${pcId}, ${id}) in (
    select json_extract(value, '$[0]'), json_extract(value, '$[1]')
    from json_each(${JSON.stringify(known)})
  ) or (${pcId} is null and ${inList(id, legacy)}))`;
}

const downloadDeletionKey = 'deleteDownloadsPending';

export const hasPendingDownloadDeletion = () =>
  Storage.getItemSync(downloadDeletionKey) !== null;

async function openDb() {
  const db = drizzle(openDatabaseSync('library.db'));
  db.run(sql`pragma synchronous = full`);
  await migrateLibrary(db);
  finishDownloadDeletion(db, { onLaunch: true });
  return db;
}

type LibraryDb = Awaited<ReturnType<typeof openDb>>;

export async function migrateLibrary(db: ReturnType<typeof drizzle>) {
  // all, not get: on Android a half-read statement keeps the migration's DROP TABLE from running
  const hasOldSongKey = db.all(sql`
    select 1 from pragma_table_info('songs') where name = 'id' and pk = 1
  `).length;
  if (!hasOldSongKey) return migrate(db, migrations);

  const saved = await readSavedPairing();
  const pairedPcId = saved && 'pcId' in saved ? saved.pcId : null;
  const legacyPcId =
    saved?.legacyPcId === undefined ? pairedPcId : saved.legacyPcId;
  const playlistPcId = pairedPcId ?? legacyPcId;
  // SecureStore supplies the owners, but migration 0007 applies them within its SQL transaction.
  // The temp table goes with the connection; dropping it fails on Android while its readers are unfinalized.
  db.run(
    sql`create temp table if not exists legacy_library_owners (songPcId text, playlistPcId text)`,
  );
  db.run(sql`delete from temp.legacy_library_owners`);
  db.run(sql`insert into temp.legacy_library_owners values (${isPcId(legacyPcId) ? legacyPcId : null},
    ${isPcId(playlistPcId) ? playlistPcId : null})`);
  await migrate(db, migrations);
}

let opened: ReturnType<typeof openDb> | undefined;
/** The phone's library, opened and migrated on first use. Only this module writes to it. */
const library = () =>
  (opened ??= openDb().catch((error: unknown) => {
    opened = undefined;
    throw error;
  }));

export async function allSongs(): Promise<StoredSong[]> {
  return (await library())
    .select()
    .from(songs)
    .orderBy(asc(songs.id), asc(songs.pcId))
    .all();
}

function selectedStorage(db: LibraryDb): StorageSelection {
  const { location, source } = db
    .select()
    .from(songStorage)
    .where(eq(songStorage.id, 1))
    .get() ?? { location: 'internal', source: null };
  return { location, source };
}

export async function storageSelection() {
  return selectedStorage(await library());
}

export async function setStorageSelection(selection: StorageSelection) {
  (await library())
    .insert(songStorage)
    .values({ id: 1, ...selection })
    .onConflictDoUpdate({ target: songStorage.id, set: selection })
    .run();
}

/** Older versions and songs from other PCs can share one physical file. */
export async function relocateSongRows(
  track: Version,
  source: StorageLocation,
  location: StorageLocation,
) {
  return (await library())
    .update(songs)
    .set({ location })
    .where(
      and(
        eq(songs.id, track.id),
        eq(songs.hash, track.hash),
        eq(songs.format, track.format),
        eq(songs.location, source),
      ),
    )
    .returning()
    .all();
}

/** Adds the song, or replaces the version of it the phone had. Its file must be in place already. */
export async function saveSong(
  track: SyncTrack,
  pcId: PcId,
  location: StorageLocation = 'internal',
) {
  const row = { ...track, pcId, location };
  (await library()).transaction((tx) => {
    adoptLegacySong(tx, track.id, pcId);
    tx.insert(songs)
      .values(row)
      .onConflictDoUpdate({ target: [songs.pcId, songs.id], set: row })
      .run();
  });
}

/** Updates rows whose audio is already in place, together. */
export async function saveMetadata(changed: readonly SyncTrack[], pcId: PcId) {
  if (!changed.length) return;
  (await library()).transaction((tx) => {
    for (const track of changed) {
      adoptLegacySong(tx, track.id, pcId);
      tx.update(songs)
        .set(track)
        .where(and(eq(songs.id, track.id), eq(songs.pcId, pcId)))
        .run();
    }
  });
}

function adoptLegacySong(
  tx: Pick<LibraryDb, 'update' | 'insert' | 'delete' | 'select' | 'run'>,
  id: SongId['id'],
  pcId: PcId,
) {
  const adopted = tx
    .update(songs)
    .set({ pcId })
    .where(
      and(
        eq(songs.id, id),
        isNull(songs.pcId),
        sql`not exists (select 1 from songs where id = ${id} and pcId = ${pcId})`,
      ),
    )
    .returning({ id: songs.id })
    .get();
  if (!adopted) return;

  tx.update(plays)
    .set({ pcId })
    .where(and(eq(plays.trackId, id), isNull(plays.pcId)))
    .run();
  const legacyPlay = and(eq(lastPlayed.trackId, id), isNull(lastPlayed.pcId));
  const latest = tx.select().from(lastPlayed).where(legacyPlay).get();
  if (latest) {
    tx.insert(lastPlayed)
      .values({ ...latest, pcId })
      .onConflictDoUpdate({
        target: [lastPlayed.pcId, lastPlayed.trackId],
        set: { at: sql`max(${lastPlayed.at}, excluded.at)` },
      })
      .run();
    tx.delete(lastPlayed).where(legacyPlay).run();
  }

  // Old PCs may sync songs without sending a playlist snapshot.
  tx.run(sql`update or ignore playlists set pcId = ${pcId}
    where pcId is null and ${id} in (select value from json_each(playlists.trackIds))
    and not exists (
      select 1 from json_each(playlists.trackIds) join songs on songs.id = value
      where songs.pcId <> ${pcId}
    )`);
}

function removeSongRows(
  tx: Pick<LibraryDb, 'delete'>,
  ids: readonly SongId[] | 'all',
) {
  tx.delete(lastPlayed)
    .where(
      ids === 'all'
        ? undefined
        : matchingSongs(lastPlayed.trackId, lastPlayed.pcId, ids),
    )
    .run();
  tx.delete(songs)
    .where(ids === 'all' ? undefined : matchingSongs(songs.id, songs.pcId, ids))
    .run();
  if (ids === 'all') tx.delete(playlists).run();
}

function finishDownloadDeletion(db: LibraryDb, { onLaunch = false } = {}) {
  if (!hasPendingDownloadDeletion()) return;
  // Commit the rows first so the file sweep can never leave a dangling song row.
  db.transaction((tx) => removeSongRows(tx, 'all'));
  try {
    keepOnly([]);
    keepCovers(new Set());
    requireStorage(selectedStorage(db));
  } catch (error) {
    if (error instanceof SdMissing) return;
    if (!onLaunch) throw error;
    console.warn('[library] download file cleanup incomplete', error);
    return;
  }
  Storage.removeItemSync(downloadDeletionKey);
}

export async function deleteDownloads(stopPlayback: () => void) {
  Storage.setItemSync(downloadDeletionKey, '1');
  stopPlayback();
  finishDownloadDeletion(await library());
}

/** Deletes the songs, and later syncs leave them out. `stopPlaying` is called before their files go. */
export async function deleteSongs(
  ids: readonly SongId[],
  stopPlaying: () => void,
) {
  // Commit the rows first so a crash can only leave files for the next sync to sweep.
  const deleted = (await library()).transaction((tx) => {
    const rows = tx
      .select()
      .from(songs)
      .where(matchingSongs(songs.id, songs.pcId, ids))
      .all();
    for (const { id: trackId, pcId } of rows)
      tx.insert(deletedSongs)
        .values({ trackId, pcId })
        .onConflictDoNothing()
        .run();
    removeSongRows(tx, ids);
    const kept = tx
      .select({
        id: songs.id,
        hash: songs.hash,
        format: songs.format,
        size: songs.size,
        location: songs.location,
      })
      .from(songs)
      .where(
        inList(
          songs.id,
          rows.map(({ id }) => id),
        ),
      )
      .all();
    const used = new Set(kept.map(songFileKey));
    return rows.filter((row) => !used.has(songFileKey(row)));
  });
  stopPlaying();
  for (const song of deleted) {
    try {
      deleteFile(song);
    } catch (error) {
      console.warn(`[library] file of song ${song.id} not deleted`, error);
    }
  }
}

export async function allDeletedSongs(): Promise<DeletedSong[]> {
  return (await library()).select().from(deletedSongs);
}

/** The next sync brings them again. */
export async function restoreMovedSong(
  trackId: StoredSong['id'],
  pcId: PcId,
  legacyPcId: PcId | null = pcId,
) {
  await (
    await library()
  )
    .delete(deletedSongs)
    .where(
      and(
        eq(deletedSongs.trackId, trackId),
        or(
          eq(deletedSongs.pcId, pcId),
          legacyPcId === pcId ? isNull(deletedSongs.pcId) : undefined,
        ),
      ),
    );
}
export async function restoreDeletedSongs() {
  await (await library()).delete(deletedSongs);
}

/** In the order they were made on the PC, which is the order of their ids. */
export async function allPlaylists(): Promise<StoredPlaylist[]> {
  return (await library())
    .select()
    .from(playlists)
    .orderBy(asc(playlists.id), asc(playlists.pcId))
    .all();
}

export type Draft = typeof drafts.$inferSelect;
export async function allDrafts() {
  return (await library()).select().from(drafts).all();
}
/** The songs, playlists and drafts of one moment: each read ends in .all(), as a query awaited later lets a save in between. */
export async function readLibrary() {
  const [tracks, playlists, drafts] = await Promise.all([
    allSongs(),
    allPlaylists(),
    allDrafts(),
  ]);
  return { tracks, playlists, drafts };
}
export async function createDraft(draft: PhonePlaylist) {
  (await library()).insert(drafts).values(draft).run();
}
export async function editDraft(
  before: Draft,
  change:
    | Partial<Pick<Draft, 'name' | 'songs'>>
    | { sentTo: PcId; playlistId: PlaylistId; dropped: number }
    | null,
) {
  const db = await library();
  const current = and(
    eq(drafts.id, before.id),
    isNull(drafts.sentTo),
    eq(drafts.name, before.name),
    eq(drafts.songs, before.songs),
  );
  const result = change
    ? db
        .update(drafts)
        .set(change)
        .where(current)
        .returning({ id: drafts.id })
        .all()
    : db.delete(drafts).where(current).returning({ id: drafts.id }).all();
  if (!result.length) throw new Error('Playlist changed');
}

/**
 * Saves a PC playlist's new songs here and queues the edit for its PC. Throws when the playlist is not the one shown
 * any more, or a smart one.
 */
export async function editPlaylist(
  id: string,
  { id: playlistId, pcId, name, trackIds: before }: StoredPlaylist,
  trackIds: readonly PlaylistSong[],
) {
  if (pcId === null) throw new Error('Playlist without a PC');
  const after = [...new Set(trackIds)];
  if (after.join() === before.join()) return;
  (await library()).transaction((tx) => {
    const saved = tx
      .update(playlists)
      .set({ trackIds: after })
      .where(
        and(
          eq(playlists.id, playlistId),
          eq(playlists.pcId, pcId),
          eq(playlists.smart, false),
          eq(playlists.trackIds, before),
        ),
      )
      .returning({ id: playlists.id })
      .all();
    if (!saved.length) throw new Error('Playlist changed');
    // saves between two syncs are one edit, or the PC would take a song put back as a new one
    const last = editsFor(tx, pcId).findLast(
      (edit) => edit.playlistId === playlistId,
    );
    if (!last || last.taken || last.after.join() !== before.join()) {
      tx.insert(playlistEdits)
        .values({ id, pcId, playlistId, name, before, after })
        .run();
      return;
    }
    const same = eq(playlistEdits.id, last.id);
    if (last.before.join() === after.join())
      tx.delete(playlistEdits).where(same).run();
    else tx.update(playlistEdits).set({ after }).where(same).run();
  });
}
const editsFor = (db: Pick<LibraryDb, 'select'>, pcId: PcId) =>
  db
    .select()
    .from(playlistEdits)
    .where(eq(playlistEdits.pcId, pcId))
    .orderBy(asc(playlistEdits.seq))
    .all();
/** The edits to send now. A later save becomes an edit of its own. */
export async function takePlaylistEdits(pcId: PcId) {
  return (await library()).transaction((tx) => {
    tx.update(playlistEdits)
      .set({ taken: true })
      .where(eq(playlistEdits.pcId, pcId))
      .run();
    return editsFor(tx, pcId);
  });
}
export async function removePlaylistEdit(id: string) {
  (await library()).delete(playlistEdits).where(eq(playlistEdits.id, id)).run();
}

/** Replaces the playlists from this PC. Edits it has not confirmed stay visible on top of what it sent. */
export async function savePlaylists(all: readonly SyncPlaylist[], pcId: PcId) {
  return (await library()).transaction((tx) => {
    const replaced = or(
      eq(playlists.pcId, pcId),
      and(
        isNull(playlists.pcId),
        inList(
          playlists.id,
          all.map(({ id }) => id),
        ),
      ),
    );
    const previous = new Map(
      tx
        .select({ id: playlists.id, smart: playlists.smart })
        .from(playlists)
        .where(replaced)
        .orderBy(asc(playlists.pcId))
        .all()
        .map(({ id, smart }) => [id, smart]),
    );
    tx.delete(playlists).where(replaced).run();
    const edits = editsFor(tx, pcId);
    for (const playlist of all)
      tx.insert(playlists)
        .values({
          ...playlist,
          pcId,
          trackIds: edits
            .filter((edit) => edit.playlistId === playlist.id)
            .reduce<PlaylistSong[]>(mergePlaylistEdit, playlist.trackIds),
          smart:
            playlist.smart === undefined
              ? previous.get(playlist.id)
              : playlist.smart,
        })
        .run();
    return tx
      .delete(drafts)
      .where(
        and(
          eq(drafts.sentTo, pcId),
          inList(
            drafts.playlistId,
            all.map((p) => p.id),
          ),
        ),
      )
      .returning()
      .all();
  });
}

export type Journal = typeof tagEdits.$inferSelect;
export async function pendingEdit() {
  return (await library()).select().from(tagEdits).get();
}
export async function beginEdit(row: Journal) {
  (await library()).insert(tagEdits).values(row).run();
}
export async function finishEdit(
  row: Journal,
  after?: SongTags,
  selected: readonly SongTags[] = [],
) {
  (await library()).transaction((tx) => {
    const old = row.oldKey;
    if (after && !selected.some((song) => phoneSongKey(song) === old)) {
      const key = phoneSongKey(after);
      tx.update(phonePlays)
        .set({ songKey: key })
        .where(eq(phonePlays.songKey, old))
        .run();
      for (const draft of tx.select().from(drafts).all()) {
        if (
          !draft.songs.some(
            (song) => !('id' in song) && phoneSongKey(song) === old,
          )
        )
          continue;
        const entries = draft.songs.map((song) =>
          !('id' in song) && phoneSongKey(song) === old
            ? draftEntry(after)
            : song,
        );
        tx.update(drafts)
          .set({ songs: unique(entries) })
          .where(eq(drafts.id, draft.id))
          .run();
      }
      const renamed = (list: PlaylistSong[]) => [
        ...new Set(list.map((song) => (song === old ? key : song))),
      ];
      for (const { id, pcId, trackIds } of tx.select().from(playlists).all())
        if (trackIds.includes(old))
          tx.update(playlists)
            .set({ trackIds: renamed(trackIds) })
            .where(and(eq(playlists.id, id), sql`${playlists.pcId} is ${pcId}`))
            .run();
      for (const { id, before, after: list } of tx
        .select()
        .from(playlistEdits)
        .where(eq(playlistEdits.taken, false))
        .all())
        if (before.includes(old) || list.includes(old))
          tx.update(playlistEdits)
            .set({ before: renamed(before), after: renamed(list) })
            .where(eq(playlistEdits.id, id))
            .run();
    }
    tx.delete(tagEdits).where(eq(tagEdits.uri, row.uri)).run();
  });
}
export type PhonePlay = typeof phonePlays.$inferSelect;
export async function savePhonePlay(
  song: SongTags,
  event: Pick<PhonePlay, 'id' | 'at' | 'kind'>,
) {
  await (
    await library()
  )
    .insert(phonePlays)
    .values({ ...event, songKey: phoneSongKey(song) });
  if (event.kind === 'play') for (const refresh of lastPlayListeners) refresh();
}

export async function pendingPhonePlays() {
  return (await library())
    .select()
    .from(phonePlays)
    .where(isNull(phonePlays.sentTo))
    .orderBy(asc(phonePlays.at));
}

export async function confirmPhonePlays(ids: string[], sentTo: PcId) {
  await (
    await library()
  )
    .update(phonePlays)
    .set({ sentTo, sentKey: sql`${phonePlays.songKey}` })
    .where(inList(phonePlays.id, ids));
}

export async function phoneHistory(visible: readonly Song[]) {
  const rows = (await library())
    .select({
      key: phonePlays.songKey,
      sentTo: phonePlays.sentTo,
      sentKey: phonePlays.sentKey,
      at: max(phonePlays.at),
      count: sql<number>`count(*)`,
    })
    .from(phonePlays)
    .where(eq(phonePlays.kind, 'play'))
    .groupBy(phonePlays.songKey, phonePlays.sentTo, phonePlays.sentKey)
    .all();
  const history = new Map<string, { track: Song; at: number; count: number }>();
  if (!rows.length) return history;
  // Incomplete tags can identify a local file but must never match a PC song.
  const byKey = new Map<string, Song>();
  for (const song of visible)
    if (!isSynced(song)) byKey.set(phoneSongKey(song), song);
  const unresolved = rows.filter((row) => !byKey.has(row.key));
  if (unresolved.length) {
    const matches = matchTags(
      visible,
      unresolved.map((row) => JSON.parse(row.key) as SongTags),
    );
    matches.forEach((song, i) => {
      if (song) byKey.set(unresolved[i]!.key, song);
    });
  }
  rows.forEach((row) => {
    const track = byKey.get(row.key);
    if (!track) return;
    const key = songKey(track);
    const previous = history.get(key);
    const included =
      isSynced(track) &&
      row.sentTo !== null &&
      row.sentTo === track.pcId &&
      row.sentKey !== null &&
      !!matchTags([track], [JSON.parse(row.sentKey) as SongTags])[0];
    history.set(key, {
      track,
      at: Math.max(previous?.at ?? 0, row.at ?? 0),
      count: (previous?.count ?? 0) + (included ? 0 : row.count),
    });
  });
  return history;
}

/** Queues an event for the PC and remembers the latest counted play of the local song. */
export async function savePlay(play: StoredPlay) {
  const kept = (await library()).transaction((tx) => {
    tx.insert(plays).values(play).run();
    if (play.kind !== 'play') return;

    const { trackId, at, pcId } = play;
    const song = tx
      .select({ id: songs.id })
      .from(songs)
      .where(and(eq(songs.id, trackId), sql`${songs.pcId} is ${pcId}`))
      .get();
    if (!song) return;

    tx.insert(lastPlayed)
      .values({ trackId, at, pcId })
      .onConflictDoUpdate({
        target:
          pcId === null
            ? lastPlayed.trackId
            : [lastPlayed.pcId, lastPlayed.trackId],
        ...(pcId === null && { targetWhere: isNull(lastPlayed.pcId) }),
        set: { at: sql`max(${lastPlayed.at}, excluded.at)` },
      })
      .run();
    return true;
  });
  if (kept) for (const refresh of lastPlayListeners) refresh();
}

const lastPlayListeners = new Set<() => void>();

export function onLastPlay(refresh: () => void) {
  lastPlayListeners.add(refresh);
  return () => void lastPlayListeners.delete(refresh);
}

/** Albums that still have a played song on the phone, by their most recent play. */
export async function recentAlbumKeys(
  limit: number,
  visible: readonly Song[] = [],
): Promise<string[]> {
  const albumArtist = sql<string>`coalesce(${songs.albumArtist}, ${songs.artist}, '')`;
  const latest = max(lastPlayed.at);
  const rows = (await library())
    .select({ album: songs.album, albumArtist, at: latest })
    .from(lastPlayed)
    .innerJoin(
      songs,
      and(
        eq(songs.id, lastPlayed.trackId),
        sql`${songs.pcId} is ${lastPlayed.pcId}`,
      ),
    )
    .where(ne(songs.album, ''))
    .groupBy(songs.album, albumArtist)
    .orderBy(desc(latest), asc(songs.album), asc(albumArtist))
    .limit(limit)
    .all();
  const albums = new Map<string, number>();
  for (const { album, albumArtist, at } of rows) {
    const key = albumKey({ album, albumArtist, artist: null });
    if (key) albums.set(key, at ?? 0);
  }
  if (visible.length)
    for (const { track, at } of (await phoneHistory(visible)).values()) {
      const key = albumKey(track);
      if (key) albums.set(key, Math.max(at, albums.get(key) ?? 0));
    }
  return [...albums]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key]) => key);
}

/** Oldest first. */
export async function allPlays(): Promise<StoredPlay[]> {
  return (await library()).select().from(plays).orderBy(asc(plays.at));
}

export async function removePlays(ids: readonly string[]) {
  await (await library()).delete(plays).where(inList(plays.id, ids));
}

/** How many songs are on the phone, and the bytes their files take. */
export async function songTotals() {
  const row = (await library()).get<{ count: number; bytes: number }>(sql`
    select coalesce(sum(copies), 0) as count, coalesce(sum(size), 0) as bytes
    from (
      select count(*) as copies, max(size) as size from ${songs}
      group by ${songs.id}, ${songs.hash}, ${songs.format}, ${songs.location}
    )
  `);
  return { count: row?.count ?? 0, bytes: row?.bytes ?? 0 };
}
