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
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { hasFile, keepOnly } from '@/library/files';
import {
  allPlaylists,
  allSongs,
  removeSongs,
  savePlaylists,
  saveSong,
  songTotals,
} from '@/library/songs';
import { runSync, type SyncPorts } from '@/sync/run';

import type {
  ContentHash,
  DeviceToken,
  Pairing,
  PcId,
  PlaylistId,
  SyncPlaylist,
  SyncTrack,
  TrackId,
  TrackList,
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
const pc: Pairing = {
  pcId,
  host: 'localhost',
  port: 41234,
  token: 'test' as DeviceToken,
  pcName: 'PC',
};

/** One run on the real DB and files against a PC that answers with `list`. */
function syncWith(list: TrackList, change: Partial<SyncPorts> = {}) {
  const unexpectedDownload = () => {
    throw new Error('unexpected download');
  };
  return runSync(
    {
      findPc: async () => pc,
      syncSnapshot: async () => list,
      report: async () => {},
      reportStorage: async () => {},
      newRun: () => crypto.randomUUID(),
      freeBytes: () => 0,
      hasFile,
      downloadPart: unexpectedDownload,
      hashPart: unexpectedDownload,
      finishPart: unexpectedDownload,
      keepOnly,
      allSongs,
      saveSong,
      removeSongs,
      savePlaylists,
      ...change,
    },
    () => {},
  );
}

test('a song reads back as the PC listed it, and a new version replaces the old one', async () => {
  expect(await allSongs()).toEqual([]);
  expect(await songTotals()).toEqual({ count: 0, bytes: 0 });

  await saveSong(song(1, 'a', 100), pcId);
  await saveSong(song(7, 'a', 3_000_000_000), pcId);
  await saveSong({ ...song(1, 'b', 250), album: null }, pcId);
  expect(await allSongs()).toEqual([
    { ...song(1, 'b', 250), album: null, pcId },
    { ...song(7, 'a', 3_000_000_000), pcId },
  ]);
  expect(await songTotals()).toEqual({ count: 2, bytes: 3_000_000_250 });
  await removeSongs([1 as TrackId]);
  await removeSongs([1 as TrackId]);
  expect(await allSongs()).toEqual([{ ...song(7, 'a', 3_000_000_000), pcId }]);
  expect(await songTotals()).toEqual({ count: 1, bytes: 3_000_000_000 });
});

test('removes 500 songs from SQLite and their files in under ten seconds on the host', async () => {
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
  const start = performance.now();
  const result = await syncWith({ tracks: [], removed });
  const elapsed = performance.now() - start;
  expect(result).toMatchObject({ status: 'done', total: 0, failed: 0 });
  expect(await allSongs()).toEqual([{ ...selected, pcId }]);
  expect(readdirSync(directory)).toEqual([name(selected)]);
  expect(elapsed).toBeLessThan(10_000);
  console.info(
    `500 removals in ${elapsed.toFixed(1)} ms (Node SQLite, host filesystem)`,
  );
});

describe('playlists', () => {
  const playlist = (
    id: number,
    name: string,
    ...trackIds: number[]
  ): SyncPlaylist => ({
    id: id as PlaylistId,
    name,
    trackIds: trackIds as TrackId[],
  });
  // song 99 is not on the phone
  const before = [
    playlist(2, '朝', 3, 1, 99, 2),
    playlist(5, 'Drive', 1, 2),
    playlist(11, 'Empty'),
  ];
  const held = [1, 2, 3].map((id) => song(id, 'a', 100));

  beforeEach(async () => {
    await removeSongs((await allSongs()).map(({ id }) => id));
    for (const track of held) await saveSong(track, pcId);
    await savePlaylists(before);
  });

  test('a rename, a new order and a delete on the PC are the same on the phone, and every song stays', async () => {
    const after = [playlist(2, '夜', 2, 3, 99), playlist(11, 'Empty', 1)];
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(
        await syncWith({ tracks: [], removed: [], playlists: after }),
      ).toMatchObject({ status: 'done' });
      expect(await allPlaylists()).toEqual(after);
      expect(await allSongs()).toEqual(
        held.map((track) => ({ ...track, pcId })),
      );
    }
    await syncWith({ tracks: [], removed: [], playlists: [] });
    expect(await allPlaylists()).toEqual([]);
    expect(await allSongs()).toHaveLength(held.length);
  });

  test('a PC that says nothing about them changes none', async () => {
    await syncWith({ tracks: [], removed: [] });
    expect(await allPlaylists()).toEqual(before);
  });

  test('a run without room, or one that loses the PC, still brings them', async () => {
    const tracks = [song(99, 'a', 100)];
    const noRoom = [playlist(2, '夜', 1)];
    expect(await syncWith({ tracks, playlists: noRoom })).toMatchObject({
      status: 'no-room',
    });
    expect(await allPlaylists()).toEqual(noRoom);

    vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    const stopped = [playlist(5, 'Drive', 2, 1)];
    let online = true;
    const result = await syncWith(
      { tracks, playlists: stopped },
      {
        freeBytes: () => 1000,
        findPc: async () => (online ? pc : null),
        downloadPart: async () => {
          online = false;
          throw new TypeError('Network request failed');
        },
      },
    );
    expect(result).toMatchObject({ status: 'stopped', done: 0 });
    expect(await allPlaylists()).toEqual(stopped);
  });

  test('a save that fails halfway keeps the ones that were there', async () => {
    const twice = playlist(7, 'Twice', 1);
    await expect(savePlaylists([twice, twice])).rejects.toBeInstanceOf(Error);
    expect(await allPlaylists()).toEqual(before);
  });
});
