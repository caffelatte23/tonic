import { count, sum } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/expo-sqlite';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import { openDatabaseSync } from 'expo-sqlite';

import { songs } from '@/library/schema';

import migrations from '../../drizzle/migrations';

import type { SyncTrack } from '@tonic/core/sync';

async function openDb() {
  const db = drizzle(openDatabaseSync('library.db'));
  await migrate(db, migrations);
  return db;
}

let opened: ReturnType<typeof openDb> | undefined;
/** The phone's library, opened and migrated on first use. Only this module writes to it. */
const library = () => (opened ??= openDb());

export async function allSongs(): Promise<SyncTrack[]> {
  return (await library()).select().from(songs);
}

/** Adds the song, or replaces the version of it the phone had. Its file must be in place already. */
export async function saveSong(track: SyncTrack) {
  await (
    await library()
  )
    .insert(songs)
    .values(track)
    .onConflictDoUpdate({ target: songs.id, set: track });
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
