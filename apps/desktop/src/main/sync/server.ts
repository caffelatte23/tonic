import { randomInt } from 'node:crypto';
import { open } from 'node:fs/promises';
import { hostname } from 'node:os';
import { Readable } from 'node:stream';

import { createAdaptorServer } from '@hono/node-server';
import { sValidator } from '@hono/standard-validator';
import {
  emptySelection,
  albumKey,
  isCoverId,
  selectedPlaylists,
  selectedTracks,
  type CoverId,
  type SyncSelection,
  type TrackId,
} from '@tonic/core';
import {
  hashRequest,
  helloQuery,
  matchingSongs,
  phonePlaylist,
  phoneSongKey,
  playlistEdit,
  phoneTracks,
  parseUploadInfo,
  formatOf,
  pairingUrl,
  pairRequest,
  pcHost,
  phoneStorage,
  playReport,
  protocolVersion,
  syncProgress,
  trackListRequest,
  type Hello,
  type PairResponse,
  type SongTags,
  type SyncProgress,
  type SyncTrack,
  type TrackList,
} from '@tonic/core/sync';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import QRCode from 'qrcode';

import { addressFacing, answerName, lanAddresses } from './mdns.ts';
import { openPairing, type Pairing } from './pairing.ts';
import { receiveSong } from './upload.ts';

import type { Library } from '../library/library.ts';
import type { AddressInfo } from 'node:net';

const limitSyncBody = bodyLimit({ maxSize: 4 * 1024 * 1024 });
/** Pairing answers anyone on the network, so it reads no more than a code and a device name need. */
const limitPairBody = bodyLimit({ maxSize: 4 * 1024 });

/** The PC's song with the same tags for each phone song, or null. */
const matchPhoneSongs = (
  tracks: ReturnType<Library['view']>['tracks'],
  songs: readonly SongTags[],
) =>
  matchingSongs(
    tracks.map((track) => ({
      ...track,
      discNo: track.discNo ?? track.derivedDiscNo ?? null,
    })),
    songs,
  );

/** What the phone's side needs from the rest of the PC. */
export type SyncHost = {
  library: Pick<
    Library,
    | 'importPhonePlaylist'
    | 'applyPlaylistEdit'
    | 'byHash'
    | 'importUpload'
    | 'view'
    | 'syncTracks'
    | 'pathOf'
    | 'hasCover'
    | 'record'
  >;
  coverPath(id: CoverId): string;
  saveSelection(selection: SyncSelection): void;
  selection(missing?: SyncSelection): SyncSelection | null;
  onPaired(): void;
  onStorage(): void;
  onProgress(device: string, progress: SyncProgress): void;
};

/** The phone's side of the PC: only POST /v1/pair and GET /v1/hello work without a device token. */
export function syncApp(pairing: Pairing, pcName: string, host: SyncHost) {
  const app = new Hono();
  const refusePair = (c: Context) =>
    c.json({ error: 'invalid pairing code' }, 401);
  const refuseStorage = (c: Context) =>
    c.json({ error: 'wants freeBytes and totalBytes' }, 400);
  const refuseProgress = (c: Context) =>
    c.json({ error: 'wants a sync progress' }, 400);
  const refusePlays = (c: Context) =>
    c.json({ error: 'wants plays and skips' }, 400);
  const refuseTracks = (c: Context) =>
    c.json({ error: 'wants held track IDs' }, 400);

  app.post(
    '/v1/pair',
    limitPairBody,
    notJson(refusePair),
    sValidator('json', pairRequest, (result, c) =>
      result.success ? undefined : refusePair(c),
    ),
    (c) => {
      const { code, deviceName } = c.req.valid('json');
      const token = pairing.redeem(code, deviceName);
      if (!token) return refusePair(c);
      host.onPaired();
      return c.json({
        token,
        pcId: pairing.pcId,
        pcName,
      } satisfies PairResponse);
    },
  );

  app.get('/v1/hello', sValidator('query', helloQuery), (c) =>
    c.json({
      protocol: protocolVersion,
      pcId: pairing.pcId,
      proofs: pairing.proofs(c.req.valid('query').nonce),
    } satisfies Hello),
  );

  // registered after /v1/pair and /v1/hello, which answer first; everything else, unknown paths included, needs a token
  const tokenOf = (authorization = '') =>
    authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  app.use(async (c, next) => {
    if (!pairing.authenticate(tokenOf(c.req.header('authorization')))) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    await next();
  });

  app.post(
    '/v1/storage',
    limitSyncBody,
    notJson(refuseStorage),
    sValidator('json', phoneStorage, (result, c) =>
      result.success ? undefined : refuseStorage(c),
    ),
    (c) => {
      pairing.reportStorage(
        tokenOf(c.req.header('authorization')),
        c.req.valid('json'),
      );
      host.onStorage();
      return c.body(null, 204);
    },
  );

  app.post(
    '/v1/tracks',
    limitSyncBody,
    notJson(refuseTracks),
    sValidator('json', trackListRequest, (result, c) =>
      result.success ? undefined : refuseTracks(c),
    ),
    (c) => {
      c.header('cache-control', 'no-store');
      const addresses = lanAddresses();
      const selection = host.selection();
      const library = host.library.view();
      const now = Date.now();
      const chosen = selection
        ? selectedTracks(selection, library, now)
        : new Set<TrackId>();
      const playlistIds = new Set(selection?.playlists);
      const unreadablePlaylist = library.playlists.some(
        ({ smart, rule, id }) => smart && !rule && playlistIds.has(id),
      );
      const albumCounts = new Map<string, number>();
      const metadata = new Map(
        library.tracks.map((track) => {
          const key = albumKey(track);
          if (key !== null)
            albumCounts.set(key, (albumCounts.get(key) ?? 0) + 1);
          return [track.id, { key, track }];
        }),
      );
      const { heldTrackIds } = c.req.valid('json');
      const tracks: SyncTrack[] = [];
      const metadataOnly: SyncTrack[] = [];
      for (const track of host.library.syncTracks(
        new Set([...chosen, ...heldTrackIds]),
      )) {
        const info = metadata.get(track.id);
        const listed = info
          ? {
              ...track,
              cover: info.track.cover,
              playCount: info.track.playCount,
              albumArtist: info.track.derivedAlbumArtist ?? track.albumArtist,
              discNo: track.discNo ?? info.track.derivedDiscNo ?? null,
              albumTrackCount:
                info.key === null ? null : albumCounts.get(info.key),
            }
          : track;
        (chosen.has(track.id) ? tracks : metadataOnly).push(listed);
      }
      if (!selection || unreadablePlaylist)
        return c.json({
          tracks,
          metadataOnly,
          lanAddresses: addresses,
        } satisfies TrackList);
      return c.json({
        tracks,
        lanAddresses: addresses,
        metadataOnly,
        playlists: selectedPlaylists(selection, library, now).map(
          (playlist) => ({
            ...playlist,
            smart: library.playlists.find(({ id }) => id === playlist.id)
              ?.smart,
          }),
        ),
      } satisfies TrackList);
    },
  );

  app.post(
    '/v1/phone-playlist',
    limitSyncBody,
    sValidator('json', phonePlaylist),
    (c) => {
      const selection = host.selection(emptySelection);
      const { roots, tracks } = host.library.view();
      if (!selection || !roots.length) return c.body(null, 409);
      const { id, name, songs } = c.req.valid('json');
      const matches = matchPhoneSongs(
        tracks,
        songs.filter((song) => 'title' in song),
      );
      let index = 0;
      const ids = songs.flatMap((song) =>
        'id' in song
          ? song.pcId === pairing.pcId
            ? [song.id]
            : []
          : (matches[index++]?.id ?? []),
      );
      const { playlistId, dropped } = host.library.importPhonePlaylist(
        id,
        name,
        ids,
        songs.length,
      );
      if (!selection.playlists.includes(playlistId))
        host.saveSelection({
          ...selection,
          playlists: [...selection.playlists, playlistId],
        });
      return c.json({ playlistId, dropped });
    },
  );
  app.post(
    '/v1/playlist-edit',
    limitSyncBody,
    sValidator('json', playlistEdit),
    (c) => {
      const { roots, tracks } = host.library.view();
      // without a folder every song is gone for now, and the phone keeps its edit
      if (!roots.length) return c.body(null, 409);
      const { before, after, ...edit } = c.req.valid('json');
      const phoneSongs = [...before, ...after].filter(
        (song) => typeof song !== 'number',
      );
      const matches = matchPhoneSongs(tracks, phoneSongs);
      const ids = new Map(phoneSongs.map((song, i) => [song, matches[i]?.id]));
      const resolve = (songs: typeof after) => {
        const found = new Set<TrackId>();
        const lacking = new Set<string>();
        for (const song of songs) {
          const id = typeof song === 'number' ? song : ids.get(song);
          if (id !== undefined) found.add(id);
          else if (typeof song !== 'number') lacking.add(phoneSongKey(song));
        }
        return { found: [...found], lacking };
      };
      const [was, now] = [resolve(before), resolve(after)];
      return c.json(
        host.library.applyPlaylistEdit(
          { ...edit, before: was.found, after: now.found },
          [...now.lacking].filter((key) => !was.lacking.has(key)).length,
        ),
      );
    },
  );
  for (const path of ['/v1/phone-tracks', '/v1/phone-track-ids'])
    app.post(path, limitSyncBody, sValidator('json', phoneTracks), (c) => {
      const { roots, tracks } = host.library.view();
      if (!roots.length) return c.body(null, 409);
      const matches = matchPhoneSongs(tracks, c.req.valid('json'));
      return c.json(
        path === '/v1/phone-track-ids'
          ? matches.map((track) => track?.id ?? null)
          : matches.map((track) => !track),
      );
    });
  app.post(
    '/v1/track-by-hash',
    limitSyncBody,
    notJson(refuseTracks),
    sValidator('json', hashRequest, (result, c) =>
      result.success ? undefined : refuseTracks(c),
    ),
    (c) => c.json(host.library.byHash(c.req.valid('json').hashes)),
  );
  app.post('/v1/upload', async (c) => {
    const root = host.library.view().roots[0];
    if (!root) return c.body(null, 409);
    let info;
    try {
      info = parseUploadInfo(
        JSON.parse(decodeURIComponent(c.req.header('x-tonic-song') ?? '')),
      );
    } catch {
      return c.body(null, 400);
    }
    const body = c.req.raw.body;
    if (
      !info ||
      !body ||
      !info.fileName.includes('.') ||
      !formatOf(info.fileName)
    )
      return c.body(null, 400);
    const path = await receiveSong(root, info, body);
    if (!path) return c.body(null, 400);
    const id = await host.library.importUpload(root, path);
    if (!id) return c.body(null, 422);
    const track = host.library.syncTracks([id])[0];
    if (!track || (info.sha256 && track.hash !== info.sha256))
      return c.body(null, 422);
    return c.json({ id });
  });

  app.get('/v1/files/:id{[0-9]+}', async (c) => {
    const id = Number(c.req.param('id')) as TrackId;
    // only a song the list can hold: pathOf also answers for removed ones
    const path =
      host.library.syncTracks([id]).length > 0 && host.library.pathOf(id);
    const file = path && (await openFile(path));
    if (!file) return c.json({ error: 'no such song' }, 404);
    // the stream closes the file when it ends, and when the phone goes away
    return c.body(file.stream, 200, {
      'content-type': 'application/octet-stream',
      'content-length': String(file.size),
    });
  });

  app.get('/v1/covers/:id', async (c) => {
    const id = c.req.param('id');
    if (!isCoverId(id) || !host.library.hasCover(id)) return c.notFound();
    const file = await openFile(host.coverPath(id));
    if (!file) return c.notFound();
    return c.body(file.stream, 200, {
      'content-type': 'image/jpeg',
      'content-length': String(file.size),
    });
  });

  app.post(
    '/v1/progress',
    limitSyncBody,
    notJson(refuseProgress),
    sValidator('json', syncProgress, (result, c) =>
      result.success ? undefined : refuseProgress(c),
    ),
    (c) => {
      const device = pairing.nameOf(tokenOf(c.req.header('authorization')));
      if (device) host.onProgress(device, c.req.valid('json'));
      return c.body(null, 204);
    },
  );

  app.post(
    '/v1/plays',
    limitSyncBody,
    notJson(refusePlays),
    sValidator('json', playReport, (result, c) =>
      result.success ? undefined : refusePlays(c),
    ),
    (c) => {
      const { events } = c.req.valid('json');
      host.library.record(
        events.map((event) => ({ ...event, source: 'phone' })),
      );
      return c.body(null, 204);
    },
  );

  return app;
}

/** The file's size and bytes, or null when it cannot be opened. */
async function openFile(path: string) {
  try {
    const file = await open(path);
    try {
      const { size } = await file.stat();
      // never more bytes than content-length says, should the file grow meanwhile
      const bytes = file.createReadStream({ end: Math.max(size - 1, 0) });
      return { size, stream: Readable.toWeb(bytes) as ReadableStream };
    } catch (error) {
      await file.close();
      throw error;
    }
  } catch {
    return null;
  }
}

/** Hono's JSON validator throws its own 400 for a body that is not JSON; this answers it as a body of the wrong shape. */
const notJson =
  (refuse: (c: Context) => Response): MiddlewareHandler =>
  async (c, next) => {
    await next();
    if (c.error instanceof HTTPException) c.res = refuse(c);
  };

function listen(app: Hono, port: number) {
  const server = createAdaptorServer({ fetch: app.fetch });
  return new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () =>
      resolve((server.address() as AddressInfo).port),
    );
  });
}

/** Starts the server on the port this PC always uses; a port taken since then gets a new one, and phones pair again. */
export async function startSync(file: string, host: SyncHost) {
  const pairing = openPairing(file);
  const pcName = hostname();
  const app = syncApp(pairing, pcName, host);
  // below Windows' ephemeral range (49152+), where outgoing connections could take it while Tonic is closed
  const port = await listen(
    app,
    pairing.port() ?? randomInt(20000, 49152),
  ).catch(() => listen(app, 0));
  if (port !== pairing.port()) pairing.setPort(port);
  answerName(pcHost(pairing.pcId));

  return {
    devices: pairing.devices,
    unpair(name: string) {
      pairing.unpair(name);
      host.onPaired();
    },
    async offer() {
      const { code, expiresAt } = pairing.issueCode();
      const url = pairingUrl({
        v: protocolVersion,
        pcId: pairing.pcId,
        // an address outside picks the default route's interface, which is the one the phone's Wi-Fi shares
        host: await addressFacing('8.8.8.8'),
        port,
        code,
        expiresAt,
      });
      const svg = await QRCode.toString(url, { type: 'svg', margin: 2 });
      return { url, svg, expiresAt };
    },
  };
}
