import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createAdaptorServer } from '@hono/node-server';
import { albumKey, emptySelection, newSmartQuery } from '@tonic/core';
import {
  parseTrackList,
  type SyncProgress,
  type SyncTrack,
} from '@tonic/core/sync';
import Database from 'better-sqlite3';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest';

import {
  fixtureTrack,
  makeFixtureLibrary,
} from '../../../scripts/make-fixture-library.ts';
import { openLibrary, type Library } from '../library/library.ts';
import { openPairing } from './pairing.ts';
import { syncApp, type SyncHost } from './server.ts';

import type { AddressInfo } from 'node:net';

// the real thing, recorded: the close test asks the handle it gave out
vi.mock('node:fs/promises', { spy: true });

const work = mkdtempSync(join(tmpdir(), 'tonic-server-'));
const music = join(work, 'music');
const dbFile = join(work, 'library.db');
// Song 1-10 are Album 1, Song 11 and 12 Album 2
const album = (no: number) =>
  albumKey({ album: `Album ${no}`, albumArtist: 'Aoi Hoshino', artist: null })!;
const sha256 = (data: Uint8Array) =>
  createHash('sha256').update(data).digest('hex');

let library: Library;

beforeAll(async () => {
  await makeFixtureLibrary(music, { count: 12, seconds: 2 });
  library = openLibrary(dbFile, () => {});
  await library.addRoot(music);
  await library.settled();
}, 60_000);

afterAll(async () => {
  await library.close();
  rmSync(work, { recursive: true, force: true });
});

let selection: ReturnType<SyncHost['selection']> = emptySelection;
beforeEach(() => {
  selection = emptySelection;
});

function setup(change: Partial<SyncHost['library']> = {}) {
  const pairing = openPairing(
    join(mkdtempSync(join(work, 'pairing-')), 'pairing.json'),
  );
  const token = pairing.redeem(pairing.issueCode().code, 'XQ-FS44')!;
  const onProgress = vi.fn<SyncHost['onProgress']>();
  const app = syncApp(pairing, 'DESK', {
    library: {
      view: library.view,
      syncTracks: library.syncTracks,
      syncRemovals: library.syncRemovals,
      pathOf: library.pathOf,
      ...change,
    },
    selection: () => selection,
    onPaired: () => {},
    onStorage: () => {},
    onProgress,
  });
  const headers = { authorization: `Bearer ${token}` };
  const get = (path: string) => app.request(path, { headers });
  const snapshot = async () =>
    parseTrackList(await (await get('/v1/tracks')).json())!;
  const list = async () => (await snapshot()).tracks;
  return { app, headers, get, list, snapshot, onProgress };
}

const titles = (tracks: SyncTrack[]) => tracks.map(({ title }) => title);

test('none of the song routes answers without a token', async () => {
  const { app, onProgress } = setup();
  expect((await app.request('/v1/tracks')).status).toBe(401);
  expect((await app.request('/v1/files/1')).status).toBe(401);
  const progress = await app.request('/v1/progress', { method: 'POST' });
  expect(progress.status).toBe(401);
  expect(onProgress).not.toHaveBeenCalled();
});

describe('GET /v1/tracks', () => {
  test('sends explicit removals and withdraws them when the album is selected again', async () => {
    const { snapshot, list } = setup();
    selection = { playlists: [], albums: [album(2)] };
    const sent = await list();
    selection = emptySelection;
    expect(await snapshot()).toMatchObject({
      tracks: [],
      removed: expect.arrayContaining(
        sent.map(({ id, hash }) => ({ id, hash })),
      ),
    });
    selection = { playlists: [], albums: [album(2)] };
    const { removed } = await snapshot();
    for (const { id } of sent)
      expect(removed).not.toContainEqual(expect.objectContaining({ id }));
  });

  test('reports a tombstone while its album is still chosen', async () => {
    const { snapshot } = setup();
    selection = { playlists: [], albums: [album(2)] };
    const [track] = (await snapshot()).tracks;
    const db = new Database(dbFile);
    const mark = db.prepare('update tracks set removedAt = ? where id = ?');
    mark.run(Date.now(), track!.id);
    try {
      const { tracks, removed } = await snapshot();
      expect(tracks.map(({ id }) => id)).not.toContain(track!.id);
      expect(removed).toContainEqual({ id: track!.id, hash: track!.hash });
    } finally {
      mark.run(null, track!.id);
      db.close();
    }
  });

  test('sends no removals for an unreadable selection or an unavailable library root', async () => {
    const { snapshot } = setup();
    selection = null;
    expect(await snapshot()).toEqual({ tracks: [], removed: [] });
    selection = emptySelection;
    const db = new Database(dbFile);
    const rename = db.prepare('update roots set path = ? where path = ?');
    const unavailable = join(work, 'unavailable');
    rename.run(unavailable, music);
    try {
      expect(await snapshot()).toEqual({
        tracks: [],
        removed: [],
        playlists: [],
      });
    } finally {
      rename.run(music, unavailable);
      db.close();
    }
  });

  test('lists only the chosen songs, those of an album chosen later too', async () => {
    const { list } = setup();
    expect(await list()).toEqual([]);

    selection = { playlists: [], albums: [album(2)] };
    expect(titles(await list()).toSorted()).toEqual(['Song 11', 'Song 12']);

    // Album 1 came into the library before that list was made
    selection = { playlists: [], albums: [album(2), album(1)] };
    const tracks = await list();
    expect(titles(tracks).toSorted()).toEqual(
      Array.from({ length: 12 }, (_, i) => `Song ${i + 1}`).toSorted(),
    );
    expect(tracks.find(({ title }) => title === 'Song 4')).toMatchObject({
      format: 'flac',
      size: readFileSync(join(music, fixtureTrack(3).relPath)).length,
      hash: sha256(readFileSync(join(music, fixtureTrack(3).relPath))),
      artist: 'Aoi Hoshino',
      album: 'Album 1',
      trackNo: 4,
    });
  });

  test('sends the chosen playlists as they are on the PC now', async () => {
    const { snapshot } = setup();
    const [a, b, c] = library.view().tracks.map(({ id }) => id);
    const manual = library.createPlaylist('Manual', [c!, a!, b!]);
    const smart = library.createSmartPlaylist('Smart', {
      match: 'all',
      rules: [],
      sort: { by: 'title', desc: true },
      limit: 2,
    });
    const unchosen = library.createPlaylist('Unchosen', [a!]);
    const deleted = library.createPlaylist('Deleted', [a!]);
    library.deletePlaylist(deleted);
    selection = { playlists: [deleted, smart, manual], albums: [] };
    try {
      const { tracks, playlists } = await snapshot();
      expect(playlists).toEqual([
        { id: manual, name: 'Manual', trackIds: [c, a, b] },
        { id: smart, name: 'Smart', trackIds: expect.any(Array) },
      ]);
      const titleOf = new Map(tracks.map(({ id, title }) => [id, title]));
      expect(playlists![1]!.trackIds.map((id) => titleOf.get(id))).toEqual([
        'Song 12',
        'Song 11',
      ]);
      library.renamePlaylist(manual, 'Renamed');
      library.setPlaylistTracks(manual, [b!, a!]);
      selection = { playlists: [manual], albums: [] };
      expect((await snapshot()).playlists).toEqual([
        { id: manual, name: 'Renamed', trackIds: [b, a] },
      ]);
    } finally {
      for (const id of [manual, smart, unchosen]) library.deletePlaylist(id);
    }
  });

  test('says nothing about the playlists when the rule of a chosen one cannot be read', async () => {
    const { snapshot } = setup();
    const smart = library.createSmartPlaylist('Smart', newSmartQuery);
    const manual = library.createPlaylist('Manual');
    const db = new Database(dbFile);
    db.prepare("update playlists set rule = '{' where id = ?").run(smart);
    db.close();
    try {
      selection = { playlists: [smart, manual], albums: [album(2)] };
      const unreadable = await snapshot();
      expect(titles(unreadable.tracks)).toHaveLength(2);
      expect(unreadable).not.toHaveProperty('playlists');
      expect(unreadable.removed).toEqual([]);
      selection = { playlists: [manual], albums: [album(2)] };
      expect((await snapshot()).playlists).toHaveLength(1);
    } finally {
      for (const id of [smart, manual]) library.deletePlaylist(id);
    }
  });

  test('leaves out a song whose hash is not in yet', async () => {
    const { list, snapshot } = setup();
    selection = { playlists: [], albums: [album(2)] };
    const db = new Database(dbFile);
    const hash = db
      .prepare("select hash from tracks where title = 'Song 11'")
      .pluck()
      .get();
    const setHash = db.prepare(
      "update tracks set hash = ? where title = 'Song 11'",
    );
    setHash.run(null);
    expect(titles(await list())).toEqual(['Song 12']);
    expect(
      (await snapshot()).removed?.every(
        ({ hash: removedHash }) => removedHash !== null,
      ),
    ).toBe(true);
    setHash.run(hash);
    db.close();
    expect(await list()).toHaveLength(2);
  });
});

describe('GET /v1/files/:id', () => {
  test('sends the bytes the listed hash was made from', async () => {
    const { list, get } = setup();
    selection = { playlists: [], albums: [album(1)] };
    const tracks = await list();
    expect(tracks).toHaveLength(10);
    for (const { id, hash, size } of tracks) {
      const response = await get(`/v1/files/${id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-length')).toBe(String(size));
      expect(sha256(await response.bytes())).toBe(hash);
    }
  });

  test('404 for a song that is unknown, removed or unreadable', async () => {
    const id = library.view().tracks[0]!.id;
    const { get } = setup();
    expect((await get('/v1/files/9999')).status).toBe(404);
    expect((await get('/v1/files/x')).status).toBe(404);
    expect((await get(`/v1/files/${id}`)).status).toBe(200);

    const db = new Database(dbFile);
    const remove = db.prepare('update tracks set removedAt = ? where id = ?');
    remove.run(Date.now(), id);
    expect((await get(`/v1/files/${id}`)).status).toBe(404);
    remove.run(null, id);
    db.close();

    const gone = setup({ pathOf: () => join(work, 'gone.flac') });
    expect((await gone.get(`/v1/files/${id}`)).status).toBe(404);
  });

  test('a phone that goes away halfway leaves the file closed', async () => {
    const big = join(work, 'big.flac');
    writeFileSync(big, Buffer.alloc(64_000_000));
    const id = library.view().tracks[0]!.id;
    const { app, headers } = setup({ pathOf: () => big });
    const server = createAdaptorServer({ fetch: app.fetch });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;

    const phone = new AbortController();
    const response = await fetch(`http://127.0.0.1:${port}/v1/files/${id}`, {
      headers,
      signal: phone.signal,
    });
    const { value } = await response.body!.getReader().read();
    expect(value!.length).toBeGreaterThan(0);
    const file = await vi.mocked(open).mock.results.at(-1)!.value;
    expect(file.fd).toBeGreaterThan(0);
    phone.abort();
    await expect.poll(() => file.fd).toBe(-1);
    server.close();
  });
});

describe('POST /v1/progress', () => {
  const progress: SyncProgress = {
    run: '0b7e2c4a-1f3d-4e5f-8a9b-0c1d2e3f4a5b',
    state: 'running',
    done: 1,
    total: 2,
    failed: 0,
    bytes: 100,
  };

  test('passes on the report with the name of the phone that sent it', async () => {
    const { app, headers, onProgress } = setup();
    const post = (body: string) =>
      app.request('/v1/progress', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body,
      });
    for (const bad of ['{', '{}', JSON.stringify({ ...progress, done: -1 })])
      expect((await post(bad)).status).toBe(400);
    expect(onProgress).not.toHaveBeenCalled();
    expect((await post(JSON.stringify(progress))).status).toBe(204);
    expect(onProgress.mock.calls).toEqual([['XQ-FS44', progress]]);
  });
});
