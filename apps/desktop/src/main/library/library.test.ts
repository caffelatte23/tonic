import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  unlinkSync,
  utimesSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';

import Database from 'better-sqlite3';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';

import {
  fixtureTrack,
  makeFixtureLibrary,
} from '../../../scripts/make-fixture-library.ts';
import { openLibrary, type Library } from './library.ts';

import type { TrackId } from '@tonic/core';

type Row = {
  id: number;
  relPath: string;
  title: string;
  hash: string | null;
  seq: number;
  removedAt: number | null;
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
          'select id, relPath, title, hash, seq, removedAt from tracks order by id',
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
  expect(await lib.addRoot(music)).toBe(null);
  expect(
    lib
      .view()
      .tracks.map((t) => t.title)
      .toSorted(),
  ).toEqual(paths.map((_, i) => `Song ${i + 1}`).toSorted());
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
  expect(changed).toMatchObject({ id: target.id, title: 'Song 5' });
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

test('plays are counted per song with the latest time; skips and a resent play are not counted again', async () => {
  let changes = 0;
  library = openLibrary(dbFile, () => changes++);
  await library.settled();
  const [a, b, ...rest] = library.view().tracks;
  const event = (
    id: string,
    trackId: TrackId,
    kind: 'play' | 'skip',
    at: number,
  ) => ({ id, trackId, kind, at, source: 'pc' as const });
  library.record(event('e1', a!.id, 'play', 1000));
  library.record(event('e2', a!.id, 'play', 5000));
  library.record(event('e2', a!.id, 'play', 5000));
  library.record(event('e3', a!.id, 'skip', 9000));
  library.record(event('e4', b!.id, 'skip', 2000));

  const view = library.view().tracks;
  const of = (id: TrackId) => view.find((track) => track.id === id)!;
  expect(of(a!.id)).toMatchObject({ playCount: 2, lastPlayedAt: 5000 });
  expect(of(b!.id)).toMatchObject({ playCount: 0, lastPlayedAt: null });
  for (const track of rest)
    expect(of(track.id)).toMatchObject({ playCount: 0, lastPlayedAt: null });
  // the list reloads for a new play, not for a skip or a resend
  expect(changes).toBe(2);
  const db = new Database(dbFile, { readonly: true });
  expect(
    db.prepare('select id, kind from play_events order by at').all(),
  ).toEqual([
    { id: 'e1', kind: 'play' },
    { id: 'e4', kind: 'skip' },
    { id: 'e2', kind: 'play' },
    { id: 'e3', kind: 'skip' },
  ]);
  db.close();
});
