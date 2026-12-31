import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { phoneSongKey, isCoverId, mergePlaylistEdit } from '@tonic/core/sync';
import { drizzle } from 'drizzle-orm/expo-sqlite';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import { Paths } from 'expo-file-system';
import { openDatabaseSync } from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { albumSongs, finder, recentAlbums, viewLines } from '@/library/browse';
import {
  coverIds,
  hasFile,
  keepCovers,
  keepOnly,
  playbackFile,
  reclaimableBytes,
  saveCover,
  songFileName,
} from '@/library/files';
import { moveDownloads, MoveNoRoom } from '@/library/move-downloads';
import {
  allDrafts,
  beginEdit,
  finishEdit,
  pendingEdit,
  createDraft,
  editDraft,
  editPlaylist,
  takePlaylistEdits,
  removePlaylistEdit,
  allDeletedSongs,
  allPlaylists,
  allPlays,
  allSongs,
  deleteDownloads,
  deleteSongs,
  pendingPhonePlays,
  confirmPhonePlays,
  phoneHistory,
  savePhonePlay,
  recentAlbumKeys,
  migrateLibrary,
  readLibrary,
  removePlays,
  restoreDeletedSongs,
  savePlay,
  savePlaylists,
  saveMetadata,
  saveSong,
  songTotals,
  setStorageSelection,
  storageSelection,
  type StoredPlay,
} from '@/library/songs';
import {
  requireStorage,
  sdMissingMessage,
  type StorageLocation,
} from '@/library/storage-volume';
import { forgetPairing, loadPairing } from '@/sync/pc';
import {
  previewSync,
  runSync,
  withoutDeleted,
  type SyncPorts,
} from '@/sync/run';
import {
  readThemePreference,
  saveThemePreference,
  themeKey,
} from '@/theme/preference';

import migrations from '../../drizzle/migrations';
import { entry, playlistEntries, playlistSongs } from './draft-entry';

import type { PhoneSong } from './phone-music';
import type { PlaylistSong } from './schema';
import type {
  ContentHash,
  CoverId,
  DeviceToken,
  EditReceipt,
  Pairing,
  PcId,
  PlaylistId,
  PlayReport,
  SyncPlaylist,
  SyncTrack,
  TrackId,
  TrackList,
} from '@tonic/core/sync';

const secure = vi.hoisted(() => ({
  value: '',
  read: (): string | null => secure.value,
}));
const faults = vi.hoisted(() => ({
  beforeFileDelete: undefined as (() => void) | undefined,
  afterFileDelete: undefined as ((path: string) => void) | undefined,
  beforeStorageRemove: undefined as (() => void) | undefined,
  afterCopy: undefined as (() => void) | undefined,
  afterDigest: undefined as (() => void) | undefined,
  afterPublish: undefined as ((target: string) => void) | undefined,
}));
const card = vi.hoisted(() => ({
  mounted: false,
  id: 'test',
  uri: '',
  freeBytes: 1024,
}));
vi.mock('expo', () => ({
  requireOptionalNativeModule: () => ({
    sdVolume: () => (card.mounted ? { ...card, totalBytes: 1024 } : null),
    publish: async (part: string, target: string) => {
      if (part !== target) renameSync(part, target);
      faults.afterPublish?.(target);
    },
  }),
}));
vi.mock('expo-sqlite/kv-store', () => {
  const entries = new Map<string, string>();
  return {
    default: {
      getItemSync: (key: string) => entries.get(key) ?? null,
      setItemSync: (key: string, value: string) => entries.set(key, value),
      removeItemSync: (key: string) => {
        faults.beforeStorageRemove?.();
        entries.delete(key);
      },
    },
  };
});
vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => secure.read(),
  setItemAsync: async (_: string, value: string) => {
    secure.value = value;
  },
}));
vi.mock('expo-crypto', () => ({}));
vi.mock('react-native', () => ({ Platform: { OS: 'android', Version: 36 } }));

vi.mock('expo-file-system', async () => {
  const { mkdtempSync, renameSync, statSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  class Directory {
    readonly path: string;
    constructor(parent: string | Directory, name?: string) {
      const path = typeof parent === 'string' ? parent : parent.path;
      this.path = name ? join(path, name) : path;
    }
    get exists() {
      return existsSync(this.path);
    }
    create() {
      mkdirSync(this.path, { recursive: true });
    }
    createDirectory(name: string) {
      const directory = new Directory(this, name);
      directory.create();
      return directory;
    }
    createFile(name: string) {
      const file = new File(this, name);
      writeFileSync(file.path, '');
      return file;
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
    get uri() {
      return this.path;
    }
    get size() {
      return this.exists ? statSync(this.path).size : 0;
    }
    delete() {
      faults.beforeFileDelete?.();
      rmSync(this.path);
      faults.afterFileDelete?.(this.path);
    }
    async write(bytes: Uint8Array) {
      writeFileSync(this.path, bytes);
    }
    async move(destination: File) {
      renameSync(this.path, destination.path);
    }
    async copy(destination: File) {
      copyFileSync(this.path, destination.path);
      faults.afterCopy?.();
    }
    async digest() {
      const hash = createHash('sha256')
        .update(readFileSync(this.path))
        .digest('hex');
      faults.afterDigest?.();
      return hash;
    }
  }
  return {
    Directory,
    File,
    Paths: {
      document: mkdtempSync(join(tmpdir(), 'tonic-mobile-removals-')),
      availableDiskSpace: 1024,
      totalDiskSpace: 1024,
    },
  };
});

const databases = new Map<string, DatabaseSync>();

function testDatabase(name: string) {
  const opened = databases.get(name);
  if (opened) return opened;
  const db = new DatabaseSync(':memory:');
  databases.set(name, db);
  return db;
}

afterAll(() => {
  for (const db of databases.values()) db.close();
  rmSync(String(Paths.document), { recursive: true, force: true });
});

// expo-sqlite's part that Drizzle calls, on Node's SQLite
vi.mock('expo-sqlite', () => ({
  openDatabaseSync(name: string) {
    const db = testDatabase(name);
    const run = (sql: string, params: SQLInputValue[], arrays: boolean) => {
      const statement = db.prepare(sql);
      statement.setReturnArrays(arrays);
      // like expo-sqlite: execute steps once, and reading only the first row leaves the statement open
      const rows = statement.iterate(...params);
      const first = rows.next();
      return {
        getAllSync: () => (first.done ? [] : [first.value, ...rows]),
        getFirstSync: () => first.value,
      };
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
  ) as {
    entries: {
      idx: number;
      tag: string;
      when: number;
      breakpoints: boolean;
    }[];
  };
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
      reclaimableBytes,
      hasFile,
      downloadPart: unexpectedDownload,
      hashPart: unexpectedDownload,
      finishPart: unexpectedDownload,
      keepOnly,
      coverIds,
      downloadCover: unexpectedDownload,
      keepCovers,
      allSongs,
      saveSong,
      saveMetadata,
      savePlaylists,
      allPlays,
      sendPlays: async () => {},
      removePlays,
      ...change,
    },
    () => {},
  );
}

const stored = (track: SyncTrack) => ({
  cover: null,
  sampleRate: null,
  bitDepth: null,
  playCount: null,
  albumTrackCount: null,
  ...track,
  pcId,
  location: 'internal' as const,
});

describe('download storage', () => {
  const sd: StorageLocation = 'sd:test';
  const internal = { location: 'internal', source: null } as const;
  const tmp = 'sd-fixture';
  const audio = Buffer.from('audio test bytes');
  const digest = (data: Uint8Array) =>
    createHash('sha256').update(data).digest('hex');
  const cover = Buffer.from('cover test bytes');
  const coverId = digest(Buffer.from('original embedded picture')) as CoverId;
  const track = {
    ...song(590, 'a', audio.byteLength),
    hash: digest(audio) as ContentHash,
    cover: { id: coverId, color: '#123456' },
  };
  const otherPc = '0b7e2c4a-1f3d-4e5f-8a9b-0c1d2e3f4a5c' as PcId;
  const crash = () => {
    throw new Error('interrupted');
  };
  const noop = () => {};
  const audioPath = (root: string) => join(root, 'songs', songFileName(track));
  const coverPath = (root: string) => join(root, 'covers', `${coverId}.jpg`);
  const internalRoot = String(Paths.document);

  async function withCard(testMove: () => Promise<void>) {
    card.uri = join(internalRoot, tmp);
    card.mounted = true;
    card.id = 'test';
    card.freeBytes = 1024;
    await setStorageSelection(internal);
    await deleteDownloads(noop);
    mkdirSync(join(internalRoot, 'songs'), { recursive: true });
    writeFileSync(audioPath(internalRoot), audio);
    await saveCover(coverId, cover, cover.byteLength);
    await saveSong(track, pcId);
    await saveSong(track, otherPc);
    try {
      await testMove();
    } finally {
      faults.afterCopy = undefined;
      faults.afterDigest = undefined;
      faults.afterPublish = undefined;
      faults.beforeFileDelete = undefined;
      faults.afterFileDelete = undefined;
      testDatabase('library.db').exec('drop trigger if exists interrupt_move');
      card.mounted = true;
      card.id = 'test';
      await deleteDownloads(noop);
      await setStorageSelection(internal);
      rmSync(card.uri, { recursive: true, force: true });
      card.mounted = false;
    }
  }

  test.each([
    'copy',
    'verify',
    'publish',
    'row',
    'before deletion',
    'after deletion',
  ])('keeps each row playable and finishes after interruption at %s', (point) =>
    withCard(async () => {
      if (point === 'copy') faults.afterCopy = crash;
      if (point === 'verify') faults.afterDigest = crash;
      if (point === 'publish')
        faults.afterPublish = (target) => {
          if (target === audioPath(card.uri)) crash();
        };
      if (point === 'row')
        testDatabase('library.db').exec(
          "create trigger interrupt_move before update of location on songs begin select raise(abort, 'interrupted'); end",
        );
      if (point === 'before deletion') faults.beforeFileDelete = crash;
      if (point === 'after deletion') faults.afterFileDelete = crash;
      await expect(moveDownloads(internal, sd, noop, noop)).rejects.toThrow(
        'interrupted',
      );
      faults.afterCopy = undefined;
      faults.afterDigest = undefined;
      faults.afterPublish = undefined;
      faults.beforeFileDelete = undefined;
      faults.afterFileDelete = undefined;
      testDatabase('library.db').exec('drop trigger if exists interrupt_move');

      vi.resetModules();
      const restarted = await import('@/library/songs');
      const paths = await import('@/library/files');
      const moves = await import('@/library/move-downloads');
      const selection = await restarted.storageSelection();
      expect(selection).toEqual({ location: sd, source: 'internal' });
      for (const row of await restarted.allSongs()) {
        const root = row.location === sd ? card.uri : internalRoot;
        expect(paths.songFile(row)?.uri).toBe(audioPath(root));
        expect(readFileSync(audioPath(root))).toEqual(audio);
        expect(readFileSync(coverPath(root))).toEqual(cover);
      }
      await moves.moveDownloads(selection, sd, noop, noop);
      expect((await restarted.allSongs()).map((row) => row.location)).toEqual([
        sd,
        sd,
      ]);
      expect(readFileSync(audioPath(card.uri))).toEqual(audio);
      expect(readFileSync(coverPath(card.uri))).toEqual(cover);
      expect(existsSync(audioPath(internalRoot))).toBe(false);
      expect(existsSync(coverPath(internalRoot))).toBe(false);
      expect(await restarted.storageSelection()).toEqual({
        location: sd,
        source: null,
      });
    }),
  );

  test('includes shared art in preflight without counting a shared audio file twice', () =>
    withCard(async () => {
      card.freeBytes = audio.byteLength + cover.byteLength - 1;
      await expect(
        moveDownloads(internal, sd, noop, noop),
      ).rejects.toBeInstanceOf(MoveNoRoom);
      expect(await storageSelection()).toEqual(internal);
      expect(existsSync(card.uri)).toBe(false);
      card.freeBytes++;
      await moveDownloads(internal, sd, noop, noop);
      const counts: number[] = [];
      await moveDownloads(
        await storageSelection(),
        'internal',
        (done) => counts.push(done),
        noop,
      );
      expect(counts).toEqual([0, 2]);
      expect(readFileSync(audioPath(internalRoot))).toEqual(audio);
      expect(readFileSync(coverPath(internalRoot))).toEqual(cover);
      expect(existsSync(audioPath(card.uri))).toBe(false);
    }));

  test.each(['missing', 'truncated'])(
    'finishes moving healthy songs when a source file is %s',
    (damage) =>
      withCard(async () => {
        const healthy = { ...track, id: song(591, 'a', audio.byteLength).id };
        writeFileSync(
          join(internalRoot, 'songs', songFileName(healthy)),
          audio,
        );
        await saveSong(healthy, pcId);
        const original = audioPath(internalRoot);
        const truncated = audio.subarray(0, 1);
        if (damage === 'missing') rmSync(original);
        else writeFileSync(original, truncated);
        card.freeBytes = audio.byteLength + cover.byteLength;
        const counts: number[] = [];

        await moveDownloads(internal, sd, (done) => counts.push(done), noop);

        expect(counts.at(-1)).toBe(3);
        const rows = await allSongs();
        const skipped = rows.filter((row) => row.id === track.id);
        expect(skipped.map((row) => row.location)).toEqual([
          'internal',
          'internal',
        ]);
        expect(skipped.every((row) => !hasFile(row))).toBe(true);
        expect(rows.find((row) => row.id === healthy.id)?.location).toBe(sd);
        expect(
          readFileSync(join(card.uri, 'songs', songFileName(healthy))),
        ).toEqual(audio);
        expect(readFileSync(coverPath(card.uri))).toEqual(cover);
        expect(readFileSync(coverPath(internalRoot))).toEqual(cover);
        expect(existsSync(audioPath(card.uri))).toBe(false);
        expect(
          existsSync(original) ? readFileSync(original) : undefined,
        ).toEqual(damage === 'truncated' ? truncated : undefined);
        expect(await storageSelection()).toEqual({
          location: sd,
          source: null,
        });
      }),
  );

  test('recovers a verified destination copy when the source disappears before resume', () =>
    withCard(async () => {
      testDatabase('library.db').exec(
        "create trigger interrupt_move before update of location on songs begin select raise(abort, 'interrupted'); end",
      );
      await expect(moveDownloads(internal, sd, noop, noop)).rejects.toThrow(
        'interrupted',
      );
      testDatabase('library.db').exec('drop trigger interrupt_move');
      rmSync(audioPath(internalRoot));

      await moveDownloads(await storageSelection(), sd, noop, noop);

      expect((await allSongs()).map((row) => row.location)).toEqual([sd, sd]);
      expect(readFileSync(audioPath(card.uri))).toEqual(audio);
      expect(await storageSelection()).toEqual({ location: sd, source: null });
    }));

  test('sweeps both volumes and keeps deletion pending while the selected SD is out', () =>
    withCard(async () => {
      await moveDownloads(internal, sd, noop, noop);
      const staleSong = join(internalRoot, 'songs', 'old.part');
      const staleSdSong = join(card.uri, 'songs', 'old.part');
      const staleCover = join(internalRoot, 'covers', `${coverId}.jpg.part`);
      const staleSdCover = join(card.uri, 'covers', `${coverId}.jpg.part`);
      for (const path of [staleSong, staleSdSong, staleCover, staleSdCover])
        writeFileSync(path, 'x');
      keepOnly(await allSongs());
      keepCovers(new Set([coverId]));
      for (const path of [staleSong, staleSdSong, staleCover, staleSdCover])
        expect(existsSync(path)).toBe(false);
      expect(existsSync(audioPath(card.uri))).toBe(true);
      expect(existsSync(coverPath(card.uri))).toBe(true);

      card.mounted = false;
      const selection = await storageSelection();
      const saved = await allSongs();
      expect(saved).toHaveLength(2);
      expect(playbackFile(saved[0]!)).toBeNull();
      expect(() => requireStorage(selection)).toThrow(sdMissingMessage);
      card.id = 'different';
      card.mounted = true;
      expect(() => requireStorage(selection)).toThrow(sdMissingMessage);
      card.id = 'test';
      expect(playbackFile(saved[0]!)?.uri).toBe(audioPath(card.uri));
      expect(() => requireStorage(selection)).not.toThrow();
      card.mounted = false;
      writeFileSync(staleSong, 'x');
      writeFileSync(staleCover, 'x');
      await deleteDownloads(noop);
      expect(await allSongs()).toEqual([]);
      expect(existsSync(staleSong)).toBe(false);
      expect(existsSync(staleCover)).toBe(false);
      expect(existsSync(audioPath(card.uri))).toBe(true);
      card.mounted = true;
      vi.resetModules();
      const restarted = await import('@/library/songs');
      expect(await restarted.allSongs()).toEqual([]);
      expect(existsSync(audioPath(card.uri))).toBe(false);
      expect(existsSync(coverPath(card.uri))).toBe(false);
    }));

  test('sync does not connect with the SD missing or commit a download when the SD drops out', () =>
    withCard(async () => {
      await moveDownloads(internal, sd, noop, noop);
      const selection = await storageSelection();
      const checkStorage = () => requireStorage(selection);
      const next = song(591, 'a', 1);
      const findPc = vi.fn<SyncPorts['findPc']>(async () => pc);
      const saveSong = vi.fn<SyncPorts['saveSong']>(async () => {});
      card.mounted = false;
      await expect(
        syncWith({ tracks: [next] }, { checkStorage, findPc }),
      ).rejects.toThrow(sdMissingMessage);
      expect(findPc).not.toHaveBeenCalled();
      card.mounted = true;
      await expect(
        syncWith(
          { tracks: [next] },
          {
            checkStorage,
            freeBytes: () => 1024,
            downloadPart: async () => {},
            hashPart: async () => next.hash,
            finishPart: async () => {
              card.mounted = false;
            },
            saveSong,
          },
        ),
      ).rejects.toThrow(sdMissingMessage);
      expect(saveSong).not.toHaveBeenCalled();
      expect(await allSongs()).toHaveLength(2);
    }));
});

async function removeSongs(ids: Parameters<typeof deleteSongs>[0]) {
  await deleteSongs(ids, () => {});
  await restoreDeletedSongs();
}

test.each(['none', 'stop', 'rows', 'song file', 'cover file', 'journal'])(
  'deleting downloads preserves the outbox and pairing after interruption at %s',
  async (interrupt) => {
    const track = song(841, 'a', 1);
    const tracks = [track, song(842, 'b', 1)];
    const play = {
      id: 'before-delete',
      trackId: track.id,
      kind: 'play',
      at: 1,
      pcId,
    } satisfies StoredPlay;
    const songDir = join(String(Paths.document), 'songs');
    const coverDir = join(String(Paths.document), 'covers');
    const db = testDatabase('library.db');
    const crash = () => {
      throw new Error('interrupted');
    };
    try {
      secure.value = JSON.stringify(pc);
      saveThemePreference(Storage, 'mono');
      mkdirSync(songDir, { recursive: true });
      for (const each of tracks) {
        writeFileSync(
          join(songDir, `${each.id}.${each.hash}.${each.format}`),
          'x',
        );
        await saveSong(each, pcId);
      }
      writeFileSync(join(songDir, 'old.part'), 'x');
      await saveCover(fixtureCover('e'), Uint8Array.of(1), 1);
      writeFileSync(join(coverDir, `${fixtureCover('f')}.part`), 'x');
      await savePlaylists(
        [
          {
            id: 1 as PlaylistId,
            name: 'Saved',
            trackIds: tracks.map(({ id }) => id),
          },
        ],
        pcId,
      );
      await savePlay(play);

      if (interrupt === 'rows')
        db.exec(`
        CREATE TRIGGER interrupt_delete BEFORE DELETE ON songs
        BEGIN SELECT RAISE(ABORT, 'interrupted'); END;
      `);
      if (interrupt === 'song file' || interrupt === 'cover file') {
        const dir = interrupt === 'song file' ? songDir : coverDir;
        faults.afterFileDelete = (path) => {
          if (path.startsWith(dir)) crash();
        };
      }
      if (interrupt === 'journal') faults.beforeStorageRemove = crash;
      const result = await deleteDownloads(
        interrupt === 'stop' ? crash : () => {},
      ).then(
        () => 'complete',
        (error: Error) => error.message,
      );
      expect(result).toBe(interrupt === 'none' ? 'complete' : 'interrupted');

      for (const row of await allSongs()) expect(hasFile(row)).toBe(true);
      expect(await allPlays()).toEqual([play]);
      db.exec('DROP TRIGGER IF EXISTS interrupt_delete');
      faults.afterFileDelete = undefined;
      faults.beforeStorageRemove = undefined;

      vi.resetModules();
      const restarted = await import('@/library/songs');
      expect(await restarted.allSongs()).toEqual([]);
      expect(await restarted.allPlaylists()).toEqual([]);
      expect(await restarted.recentAlbumKeys(1)).toEqual([]);
      expect(readdirSync(songDir)).toEqual([]);
      expect(readdirSync(coverDir)).toEqual([]);
      expect(await restarted.allPlays()).toEqual([play]);
      expect(await loadPairing()).toEqual(pc);
      expect(readThemePreference(Storage)).toBe('mono');

      const plan = await previewSync(pc, {
        allSongs: restarted.allSongs,
        hasFile,
        syncSnapshot: async () => ({ tracks }),
      });
      expect(plan.add).toEqual(tracks);
      expect(plan.transfer).toEqual(tracks);
      writeFileSync(
        join(songDir, `${track.id}.${track.hash}.${track.format}`),
        'x',
      );
      await restarted.saveSong(track, pcId);
      vi.resetModules();
      expect(await (await import('@/library/songs')).allSongs()).toEqual([
        stored(track),
      ]);
    } finally {
      db.exec('DROP TRIGGER IF EXISTS interrupt_delete');
      faults.afterFileDelete = undefined;
      faults.beforeStorageRemove = undefined;
      await deleteDownloads(() => {});
      await removePlays([play.id]);
      await forgetPairing();
      Storage.removeItemSync(themeKey);
    }
  },
);

test('a failed file sweep on launch preserves plays and retries on the next launch', async () => {
  const track = song(851, 'a', 1);
  const songDir = join(String(Paths.document), 'songs');
  const fileName = `${track.id}.${track.hash}.${track.format}`;
  const play = {
    id: 'during-pending-delete',
    trackId: track.id,
    kind: 'play',
    at: 2,
    pcId,
  } satisfies StoredPlay;
  try {
    mkdirSync(songDir, { recursive: true });
    writeFileSync(join(songDir, fileName), 'x');
    await saveSong(track, pcId);
    faults.beforeFileDelete = () => {
      throw new Error('storage error');
    };
    await expect(deleteDownloads(() => {})).rejects.toThrow('storage error');

    vi.resetModules();
    const restarted = await import('@/library/songs');
    await expect(restarted.savePlay(play)).resolves.toBeUndefined();
    expect(await restarted.allPlays()).toEqual([play]);
    expect(await restarted.allSongs()).toEqual([]);
    expect(restarted.hasPendingDownloadDeletion()).toBe(true);
    expect(readdirSync(songDir)).toEqual([fileName]);

    faults.beforeFileDelete = undefined;
    vi.resetModules();
    const recovered = await import('@/library/songs');
    expect(await recovered.allPlays()).toEqual([play]);
    expect(recovered.hasPendingDownloadDeletion()).toBe(false);
    expect(readdirSync(songDir)).toEqual([]);
  } finally {
    faults.beforeFileDelete = undefined;
    await deleteDownloads(() => {});
    await removePlays([play.id]);
  }
});

test('unpairing keeps downloaded songs, covers, playlists and both play records', async () => {
  const cover = { id: fixtureCover('e'), color: '#123456' };
  const track = { ...song(6010, 'e', 1), cover };
  const playlist = { id: 5 as PlaylistId, name: 'Saved', trackIds: [track.id] };
  const play = {
    id: 'before-unpair',
    trackId: track.id,
    kind: 'play',
    at: 100,
    pcId,
  } satisfies StoredPlay;
  const directory = join(String(Paths.document), 'songs');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `${track.id}.${track.hash}.${track.format}`);
  writeFileSync(path, 'x');
  try {
    secure.value = JSON.stringify(pc);
    await saveSong(track, pcId);
    await saveCover(cover.id, Uint8Array.of(255, 216), 2);
    await savePlaylists([playlist], pcId);
    await savePlay(play);

    await forgetPairing();

    expect(await loadPairing()).toBeNull();
    expect(await allSongs()).toContainEqual(stored(track));
    expect(hasFile(track)).toBe(true);
    expect(coverIds().has(cover.id)).toBe(true);
    expect(await allPlaylists()).toMatchObject([playlist]);
    expect(await allPlays()).toContainEqual(play);
    await removePlays([play.id]);
    expect(await recentAlbumKeys(1)).toEqual(['Aoi Hoshino\0Album 1']);
  } finally {
    await removePlays([play.id]);
    await removeSongs([stored(track)]);
    await savePlaylists([], pcId);
    keepCovers(new Set());
    rmdirSync(directory);
  }
});

test('recent albums use the latest play across their songs and reflect deletion on the phone', async () => {
  const tracks = [
    {
      ...song(6001, 'a', 1),
      album: 'Recent A',
      artist: 'Solo A',
      albumArtist: 'Group',
    },
    {
      ...song(6002, 'a', 1),
      album: 'Recent A',
      artist: 'Solo B',
      albumArtist: 'Group',
    },
    { ...song(6003, 'a', 1), album: 'Recent A', artist: 'Solo C' },
    { ...song(6004, 'a', 1), album: 'Recent B', artist: 'Solo A' },
    { ...song(6005, 'a', 1), album: null },
  ];
  const ids = tracks.map(stored);
  const events = tracks.map(({ id: trackId }, index): StoredPlay => ({
    id: `recent-${trackId}`,
    trackId,
    kind: 'play',
    at: [100, 500, 200, 300, 600][index]!,
    pcId,
  }));
  try {
    for (const track of tracks) await saveSong(track, pcId);
    for (const event of events) await savePlay(event);
    expect(await recentAlbumKeys(2)).toEqual([
      'Group\0Recent A',
      'Solo A\0Recent B',
    ]);
    expect(await recentAlbumKeys(3)).toEqual([
      'Group\0Recent A',
      'Solo A\0Recent B',
      'Solo C\0Recent A',
    ]);
    // The latest played song leaves the phone. Its album survives, using the earlier play.
    await removeSongs(ids.slice(1, 2));
    expect(await recentAlbumKeys(3)).toEqual([
      'Solo A\0Recent B',
      'Solo C\0Recent A',
      'Group\0Recent A',
    ]);
    await removeSongs(ids.slice(0, 1));
    expect(await recentAlbumKeys(3)).toEqual([
      'Solo A\0Recent B',
      'Solo C\0Recent A',
    ]);
  } finally {
    await removeSongs(ids);
    await removePlays(events.map(({ id }) => id));
  }
});

test.runIf(process.env.TONIC_MEASURE_HOME === '1')(
  'compares the recent albums query with the library list for 5,064 songs',
  async ({ onTestFinished }) => {
    const tracks = Array.from({ length: 5064 }, (_, index) => ({
      ...song(10_000 + index, 'a', 1),
      album: `Album ${Math.floor(index / 12)}`,
      trackNo: (index % 12) + 1,
    }));
    onTestFinished(async () => {
      await removeSongs(tracks.map(stored));
      await savePlaylists([], pcId);
    });
    await savePlaylists(
      [
        {
          id: 1 as PlaylistId,
          name: 'Playlist 1',
          trackIds: tracks.slice(0, 40).map(({ id }) => id),
        },
        {
          id: 2 as PlaylistId,
          name: 'Playlist 2',
          trackIds: tracks.slice(-40).map(({ id }) => id),
        },
      ],
      pcId,
    );
    const db = testDatabase('library.db');
    for (const track of tracks) await saveSong(track, pcId);
    const insert = db.prepare(
      'insert into last_played (trackId, at, pcId) values (?, ?, ?)',
    );
    db.exec('begin');
    for (const { id } of tracks) insert.run(id, id, pcId);
    db.exec('commit');

    async function readLibrary() {
      const [songs, playlists] = await Promise.all([
        allSongs(),
        allPlaylists(),
      ]);
      return finder(songs, playlists);
    }
    const libraryList = async () => viewLines(await readLibrary(), 'albums');
    async function homeList() {
      const [find, keys] = await Promise.all([
        readLibrary(),
        recentAlbumKeys(10),
      ]);
      return {
        albums: viewLines(find, 'albums'),
        playlists: viewLines(find, 'playlists'),
        recent: recentAlbums(find, keys),
      };
    }
    // Warm both paths, then alternate on the same fixture to share system load.
    expect(await libraryList()).toHaveLength(422);
    const expected = Array.from(
      { length: 10 },
      (_, index) => `Aoi Hoshino\0Album ${421 - index}`,
    );
    expect(await recentAlbumKeys(10)).toEqual(expected);
    expect((await homeList()).recent.map(({ key }) => key)).toEqual(expected);
    const listMs: number[] = [];
    const queryMs: number[] = [];
    const homeMs: number[] = [];
    for (let run = 0; run < 9; run += 1) {
      let start = performance.now();
      const list = await libraryList();
      listMs.push(performance.now() - start);
      expect(list).toHaveLength(422);

      start = performance.now();
      const recent = await recentAlbumKeys(10);
      queryMs.push(performance.now() - start);
      expect(recent).toEqual(expected);

      start = performance.now();
      const home = await homeList();
      homeMs.push(performance.now() - start);
      expect(home.albums).toHaveLength(422);
      expect(home.playlists).toHaveLength(2);
      expect(home.recent.map(({ key }) => key)).toEqual(expected);
    }
    listMs.sort((a, b) => a - b);
    queryMs.sort((a, b) => a - b);
    homeMs.sort((a, b) => a - b);
    const ratio = homeMs[4]! / listMs[4]!;
    console.log(
      'Home benchmark',
      JSON.stringify({ listMs, queryMs, homeMs, ratio }),
    );
    expect(ratio).toBeLessThanOrEqual(1.2);
  },
);

function fixtureCover(char: string): CoverId {
  const id = char.repeat(64);
  if (!isCoverId(id)) throw new Error('invalid fixture ID');
  return id;
}

test('a song reads back as the PC listed it, and a new version replaces the old one', async () => {
  expect(await allSongs()).toEqual([]);
  expect(await songTotals()).toEqual({ count: 0, bytes: 0 });

  await saveSong(song(1, 'a', 100), pcId);
  await saveSong(song(7, 'a', 3_000_000_000), pcId);
  await saveSong({ ...song(1, 'b', 250), album: null }, pcId);
  expect(await allSongs()).toEqual([
    stored({ ...song(1, 'b', 250), album: null }),
    stored(song(7, 'a', 3_000_000_000)),
  ]);
  expect(await songTotals()).toEqual({ count: 2, bytes: 3_000_000_250 });
  await removeSongs([{ id: 1 as TrackId, pcId }]);
  await removeSongs([{ id: 1 as TrackId, pcId }]);
  expect(await allSongs()).toEqual([stored(song(7, 'a', 3_000_000_000))]);
  expect(await songTotals()).toEqual({ count: 1, bytes: 3_000_000_000 });
});

test('deleting 500 songs on the phone keeps the other song and its file', async () => {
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
  await removeSongs(removed.map(stored));
  expect(await allSongs()).toEqual([stored(selected)]);
  expect(readdirSync(directory)).toEqual([name(selected)]);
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
    smart: null,
  });
  // song 99 is not on the phone
  const before = [
    playlist(2, '朝', 3, 1, 99, 2),
    playlist(5, 'Drive', 1, 2),
    playlist(11, 'Empty'),
  ];
  const held = [1, 2, 3].map((id) => song(id, 'a', 100));

  beforeEach(async () => {
    await removeSongs(await allSongs());
    for (const track of held) await saveSong(track, pcId);
    await savePlaylists(before, pcId);
  });

  test('a rename, a new order and a delete on the PC are the same on the phone, and every song stays', async () => {
    const after = [playlist(2, '夜', 2, 3, 99), playlist(11, 'Empty', 1)];
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await syncWith({ tracks: [], playlists: after })).toMatchObject({
        status: 'done',
      });
      expect(await allPlaylists()).toEqual(
        after.map((list) => ({ ...list, pcId })),
      );
      expect(await allSongs()).toEqual(held.map(stored));
    }
    await syncWith({ tracks: [], playlists: [] });
    expect(await allPlaylists()).toEqual([]);
    expect(await allSongs()).toHaveLength(held.length);
  });

  test('a PC that says nothing about them changes none', async () => {
    await syncWith({ tracks: [] });
    expect(await allPlaylists()).toEqual(
      before.map((list) => ({ ...list, pcId })),
    );
  });

  test('a run without room, or one that loses the PC, still brings them', async () => {
    const tracks = [song(99, 'a', 100)];
    const noRoom = [playlist(2, '夜', 1)];
    expect(await syncWith({ tracks, playlists: noRoom })).toMatchObject({
      status: 'no-room',
    });
    expect(await allPlaylists()).toEqual(
      noRoom.map((list) => ({ ...list, pcId })),
    );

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
    expect(await allPlaylists()).toEqual(
      stopped.map((list) => ({ ...list, pcId })),
    );
  });

  test('a save that fails halfway keeps the ones that were there', async () => {
    const twice = playlist(7, 'Twice', 1);
    await expect(savePlaylists([twice, twice], pcId)).rejects.toBeInstanceOf(
      Error,
    );
    expect(await allPlaylists()).toEqual(
      before.map((list) => ({ ...list, pcId })),
    );
  });
});

describe('plays', () => {
  const otherPcId = 'a0af0e61-6231-4db1-ba90-bd74335f0b14' as PcId;
  const play = (at: number, from: PcId | null = pcId): StoredPlay => ({
    id: crypto.randomUUID(),
    trackId: 7 as TrackId,
    kind: at % 2 ? 'skip' : 'play',
    at,
    pcId: from,
  });
  const keep = async (plays: StoredPlay[]) => {
    for (const each of plays) await savePlay(each);
  };
  const idsOf = (plays: { id: string }[]) => plays.map(({ id }) => id);
  const cut = () => {
    throw new TypeError('Network request failed');
  };

  /** A PC that keeps an event once by its id, as the real one. `answer` says what happens to each request. */
  function storingPc() {
    const events = new Map<string, PlayReport['events'][number]>();
    const requests: string[][] = [];
    return {
      events,
      requests,
      sync: (
        answer: (request: number, store: () => void) => unknown = (_, store) =>
          store(),
        change: Partial<SyncPorts> = {},
      ) =>
        syncWith(
          { tracks: [], playlists: [] },
          {
            async sendPlays(_, report) {
              requests.push(idsOf(report.events));
              await answer(requests.length, () => {
                for (const event of report.events) events.set(event.id, event);
              });
            },
            ...change,
          },
        ),
    };
  }

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await removePlays(idsOf(await allPlays()));
    return () => void vi.restoreAllMocks();
  });

  test('phone history survives retries and unmatched events stay local', async () => {
    const track = song(8800, 'a', 1);
    const other = song(8801, 'b', 1);
    const first = play(100000);
    const second = play(100002);
    await savePhonePlay(track, {
      id: first.id,
      kind: first.kind,
      at: first.at,
    });
    await savePhonePlay(other, {
      id: second.id,
      kind: second.kind,
      at: second.at,
    });
    const moved = {
      ...track,
      id: 'rescanned',
      volume: 'sd',
      uri: 'content://new',
      coverKey: 'new',
      relativePath: null,
    };
    expect([...(await phoneHistory([moved])).values()]).toMatchObject([
      { track: moved, count: 1 },
    ]);
    const visible = [stored({ ...track, durationMs: track.durationMs + 1000 })];
    expect([...(await phoneHistory(visible)).values()]).toMatchObject([
      { count: 1 },
    ]);
    expect(await recentAlbumKeys(1, visible)).toEqual(['Aoi Hoshino\0Album 1']);
    const home = storingPc();
    const change: Partial<SyncPorts> = {
      phonePlays: {
        pendingPhonePlays,
        confirmPhonePlays,
        phoneTrackIds: async (_, keys) =>
          keys.map((key) => (key.includes('8800') ? track.id : null)),
      },
    };
    await home.sync((_, store) => {
      store();
      cut();
    }, change);
    await home.sync(undefined, change);
    await home.sync(undefined, change);
    expect(home.requests).toEqual([[first.id], [first.id]]);
    expect(home.events.get(first.id)?.trackId).toBe(track.id);
    expect(idsOf(await pendingPhonePlays())).toEqual([second.id]);
    expect([...(await phoneHistory([moved])).values()]).toMatchObject([
      { count: 1 },
    ]);
    expect([...(await phoneHistory(visible)).values()]).toMatchObject([
      { count: 0 },
    ]);
  });

  test('every play arrives, the oldest first, before the PC lists its songs, and goes only once', async () => {
    const plays = Array.from({ length: 1201 }, (_, at) => play(at));
    // not the order they were kept in
    await keep([...plays.slice(600), ...plays.slice(0, 600)]);
    const home = storingPc();
    let storedAtSnapshot = 0;
    const change: Partial<SyncPorts> = {
      syncSnapshot: async () => {
        storedAtSnapshot = home.events.size;
        return { tracks: [] };
      },
    };
    expect(await home.sync(undefined, change)).toMatchObject({
      status: 'done',
    });
    expect(storedAtSnapshot).toBe(1201);
    expect(home.requests).toEqual([
      idsOf(plays.slice(0, 500)),
      idsOf(plays.slice(500, 1000)),
      idsOf(plays.slice(1000)),
    ]);
    expect(
      [...home.events.values()].map((event) => ({ ...event, pcId })),
    ).toEqual(plays);
    expect(await allPlays()).toEqual([]);
    await home.sync();
    expect(home.requests).toHaveLength(3);
  });

  test('the latest counted play survives upload, a new file and removal on the PC', async () => {
    const original = song(7, 'a', 1);
    const updated = song(7, 'b', 1);
    await saveSong(original, pcId);
    const [earlier, later, skip] = [play(10), play(20), play(21)] as const;
    await keep([later, earlier, skip]);
    const home = storingPc();
    expect(await home.sync()).toMatchObject({ status: 'done' });
    expect([...home.events.keys()]).toEqual(idsOf([earlier, later, skip]));
    expect(await allPlays()).toEqual([]);

    const latest = () =>
      testDatabase('library.db')
        .prepare('select * from last_played where trackId = ?')
        .get(original.id);
    expect(latest()).toEqual({ trackId: original.id, pcId, at: 20 });

    const directory = join(String(Paths.document), 'songs');
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, `${updated.id}.${updated.hash}.${updated.format}`),
      'x',
    );
    expect(await syncWith({ tracks: [updated] })).toMatchObject({ done: 1 });
    expect(await allSongs()).toContainEqual(stored(updated));
    expect(latest()).toEqual({ trackId: original.id, pcId, at: 20 });

    expect(await syncWith({ tracks: [] })).toMatchObject({ status: 'done' });
    expect(latest()).toEqual({ trackId: original.id, pcId, at: 20 });
    await removeSongs([stored(updated)]);
    expect(latest()).toBeUndefined();
  });

  test('two PCs reusing a track ID keep their own timestamps and unsent plays', async () => {
    const track = song(7, 'a', 1);
    const previousPlay = play(20);
    await saveSong(track, pcId);
    await savePlay(previousPlay);
    const latest = testDatabase('library.db').prepare(
      'select at from last_played where trackId = ? and pcId = ?',
    );
    try {
      await saveSong({ ...track, album: 'Other album' }, otherPcId);
      expect(latest.get(track.id, otherPcId)).toBeUndefined();
      expect(await recentAlbumKeys(5)).toEqual(['Aoi Hoshino\0Album 1']);
      await savePlay(play(30, otherPcId));
      expect(latest.get(track.id, pcId)).toEqual({ at: 20 });
      expect(latest.get(track.id, otherPcId)).toEqual({ at: 30 });
      expect(await recentAlbumKeys(5)).toEqual([
        'Aoi Hoshino\0Other album',
        'Aoi Hoshino\0Album 1',
      ]);
      const home = storingPc();
      await home.sync();
      expect([...home.events.keys()]).toEqual([previousPlay.id]);
      expect(await allPlays()).toMatchObject([
        { trackId: track.id, pcId: otherPcId },
      ]);
    } finally {
      await removeSongs([stored(track), { id: track.id, pcId: otherPcId }]);
    }
  });

  test('an unassigned song keeps a separate last play when this PC already owns that id', async () => {
    const track = song(7, 'a', 1);
    await saveSong(track, pcId);
    await saveSong(track, otherPcId);
    const db = testDatabase('library.db');
    db.prepare('update songs set pcId = null where id = ? and pcId = ?').run(
      track.id,
      otherPcId,
    );
    try {
      await savePlay(play(10, null));
      await savePlay(play(20, null));
      await saveSong(track, pcId);
      expect(
        db.prepare('select * from last_played where trackId = ?').all(track.id),
      ).toEqual([{ trackId: track.id, pcId: null, at: 20 }]);
    } finally {
      await removeSongs([stored(track), { id: track.id, pcId: null }]);
    }
  });

  test('a failed timestamp write also rolls back the queued play', async () => {
    const track = song(7, 'a', 1);
    await saveSong(track, pcId);
    const db = testDatabase('library.db');
    db.exec(`
      create temp trigger fail_last_play before insert on last_played
      begin select raise(abort, 'timestamp write failed'); end;
    `);
    try {
      await expect(savePlay(play(20))).rejects.toThrow(
        'timestamp write failed',
      );
      expect(await allPlays()).toEqual([]);
    } finally {
      db.exec('drop trigger fail_last_play');
      await removeSongs([stored(track)]);
    }
  });

  test('cut off before the answer, the same events go again', async () => {
    const plays = [play(1), play(2)];
    await keep(plays);
    const home = storingPc();
    const result = await home.sync((_, store) => {
      store();
      cut();
    });
    // the songs do not wait for it
    expect(result).toMatchObject({ status: 'done' });
    expect(await allPlays()).toEqual(plays);
    await home.sync();
    expect(home.requests).toEqual([idsOf(plays), idsOf(plays)]);
    expect([...home.events.keys()]).toEqual(idsOf(plays));
    expect(await allPlays()).toEqual([]);
  });

  test('cut off between two requests, the rest goes next time', async () => {
    const plays = Array.from({ length: 700 }, (_, at) => play(at));
    await keep(plays);
    const home = storingPc();
    await home.sync((request, store) => (request === 2 ? cut() : store()));
    expect(await allPlays()).toEqual(plays.slice(500));
    await home.sync();
    expect(home.requests.at(-1)).toEqual(idsOf(plays.slice(500)));
    expect([...home.events.keys()]).toEqual(idsOf(plays));
    expect(await allPlays()).toEqual([]);
  });

  test('a PC that refuses them gets no more requests, and they stay', async () => {
    const plays = Array.from({ length: 501 }, (_, at) => play(at));
    await keep(plays);
    const old = storingPc();
    expect(await old.sync(cut)).toMatchObject({ status: 'done' });
    expect(old.requests).toHaveLength(1);
    expect(await allPlays()).toEqual(plays);
  });

  test('a song played while they are sent is not lost', async () => {
    const [before, meanwhile] = [play(1), play(2)];
    await keep([before]);
    const home = storingPc();
    await home.sync(async (_, store) => {
      await savePlay(meanwhile);
      store();
    });
    expect(await allPlays()).toEqual([meanwhile]);
    await home.sync();
    expect([...home.events.keys()]).toEqual(idsOf([before, meanwhile]));
  });

  test('plays of another PC’s songs wait for that PC; old songs belong to the PC that had them', async () => {
    const other = 'acf59572-1910-4db9-a523-598739614069' as PcId;
    const [mine, theirs, old] = [play(1), play(2, other), play(3, null)];
    await keep([mine, theirs, old]);

    const rePaired = storingPc();
    await rePaired.sync(undefined, {
      findPc: async () => ({ ...pc, legacyPcId: other }),
    });
    expect([...rePaired.events.keys()]).toEqual([mine.id]);
    expect(await allPlays()).toEqual([theirs, old]);

    const back = storingPc();
    await back.sync(undefined, {
      findPc: async () => ({ ...pc, pcId: other, legacyPcId: other }),
    });
    expect([...back.events.keys()]).toEqual([theirs.id, old.id]);
    expect(await allPlays()).toEqual([]);
  });
});

test('metadata backfills without audio and survives fields omitted from a later snapshot', async () => {
  await removeSongs(await allSongs());
  const before = song(1, 'a', 1);
  const cover = { id: fixtureCover('a'), color: '#123456' };
  const after = {
    ...before,
    title: 'updated',
    cover,
    sampleRate: 48_000,
    bitDepth: 24,
    playCount: 7,
    albumTrackCount: 12,
  };
  const playlist = {
    id: 5 as PlaylistId,
    name: 'Smart',
    trackIds: [before.id],
  };
  await saveSong(before, pcId);
  const directory = join(String(Paths.document), 'songs');
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, `${before.id}.${before.hash}.${before.format}`),
    'x',
  );
  const audio = vi.fn<SyncPorts['downloadPart']>();
  const save = vi.fn<typeof saveMetadata>(saveMetadata);
  const jpeg = Uint8Array.of(255, 216, 255, 217);
  const download = vi.fn<SyncPorts['downloadCover']>((_, id) =>
    saveCover(id, jpeg, jpeg.length),
  );
  const ports = {
    downloadPart: audio,
    downloadCover: download,
    saveMetadata: save,
  };
  const snapshot = {
    tracks: [after],
    playlists: [{ ...playlist, smart: true }],
  };
  expect(await syncWith(snapshot, ports)).toMatchObject({ done: 0, total: 0 });
  expect(await syncWith(snapshot, ports)).toMatchObject({ done: 0, total: 0 });
  expect(
    await syncWith(
      { tracks: [{ ...before, title: 'later title' }], playlists: [playlist] },
      ports,
    ),
  ).toMatchObject({ done: 0, total: 0 });
  expect(save.mock.calls).toEqual([
    [[after], pcId],
    [[{ ...before, title: 'later title' }], pcId],
  ]);
  expect(download.mock.calls.map(([, id]) => id)).toEqual([cover.id]);
  expect(audio).not.toHaveBeenCalled();
  expect(await allSongs()).toEqual([
    stored({ ...after, title: 'later title' }),
  ]);
  expect(await allPlaylists()).toEqual([{ ...playlist, pcId, smart: true }]);
  expect(coverIds()).toEqual(new Set([cover.id]));
});

test('updates tags and artwork while retaining the deselected audio and PC-removed songs', async () => {
  await removeSongs(await allSongs());
  const deselected = { ...song(1, 'a', 1), sampleRate: 44_100 };
  const removed = {
    ...song(2, 'b', 1),
    cover: { id: fixtureCover('e'), color: '#234567' },
  };
  const cover = { id: fixtureCover('f'), color: '#123456' };
  const jpeg = Uint8Array.of(255, 216, 255, 217);
  const directory = join(String(Paths.document), 'songs');
  mkdirSync(directory, { recursive: true });
  const held = [deselected, removed];
  for (const track of held) {
    await saveSong(track, pcId);
    writeFileSync(
      join(directory, `${track.id}.${track.hash}.${track.format}`),
      'x',
    );
  }
  await saveCover(removed.cover.id, jpeg, jpeg.length);
  const edited = {
    ...song(1, 'c', 2),
    title: 'New tag',
    cover,
    sampleRate: 48_000,
    playCount: 3,
  };
  const list = { tracks: [], metadataOnly: [edited, song(3, 'd', 1)] };
  expect(
    await syncWith(list, {
      downloadCover: (_, id) => saveCover(id, jpeg, jpeg.length),
    }),
  ).toMatchObject({ status: 'done', total: 0, updated: 1 });
  expect(await allSongs()).toEqual([
    stored({ ...deselected, title: edited.title, cover, playCount: 3 }),
    stored(removed),
  ]);
  expect(held.every(hasFile)).toBe(true);
  expect(coverIds()).toEqual(new Set([cover.id, removed.cover.id]));
  expect(await syncWith(list)).toMatchObject({
    status: 'done',
    total: 0,
    updated: 0,
  });
});

test('retries only missing covers and cleans up after a complete sync', async () => {
  await removeSongs(await allSongs());
  const shared = fixtureCover('b');
  const missing = fixtureCover('c');
  const unused = fixtureCover('d');
  const jpeg = Uint8Array.of(255, 216, 255, 217);
  await saveCover(unused, jpeg, jpeg.length);
  expect(await saveCover(missing, jpeg, jpeg.length + 1)).toBe(false);
  const ids = [shared, missing, shared];
  const tracks = ids.map((id, index) => ({
    ...song(index + 10, 'a', 1),
    cover: { id, color: '#123456' },
  }));
  const directory = join(String(Paths.document), 'songs');
  mkdirSync(directory, { recursive: true });
  for (const track of tracks) {
    await saveSong(track, pcId);
    writeFileSync(
      join(directory, `${track.id}.${track.hash}.${track.format}`),
      'x',
    );
  }
  let online = true;
  const download = vi.fn<SyncPorts['downloadCover']>(async (_, id) => {
    if (id === missing) {
      online = false;
      throw new TypeError('connection lost');
    }
    return saveCover(id, jpeg, jpeg.length);
  });
  expect(
    await syncWith(
      { tracks },
      {
        downloadCover: download,
        findPc: async () => (online ? pc : null),
      },
    ),
  ).toMatchObject({ status: 'stopped', done: 0, total: 0, failed: 0 });
  expect(download.mock.calls.map(([, id]) => id)).toEqual([shared, missing]);
  expect(coverIds().has(shared)).toBe(true);
  expect(coverIds().has(unused)).toBe(true);
  expect(coverIds().has(missing)).toBe(false);
  download
    .mockClear()
    .mockImplementation((_, id) => saveCover(id, jpeg, jpeg.length));
  expect(await syncWith({ tracks }, { downloadCover: download })).toMatchObject(
    { status: 'done', done: 0, total: 0, failed: 0 },
  );
  expect(download.mock.calls.map(([, id]) => id)).toEqual([missing]);
  expect(coverIds()).toEqual(new Set([shared, missing]));

  await removeSongs([stored(tracks[0]!)]);
  await syncWith({ tracks: [] });
  expect(coverIds()).toEqual(new Set([shared, missing]));
  await removeSongs([stored(tracks[2]!)]);
  await syncWith({ tracks: [] });
  expect(coverIds()).toEqual(new Set([missing]));
});

test('the additive migration preserves legacy songs, playlists and unsent plays', () => {
  const db = new DatabaseSync(':memory:');
  const migration = (name: string) =>
    db.exec(
      readFileSync(join(import.meta.dirname, '../../drizzle', name), 'utf8'),
    );
  try {
    for (const name of [
      '0000_init.sql',
      '0001_song_source.sql',
      '0002_playlists.sql',
      '0003_plays.sql',
    ])
      migration(name);
    db.exec(`
      insert into songs (id, hash, size, format, title, durationMs, pcId)
      values (1, 'legacy-hash', 123, 'flac', 'Legacy song', 1000, 'pc');
      insert into playlists values (2, 'Legacy playlist', '[1]');
      insert into plays values ('pending', 1, 'play', 12345, 'pc');
    `);
    migration('0004_sync_metadata.sql');
    expect(
      db.prepare('select id, hash, size, title, pcId, cover from songs').get(),
    ).toEqual({
      id: 1,
      hash: 'legacy-hash',
      size: 123,
      title: 'Legacy song',
      pcId: 'pc',
      cover: null,
    });
    expect(db.prepare('select * from playlists').get()).toEqual({
      id: 2,
      name: 'Legacy playlist',
      trackIds: '[1]',
      smart: null,
    });
    expect(db.prepare('select * from plays').get()).toEqual({
      id: 'pending',
      trackId: 1,
      kind: 'play',
      at: 12345,
      pcId: 'pc',
    });
  } finally {
    db.close();
  }
});

test('upgrading a main database keeps its rows and backfills last plays once', async () => {
  const name = 'before-last-played.db';
  const raw = testDatabase(name);
  const db = drizzle(openDatabaseSync(name));
  await migrate(db, {
    ...migrations,
    journal: {
      entries: migrations.journal.entries.filter(({ idx }) => idx <= 4),
    },
  });
  raw.exec(`
    insert into songs (id, hash, size, format, title, durationMs, pcId, sampleRate)
    values (1, 'first', 123, 'flac', 'Song 1', 1000, 'pc', 48000),
           (2, 'second', 456, 'flac', 'Song 2', 2000, null, null),
           (3, 'third', 789, 'flac', 'Song 3', 3000, 'pc', null);
    insert into playlists (id, name, trackIds, smart)
    values (1, 'Playlist 1', '[2,1]', 1), (2, 'Playlist 2', '[3]', 0);
    insert into plays (id, trackId, kind, at, pcId)
    values ('latest', 1, 'play', 20, 'pc'),
           ('earlier', 1, 'play', 10, 'pc'),
           ('skip', 1, 'skip', 30, 'pc'),
           ('legacy', 2, 'play', 40, null),
           ('another-pc', 1, 'play', 50, 'other-pc'),
           ('removed-song', 4, 'play', 60, 'pc');
  `);
  const libraryRows = () => ({
    songs: raw.prepare('select * from songs order by id').all(),
    playlists: raw.prepare('select * from playlists order by id').all(),
    plays: raw.prepare('select * from plays order by id').all(),
  });
  const before = libraryRows();
  expect(before.songs).toHaveLength(3);
  expect(before.playlists).toHaveLength(2);
  expect(before.plays).toHaveLength(6);

  await migrate(db, migrations);
  expect(libraryRows()).toEqual({
    ...before,
    songs: before.songs.map((row) => ({ ...row, location: 'internal' })),
    playlists: before.playlists.map((row) => ({ ...row, pcId: 'pc' })),
  });
  expect(raw.prepare('select * from phone_plays').all()).toEqual([]);
  const latest = raw.prepare('select * from last_played order by trackId');
  expect(latest.all()).toEqual([
    { trackId: 1, pcId: 'pc', at: 20 },
    { trackId: 2, pcId: null, at: 40 },
  ]);

  raw.exec('update last_played set at = 70 where trackId = 1');
  const migrated = () => ({
    ...libraryRows(),
    lastPlayed: latest.all(),
    journal: raw
      .prepare('select * from __drizzle_migrations order by id')
      .all(),
  });
  const after = migrated();
  await migrate(db, migrations);
  expect(migrated()).toEqual(after);
});

test.each([0, 1, 2, 3, 4, 5, 6])(
  'upgrades a populated library from migration 000%s without losing rows',
  async (version) => {
    const name = `song-identity-from-${version}.db`;
    const raw = testDatabase(name);
    const db = drizzle(openDatabaseSync(name));
    const otherPcId = 'a0af0e61-6231-4db1-ba90-bd74335f0b14' as PcId;
    await migrate(db, {
      ...migrations,
      journal: { entries: migrations.journal.entries.slice(0, version + 1) },
    });
    raw.exec(`
      insert into songs (id, hash, size, format, title, durationMs)
      values (1, 'first', 123, 'flac', 'Legacy song', 1000),
             (2, 'second', 456, 'm4a', 'Other song', 2000);
    `);
    if (version >= 1)
      raw.prepare('update songs set pcId = ? where id = 2').run(otherPcId);
    if (version >= 2)
      raw.exec(
        "insert into playlists (id, name, trackIds) values (1, 'Saved', '[2,9,1]')",
      );
    if (version >= 3)
      raw
        .prepare(`
        insert into plays (id, trackId, kind, at, pcId)
        values ('play', 1, 'play', 20, null), ('skip', 2, 'skip', 21, ?),
               ('unsent-without-song', 5, 'play', 30, null)
      `)
        .run(otherPcId);
    if (version >= 5)
      raw.exec('insert into last_played values (1, 40), (2, 50), (8, 60)');
    if (version >= 6)
      raw
        .prepare(
          'insert into deleted_songs values (4, null), (4, ?), (5, null)',
        )
        .run(pcId);

    const rows = (table: string) =>
      raw.prepare(`select * from ${table} order by 1`).all();
    const previous = secure.value;
    secure.value = JSON.stringify({ ...pc, pcId: otherPcId, legacyPcId: pcId });
    try {
      await migrateLibrary(db);
      expect(rows('songs')).toMatchObject([
        { id: 1, pcId, hash: 'first', size: 123, title: 'Legacy song' },
        {
          id: 2,
          pcId: version >= 1 ? otherPcId : pcId,
          hash: 'second',
          size: 456,
          title: 'Other song',
        },
      ]);
      expect(rows('playlists')).toEqual(
        version >= 2
          ? [
              {
                id: 1,
                pcId: otherPcId,
                name: 'Saved',
                trackIds: '[2,9,1]',
                smart: null,
              },
            ]
          : [],
      );
      expect(rows('plays')).toEqual(
        version >= 3
          ? [
              { id: 'play', trackId: 1, kind: 'play', at: 20, pcId },
              { id: 'skip', trackId: 2, kind: 'skip', at: 21, pcId: otherPcId },
              {
                id: 'unsent-without-song',
                trackId: 5,
                kind: 'play',
                at: 30,
                pcId,
              },
            ]
          : [],
      );
      expect(rows('last_played')).toEqual(
        version >= 5
          ? [
              { trackId: 1, pcId, at: 40 },
              { trackId: 2, pcId: otherPcId, at: 50 },
              { trackId: 8, pcId: null, at: 60 },
            ]
          : version >= 3
            ? [{ trackId: 1, pcId, at: 20 }]
            : [],
      );
      expect(rows('deleted_songs')).toEqual(
        version >= 6
          ? [
              { trackId: 4, pcId: null },
              { trackId: 4, pcId },
              { trackId: 5, pcId },
            ]
          : [],
      );

      const tables = [
        'songs',
        'playlists',
        'plays',
        'last_played',
        'deleted_songs',
      ];
      const migrated = tables.map(rows);
      secure.value = JSON.stringify(pc);
      await migrateLibrary(db);
      expect(tables.map(rows)).toEqual(migrated);
    } finally {
      secure.value = previous;
    }
  },
);

test.each(['unpaired', 'missing', 'unreadable'])(
  'a legacy playlist stays playable when the pairing is %s',
  async (pairing) => {
    const name = `unknown-pairing-${pairing}.db`;
    const raw = testDatabase(name);
    const db = drizzle(openDatabaseSync(name));
    await migrate(db, {
      ...migrations,
      journal: { entries: migrations.journal.entries.slice(0, 7) },
    });
    raw
      .prepare(`insert into songs (id, hash, size, format, title, durationMs, pcId)
        values (1, 'first', 123, 'flac', 'Legacy song', 1000, ?)`)
      .run(pcId);
    raw.exec(
      "insert into playlists (id, name, trackIds) values (1, 'Saved', '[1]')",
    );

    const read = vi.spyOn(secure, 'read').mockImplementation(() => {
      if (pairing === 'unreadable') throw new Error('keystore unavailable');
      return pairing === 'unpaired' ? '{"legacyPcId":null}' : null;
    });
    try {
      await migrateLibrary(db);
      expect(raw.prepare('select id, pcId from songs').all()).toEqual([
        { id: 1, pcId },
      ]);
      expect(raw.prepare('select name, pcId from playlists').all()).toEqual([
        { name: 'Saved', pcId },
      ]);
    } finally {
      read.mockRestore();
    }
  },
);

test('a failed identity migration rolls back the schema and retries with the remembered PC', async () => {
  const name = 'interrupted-song-identity.db';
  const raw = testDatabase(name);
  const db = drizzle(openDatabaseSync(name));
  await migrate(db, {
    ...migrations,
    journal: { entries: migrations.journal.entries.slice(0, 7) },
  });
  raw.exec(`
    insert into songs (id, hash, size, format, title, durationMs)
      values (1, 'first', 123, 'flac', 'Legacy song', 1000);
    insert into playlists (id, name, trackIds) values (1, 'Saved', '[1]');
    insert into deleted_songs values (2, null);
    create trigger interrupt_identity before update on deleted_songs
    begin select raise(abort, 'identity migration interrupted'); end;
  `);
  const previous = secure.value;
  secure.value = JSON.stringify({ legacyPcId: pcId });
  try {
    await expect(migrateLibrary(db)).rejects.toMatchObject({
      cause: { message: 'identity migration interrupted' },
    });
    expect(raw.prepare('select pcId from songs').all()).toEqual([
      { pcId: null },
    ]);
    expect(raw.prepare('select * from playlists').all()).toMatchObject([
      { id: 1 },
    ]);
    expect(
      raw
        .prepare(
          "select name from pragma_table_info('playlists') where name = 'pcId'",
        )
        .get(),
    ).toBeUndefined();
    expect(
      raw.prepare('select * from __drizzle_migrations').all(),
    ).toHaveLength(7);

    raw.exec('drop trigger interrupt_identity');
    await migrateLibrary(db);
    for (const table of ['songs', 'playlists', 'deleted_songs'])
      expect(raw.prepare(`select pcId from ${table}`).all()).toEqual([
        { pcId },
      ]);
    expect(
      raw.prepare('select * from __drizzle_migrations').all(),
    ).toHaveLength(migrations.journal.entries.length);
  } finally {
    secure.value = previous;
  }
});

describe('deleting songs', () => {
  const otherPcId = 'a0af0e61-6231-4db1-ba90-bd74335f0b14' as PcId;
  const folder = join(String(Paths.document), 'songs');
  const pathOf = ({ id, hash, format }: SyncTrack) =>
    join(folder, `${id}.${hash}.${format}`);
  const [unwanted, kept] = [song(1, 'a', 1), song(2, 'b', 1)] as const;
  const both = [unwanted, kept];
  const idsOf = (tracks: readonly SyncTrack[]) => tracks.map(({ id }) => id);
  const idsHeld = async () => idsOf(await allSongs());

  /** As the app syncs with a PC that lists `tracks`: what the preview says is new, then what the run brought. */
  async function syncSongs(
    tracks: SyncTrack[],
    from: Pairing = pc,
    change: Partial<SyncPorts> = {},
  ) {
    const syncSnapshot = async () =>
      withoutDeleted(from, { tracks }, await allDeletedSongs());
    const { add, transfer } = await previewSync(from, {
      allSongs,
      hasFile,
      syncSnapshot,
    });
    const brought: TrackId[] = [];
    const result = await syncWith(
      { tracks },
      {
        findPc: async () => from,
        syncSnapshot,
        freeBytes: () => 1000,
        downloadPart: async (_, track) => {
          brought.push(track.id);
          writeFileSync(`${pathOf(track)}.part`, 'x');
        },
        hashPart: async ({ hash }) => hash,
        finishPart: async (track) =>
          renameSync(`${pathOf(track)}.part`, pathOf(track)),
        ...change,
      },
    );
    expect(result).toMatchObject({ status: 'done', failed: 0 });
    expect(idsOf(transfer)).toEqual(brought);
    return { added: idsOf(add), brought };
  }

  /** The song as a phone from before songs knew their PC has it. */
  const forgetPc = (id: TrackId) =>
    testDatabase('library.db')
      .prepare('update songs set pcId = null where id = ? and pcId = ?')
      .run(id, pcId);

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const reset = async () => {
      faults.beforeFileDelete = undefined;
      await deleteDownloads(() => {});
      await removePlays((await allPlays()).map(({ id }) => id));
      await restoreDeletedSongs();
    };
    await reset();
    mkdirSync(folder, { recursive: true });
    for (const track of both) {
      writeFileSync(pathOf(track), 'x');
      await saveSong(track, pcId);
    }
    return async () => {
      vi.restoreAllMocks();
      await reset();
    };
  });

  test('a deleted song stays away until it is restored, and the rest stays as it is', async () => {
    const plays = both.map(({ id: trackId }): StoredPlay => ({
      id: `of-${trackId}`,
      trackId,
      kind: 'play',
      at: trackId,
      pcId,
    }));
    for (const play of plays) await savePlay(play);
    const playlist = {
      id: 1 as PlaylistId,
      name: 'Both',
      trackIds: idsOf(both),
      smart: null,
    };
    await savePlaylists([playlist], pcId);

    const atStop: unknown[] = [];
    for (let attempt = 0; attempt < 2; attempt++)
      await deleteSongs([stored(unwanted)], () =>
        atStop.push(readdirSync(folder).length),
      );
    // playback lets go of the file before it goes
    expect(atStop).toEqual([2, 1]);
    expect(await allSongs()).toEqual([stored(kept)]);
    expect(readdirSync(folder)).toEqual([basename(pathOf(kept))]);
    expect(await allPlays()).toEqual(plays);
    expect(
      testDatabase('library.db')
        .prepare('select trackId from last_played')
        .all(),
    ).toEqual([{ trackId: kept.id }]);
    expect(await allPlaylists()).toEqual([{ ...playlist, pcId }]);

    const sent: PlayReport['events'] = [];
    const sendPlays: SyncPorts['sendPlays'] = async (_, { events }) =>
      void sent.push(...events);
    const none = { added: [], brought: [] };
    expect(await syncSongs(both, pc, { sendPlays })).toEqual(none);
    expect(sent.map(({ trackId }) => trackId)).toEqual(idsOf(both));
    // a new version of it is still the same song
    expect(await syncSongs([song(1, 'c', 1), kept])).toEqual(none);
    expect(await idsHeld()).toEqual([kept.id]);

    await deleteDownloads(() => {});
    expect(await syncSongs(both)).toEqual({
      added: [kept.id],
      brought: [kept.id],
    });

    expect(await allDeletedSongs()).toHaveLength(1);
    await restoreDeletedSongs();
    expect(await allDeletedSongs()).toEqual([]);
    expect(await syncSongs(both)).toEqual({
      added: [unwanted.id],
      brought: [unwanted.id],
    });
    expect(await idsHeld()).toEqual(idsOf(both));
  });

  test('a big album goes in one go, and one of the same name by another artist stays', async () => {
    const box = Array.from({ length: 600 }, (_, index) => ({
      ...song(index + 10, 'c', 1),
      album: 'Box',
      albumArtist: 'Aoi',
    }));
    const other = { ...song(1000, 'd', 1), album: 'Box', albumArtist: 'Ken' };
    for (const track of [...box, other]) {
      writeFileSync(pathOf(track), 'x');
      await saveSong(track, pcId);
    }

    const find = finder(await allSongs(), []);
    const { key } = find('albums', '').find(({ sub }) => sub === 'Aoi')!;
    const atStop: unknown[] = [];
    await deleteSongs(albumSongs(find, key), () =>
      atStop.push(readdirSync(folder).length),
    );
    expect(atStop).toEqual([603]);
    expect(await idsHeld()).toEqual(idsOf([...both, other]));
    expect(readdirSync(folder).toSorted()).toEqual(
      [...both, other].map((track) => basename(pathOf(track))).toSorted(),
    );
    expect(await syncSongs([...both, ...box, other])).toEqual({
      added: [],
      brought: [],
    });
  });

  test('another PC’s song with the same id still comes', async () => {
    await deleteSongs([stored(unwanted)], () => {});
    const other = { ...pc, pcId: otherPcId };
    expect(await syncSongs([unwanted], other)).toMatchObject({
      brought: [unwanted.id],
    });
    expect((await allSongs()).map((held) => [held.id, held.pcId])).toEqual([
      [unwanted.id, otherPcId],
      [kept.id, pcId],
    ]);

    // each PC's own deletion is kept
    await deleteSongs([{ id: unwanted.id, pcId: otherPcId }], () => {});
    expect(await allDeletedSongs()).toHaveLength(2);
    expect(await syncSongs([unwanted], other)).toMatchObject({ brought: [] });
    expect(await syncSongs(both)).toMatchObject({ brought: [] });
  });

  test('same-number songs sync to their own playlists and can share a file until the last row is deleted', async () => {
    const other = { ...pc, pcId: otherPcId };
    const otherSong = { ...unwanted, title: 'From the second PC' };
    const playlist = {
      id: 1 as PlaylistId,
      name: 'First PC',
      trackIds: [unwanted.id],
    };
    await syncWith({ tracks: both, playlists: [playlist] });
    await syncWith(
      {
        tracks: [otherSong],
        playlists: [{ ...playlist, name: 'Second PC', smart: true }],
      },
      { findPc: async () => other },
    );
    const getLists = async () =>
      finder(await allSongs(), await allPlaylists())('playlists', '');
    let lists = await getLists();
    expect(new Set(lists.map(({ key }) => key)).size).toBe(2);
    expect(
      lists.map(({ label, tracks }) => [
        label,
        tracks.map(({ title }) => title),
      ]),
    ).toEqual([
      ['First PC', [unwanted.title]],
      ['Second PC', [otherSong.title]],
    ]);
    expect(await songTotals()).toEqual({ count: 3, bytes: 2 });

    const updated = { ...otherSong, title: 'Edited on the second PC' };
    await syncWith(
      { tracks: [updated], playlists: [{ ...playlist, name: 'Second PC' }] },
      { findPc: async () => other },
    );
    expect(await allPlaylists()).toMatchObject([
      { pcId, smart: null },
      { pcId: otherPcId, smart: true },
    ]);
    await deleteSongs([stored(unwanted)], () => {});
    expect(hasFile(otherSong)).toBe(true);
    lists = await getLists();
    expect(lists.map(({ tracks }) => tracks.map(({ title }) => title))).toEqual(
      [[], [updated.title]],
    );
    expect(await syncSongs([updated], other)).toEqual({
      added: [],
      brought: [],
    });
    expect(await syncSongs(both)).toEqual({ added: [], brought: [] });

    await deleteSongs([{ id: unwanted.id, pcId: otherPcId }], () => {});
    expect(hasFile(unwanted)).toBe(false);
    expect(await allSongs()).toEqual([stored(kept)]);
  });

  test('a song missing from the PC snapshot keeps both same-number rows and their shared file', async () => {
    await saveSong({ ...unwanted, title: 'Other owner' }, otherPcId);
    await syncWith({ tracks: [kept] });
    expect(await allSongs()).toHaveLength(3);
    expect(await allSongs()).toEqual(
      expect.arrayContaining([
        stored(unwanted),
        { ...stored(unwanted), title: 'Other owner', pcId: otherPcId },
        stored(kept),
      ]),
    );
    expect(hasFile(unwanted)).toBe(true);
  });

  test('sync replaces an unassigned playlist with the same id and keeps other unassigned playlists', async () => {
    const playlist = {
      id: 1 as PlaylistId,
      name: 'Saved',
      trackIds: [kept.id],
    };
    await savePlaylists([playlist, { ...playlist, id: 2 as PlaylistId }], pcId);
    testDatabase('library.db').exec('update playlists set pcId = null');

    expect(
      await syncWith({ tracks: both, playlists: [playlist] }),
    ).toMatchObject({
      status: 'done',
      failed: 0,
    });
    expect(await allPlaylists()).toMatchObject([
      { ...playlist, pcId },
      { id: 2, pcId: null },
    ]);
  });

  test.each(['same', 'new'])(
    'sync adopts an unassigned song receiving the %s audio and keeps playback history',
    async (version) => {
      forgetPc(kept.id);
      const playlist = {
        id: 1 as PlaylistId,
        name: 'Saved',
        trackIds: [kept.id],
      };
      await savePlaylists([playlist], pcId);
      testDatabase('library.db').exec('update playlists set pcId = null');
      const play = {
        id: 'legacy-play',
        trackId: kept.id,
        kind: 'play',
        at: 100,
        pcId: null,
      } satisfies StoredPlay;
      await savePlay(play);
      const received =
        version === 'same' ? kept : { ...kept, hash: unwanted.hash };
      if (received !== kept) writeFileSync(pathOf(received), 'x');
      const tracks = [unwanted, received];
      const pairing = { ...pc, legacyPcId: null };
      const plan = await previewSync(pairing, {
        allSongs,
        hasFile,
        syncSnapshot: async () => ({ tracks }),
      });
      expect(
        await syncWith({ tracks }, { findPc: async () => pairing }),
      ).toMatchObject({
        status: 'done',
        failed: 0,
      });
      expect(await allSongs()).toEqual(tracks.map(stored));
      expect(await songTotals()).toEqual({ count: 2, bytes: 2 });
      expect(hasFile(received)).toBe(true);
      expect(await recentAlbumKeys(1)).toHaveLength(1);
      expect(await allPlays()).toEqual([{ ...play, pcId }]);
      expect(await allPlaylists()).toMatchObject([{ ...playlist, pcId }]);
      expect(plan).toMatchObject({
        add: [],
        transfer: version === 'same' ? [] : [received],
      });
    },
  );

  test.each([
    { owner: 'this PC', legacyPcId: undefined, brought: [] },
    { owner: 'this PC again', legacyPcId: pcId, brought: [] },
    { owner: 'another PC', legacyPcId: otherPcId, brought: [unwanted.id] },
    { owner: 'no known PC', legacyPcId: null, brought: [unwanted.id] },
  ])(
    'a song from before songs knew their PC belongs to $owner',
    async ({ legacyPcId, brought }) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        await saveSong(unwanted, pcId);
        forgetPc(unwanted.id);
        await deleteSongs([{ id: unwanted.id, pcId: null }], () => {});
      }
      expect(await allDeletedSongs()).toEqual([
        { trackId: unwanted.id, pcId: null },
      ]);
      expect(await syncSongs(both, { ...pc, legacyPcId })).toMatchObject({
        brought,
      });
    },
  );

  test('a file that cannot be deleted goes at the next sync', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let refusals = 1;
    faults.beforeFileDelete = () => {
      if (refusals-- > 0) throw new Error('storage error');
    };
    const third = song(3, 'c', 1);
    writeFileSync(pathOf(third), 'x');
    await saveSong(third, pcId);
    await deleteSongs([stored(unwanted), stored(third)], () => {});
    expect(warn).toHaveBeenCalledOnce();
    expect(await idsHeld()).toEqual([kept.id]);
    expect(readdirSync(folder).toSorted()).toEqual(
      [unwanted, kept].map((track) => basename(pathOf(track))),
    );

    await syncSongs([...both, third]);
    expect(await idsHeld()).toEqual([kept.id]);
    expect(readdirSync(folder)).toEqual([basename(pathOf(kept))]);
  });

  test('a deletion that fails changes nothing', async () => {
    const db = testDatabase('library.db');
    db.exec(`
      create temp trigger fail_delete before delete on songs
      begin select raise(abort, 'interrupted'); end;
    `);
    const stopPlaying = vi.fn<() => void>();
    try {
      await expect(
        deleteSongs([stored(unwanted)], stopPlaying),
      ).rejects.toThrow('interrupted');
    } finally {
      db.exec('drop trigger fail_delete');
    }
    expect(stopPlaying).not.toHaveBeenCalled();
    expect(await idsHeld()).toEqual(idsOf(both));
    expect(both.every(hasFile)).toBe(true);
    expect(await allDeletedSongs()).toEqual([]);
  });

  test('upgrading a database from before keeps its rows, with no song deleted', async () => {
    const name = 'before-deleted-songs.db';
    const raw = testDatabase(name);
    const db = drizzle(openDatabaseSync(name));
    await migrate(db, {
      ...migrations,
      journal: {
        entries: migrations.journal.entries.filter(({ idx }) => idx <= 5),
      },
    });
    raw.exec(`
      insert into songs (id, hash, size, format, title, durationMs, pcId)
      values (1, 'first', 123, 'flac', 'Song 1', 1000, 'pc'),
             (2, 'second', 456, 'flac', 'Song 2', 2000, null);
      insert into playlists (id, name, trackIds) values (1, 'Playlist', '[2,1]');
      insert into plays values ('unsent', 1, 'play', 20, 'pc');
      insert into last_played values (1, 20);
    `);
    const rows = () =>
      ['songs', 'playlists', 'plays', 'last_played'].map((table) =>
        raw.prepare(`select * from ${table} order by 1`).all(),
      );
    const before = rows();
    expect(before.map(({ length }) => length)).toEqual([2, 1, 1, 1]);
    for (let launch = 0; launch < 2; launch++) {
      await migrate(db, migrations);
      expect(rows()).toEqual([
        before[0]?.map((row) => ({ ...row, location: 'internal' })),
        before[1]?.map((row) => ({ ...row, pcId: 'pc' })),
        before[2],
        [{ trackId: 1, pcId: 'pc', at: 20 }],
      ]);
      expect(raw.prepare('select * from deleted_songs').all()).toEqual([]);
    }
  });
});

test('draft edits survive an old PC, failed upload and missing snapshot until the linked playlist arrives', async () => {
  const id = crypto.randomUUID();
  const one = { pcId, id: 1 as TrackId };
  const two = { pcId, id: 2 as TrackId };
  await createDraft({ id, name: '初', songs: [one, two] });
  const current = async () => (await allDrafts()).find((d) => d.id === id)!;
  await editDraft(await current(), { name: '朝', songs: [two, one] });
  expect(await current()).toMatchObject({ name: '朝', songs: [two, one] });
  await editDraft(await current(), { songs: [two] });
  const notify = vi.fn<(message: string) => void>();
  const playlistId = 123 as PlaylistId;
  const sendPlaylist = vi
    .fn<NonNullable<SyncPorts['drafts']>['sendPlaylist']>()
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ playlistId, dropped: 1 });
  const drafts = { allDrafts, editDraft, notify, sendPlaylist };
  await syncWith({ tracks: [], playlists: [] }, { drafts });
  expect((await current()).sentTo).toBeNull();
  await syncWith({ tracks: [], playlists: [] }, { drafts });
  expect((await current()).sentTo).toBeNull();
  await syncWith({ tracks: [], playlists: [] }, { drafts });
  expect(await current()).toMatchObject({ songs: [two], sentTo: pcId });
  await expect(editDraft(await current(), null)).rejects.toThrow(
    'Playlist changed',
  );
  await syncWith(
    { tracks: [], playlists: [{ id: playlistId, name: '朝', trackIds: [] }] },
    { drafts },
  );
  expect(await current()).toBeUndefined();
  expect(notify).toHaveBeenCalledWith(
    expect.stringContaining('PC にない 1 曲'),
  );
  expect(sendPlaylist).toHaveBeenCalledTimes(3);
});

test('a library read during a playlist save never shows a draft beside its PC playlist', async () => {
  const id = crypto.randomUUID();
  const playlists = [1, 2].map((n) => ({
    id: n as PlaylistId,
    name: `P${n}`,
    trackIds: [],
  }));
  const names = (read: Awaited<ReturnType<typeof readLibrary>>) => ({
    playlists: read.playlists.map(({ name }) => name),
    drafts: read.drafts.map(({ name }) => name),
  });
  await savePlaylists([], pcId);
  await createDraft({ id, name: 'P2 draft', songs: [] });
  try {
    await editDraft(
      (await allDrafts()).find((d) => d.id === id)!,
      {
        sentTo: pcId,
        playlistId: playlists[1]!.id,
        dropped: 0,
      },
    );
    const [during] = await Promise.all([
      readLibrary(),
      savePlaylists(playlists.toReversed(), pcId),
    ]);
    expect(names(during)).toEqual({ playlists: [], drafts: ['P2 draft'] });
    expect(names(await readLibrary())).toEqual({
      playlists: ['P1', 'P2'],
      drafts: [],
    });
  } finally {
    await savePlaylists(playlists, pcId);
    await savePlaylists([], pcId);
  }
});

test('migration 0010 adds drafts without changing phone plays or PC playlists', async () => {
  const name = 'before-drafts.db';
  const raw = testDatabase(name);
  const db = drizzle(openDatabaseSync(name));
  await migrate(db, {
    ...migrations,
    journal: { entries: migrations.journal.entries.slice(0, 10) },
  });
  raw.exec(
    "insert into playlists(id,name,trackIds) values(1,'Saved','[1,2]'); insert into phone_plays(id,songKey,kind,at) values('event','key','play',1)",
  );
  const previous = () =>
    ['playlists', 'phone_plays'].map((table) =>
      raw.prepare('select * from ' + table).all(),
    );
  const rows = previous();
  await migrate(db, {
    ...migrations,
    journal: { entries: migrations.journal.entries.slice(0, 11) },
  });
  expect(previous()).toEqual(rows);
  raw.exec("update phone_plays set sentTo='pc' where id='event'");
  await migrateLibrary(db);
  expect(raw.prepare('select sentKey from phone_plays').get()).toEqual({
    sentKey: 'key',
  });
  expect(raw.prepare('select * from drafts').all()).toEqual([]);
});
test('deleting a draft leaves the other draft untouched', async () => {
  const first = { id: crypto.randomUUID(), name: 'one', songs: [] };
  const second = { ...first, id: crypto.randomUUID() };
  await createDraft(first);
  await createDraft(second);
  await editDraft(
    (await allDrafts()).find((item) => item.id === first.id)!,
    null,
  );
  expect(await allDrafts()).toMatchObject([second]);
  await editDraft((await allDrafts())[0]!, null);
});

test('only the last copy moves history, merges drafts and keeps the sent identity', async () => {
  const before = song(9901, 'a', 1);
  const after = song(9902, 'b', 1);
  const row = {
    uri: 'content://edit',
    volume: 'sd',
    relativePath: 'Music/',
    fileName: 'one.flac',
    oldKey: phoneSongKey(before),
    oldHash: 'a',
    newHash: 'b',
    oldSize: 1,
    newSize: 2,
  };
  const id = '1e2ca0b0-3fa1-46bb-82d7-c744230ea690';
  await createDraft({ id, name: 'edit', songs: [entry(before), entry(after)] });
  await savePhonePlay(before, { id: 'edited', kind: 'play', at: 1 });
  await confirmPhonePlays(['edited'], pcId);
  await savePhonePlay(after, { id: 'collision', kind: 'play', at: 2 });
  const history = async () =>
    [...(await phoneHistory([stored(after)])).values()][0]?.count;
  await beginEdit(row);
  expect(await pendingEdit()).toEqual(row);
  await finishEdit(row, after, [before, after]);
  expect(await history()).toBe(1);
  expect((await allDrafts()).find((d) => d.id === id)?.songs).toHaveLength(2);
  await beginEdit(row);
  await finishEdit(row, after, [after]);
  expect(await pendingEdit()).toBeUndefined();
  expect(await history()).toBe(2);
  const draft = (await allDrafts()).find((d) => d.id === id)!;
  expect(draft.songs).toEqual([entry(after)]);
  expect(
    finder(
      [stored({ ...after, durationMs: after.durationMs + 1 })],
      [],
      [draft],
    )('playlists', '')[0]?.tracks,
  ).toHaveLength(1);
  await editDraft(draft, null);
});

describe('edits of a PC playlist', () => {
  const id = 7 as PlaylistId;
  const ids = (...list: number[]) => list as TrackId[];
  const shown = async () =>
    (await allPlaylists()).find((p) => p.id === id && p.pcId === pcId)!;
  const edit = async (...list: number[]) =>
    editPlaylist(crypto.randomUUID(), await shown(), ids(...list));

  /** The PC's side: it merges each edit once and answers a retry from its receipts. */
  function pcWith(...list: number[]) {
    const receipts = new Map<string, EditReceipt>();
    const byTags = new Map<string, TrackId>();
    const resolve = (songs: PlaylistSong[]) =>
      songs.flatMap((s) => (typeof s === 'string' ? (byTags.get(s) ?? []) : s));
    const pc = {
      byTags,
      songs: ids(...list),
      answer: 'ok' as 'ok' | 'lost' | 'offline' | 'old' | 'deleted',
      notify: vi.fn<(message: string) => void>(),
      snapshot: () =>
        savePlaylists(
          [{ id, name: '朝', trackIds: pc.songs, smart: false }],
          pcId,
        ),
      sync: () =>
        syncWith(
          {
            tracks: [],
            playlists: [{ id, name: '朝', trackIds: pc.songs, smart: false }],
          },
          {
            syncSnapshot: async () => ({
              tracks: [],
              playlists: [{ id, name: '朝', trackIds: pc.songs, smart: false }],
            }),
            playlistEdits: {
              takePlaylistEdits,
              removePlaylistEdit,
              notify: pc.notify,
              sendPlaylistEdit: async (_, sent) => {
                if (pc.answer === 'offline') throw new Error('offline');
                if (pc.answer === 'old') return null;
                if (pc.answer === 'deleted')
                  return { applied: false, dropped: 0 };
                if (!receipts.has(sent.id)) {
                  const after = resolve(sent.after);
                  pc.songs = mergePlaylistEdit(pc.songs, {
                    before: resolve(sent.before),
                    after,
                  });
                  receipts.set(sent.id, {
                    applied: true,
                    dropped: sent.after.length - after.length,
                  });
                }
                if (pc.answer === 'lost') throw new Error('lost');
                return receipts.get(sent.id)!;
              },
            },
          },
        ),
    };
    return pc;
  }
  beforeEach(async () => {
    testDatabase('library.db').exec('delete from playlist_edits');
    await savePlaylists([], pcId);
  });

  test('show at once, survive a PC that cannot take them, and merge when it can', async () => {
    const pc = pcWith(1, 2, 3);
    await pc.snapshot();
    await edit(3, 1, 4);
    expect((await shown()).trackIds).toEqual([3, 1, 4]);

    pc.songs = ids(1, 2, 3, 5);
    pc.answer = 'offline';
    await pc.sync();
    expect((await shown()).trackIds).toEqual([3, 1, 5, 4]);
    pc.answer = 'old';
    await pc.sync();
    expect(pc.notify).toHaveBeenCalledOnce();
    expect(pc.songs).toEqual([1, 2, 3, 5]);

    // a second edit builds on the list with the first one in it
    await edit(3, 1, 5, 4, 6);
    pc.answer = 'ok';
    await pc.sync();
    expect(pc.songs).toEqual([3, 1, 5, 4, 6]);
    expect((await shown()).trackIds).toEqual(pc.songs);
    expect(await takePlaylistEdits(pcId)).toEqual([]);
  });

  test('a lost answer neither brings back what changed since nor loses a later edit', async () => {
    const pc = pcWith(1, 2);
    await pc.snapshot();
    await edit(1, 3);
    pc.answer = 'lost';
    await pc.sync();
    expect(pc.songs).toEqual([1, 3]);
    expect((await shown()).trackIds).toEqual([1, 3]);

    // the phone takes 3 out again while its first edit still waits; the PC puts 2 back
    await edit(1);
    pc.songs = ids(1, 3, 2);
    pc.answer = 'ok';
    await pc.sync();
    expect(pc.songs).toEqual([1, 2]);
    expect((await shown()).trackIds).toEqual([1, 2]);
    expect(await takePlaylistEdits(pcId)).toEqual([]);
  });

  test('made one after another count as one: the PC keeps its removal and its order', async () => {
    const pc = pcWith(1, 2, 3);
    await pc.snapshot();
    await edit(1, 3);
    await edit(1, 3, 2);
    pc.songs = ids(1, 3);
    await pc.sync();
    expect(pc.songs).toEqual([1, 3]);

    pc.songs = ids(1, 2, 3);
    await pc.snapshot();
    await edit(3, 1, 2);
    await edit(1, 2, 3);
    pc.songs = ids(3, 1, 2);
    await pc.sync();
    expect(pc.songs).toEqual([3, 1, 2]);
    expect((await shown()).trackIds).toEqual([3, 1, 2]);
  });

  test('with a song that came with the phone show it until the PC takes it, and tell of one the PC lacks', async () => {
    const pc = pcWith(1);
    await pc.snapshot();
    const { hash: _hash, ...tags } = song(9801, 'a', 1);
    const local = (title: string): PhoneSong => ({
      ...tags,
      title,
      id: title,
      volume: 'external',
      coverKey: title,
      uri: 'content://' + title,
      relativePath: null,
    });
    const [held, absent] = [local('Held'), local('Absent')];
    pc.byTags.set(phoneSongKey(held), 4 as TrackId);
    const add = async (...songs: PhoneSong[]) => {
      const playlist = await shown();
      await editPlaylist(crypto.randomUUID(), playlist, [
        ...playlist.trackIds,
        ...playlistSongs(playlist, songs),
      ]);
    };
    const titles = async () =>
      finder([held, absent], [await shown()])('playlists', '')[0]?.tracks.map(
        ({ title }) => title,
      );
    await add(held, absent);
    await add(held);
    expect(await titles()).toEqual(['Held', 'Absent']);

    // the sheet gives back the songs it was opened with
    const opened = await shown();
    expect(playlistSongs(opened, playlistEntries(opened))).toEqual(
      opened.trackIds,
    );

    pc.answer = 'offline';
    await pc.sync();
    expect(await titles()).toEqual(['Held', 'Absent']);
    pc.answer = 'lost';
    await pc.sync();
    expect(pc.songs).toEqual([1, 4]);
    expect(pc.notify).not.toHaveBeenCalled();
    pc.answer = 'ok';
    await pc.sync();
    expect(pc.songs).toEqual([1, 4]);
    expect((await shown()).trackIds).toEqual([1, 4]);
    expect(pc.notify).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('PC にない 1 曲は外れました'),
    );
    expect(await takePlaylistEdits(pcId)).toEqual([]);
  });

  test('follow a song that came with the phone when its tags change', async () => {
    const pc = pcWith(1);
    await pc.snapshot();
    const [before, after] = [song(9811, 'a', 1), song(9812, 'b', 1)];
    const key = phoneSongKey(after);
    await editPlaylist(crypto.randomUUID(), await shown(), [
      1 as TrackId,
      phoneSongKey(before),
    ]);
    const row = {
      uri: 'content://playlist-song',
      volume: 'sd',
      relativePath: 'Music/',
      fileName: 'one.flac',
      oldKey: phoneSongKey(before),
      oldHash: 'a',
      newHash: 'b',
      oldSize: 1,
      newSize: 2,
    };
    await beginEdit(row);
    await finishEdit(row, after, [after]);
    expect((await shown()).trackIds).toEqual([1, key]);
    expect(await takePlaylistEdits(pcId)).toMatchObject([
      { before: [1], after: [1, key] },
    ]);
  });

  test('of a playlist the PC deleted are dropped with a message', async () => {
    const pc = pcWith(1);
    await pc.snapshot();
    await edit(1, 2);
    pc.answer = 'deleted';
    await pc.sync();
    expect(await takePlaylistEdits(pcId)).toEqual([]);
    expect(pc.notify).toHaveBeenCalledWith(expect.stringContaining('朝'));
  });

  test('are refused for a smart playlist and one that changed under the sheet, and an unchanged list queues nothing', async () => {
    const pc = pcWith(1, 2);
    await pc.snapshot();
    const opened = await shown();
    await edit(1, 2);
    pc.songs = ids(1, 2, 3);
    await pc.snapshot();
    await expect(
      editPlaylist(crypto.randomUUID(), opened, ids(1)),
    ).rejects.toThrow('Playlist changed');
    await savePlaylists(
      [{ id, name: '自動', trackIds: ids(1), smart: true }],
      pcId,
    );
    await expect(edit(1, 2)).rejects.toThrow('Playlist changed');
    expect(await takePlaylistEdits(pcId)).toEqual([]);
  });
});
