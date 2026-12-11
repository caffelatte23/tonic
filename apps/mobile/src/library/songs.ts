import { albumKey } from '@tonic/core/tags';
import {
  asc,
  count,
  desc,
  eq,
  max,
  ne,
  sql,
  sum,
  type Column,
} from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/expo-sqlite';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import { openDatabaseSync } from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';

import { deleteFile, keepCovers, keepOnly } from '@/library/files';
import {
  deletedSongs,
  lastPlayed,
  playlists,
  plays,
  songs,
} from '@/library/schema';

import migrations from '../../drizzle/migrations';

import type {
  PcId,
  PlayReport,
  SyncPlaylist,
  SyncTrack,
  TrackId,
} from '@tonic/core/sync';

export type StoredSong = SyncTrack & { pcId: PcId | null };
export type StoredPlay = PlayReport['events'][number] & { pcId: PcId | null };
export type DeletedSong = typeof deletedSongs.$inferSelect;

// one parameter, because SQLite limits how many a statement can have
const inList = (column: Column, ids: readonly (number | string)[]) =>
  sql`${column} in (select value from json_each(${JSON.stringify(ids)}))`;

const downloadDeletionKey = 'deleteDownloadsPending';

export const hasPendingDownloadDeletion = () =>
  Storage.getItemSync(downloadDeletionKey) !== null;

async function openDb() {
  const db = drizzle(openDatabaseSync('library.db'));
  await migrate(db, migrations);
  finishDownloadDeletion(db, { onLaunch: true });
  return db;
}

type LibraryDb = Awaited<ReturnType<typeof openDb>>;
let opened: ReturnType<typeof openDb> | undefined;
/** The phone's library, opened and migrated on first use. Only this module writes to it. */
const library = () =>
  (opened ??= openDb().catch((error: unknown) => {
    opened = undefined;
    throw error;
  }));

export async function allSongs(): Promise<StoredSong[]> {
  return (await library()).select().from(songs);
}

/** Adds the song, or replaces the version of it the phone had. Its file must be in place already. */
export async function saveSong(
  track: SyncTrack,
  pcId: PcId,
  legacyPcId: PcId | null = pcId,
) {
  const row = { ...track, pcId };
  (await library()).transaction((tx) => {
    const previous = tx
      .select({ pcId: songs.pcId })
      .from(songs)
      .where(eq(songs.id, track.id))
      .get();
    if (previous && (previous.pcId ?? legacyPcId) !== pcId)
      tx.delete(lastPlayed).where(eq(lastPlayed.trackId, track.id)).run();
    tx.insert(songs)
      .values(row)
      .onConflictDoUpdate({ target: songs.id, set: row })
      .run();
  });
}

/** Updates rows whose audio is already in place, together. */
export async function saveMetadata(changed: readonly SyncTrack[]) {
  if (!changed.length) return;
  (await library()).transaction((tx) => {
    for (const track of changed)
      tx.update(songs).set(track).where(eq(songs.id, track.id)).run();
  });
}

export async function removeSongs(ids: readonly TrackId[]) {
  removeSongRows(await library(), ids);
}

function removeSongRows(
  db: Pick<LibraryDb, 'transaction'>,
  ids: readonly TrackId[] | 'all',
) {
  db.transaction((tx) => {
    tx.delete(lastPlayed)
      .where(ids === 'all' ? undefined : inList(lastPlayed.trackId, ids))
      .run();
    tx.delete(songs)
      .where(ids === 'all' ? undefined : inList(songs.id, ids))
      .run();
    if (ids === 'all') tx.delete(playlists).run();
  });
}

function finishDownloadDeletion(db: LibraryDb, { onLaunch = false } = {}) {
  if (!hasPendingDownloadDeletion()) return;
  // Commit the rows first so the file sweep can never leave a dangling song row.
  removeSongRows(db, 'all');
  try {
    keepOnly([]);
    keepCovers(new Set());
  } catch (error) {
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
  ids: readonly TrackId[],
  stopPlaying: () => void,
) {
  // Commit the rows first so a crash can only leave files for the next sync to sweep.
  const deleted = (await library()).transaction((tx) => {
    const rows = tx.select().from(songs).where(inList(songs.id, ids)).all();
    for (const { id: trackId, pcId } of rows)
      tx.insert(deletedSongs)
        .values({ trackId, pcId })
        .onConflictDoNothing()
        .run();
    removeSongRows(tx, ids);
    return rows;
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
export async function restoreDeletedSongs() {
  await (await library()).delete(deletedSongs);
}

/** In the order they were made on the PC, which is the order of their ids. */
export async function allPlaylists(): Promise<SyncPlaylist[]> {
  return (await library()).select().from(playlists).orderBy(asc(playlists.id));
}

/** Makes these the phone's playlists; every other one goes. */
export async function savePlaylists(all: readonly SyncPlaylist[]) {
  (await library()).transaction((tx) => {
    const previous = new Map(
      tx
        .select({ id: playlists.id, smart: playlists.smart })
        .from(playlists)
        .all()
        .map(({ id, smart }) => [id, smart]),
    );
    tx.delete(playlists).run();
    for (const playlist of all)
      tx.insert(playlists)
        .values({
          ...playlist,
          smart:
            playlist.smart === undefined
              ? previous.get(playlist.id)
              : playlist.smart,
        })
        .run();
  });
}

/** Queues an event for the PC and remembers the latest counted play of the local song. */
export async function savePlay(play: StoredPlay) {
  const kept = (await library()).transaction((tx) => {
    tx.insert(plays).values(play).run();
    if (play.kind !== 'play') return;

    const { trackId, at, pcId } = play;
    const song = tx
      .select({ pcId: songs.pcId })
      .from(songs)
      .where(eq(songs.id, trackId))
      .get();
    if (!song || song.pcId !== pcId) return;

    tx.insert(lastPlayed)
      .values({ trackId, at })
      .onConflictDoUpdate({
        target: lastPlayed.trackId,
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
export async function recentAlbumKeys(limit: number): Promise<string[]> {
  const albumArtist = sql<string>`coalesce(${songs.albumArtist}, ${songs.artist}, '')`;
  const latest = max(lastPlayed.at);
  const rows = (await library())
    .select({ album: songs.album, albumArtist })
    .from(lastPlayed)
    .innerJoin(songs, eq(songs.id, lastPlayed.trackId))
    .where(ne(songs.album, ''))
    .groupBy(songs.album, albumArtist)
    .orderBy(desc(latest), asc(songs.album), asc(albumArtist))
    .limit(limit)
    .all();
  return rows.flatMap(
    ({ album, albumArtist }) =>
      albumKey({ album, albumArtist, artist: null }) ?? [],
  );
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
  const [row] = await (
    await library()
  )
    .select({ count: count(), bytes: sum(songs.size).mapWith(Number) })
    .from(songs);
  return { count: row?.count ?? 0, bytes: row?.bytes ?? 0 };
}
