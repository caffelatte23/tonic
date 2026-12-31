import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';

import { createAdaptorServer } from '@hono/node-server';
import { albumKey, emptySelection, newSmartQuery } from '@tonic/core';
import {
  parseTrackList,
  isCoverId,
  type PlayReport,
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

import type { TrackId } from '@tonic/core';
import type { AddressInfo } from 'node:net';

// the real thing, recorded: the close test asks the handle it gave out
vi.mock('node:fs/promises', { spy: true });
vi.mock('node:os', { spy: true });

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
      importPhonePlaylist: library.importPhonePlaylist,
      applyPlaylistEdit: library.applyPlaylistEdit,
      byHash: library.byHash,
      importUpload: library.importUpload,
      view: library.view,
      syncTracks: library.syncTracks,
      pathOf: library.pathOf,
      hasCover: library.hasCover,
      record: library.record,
      ...change,
    },
    coverPath: (id) => join(work, `${id}.jpg`),
    saveSelection: (value) => {
      selection = value;
    },
    selection: () => selection,
    onPaired: () => {},
    onStorage: () => {},
    onProgress,
  });
  const headers = { authorization: `Bearer ${token}` };
  const get = (path: string) => app.request(path, { headers });
  const post = (path: string, body: string) =>
    app.request(path, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body,
    });
  const snapshot = async (heldTrackIds: TrackId[] = []) =>
    parseTrackList(
      await (await post('/v1/tracks', JSON.stringify({ heldTrackIds }))).json(),
    )!;
  const list = async () => (await snapshot()).tracks;
  return {
    pcId: pairing.pcId,
    app,
    headers,
    get,
    post,
    list,
    snapshot,
    onProgress,
  };
}

const titles = (tracks: SyncTrack[]) => tracks.map(({ title }) => title);

test.each([
  ['/v1/tracks', '{"heldTrackIds":[]}'],
  ['/v1/plays', '{"events":[]}'],
  ['/v1/storage', '{"freeBytes":1,"totalBytes":2}'],
  ['/v1/progress', '{}'],
])(
  '%s rejects a body over 4 MiB with or without Content-Length',
  async (path, json) => {
    const { app, headers } = setup();
    const body = json.padEnd(4 * 1024 * 1024 + 1);
    for (const length of [{}, { 'content-length': String(body.length) }]) {
      const response = await app.request(path, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json', ...length },
        body,
      });
      expect(response.status).toBe(413);
    }
  },
);

test('/v1/pair, open to anyone on the network, rejects a body over 4 KiB', async () => {
  const { app } = setup();
  const pair = (size: number, declared: boolean) => {
    const body = '{"code":"","deviceName":"XQ-FS44"}'.padEnd(size);
    return app.request('/v1/pair', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(declared && { 'content-length': String(size) }),
      },
      body,
    });
  };
  for (const declared of [true, false]) {
    expect((await pair(4 * 1024, declared)).status).toBe(401);
    expect((await pair(4 * 1024 + 1, declared)).status).toBe(413);
  }
});

test('none of the song routes answers without a token', async () => {
  const { app, onProgress } = setup();
  expect((await app.request('/v1/tracks', { method: 'POST' })).status).toBe(
    401,
  );
  expect((await app.request('/v1/files/1')).status).toBe(401);
  expect((await app.request(`/v1/covers/${'a'.repeat(64)}`)).status).toBe(401);
  const progress = await app.request('/v1/progress', { method: 'POST' });
  expect(progress.status).toBe(401);
  const plays = await app.request('/v1/plays', { method: 'POST' });
  expect(plays.status).toBe(401);
  expect(onProgress).not.toHaveBeenCalled();
});

test('serves only known cover IDs, with JPEG size and bytes', async () => {
  const id = 'a'.repeat(64);
  if (!isCoverId(id)) throw new Error('invalid fixture ID');
  const jpeg = Uint8Array.of(255, 216, 255, 217);
  writeFileSync(join(work, `${id}.jpg`), jpeg);
  const db = new Database(dbFile);
  const mark = db.prepare(
    'update tracks set coverId = ?, coverColor = ? where title = ?',
  );
  mark.run(id, '#123456', 'Song 11');
  try {
    const { get, list } = setup();
    selection = { playlists: [], albums: [album(2)] };
    expect(
      (await list()).find(({ title }) => title === 'Song 11'),
    ).toMatchObject({
      cover: { id, color: '#123456' },
      albumTrackCount: 2,
      playCount: 0,
    });
    const response = await get(`/v1/covers/${id}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect(response.headers.get('content-length')).toBe('4');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(jpeg);
    for (const invalid of [
      'b'.repeat(64),
      `${id}%2f..%2f480`,
      `${id}/480`,
      '%2e%2e%2f480',
    ])
      expect((await get(`/v1/covers/${invalid}`)).status).toBe(404);
  } finally {
    mark.run(null, null, 'Song 11');
    db.close();
  }
});

describe('POST /v1/tracks', () => {
  test('accepts 200,000 held track IDs and rejects any more', async () => {
    const { post } = setup();
    const heldTrackIds = Array.from({ length: 200_000 }, (_, i) => i + 1);
    expect(
      (await post('/v1/tracks', JSON.stringify({ heldTrackIds }))).status,
    ).toBe(200);
    heldTrackIds.push(200_001);
    expect(
      (await post('/v1/tracks', JSON.stringify({ heldTrackIds }))).status,
    ).toBe(400);
  });

  test.each(['{', '{}', '{"heldTrackIds":[0]}'])(
    'rejects an invalid request (%s)',
    async (body) => {
      const { post } = setup();
      expect((await post('/v1/tracks', body)).status).toBe(400);
    },
  );
  test('advertises current LAN addresses even if no music is selected', async () => {
    const { snapshot } = setup();
    const ipv4 = (address: string, internal = false) => ({
      address,
      internal,
      family: 'IPv4' as const,
      netmask: '255.255.255.0',
      cidr: `${address}/24`,
      mac: '00:00:00:00:00:00',
    });
    vi.mocked(networkInterfaces).mockReturnValueOnce({
      'Wi-Fi': [ipv4('192.168.1.2')],
      Ethernet: [ipv4('192.168.1.3'), ipv4('169.254.1.3')],
      Loopback: [ipv4('127.0.0.1', true)],
      'vEthernet (WSL)': [ipv4('172.16.1.1')],
      'Work VPN': [ipv4('10.1.1.1')],
    });
    expect(await snapshot()).toMatchObject({
      tracks: [],
      lanAddresses: ['192.168.1.2', '192.168.1.3'],
    });
    vi.mocked(networkInterfaces).mockReturnValueOnce({
      Ethernet: [ipv4('192.168.1.3')],
    });
    expect((await snapshot()).lanAddresses).toEqual(['192.168.1.3']);
  });

  test('includes unselected songs only for metadata and only when held', async () => {
    const { snapshot, list } = setup();
    selection = { playlists: [], albums: [album(2)] };
    const sent = await list();
    const [held] = sent;
    selection = emptySelection;
    expect(await snapshot()).toMatchObject({
      tracks: [],
      metadataOnly: [],
    });
    expect(await snapshot([held!.id, held!.id])).toMatchObject({
      tracks: [],
      metadataOnly: [held],
      playlists: [],
    });
    selection = null;
    expect(await snapshot([held!.id])).toMatchObject({
      tracks: [],
      metadataOnly: [held],
    });
    selection = { playlists: [], albums: [album(2)] };
    expect(await snapshot([held!.id])).toMatchObject({
      tracks: sent,
      metadataOnly: [],
    });
  });

  test('does not send metadata for a PC-removed song even if it is held', async () => {
    const { snapshot } = setup();
    selection = { playlists: [], albums: [album(2)] };
    const [track] = (await snapshot()).tracks;
    const db = new Database(dbFile);
    const mark = db.prepare('update tracks set removedAt = ? where id = ?');
    mark.run(Date.now(), track!.id);
    try {
      const { tracks, metadataOnly } = await snapshot([track!.id]);
      expect(tracks.map(({ id }) => id)).not.toContain(track!.id);
      expect(metadataOnly).toEqual([]);
    } finally {
      mark.run(null, track!.id);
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
        { id: manual, name: 'Manual', trackIds: [c, a, b], smart: false },
        { id: smart, name: 'Smart', trackIds: expect.any(Array), smart: true },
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
        { id: manual, name: 'Renamed', trackIds: [b, a], smart: false },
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
      selection = { playlists: [manual], albums: [album(2)] };
      expect((await snapshot()).playlists).toHaveLength(1);
    } finally {
      for (const id of [smart, manual]) library.deletePlaylist(id);
    }
  });

  test('leaves out a song whose hash is not in yet', async () => {
    const { list } = setup();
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
    const readable = await get(`/v1/files/${id}`);
    expect(readable.status).toBe(200);
    await readable.body?.cancel();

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
    const { post, onProgress } = setup();
    for (const bad of ['{', '{}', JSON.stringify({ ...progress, done: -1 })])
      expect((await post('/v1/progress', bad)).status).toBe(400);
    expect(onProgress).not.toHaveBeenCalled();
    const good = await post('/v1/progress', JSON.stringify(progress));
    expect(good.status).toBe(204);
    expect(onProgress.mock.calls).toEqual([['XQ-FS44', progress]]);
  });
});

describe('POST /v1/plays', () => {
  const playsOf = (id: TrackId) => {
    const { playCount, lastPlayedAt } = library
      .view()
      .tracks.find((track) => track.id === id)!;
    return { playCount, lastPlayedAt };
  };
  const event = (
    trackId: number,
    kind: 'play' | 'skip',
    at: number,
  ): PlayReport['events'][number] => ({
    id: crypto.randomUUID(),
    trackId: trackId as TrackId,
    kind,
    at,
  });

  test('counts what the phone played once, however often it comes, and confirms it every time', async () => {
    const { post } = setup();
    const [a, b] = library.view().tracks.map(({ id }) => id);
    const track = library.view().tracks[0]!;
    const lookup = await post(
      '/v1/phone-track-ids',
      JSON.stringify([track, { ...track, title: 'Unknown phone song' }]),
    );
    expect(await lookup.json()).toEqual([a, null]);
    const body = JSON.stringify({
      events: [
        event(a!, 'play', 1000),
        // no such song: the rest must not wait for it forever
        event(9999, 'play', 1500),
        event(a!, 'play', 3000),
        event(b!, 'skip', 2000),
      ],
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await post('/v1/plays', body)).status).toBe(204);
      expect(playsOf(a!)).toEqual({ playCount: 2, lastPlayedAt: 3000 });
      expect(playsOf(b!)).toEqual({ playCount: 0, lastPlayedAt: null });
    }
  });

  test('keeps the play of a song that was removed from the PC since', async () => {
    const { post } = setup();
    const id = library.view().tracks[2]!.id;
    const db = new Database(dbFile);
    const mark = db.prepare('update tracks set removedAt = ? where id = ?');
    mark.run(Date.now(), id);
    const body = JSON.stringify({ events: [event(id, 'play', 1000)] });
    expect((await post('/v1/plays', body)).status).toBe(204);
    mark.run(null, id);
    db.close();
    expect(playsOf(id)).toEqual({ playCount: 1, lastPlayedAt: 1000 });
  });

  test('stores nothing from a body that is wrong anywhere', async () => {
    const { post } = setup();
    const id = library.view().tracks[3]!.id;
    const good = event(id, 'play', 1000);
    const wrong = [
      { ...good, id: 'x' },
      { ...good, trackId: 0 },
      { ...good, kind: 'like' },
      { ...good, at: -1 },
    ].map((bad) => JSON.stringify({ events: [good, bad] }));
    for (const bad of ['{', '{}', ...wrong])
      expect((await post('/v1/plays', bad)).status).toBe(400);
    expect(playsOf(id)).toEqual({ playCount: 0, lastPlayedAt: null });
  });
});

test('hash lookup and verified upload with unknown size', async () => {
  const { app, headers, post } = setup();
  const bytes = readFileSync(join(music, fixtureTrack(3).relPath));
  const hash = sha256(bytes);
  const wrong = '0'.repeat(64);
  const lookup = await post(
    '/v1/track-by-hash',
    JSON.stringify({ hashes: [hash, wrong] }),
  );
  expect(await lookup.json()).toEqual([expect.any(Number), null]);
  const upload = (digest?: string) =>
    app.request('/v1/upload', {
      method: 'POST',
      headers: {
        ...headers,
        'x-tonic-song': encodeURIComponent(
          JSON.stringify({
            fileName: 'song.flac',
            artist: null,
            albumArtist: null,
            album: null,
            size: null,
            sha256: digest,
          }),
        ),
      },
      body: new Uint8Array(bytes),
    });
  expect((await upload()).status).toBe(400);
  expect((await upload(wrong)).status).toBe(400);
  const response = await upload(hash);
  expect(response.status).toBe(200);
  const { id } = (await response.json()) as { id: TrackId };
  expect(library.syncTracks([id])[0]?.hash).toBe(hash);
  expect(await (await upload(hash)).json()).toEqual({ id });
});

test('a phone playlist survives a retry and joins the selection in order', async () => {
  const { pcId, post, snapshot } = setup();
  const [one, two] = library.view().tracks;
  const body = JSON.stringify({
    id: crypto.randomUUID(),
    name: '朝',
    songs: [
      { id: two!.id, pcId },
      { ...one, id: undefined },
      { id: one!.id, pcId: crypto.randomUUID() },
      { ...one, id: undefined, title: 'absent' },
    ],
  });
  const send = async () => (await post('/v1/phone-playlist', body)).json();
  const before = library.view().playlists.length;
  const receipt = await send();
  expect(receipt).toMatchObject({ dropped: 2 });
  selection = emptySelection;
  expect(await send()).toEqual(receipt);
  expect(library.view().playlists).toHaveLength(before + 1);
  expect((await snapshot()).playlists).toMatchObject([
    { name: '朝', trackIds: [two!.id, one!.id] },
  ]);
});

test('a draft edited after a lost reply updates the same PC playlist', async () => {
  const { pcId, post, snapshot } = setup();
  const [a, b, c] = library.view().tracks;
  const id = crypto.randomUUID();
  const send = async (name: string, ids: TrackId[]) => {
    const songs = ids.map((trackId) => ({ id: trackId, pcId }));
    return (
      await post('/v1/phone-playlist', JSON.stringify({ id, name, songs }))
    ).json();
  };
  const before = library.view().playlists.length;
  await send('Morning', [a!.id, b!.id]);
  const playlistId = selection!.playlists[0]!;
  const retry = await send('Evening', [c!.id, b!.id, 999999 as TrackId]);
  expect((await snapshot()).playlists).toMatchObject([
    { name: 'Evening', trackIds: [c!.id, b!.id] },
  ]);
  expect(retry).toEqual({ playlistId, dropped: 1 });
  expect(library.view().playlists).toHaveLength(before + 1);
  library.renamePlaylist(playlistId, 'PC');
  library.setPlaylistTracks(playlistId, [b!.id]);
  expect(await send('Evening', [c!.id, b!.id, 999999 as TrackId])).toEqual(
    retry,
  );
  expect((await snapshot()).playlists).toMatchObject([
    { name: 'PC', trackIds: [b!.id] },
  ]);
});

test('a phone edit merges with what changed on the PC, and a retry changes nothing', async () => {
  const { post, snapshot } = setup();
  const [a, b, c, d, e] = library.view().tracks.map(({ id }) => id) as [
    TrackId,
    TrackId,
    TrackId,
    TrackId,
    TrackId,
  ];
  const playlistId = library.createPlaylist('朝', [a, b, c]);
  selection = { ...emptySelection, playlists: [playlistId] };
  const songs = async () => (await snapshot()).playlists?.[0]?.trackIds;
  const send = (edit: object) =>
    post('/v1/playlist-edit', JSON.stringify({ playlistId, ...edit }));
  const gone = 999_999;
  const edit = {
    id: crypto.randomUUID(),
    before: [a, b, c],
    after: [a, c, d, gone],
  };
  library.setPlaylistTracks(playlistId, [c, a, b, e]);
  const receipt = { applied: true, dropped: 1 };
  expect(await (await send(edit)).json()).toEqual(receipt);
  expect(await songs()).toEqual([c, a, e, d]);

  // the answer was lost, and the PC changed what the edit did before the phone sent it again
  library.setPlaylistTracks(playlistId, [b, a]);
  expect(await (await send(edit)).json()).toEqual(receipt);
  expect(await songs()).toEqual([b, a]);

  const next = { id: crypto.randomUUID(), before: [a, c, d], after: [a, d, e] };
  expect(await (await send(next)).json()).toEqual({
    applied: true,
    dropped: 0,
  });
  expect(await songs()).toEqual([b, a, e]);
});

test('a phone edit adds the songs the PC has by tags once, and counts the ones it lacks', async () => {
  const { post, snapshot } = setup();
  const [a, b, c] = library.view().tracks;
  const playlistId = library.createPlaylist('朝', [a!.id]);
  selection = { ...emptySelection, playlists: [playlistId] };
  const songs = async () => (await snapshot()).playlists?.[0]?.trackIds;
  const send = async (edit: object) => {
    const body = JSON.stringify({ playlistId, ...edit });
    return (await post('/v1/playlist-edit', body)).json();
  };
  const tags = (track: typeof a, title = track!.title) => ({
    ...track,
    id: undefined,
    title,
  });
  const edit = {
    id: crypto.randomUUID(),
    before: [a!.id],
    after: [a!.id, tags(b), tags(b, 'absent'), c!.id],
  };
  const receipt = { applied: true, dropped: 1 };
  expect(await send(edit)).toEqual(receipt);
  expect(await songs()).toEqual([a!.id, b!.id, c!.id]);

  // the answer was lost, and the PC took songs out before the phone sent the edit again
  library.setPlaylistTracks(playlistId, [a!.id]);
  expect(await send(edit)).toEqual(receipt);
  expect(await songs()).toEqual([a!.id]);

  // a later edit neither brings them back nor counts the absent song again
  const next = {
    id: crypto.randomUUID(),
    before: edit.after,
    after: [...edit.after, tags(a), tags(c, 'also absent')],
  };
  expect(await send(next)).toEqual(receipt);
  expect(await songs()).toEqual([a!.id]);
});

test('a phone edit leaves smart and deleted playlists alone, and waits for a PC without folders', async () => {
  const [one] = library.view().tracks;
  const smart = library.createSmartPlaylist('自動', newSmartQuery);
  const deleted = library.createPlaylist('古い', [one!.id]);
  library.deletePlaylist(deleted);
  const before = library.view().playlists;
  const { post } = setup();
  const edit = (playlistId: number) =>
    JSON.stringify({
      id: crypto.randomUUID(),
      playlistId,
      before: [],
      after: [one!.id],
    });
  for (const id of [smart, deleted])
    expect(await (await post('/v1/playlist-edit', edit(id))).json()).toEqual({
      applied: false,
      dropped: 0,
    });
  expect(library.view().playlists).toEqual(before);

  const applyPlaylistEdit = vi.fn<SyncHost['library']['applyPlaylistEdit']>();
  const empty = setup({
    view: () => ({ ...library.view(), roots: [] }),
    applyPlaylistEdit,
  });
  expect((await empty.post('/v1/playlist-edit', edit(smart))).status).toBe(409);
  expect(applyPlaylistEdit).not.toHaveBeenCalled();
});
