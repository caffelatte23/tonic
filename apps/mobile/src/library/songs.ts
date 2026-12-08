import { asc, count, sql, sum } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/expo-sqlite';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import { openDatabaseSync } from 'expo-sqlite';

import { playlists, songs } from '@/library/schema';

import migrations from '../../drizzle/migrations';

import type { PcId, SyncPlaylist, SyncTrack, TrackId } from '@tonic/core/sync';

export type StoredSong = SyncTrack & { pcId: PcId | null };

async function openDb() {
  const db = drizzle(openDatabaseSync('library.db'));
  await migrate(db, migrations);
  return db;
}

let opened: ReturnType<typeof openDb> | undefined;
/** The phone's library, opened and migrated on first use. Only this module writes to it. */
const library = () => (opened ??= openDb());

export async function allSongs(): Promise<StoredSong[]> {
  return (await library()).select().from(songs);
}

/** Adds the song, or replaces the version of it the phone had. Its file must be in place already. */
export async function saveSong(track: SyncTrack, pcId: PcId) {
  const row = { ...track, pcId };
  await (
    await library()
  )
    .insert(songs)
    .values(row)
    .onConflictDoUpdate({ target: songs.id, set: row });
}

export async function removeSongs(ids: readonly TrackId[]) {
  // one parameter, because SQLite limits how many a statement can have
  await (
    await library()
  )
    .delete(songs)
    .where(
      sql`${songs.id} in (select value from json_each(${JSON.stringify(ids)}))`,
    );
}

/** In the order they were made on the PC, which is the order of their ids. */
export async function allPlaylists(): Promise<SyncPlaylist[]> {
  return (await library()).select().from(playlists).orderBy(asc(playlists.id));
}

/** Makes these the phone's playlists; every other one goes. */
export async function savePlaylists(all: readonly SyncPlaylist[]) {
  (await library()).transaction((tx) => {
    tx.delete(playlists).run();
    for (const playlist of all) tx.insert(playlists).values(playlist).run();
  });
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
