import { count, eq, getTableColumns, sql, sum } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/expo-sqlite';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { openDatabaseSync } from 'expo-sqlite';

import { songs } from '@/library/schema';

import migrations from '../../drizzle/migrations';

import type { PcId, SyncTrack, TrackId } from '@tonic/core/sync';

const songSources = sqliteTable('song_sources', {
  id: integer().$type<TrackId>().primaryKey(),
  pcId: text().$type<PcId>().notNull(),
});

export type StoredSong = SyncTrack & { pcId: PcId | null };

async function openDb() {
  const db = drizzle(openDatabaseSync('library.db'));
  await migrate(db, migrations);
  db.run(
    sql`create table if not exists song_sources (id integer primary key, pcId text not null)`,
  );
  return db;
}

let opened: ReturnType<typeof openDb> | undefined;
/** The phone's library, opened and migrated on first use. Only this module writes to it. */
const library = () => (opened ??= openDb());

export async function allSongs(): Promise<SyncTrack[]> {
  return (await library()).select().from(songs);
}

export async function storedSongs(): Promise<StoredSong[]> {
  return (await library())
    .select({ ...getTableColumns(songs), pcId: songSources.pcId })
    .from(songs)
    .leftJoin(songSources, eq(songs.id, songSources.id));
}

/** Adds the song, or replaces the version of it the phone had. Its file must be in place already. */
export async function saveSong(track: SyncTrack, pcId: PcId) {
  (await library()).transaction((tx) => {
    tx.insert(songs)
      .values(track)
      .onConflictDoUpdate({ target: songs.id, set: track })
      .run();
    tx.insert(songSources)
      .values({ id: track.id, pcId })
      .onConflictDoUpdate({ target: songSources.id, set: { pcId } })
      .run();
  });
}

export async function removeSongs(ids: readonly TrackId[]) {
  const selected = sql`(select value from json_each(${JSON.stringify(ids)}))`;
  (await library()).transaction((tx) => {
    tx.delete(songSources)
      .where(sql`${songSources.id} in ${selected}`)
      .run();
    tx.delete(songs)
      .where(sql`${songs.id} in ${selected}`)
      .run();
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
