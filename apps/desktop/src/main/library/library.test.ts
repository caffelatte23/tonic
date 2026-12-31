import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';

import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import ffmpeg from 'ffmpeg-static';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';

import {
  fixtureTrack,
  makeFixtureLibrary,
} from '../../../scripts/make-fixture-library.ts';
import { openLibrary, parsePlaylistName, type Library } from './library.ts';

import type { PlaylistId, SmartQuery, TrackId } from '@tonic/core';

type Row = {
  id: number;
  relPath: string;
  title: string;
  hash: string | null;
  seq: number;
  removedAt: number | null;
  addedAt: number;
};

const work = mkdtempSync(join(tmpdir(), 'tonic-library-'));
const music = join(work, 'music');
const dbFile = join(work, 'library.db');
// tracks 0-5: one album; 0-2 are MP3, M4A and Opus, 3-5 FLAC
const paths = Array.from({ length: 6 }, (_, i) => fixtureTrack(i).relPath);

let library: Library | undefined;

beforeAll(async () => {
  await makeFixtureLibrary(music, { count: 6, seconds: 2 });
}, 60_000);

afterEach(async () => {
  await library?.close();
  library = undefined;
});

afterAll(() => rmSync(work, { recursive: true, force: true }));

async function open() {
  library = openLibrary(dbFile, () => {});
  await library.settled();
  return library;
}

/** Scans the folder again and waits for the hashes, as a rescan from the UI would. */
async function rescan() {
  await library!.addRoot(music);
  await library!.settled();
}

function rows() {
  const db = new Database(dbFile, { readonly: true });
  try {
    return {
      seq: (db.prepare('select seq from sync_state').get() as { seq: number })
        .seq,
      tracks: db
        .prepare(
          'select id, relPath, title, hash, seq, removedAt, addedAt from tracks order by id',
        )
        .all() as Row[],
    };
  } finally {
    db.close();
  }
}

const live = (state = rows()) =>
  state.tracks.filter((track) => track.removedAt === null);
const byPath = (relPath: string, state = rows()) =>
  live(state).find((track) => track.relPath === relPath)!;

test('the first scan lists every song, then hashes each one once', async () => {
  const lib = await open();
  const started = Date.now();
  expect(await lib.addRoot(music)).toBe(null);
  expect(
    lib
      .view()
      .tracks.map((t) => t.title)
      .toSorted(),
  ).toEqual(paths.map((_, i) => `Song ${i + 1}`).toSorted());
  for (const { addedAt } of lib.view().tracks) {
    expect(addedAt).toBeGreaterThanOrEqual(started);
    expect(addedAt).toBeLessThanOrEqual(Date.now());
  }
  expect(
    new Set(lib.view().tracks.map((t) => `${t.root}|${t.folder}`)),
  ).toEqual(new Set([`${music}|${posix.dirname(paths[0]!)}`]));
  await lib.settled();
  const state = rows();
  expect(live(state)).toHaveLength(6);
  expect(live(state).every((track) => track.hash?.length === 64)).toBe(true);
  // one seq per hash that landed, nothing else
  expect(state.seq).toBe(6);
  expect(new Set(live(state).map((track) => track.seq))).toEqual(
    new Set([1, 2, 3, 4, 5, 6]),
  );
});

test('scanning the same folder again, or restarting, changes nothing', async () => {
  const before = rows();
  await open();
  await rescan();
  expect(rows()).toEqual(before);
});

test('a content change keeps the id and bumps seq by exactly one when the hash lands', async () => {
  const before = rows();
  const target = byPath(paths[3]!, before);
  // another song's bytes under this path, as a tag editor rewriting the file would leave it
  copyFileSync(join(music, paths[4]!), join(music, paths[3]!));
  utimesSync(join(music, paths[3]!), new Date(), new Date());
  await open();
  await rescan();
  const after = rows();
  const changed = byPath(paths[3]!, after);
  expect(changed).toMatchObject({
    id: target.id,
    title: 'Song 5',
    addedAt: target.addedAt,
  });
  expect(changed.hash).toBe(byPath(paths[4]!, after).hash);
  expect(after.seq).toBe(before.seq + 1);
  expect(changed.seq).toBe(after.seq);
});

test('a missing root removes nothing, at rescan or at startup', async () => {
  const before = rows();
  renameSync(music, `${music}-unplugged`);
  try {
    await open();
    await rescan();
    expect(library!.view().tracks).toHaveLength(6);
    expect(rows()).toEqual(before);
  } finally {
    await library?.close();
    library = undefined;
    renameSync(`${music}-unplugged`, music);
  }
});

test('a moved file keeps its id and bumps seq by one', async () => {
  const before = rows();
  const moved = byPath(paths[5]!, before);
  mkdirSync(join(music, 'Moved'));
  renameSync(join(music, paths[5]!), join(music, 'Moved/song.flac'));
  await open();
  await rescan();
  const after = rows();
  expect(byPath('Moved/song.flac', after)).toMatchObject({
    id: moved.id,
    hash: moved.hash,
    seq: before.seq + 1,
    addedAt: moved.addedAt,
  });
  expect(after.tracks).toHaveLength(before.tracks.length);
  expect(after.seq).toBe(before.seq + 1);
  expect(library!.pathOf(moved.id as TrackId)).toBe(
    join(music, 'Moved/song.flac'),
  );
  expect(library!.pathOf(9999 as TrackId)).toBeUndefined();
});

test('a deleted file becomes a tombstone and bumps seq by one', async () => {
  const before = rows();
  const deleted = byPath(paths[0]!, before);
  unlinkSync(join(music, paths[0]!));
  await open();
  await rescan();
  const after = rows();
  const tombstone = after.tracks.find((track) => track.id === deleted.id)!;
  expect(tombstone.removedAt).not.toBe(null);
  expect(tombstone.seq).toBe(before.seq + 1);
  expect(after.seq).toBe(before.seq + 1);
  expect(library!.view().tracks).toHaveLength(5);
});

test('a folder inside an added one is refused', async () => {
  const lib = await open();
  expect(await lib.addRoot(join(music, 'Moved'))).toMatch(/重なる/);
  expect(await lib.addRoot(work)).toMatch(/重なる/);
});

test('a tag edit lists the new tags at once, keeps the ids and bumps seq by one per song when the hashes land', async () => {
  const before = rows();
  const edited = [paths[1]!, paths[2]!].map((path) => byPath(path, before));
  const ids = edited.map((track) => track.id as TrackId);
  const lib = await open();
  expect(
    await lib.editTags([...ids, 9999 as TrackId], { album: '新しいアルバム' }),
  ).toEqual([{ id: 9999, error: expect.stringMatching(/見つかりません/) }]);
  expect(
    lib
      .view()
      .tracks.filter((track) => track.album === '新しいアルバム')
      .map((track) => track.id)
      .toSorted(),
  ).toEqual(ids.toSorted());
  await lib.settled();
  const after = rows();
  expect(after.seq).toBe(before.seq + 2);
  expect(after.tracks).toHaveLength(before.tracks.length);
  const now = edited.map(({ id }) => after.tracks.find((t) => t.id === id)!);
  expect(now.map((track) => track.relPath)).toEqual(
    edited.map((track) => track.relPath),
  );
  expect(now.map((track) => track.seq).toSorted()).toEqual([
    before.seq + 1,
    before.seq + 2,
  ]);
  for (const [i, track] of now.entries()) {
    expect(track.hash).toHaveLength(64);
    expect(track.hash).not.toBe(edited[i]!.hash);
  }
});

test('batch edits keep track numbers by default and renumber in request order when selected', async () => {
  const lib = await open();
  const titles = ['Song 6', 'Song 2', 'Song 5'];
  const ids = titles.map(
    (title) => lib.view().tracks.find((track) => track.title === title)!.id,
  );
  const numbers = () =>
    ids.map(
      (id) => lib.view().tracks.find((track) => track.id === id)?.trackNo,
    );

  expect(numbers()).toEqual([6, 2, 5]);
  expect(await lib.editTags(ids, { year: 2025 })).toEqual([]);
  expect(numbers()).toEqual([6, 2, 5]);
  expect(await lib.editTags(ids, { renumberTracks: true })).toEqual([]);
  expect(numbers()).toEqual([1, 2, 3]);
});

test('plays are counted per song with the latest time; skips, resent plays and plays of an unknown song are not', async () => {
  let changes = 0;
  library = openLibrary(dbFile, () => changes++);
  await library.settled();
  changes = 0;
  const [a, b, ...rest] = library.view().tracks;
  const event = (
    id: string,
    trackId: TrackId,
    kind: 'play' | 'skip',
    at: number,
  ) => ({ id, trackId, kind, at, source: 'pc' as const });
  library.record([event('e1', a!.id, 'play', 1000)]);
  const batch = [
    event('e2', a!.id, 'play', 5000),
    event('e5', 9999 as TrackId, 'play', 6000),
    event('e6', a!.id, 'play', 4000),
    event('e3', a!.id, 'skip', 9000),
  ];
  library.record(batch);
  library.record(batch);
  library.record([event('e4', b!.id, 'skip', 2000)]);

  const view = library.view().tracks;
  const of = (id: TrackId) => view.find((track) => track.id === id)!;
  expect(of(a!.id)).toMatchObject({ playCount: 3, lastPlayedAt: 5000 });
  expect(of(b!.id)).toMatchObject({ playCount: 0, lastPlayedAt: null });
  for (const track of rest)
    expect(of(track.id)).toMatchObject({ playCount: 0, lastPlayedAt: null });
  // the list reloads once for new plays, not for a skip or a resend
  expect(changes).toBe(2);
  const db = new Database(dbFile, { readonly: true });
  expect(
    db.prepare('select id, kind from play_events order by at').all(),
  ).toEqual([
    { id: 'e1', kind: 'play' },
    { id: 'e4', kind: 'skip' },
    { id: 'e6', kind: 'play' },
    { id: 'e2', kind: 'play' },
    { id: 'e3', kind: 'skip' },
  ]);
  db.close();
});

function playlistRows() {
  const db = new Database(dbFile, { readonly: true });
  try {
    return {
      seq: (db.prepare('select seq from sync_state').get() as { seq: number })
        .seq,
      playlists: db
        .prepare('select id, name, seq, removedAt from playlists order by id')
        .all() as {
        id: number;
        name: string;
        seq: number;
        removedAt: number | null;
      }[],
      entries: db
        .prepare(
          'select playlistId, position, trackId from playlist_tracks order by playlistId, position',
        )
        .all() as { playlistId: number; position: number; trackId: number }[],
    };
  } finally {
    db.close();
  }
}

test('a playlist keeps its order after a reorder and after reopening, each song once; each change takes one seq, the same list none', async () => {
  let changes = 0;
  library = openLibrary(dbFile, () => changes++);
  await library.settled();
  const [a, b, c] = library.view().tracks.map((track) => track.id);
  const before = playlistRows().seq;

  const id = library.createPlaylist('朝', [a!, b!, 9999 as TrackId, a!]);
  library.createPlaylist('夜');
  expect(playlistRows().seq).toBe(before + 2);
  expect(library.view().playlists).toEqual([
    // a song already in it is not added again
    { id, name: '朝', trackIds: [a, b], smart: false, rule: null },
    {
      id: expect.any(Number),
      name: '夜',
      trackIds: [],
      smart: false,
      rule: null,
    },
  ]);

  library.setPlaylistTracks(id, [b!, a!, c!]);
  library.renamePlaylist(id, '朝の曲');
  const after = playlistRows();
  expect(after.seq).toBe(before + 4);
  expect(after.playlists.find((p) => p.id === id)!.seq).toBe(before + 4);

  // the same order again, adding a song it has, and writes to a playlist that does not exist, change nothing
  const seen = changes;
  library.setPlaylistTracks(id, [b!, a!, c!]);
  library.setPlaylistTracks(id, [b!, a!, c!, a!]);
  library.renamePlaylist(9999 as PlaylistId, 'x');
  library.setPlaylistTracks(9999 as PlaylistId, [a!]);
  expect(playlistRows()).toEqual(after);
  expect(changes).toBe(seen);

  await library.close();
  library = undefined;
  await open();
  expect(library!.view().playlists[0]).toEqual({
    id,
    name: '朝の曲',
    trackIds: [b, a, c],
    smart: false,
    rule: null,
  });
  expect(
    playlistRows()
      .entries.filter((e) => e.playlistId === id)
      .map((e) => e.position),
  ).toEqual([0, 1, 2]);
});

test('a song deleted from disk leaves every playlist; positions stay dense and each playlist takes one seq', async () => {
  const lib = await open();
  const [first, second] = lib.view().playlists;
  const gone = first!.trackIds[1]!;
  lib.setPlaylistTracks(second!.id, [gone, first!.trackIds[0]!]);
  const before = playlistRows();
  const goneTrack = rows().tracks.find((track) => track.id === gone)!;
  unlinkSync(join(music, goneTrack.relPath));
  await rescan();

  const after = playlistRows();
  // the track's tombstone, and one each for the two playlists
  expect(after.seq).toBe(before.seq + 3);
  expect(after.playlists.map((p) => p.seq - before.seq).toSorted()).toEqual([
    2, 3,
  ]);
  expect(after.entries.some((e) => e.trackId === gone)).toBe(false);
  for (const { id } of after.playlists)
    expect(
      after.entries.filter((e) => e.playlistId === id).map((e) => e.position),
    ).toEqual(
      after.entries.filter((e) => e.playlistId === id).map((_, i) => i),
    );
  expect(lib.view().playlists.map((p) => p.trackIds)).toEqual([
    first!.trackIds.filter((t) => t !== gone),
    [first!.trackIds[0]],
  ]);
});

test('deleting a playlist leaves a tombstone with one seq and keeps its songs in the library', async () => {
  const lib = await open();
  const [doomed, kept] = lib.view().playlists;
  const songs = lib.view().tracks.length;
  const before = playlistRows();
  lib.deletePlaylist(doomed!.id);
  lib.deletePlaylist(doomed!.id);
  const after = playlistRows();
  expect(after.seq).toBe(before.seq + 1);
  expect(after.playlists.find((p) => p.id === doomed!.id)).toMatchObject({
    seq: after.seq,
    removedAt: expect.any(Number),
  });
  expect(after.entries.some((e) => e.playlistId === doomed!.id)).toBe(false);
  expect(lib.view().playlists).toEqual([kept]);
  expect(lib.view().tracks).toHaveLength(songs);
});

test('a playlist name is trimmed; empty, too long or not text is refused', () => {
  expect(parsePlaylistName('  朝の曲 ')).toBe('朝の曲');
  expect(parsePlaylistName('あ'.repeat(100))).toHaveLength(100);
  expect(() => parsePlaylistName('   ')).toThrow(/1〜100/);
  expect(() => parsePlaylistName('あ'.repeat(101))).toThrow(/1〜100/);
  expect(() => parsePlaylistName(42)).toThrow(/text/);
});

const often: SmartQuery = {
  match: 'all',
  rules: [{ field: 'playCount', op: 'atLeast', value: 1 }],
  sort: { by: 'lastPlayedAt', desc: true },
  limit: null,
};

test('a smart playlist: making it and each new rule take one seq, the same rule none; it takes no songs; the rule survives reopening', async () => {
  let changes = 0;
  library = openLibrary(dbFile, () => changes++);
  await library.settled();
  const [a] = library.view().tracks.map((track) => track.id);
  const manual = library.createPlaylist('手で選ぶ', [a!]);
  const before = playlistRows();

  const id = library.createSmartPlaylist('よく聴く', often);
  expect(playlistRows().seq).toBe(before.seq + 1);
  const jazz: SmartQuery = {
    ...often,
    match: 'any',
    rules: [{ field: 'genre', op: 'is', value: 'Jazz' }],
    limit: 10,
  };
  library.setSmartQuery(id, jazz);
  const after = playlistRows();
  expect(after.seq).toBe(before.seq + 2);
  expect(after.playlists.find((p) => p.id === id)!.seq).toBe(after.seq);

  // the same rule again, songs sent to a smart playlist, a rule sent to a manual or missing one: no write
  const seen = changes;
  library.setSmartQuery(id, jazz);
  library.setPlaylistTracks(id, [a!]);
  library.setSmartQuery(manual, often);
  library.setSmartQuery(9999 as PlaylistId, often);
  expect(playlistRows()).toEqual(after);
  expect(changes).toBe(seen);

  await library.close();
  library = undefined;
  const lib = await open();
  const view = lib.view().playlists;
  expect(view.find((p) => p.id === id)).toEqual({
    id,
    name: 'よく聴く',
    trackIds: [],
    smart: true,
    rule: jazz,
  });
  expect(view.find((p) => p.id === manual)).toEqual({
    id: manual,
    name: '手で選ぶ',
    trackIds: [a],
    smart: false,
    rule: null,
  });
});

test('a stored rule that does not parse reads as a smart playlist with no rule, until a new one is set', async () => {
  const lib = await open();
  const { id } = lib.view().playlists.find((p) => p.smart)!;
  const db = new Database(dbFile);
  db.prepare('update playlists set rule = ? where id = ?').run('{"match":', id);
  db.close();
  expect(lib.view().playlists.find((p) => p.id === id)).toMatchObject({
    smart: true,
    rule: null,
    trackIds: [],
  });
  lib.setSmartQuery(id, often);
  expect(lib.view().playlists.find((p) => p.id === id)!.rule).toEqual(often);
});

/** A DB file as the app left it when `tag` was its last migration, open for old rows to be put in. */
function dbAsOf(dir: string, tag: string) {
  const migrations = join(dir, 'drizzle');
  cpSync(
    join(
      dirname(
        createRequire(import.meta.url).resolve('@tonic/core/package.json'),
      ),
      'drizzle',
    ),
    migrations,
    { recursive: true },
  );
  const journal = join(migrations, 'meta', '_journal.json');
  const all = JSON.parse(readFileSync(journal, 'utf8')) as {
    entries: { tag: string }[];
  };
  const upTo = all.entries.findIndex((e) => e.tag === tag);
  writeFileSync(
    journal,
    JSON.stringify({ ...all, entries: all.entries.slice(0, upTo + 1) }),
  );
  const file = join(dir, 'library.db');
  const sqlite = new Database(file);
  migrate(drizzle(sqlite), { migrationsFolder: migrations });
  return { file, sqlite };
}

test('opening a library made before smart playlists dates each song from its file time', () => {
  const dir = join(work, 'before-smart');
  const { file, sqlite } = dbAsOf(dir, '0001_playlists');
  sqlite
    .prepare('insert into roots (id, path) values (1, ?)')
    .run(join(dir, 'gone'));
  sqlite
    .prepare(
      `insert into tracks (rootId, relPath, size, mtimeMs, format, title, durationMs)
       values (1, 'a.flac', 1, 1700000000123.75, 'flac', 'A', 1000)`,
    )
    .run();
  sqlite
    .prepare(`insert into playlists (name, createdAt, seq) values ('朝', 1, 0)`)
    .run();
  sqlite.close();

  library = openLibrary(file, () => {});
  expect(library.view().tracks).toMatchObject([
    { title: 'A', addedAt: 1_700_000_000_123 },
  ]);
  expect(library.view().playlists).toMatchObject([
    { name: '朝', smart: false, rule: null },
  ]);
});

test('a long Opus song that an older version listed as 0:00 gets its length, and keeps its id', async () => {
  const dir = join(work, 'zero-length');
  const folder = join(dir, 'music');
  await makeFixtureLibrary(folder, { count: 1, from: 2, seconds: 30 });
  const { relPath } = fixtureTrack(2);
  const { size, mtimeMs } = statSync(join(folder, relPath));
  const { file, sqlite } = dbAsOf(dir, '0002_smart_playlists');
  sqlite.prepare('insert into roots (id, path) values (1, ?)').run(folder);
  sqlite
    .prepare(
      `insert into tracks (id, rootId, relPath, size, mtimeMs, format, title, durationMs, addedAt)
       values (7, 1, ?, ?, ?, 'opus', 'Song 3', 0, 5)`,
    )
    .run(relPath, size, mtimeMs);
  sqlite.close();

  library = openLibrary(file, () => {});
  await library.settled();
  const [song, ...others] = library.view().tracks;
  expect(others).toEqual([]);
  expect(song).toMatchObject({ id: 7, title: 'Song 3', addedAt: 5 });
  expect(Math.round(song!.durationMs / 1000)).toBe(30);
}, 60_000);

test('an .mp4 with only sound is a song that can be edited; one with video is not a song', async () => {
  const folder = join(work, 'mp4');
  await makeFixtureLibrary(folder, { count: 1, from: 1, seconds: 2 });
  const m4a = join(folder, fixtureTrack(1).relPath);
  const mp4 = join(folder, 'song.MP4');
  renameSync(m4a, mp4);
  execFileSync(ffmpeg as unknown as string, [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:d=2', '-i', mp4],
    ...['-map', '0:v', '-map', '1:a', '-c:a', 'copy'],
    join(folder, 'clip.mp4'),
  ]);

  library = openLibrary(join(work, 'mp4.db'), () => {});
  expect(await library.addRoot(folder)).toBe(null);
  await library.settled();
  const [song, ...others] = library.view().tracks;
  expect(others).toEqual([]);
  expect(song).toMatchObject({ title: 'Song 2' });

  await library.editTags([song!.id], { title: 'New title' });
  expect(library.view().tracks).toMatchObject([
    { id: song!.id, title: 'New title' },
  ]);
}, 60_000);

test('removing a folder leaves its files alone; adding it again brings back its songs with their play counts', async () => {
  const folder = join(work, 'removable');
  await makeFixtureLibrary(folder, { count: 2, seconds: 2 });
  const files = () =>
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return [path, readFileSync(path).toString('base64')];
      })
      .toSorted(([a], [b]) => a!.localeCompare(b!));
  const before = files();
  library = openLibrary(join(work, 'removable.db'), () => {});
  expect(await library.addRoot(folder)).toBe(null);
  await library.settled();
  const [a, b] = library.view().tracks;
  library.record([
    { id: 'r1', trackId: a!.id, kind: 'play', at: 1000, source: 'pc' },
  ]);
  const list = library.createPlaylist('both', [a!.id, b!.id]);
  const entries = () =>
    library!.view().playlists.find((p) => p.id === list)!.trackIds;
  // each change takes its own seq above every earlier one, so the phone pages through all of them
  const seqs = () => {
    const db = new Database(join(work, 'removable.db'), { readonly: true });
    try {
      return db.prepare('select seq from tracks order by seq').pluck().all();
    } finally {
      db.close();
    }
  };
  const seqBefore = Math.max(...(seqs() as number[]));

  await library.removeRoot(folder);
  const removedSeqs = seqs() as number[];
  expect(new Set(removedSeqs).size).toBe(2);
  expect(Math.min(...removedSeqs)).toBeGreaterThan(seqBefore);
  expect(library.view()).toMatchObject({ roots: [], tracks: [] });
  expect(entries()).toEqual([]);
  expect(files()).toEqual(before);

  expect(await library.addRoot(folder)).toBe(null);
  await library.settled();
  const back = library.view().tracks;
  expect(library.view().roots).toEqual([folder]);
  expect(back.map((track) => track.id).toSorted()).toEqual(
    [a!.id, b!.id].toSorted(),
  );
  expect(back.find((track) => track.id === a!.id)).toMatchObject({
    playCount: 1,
    lastPlayedAt: 1000,
  });
  // the playlists do not get them back: the dialog said they would leave
  expect(entries()).toEqual([]);
  expect(files()).toEqual(before);
}, 60_000);

/** A library of its own over a new folder of `count` songs, with the folder added and hashed. */
async function removable(name: string, count = 3, seconds = 1) {
  const folder = join(work, name);
  await makeFixtureLibrary(folder, { count, seconds });
  library = openLibrary(join(work, `${name}.db`), () => {});
  expect(await library.addRoot(folder)).toBe(null);
  await library.settled();
  return { folder, library };
}

test('a folder check records its completion and sees removals already queued', async () => {
  const { folder, library } = await removable('check-folders', 1);
  expect(library.view().lastCheckedAt).toBeNull();
  const offline = `${folder}-offline`;
  renameSync(folder, offline);
  await library.checkFolders();
  expect(library.view().lastCheckedAt).toBeNull();
  renameSync(offline, folder);

  const started = Date.now();
  await library.checkFolders();
  const checked = library.view().lastCheckedAt;
  expect(checked).toBeGreaterThanOrEqual(started);

  const removing = library.removeRoot(folder);
  await library.checkFolders();
  await removing;
  expect(library.view()).toMatchObject({
    roots: [],
    tracks: [],
    lastCheckedAt: checked,
  });
});

test('songs from a removed folder are no longer listed for a phone that holds them', async () => {
  const { folder, library } = await removable('removed-gone');
  const ids = library.view().tracks.map((track) => track.id);
  await library.removeRoot(folder);
  // the drive was unplugged, or the folder moved away, before the phone synced
  renameSync(folder, `${folder}-gone`);
  expect(library.syncTracks(ids)).toEqual([]);
}, 60_000);

test('removing a folder while its songs are hashing, then adding it again, hashes them all', async () => {
  const folder = join(work, 'removed-hashing');
  await makeFixtureLibrary(folder, { count: 6, seconds: 5 });
  const db = join(work, 'removed-hashing.db');
  library = openLibrary(db, () => {});
  // addRoot resolves once the songs are listed; their hashes are still on the way
  expect(await library.addRoot(folder)).toBe(null);
  await library.removeRoot(folder);
  await library.settled();
  expect(await library.addRoot(folder)).toBe(null);
  await library.settled();
  const ids = library.view().tracks.map((track) => track.id);
  expect(ids).toHaveLength(6);
  expect(library.syncTracks(ids)).toHaveLength(6);
}, 60_000);

test('a folder whose child was added after it was removed cannot come back over the child', async () => {
  const { folder, library } = await removable('removed-parent');
  const child = join(folder, fixtureTrack(0).relPath.split('/')[0]!);
  await library.removeRoot(folder);
  expect(await library.addRoot(child)).toBe(null);
  await library.settled();
  expect(await library.addRoot(folder)).toMatch(/重なる/);
  await library.settled();
  expect(library.view().roots).toEqual([child]);
  expect(library.view().tracks).toHaveLength(3);
}, 60_000);

test('adding a folder again while its removal is still queued brings it back', async () => {
  const { folder, library } = await removable('removed-queued');
  const ids = library.view().tracks.map((track) => track.id);
  const removing = library.removeRoot(folder);
  expect(await library.addRoot(folder)).toBe(null);
  await removing;
  await library.settled();
  expect(library.view().roots).toEqual([folder]);
  expect(
    library
      .view()
      .tracks.map((track) => track.id)
      .toSorted(),
  ).toEqual(ids.toSorted());
}, 60_000);

test('a phone playlist received before drafts were kept stays as the PC has it when sent again', async () => {
  const lib = await open();
  await rescan();
  const [a, b] = lib.view().tracks.map(({ id }) => id);
  const id = crypto.randomUUID();
  const first = lib.importPhonePlaylist(id, '朝', [a!], 1);
  const db = new Database(dbFile);
  db.prepare('update phone_playlist_links set draft = null where id = ?').run(
    id,
  );
  db.close();
  lib.setPlaylistTracks(first.playlistId, [b!]);
  expect(lib.importPhonePlaylist(id, '夜', [a!, b!], 2)).toMatchObject({
    playlistId: first.playlistId,
    dropped: 0,
  });
  expect(
    lib.view().playlists.find((p) => p.id === first.playlistId),
  ).toMatchObject({ name: '朝', trackIds: [b] });
});
