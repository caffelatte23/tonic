import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { Paths } from 'expo-file-system';
import { afterAll, expect, test, vi } from 'vitest';

import { hasFile, keepOnly } from '@/library/files';
import {
  allSongs,
  removeSongs,
  saveSong,
  songTotals,
  storedSongs,
} from '@/library/songs';
import { runSync } from '@/sync/run';

import type {
  ContentHash,
  DeviceToken,
  Pairing,
  PcId,
  SyncTrack,
  TrackId,
} from '@tonic/core/sync';

vi.mock('expo-file-system', async () => {
  const { existsSync, mkdtempSync, statSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  class Directory {
    readonly path: string;
    constructor(parent: string, name: string) {
      this.path = join(parent, name);
    }
    get exists() {
      return existsSync(this.path);
    }
    list() {
      return readdirSync(this.path).map((name) => new File(this, name));
    }
  }
  class File {
    readonly path: string;
    constructor(
      directory: Directory,
      readonly name: string,
    ) {
      this.path = join(directory.path, name);
    }
    get exists() {
      return existsSync(this.path);
    }
    get size() {
      return statSync(this.path).size;
    }
    delete() {
      rmSync(this.path);
    }
  }
  return {
    Directory,
    File,
    Paths: { document: mkdtempSync(join(tmpdir(), 'tonic-mobile-removals-')) },
  };
});

afterAll(() =>
  rmSync(String(Paths.document), { recursive: true, force: true }),
);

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

const pcId = '0b7e2c4a-1f3d-4e5f-8a9b-0c1d2e3f4a5b' as PcId;

test('a song reads back as the PC listed it, and a new version replaces the old one', async () => {
  expect(await allSongs()).toEqual([]);
  expect(await songTotals()).toEqual({ count: 0, bytes: 0 });

  await saveSong(song(1, 'a', 100), pcId);
  await saveSong(song(7, 'a', 3_000_000_000), pcId);
  await saveSong({ ...song(1, 'b', 250), album: null }, pcId);
  expect(await allSongs()).toEqual([
    { ...song(1, 'b', 250), album: null },
    song(7, 'a', 3_000_000_000),
  ]);
  expect(await songTotals()).toEqual({ count: 2, bytes: 3_000_000_250 });
  expect(await storedSongs()).toMatchObject([{ pcId }, { pcId }]);
  await removeSongs([1 as TrackId]);
  await removeSongs([1 as TrackId]);
  expect(await storedSongs()).toEqual([
    { ...song(7, 'a', 3_000_000_000), pcId },
  ]);
  expect(await songTotals()).toEqual({ count: 1, bytes: 3_000_000_000 });
});

test('removes 500 songs from SQLite and their files in under ten seconds on the host', async () => {
  const pc: Pairing = {
    pcId,
    host: 'localhost',
    port: 41234,
    token: 'test' as DeviceToken,
    pcName: 'PC',
  };
  const selected = song(7, 'a', 3_000_000_000);
  await saveSong(selected, pcId);
  const directory = join(String(Paths.document), 'songs');
  mkdirSync(directory);
  const name = ({ id, hash, format }: SyncTrack) => `${id}.${hash}.${format}`;
  writeFileSync(join(directory, name(selected)), 'kept');
  const removed = Array.from({ length: 500 }, (_, index) =>
    song(index + 10, 'b', 1),
  );
  for (const track of removed) {
    await saveSong(track, pcId);
    writeFileSync(join(directory, name(track)), 'x');
  }
  expect(await songTotals()).toMatchObject({ count: 501 });
  expect(readdirSync(directory)).toHaveLength(501);
  const unexpectedDownload = () => {
    throw new Error('unexpected download');
  };
  const start = performance.now();
  const result = await runSync(
    {
      findPc: async () => pc,
      syncSnapshot: async () => ({ tracks: [], removed }),
      report: async () => {},
      reportStorage: async () => {},
      newRun: () => crypto.randomUUID(),
      freeBytes: () => 0,
      hasFile,
      downloadPart: unexpectedDownload,
      hashPart: unexpectedDownload,
      finishPart: unexpectedDownload,
      keepOnly,
      storedSongs,
      saveSong,
      removeSongs,
    },
    () => {},
  );
  const elapsed = performance.now() - start;
  expect(result).toMatchObject({ status: 'done', total: 0, failed: 0 });
  expect(await allSongs()).toEqual([selected]);
  expect(readdirSync(directory)).toEqual([name(selected)]);
  expect(elapsed).toBeLessThan(10_000);
  console.info(
    `500 removals in ${elapsed.toFixed(1)} ms (Node SQLite, host filesystem)`,
  );
});
