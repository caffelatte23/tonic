import { asc, count, eq, sql, sum, type Column } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/expo-sqlite';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import { openDatabaseSync } from 'expo-sqlite';

import { playlists, plays, songs } from '@/library/schema';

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

// one parameter, because SQLite limits how many a statement can have
const inList = (column: Column, ids: readonly (number | string)[]) =>
  sql`${column} in (select value from json_each(${JSON.stringify(ids)}))`;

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

/** Updates rows whose audio is already in place, together. */
export async function saveMetadata(changed: readonly SyncTrack[]) {
  if (!changed.length) return;
  (await library()).transaction((tx) => {
    for (const track of changed)
      tx.update(songs).set(track).where(eq(songs.id, track.id)).run();
  });
}

export async function removeSongs(ids: readonly TrackId[]) {
  await (await library()).delete(songs).where(inList(songs.id, ids));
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

/** Keeps a play or skip until a PC has confirmed it. */
export async function savePlay(play: StoredPlay) {
  await (await library()).insert(plays).values(play);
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
