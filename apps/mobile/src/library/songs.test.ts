import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { expect, test, vi } from 'vitest';

import { allSongs, saveSong, songTotals } from '@/library/songs';

import type { ContentHash, SyncTrack, TrackId } from '@tonic/core/sync';

// expo-sqlite's part that Drizzle calls, on Node's SQLite
vi.mock('expo-sqlite', () => ({
  openDatabaseSync() {
    const db = new DatabaseSync(':memory:');
    const run = (sql: string, params: SQLInputValue[], arrays: boolean) => {
      const statement = db.prepare(sql);
      statement.setReturnArrays(arrays);
      const rows = statement.all(...params);
      return { getAllSync: () => rows, getFirstSync: () => rows[0] };
    };
    return {
      prepareSync: (sql: string) => ({
        executeSync: (params: SQLInputValue[]) => run(sql, params, false),
        executeForRawResultSync: (params: SQLInputValue[]) =>
          run(sql, params, true),
      }),
    };
  },
}));
// Metro bundles the migrations as text; here they are read from disk
vi.mock('../../drizzle/migrations', () => {
  const folder = join(import.meta.dirname, '../../drizzle');
  const journal = JSON.parse(
    readFileSync(join(folder, 'meta/_journal.json'), 'utf8'),
  ) as { entries: { idx: number; tag: string }[] };
  const migrations = Object.fromEntries(
    journal.entries.map(({ idx, tag }) => [
      `m${String(idx).padStart(4, '0')}`,
      readFileSync(join(folder, `${tag}.sql`), 'utf8'),
    ]),
  );
  return { default: { journal, migrations } };
});

const song = (id: number, version: string, size: number): SyncTrack => ({
  id: id as TrackId,
  hash: version.repeat(64) as ContentHash,
  size,
  format: 'flac',
  title: `Song ${id} ${version}`,
  artist: 'Aoi Hoshino',
  albumArtist: null,
  album: 'Album 1',
  trackNo: 4,
  discNo: null,
  year: 2020,
  genre: null,
  durationMs: 180_000,
});

test('a song reads back as the PC listed it, and a new version replaces the old one', async () => {
  expect(await allSongs()).toEqual([]);
  expect(await songTotals()).toEqual({ count: 0, bytes: 0 });

  await saveSong(song(1, 'a', 100));
  await saveSong(song(7, 'a', 3_000_000_000));
  await saveSong({ ...song(1, 'b', 250), album: null });
  expect(await allSongs()).toEqual([
    { ...song(1, 'b', 250), album: null },
    song(7, 'a', 3_000_000_000),
  ]);
  expect(await songTotals()).toEqual({ count: 2, bytes: 3_000_000_250 });
});
