import { createHash } from 'node:crypto';

import { pairingUrl, parseTrackList, phoneSongKey } from '@tonic/core/sync';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { saveCover } from '@/library/files';
import {
  downloadCover,
  findPc,
  forgetPairing,
  loadPairing,
  pair,
  rememberPcAddresses,
  reportStorage,
  phoneTrackIds,
  sendPlaylistEdit,
  sendPlays,
  syncSnapshot,
} from '@/sync/pc';
import { runSync, type SyncPorts } from '@/sync/run';
import {
  pairer,
  pairWithOffer,
  retryAfterMs,
  type PairingState,
} from '@/sync/use-pairing';

import type {
  CoverId,
  DeviceToken,
  Pairing,
  PairingOffer,
  PcId,
  PlaylistId,
  PlayReport,
  TrackId,
} from '@tonic/core/sync';

// the native modules pc.ts reaches for
vi.mock('react-native', () => ({
  Platform: { OS: 'android', constants: { Model: 'Test' } },
}));
const secure = vi.hoisted(() => ({ json: '' }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => secure.json,
  setItemAsync: async (_: string, json: string) => {
    secure.json = json;
  },
}));
vi.mock('expo-file-system', () => ({
  Paths: {
    availableDiskSpace: 44_258_000_000,
    totalDiskSpace: 110_000_000_000,
  },
}));
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }));

vi.mock('@/library/songs', () => ({
  songTotals: async () => ({ count: 100, bytes: 3_000_000_000 }),
  storageSelection: async () => ({ location: 'internal', source: null }),
}));
vi.mock('@/library/files', () => ({
  saveCover: vi.fn<() => Promise<boolean>>(),
}));
vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_: string, text: string) => sha256(text),
  randomUUID: () => crypto.randomUUID(),
}));

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');

const pairing: Pairing = {
  pcId: '0b7e2c4a-1f3d-4e5f-8a9b-0c1d2e3f4a5b' as PcId,
  host: '192.168.150.102',
  port: 41234,
  token: 'phone-token' as DeviceToken,
  pcName: 'DESK',
};

afterEach(() => {
  secure.json = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('a stalled cover body times out and the next sync fetches only that cover', async () => {
  vi.useFakeTimers();
  const snapshot = parseTrackList({
    tracks: ['a', 'b'].map((hex, index) => ({
      id: index + 1,
      hash: hex.repeat(64),
      size: 1,
      format: 'flac',
      title: hex,
      artist: null,
      albumArtist: null,
      album: null,
      trackNo: null,
      discNo: null,
      year: null,
      genre: null,
      durationMs: 1000,
      cover: { id: hex.repeat(64), color: '#123456' },
    })),
  });
  if (!snapshot) throw new Error('invalid fixture snapshot');
  const saved = new Set<CoverId>();
  vi.mocked(saveCover).mockImplementation(async (id) => {
    saved.add(id);
    return true;
  });
  const stalled = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(Uint8Array.of(255));
      },
    }),
    { headers: { 'content-length': '2' } },
  );
  const soundCover = () =>
    new Response(Uint8Array.of(255, 216), {
      headers: { 'content-length': '2' },
    });
  const fetchCover = vi
    .fn<typeof fetch>()
    .mockImplementationOnce(async () => soundCover())
    .mockResolvedValueOnce(stalled)
    .mockImplementationOnce(async () => soundCover());
  vi.stubGlobal('fetch', fetchCover);
  const unexpected = async () => {
    throw new Error('unexpected song download');
  };
  const report = vi.fn<SyncPorts['report']>().mockResolvedValue(undefined);
  const ports: SyncPorts = {
    findPc: async () => pairing,
    syncSnapshot: async () => snapshot,
    report,
    reportStorage: async () => {},
    newRun: () => crypto.randomUUID(),
    freeBytes: () => 0,
    reclaimableBytes: () => 0,
    hasFile: () => true,
    downloadPart: unexpected,
    hashPart: unexpected,
    finishPart: unexpected,
    keepOnly: () => {},
    coverIds: () => saved,
    downloadCover,
    keepCovers: vi.fn<SyncPorts['keepCovers']>(),
    allSongs: async () =>
      snapshot.tracks.map((track) => ({ ...track, pcId: pairing.pcId })),
    saveSong: unexpected,
    saveMetadata: unexpected,
    savePlaylists: unexpected,
    allPlays: async () => [],
    sendPlays: unexpected,
    removePlays: unexpected,
  };
  const first = runSync(ports, () => {});
  await vi.advanceTimersByTimeAsync(5000);
  expect(await first).toMatchObject({ status: 'done', total: 0 });
  expect(report.mock.lastCall?.[1].state).toBe('done');
  expect(fetchCover.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect([...saved]).toEqual(['a'.repeat(64)]);
  expect(ports.keepCovers).not.toHaveBeenCalled();

  expect(await runSync(ports, () => {})).toMatchObject({
    status: 'done',
    total: 0,
  });
  expect(
    fetchCover.mock.calls.map(([url]) => String(url).split('/').at(-1)),
  ).toEqual(['a'.repeat(64), 'b'.repeat(64), 'b'.repeat(64)]);
  expect([...saved]).toEqual(['a'.repeat(64), 'b'.repeat(64)]);
});

test('a stalled track list body observes the snapshot deadline', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', async () => new Response(new ReadableStream()));
  await Promise.all([
    expect(syncSnapshot(pairing, [])).rejects.toThrow('PC request timed out'),
    vi.advanceTimersByTimeAsync(30_000),
  ]);
});

test('keeps the last eight LAN addresses across snapshots from both old and new PCs', async () => {
  secure.json = JSON.stringify(pairing);
  const ethernet = '192.168.1.20';
  const previous = Array.from({ length: 7 }, (_, i) => `192.168.2.${i + 1}`);
  const remember = async (pc: Pairing, lanAddresses?: string[]) => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ tracks: [], lanAddresses }),
    );
    const snapshot = await syncSnapshot(pc, []);
    await rememberPcAddresses(pc, snapshot.lanAddresses);
  };
  await remember(pairing, [pairing.host, ...previous]);
  const wired = { ...pairing, host: ethernet };
  await remember(wired, [previous[0]!, ethernet, ethernet]);
  const expected = {
    ...pairing,
    lanAddresses: [
      ethernet,
      previous[0],
      pairing.host,
      ...previous.slice(1, 6),
    ],
  };
  expect(await loadPairing()).toEqual(expected);
  await remember(wired);
  expect(await loadPairing()).toEqual(expected);
});

test('pairing with another PC does not transfer permission to remove legacy songs', async () => {
  secure.json = JSON.stringify({ ...pairing, lanAddresses: [pairing.host] });
  const offer: PairingOffer = {
    v: 2,
    pcId: 'acf59572-1910-4db9-a523-598739614069' as PcId,
    host: '192.168.150.20',
    port: 41234,
    code: 'test',
    expiresAt: Date.now() + 1000,
  };
  vi.stubGlobal('fetch', async () =>
    Response.json({
      pcId: offer.pcId,
      token: 'other',
      pcName: 'Other',
    }),
  );
  await pair(offer);
  await pair(offer);
  expect(await loadPairing()).toMatchObject({
    pcId: offer.pcId,
    legacyPcId: pairing.pcId,
  });
  expect((await loadPairing())?.lanAddresses).toBeUndefined();
});

test('pairing again on a new network keeps addresses learned for the same PC', async () => {
  secure.json = JSON.stringify({ ...pairing, lanAddresses: [pairing.host] });
  const host = '192.168.1.20';
  vi.stubGlobal('fetch', async () =>
    Response.json({
      pcId: pairing.pcId,
      token: 'new-token',
      pcName: pairing.pcName,
    }),
  );
  await pair({
    v: 2,
    pcId: pairing.pcId,
    host,
    port: pairing.port,
    code: 'test',
    expiresAt: Date.now() + 1000,
  });
  expect(await loadPairing()).toMatchObject({
    host,
    lanAddresses: [pairing.host],
  });
});

describe('pairing screen', () => {
  const offer: PairingOffer = {
    v: 2,
    pcId: 'acf59572-1910-4db9-a523-598739614069' as PcId,
    host: '192.168.150.20',
    port: 41234,
    code: 'test',
    expiresAt: Date.now() + 60_000,
  };
  const accepts = () =>
    vi.stubGlobal('fetch', async (url: string) =>
      String(url).endsWith('/pair')
        ? Response.json({ pcId: offer.pcId, token: 'new', pcName: 'Other' })
        : new Response(null, { status: 204 }),
    );
  const states = async (url: string) => {
    const seen: PairingState[] = [];
    await pairWithOffer(url, (next) => seen.push(next));
    return seen.map((state) => state.status);
  };

  test('an unpaired phone ends paired with the PC it scanned', async () => {
    accepts();
    expect(await loadPairing()).toBeNull();
    expect(await states(pairingUrl(offer))).toEqual(['connecting', 'paired']);
    expect(await loadPairing()).toMatchObject({
      pcId: offer.pcId,
      host: offer.host,
      pcName: 'Other',
    });
  });

  test('a phone can pair again after forgetting its PC and remembers the owner of legacy songs and plays', async () => {
    secure.json = JSON.stringify(pairing);
    await forgetPairing();
    expect(await loadPairing()).toBeNull();
    expect(JSON.parse(secure.json)).toEqual({ legacyPcId: pairing.pcId });

    accepts();
    expect(await states(pairingUrl(offer))).toEqual(['connecting', 'paired']);
    expect(await loadPairing()).toMatchObject({
      pcId: offer.pcId,
      legacyPcId: pairing.pcId,
    });
  });

  test.each([
    [
      'the PC refuses the code',
      async () => new Response(null, { status: 403 }),
    ],
    [
      'another PC answers',
      async () =>
        Response.json({ pcId: pairing.pcId, token: 'x', pcName: 'X' }),
    ],
    [
      'the PC cannot be reached',
      async () => {
        throw new TypeError('Network request failed');
      },
    ],
  ])('a failed re-pairing keeps the saved PC: %s', async (_, fetch) => {
    secure.json = JSON.stringify(pairing);
    vi.stubGlobal('fetch', fetch);
    expect(await states(pairingUrl(offer))).toEqual(['connecting', 'failed']);
    expect(await loadPairing()).toEqual(pairing);
  });

  test('an expired or foreign code keeps the saved PC and asks the PC nothing', async () => {
    secure.json = JSON.stringify(pairing);
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal('fetch', fetch);
    const expired = pairingUrl({ ...offer, expiresAt: Date.now() - 1 });
    expect(await states(expired)).toEqual(['failed']);
    expect(await states('https://example.com/')).toEqual(['failed']);
    expect(fetch).not.toHaveBeenCalled();
    expect(await loadPairing()).toEqual(pairing);
  });

  test.each([
    ['the PC could not be reached', true],
    ['the PC refused the code', false],
  ])('scanning the same code again: %s', async (_, triesAgain) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      if (triesAgain) throw new TypeError('Network request failed');
      return new Response(null, { status: 403 });
    });
    vi.stubGlobal('fetch', fetch);
    const pairWith = pairer(() => {});
    const url = pairingUrl(offer);
    await pairWith(url);
    await pairWith(url); // the camera reports the code again at once
    expect(fetch).toHaveBeenCalledOnce();
    vi.setSystemTime(Date.now() + retryAfterMs);
    await pairWith(url);
    expect(fetch).toHaveBeenCalledTimes(triesAgain ? 2 : 1);
  });
});

test('posts the free and total bytes with the token', async () => {
  const post = vi.fn<typeof fetch>(
    async () => new Response(null, { status: 204 }),
  );
  vi.stubGlobal('fetch', post);
  await reportStorage(pairing);
  expect(post).toHaveBeenCalledOnce();
  const [url, init = {}] = post.mock.calls[0]!;
  expect(url).toBe('http://192.168.150.102:41234/v1/storage');
  expect(init.method).toBe('POST');
  expect(init.headers).toMatchObject({ authorization: 'Bearer phone-token' });
  expect(JSON.parse(init.body as string)).toEqual({
    freeBytes: 44_258_000_000,
    totalBytes: 110_000_000_000,
    songBytes: 3_000_000_000,
  });
});

test('a PC that cannot be reached or refuses is only logged', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () => {
      throw new TypeError('Network request failed');
    }),
  );
  await expect(reportStorage(pairing)).resolves.toBeUndefined();
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () => new Response(null, { status: 401 })),
  );
  await expect(reportStorage(pairing)).resolves.toBeUndefined();
  expect(warn).toHaveBeenCalledTimes(2);
});

test('phone tag lookup tolerates an older PC and checks the result length', async () => {
  const post = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json([1, null]))
    .mockResolvedValueOnce(Response.json([]));
  vi.stubGlobal('fetch', post);
  const keys = ['{}', '{}'];
  expect(await phoneTrackIds(pairing, keys)).toBeNull();
  expect(await phoneTrackIds(pairing, keys)).toEqual([1, null]);
  await expect(phoneTrackIds(pairing, keys)).rejects.toThrow(
    'Invalid phone track response',
  );
});

test('a playlist edit sends a song that came with the phone by its tags', async () => {
  const receipt = { applied: true, dropped: 1 };
  const post = vi.fn<typeof fetch>(async () => Response.json(receipt));
  vi.stubGlobal('fetch', post);
  const tags = {
    title: 'anfang',
    artist: null,
    album: null,
    albumArtist: null,
    trackNo: 1,
    discNo: null,
    durationMs: 1000,
  };
  const edit = { id: 'edit', playlistId: 7 as PlaylistId };
  expect(
    await sendPlaylistEdit(pairing, {
      ...edit,
      before: [1 as TrackId],
      after: [1 as TrackId, phoneSongKey(tags)],
    }),
  ).toEqual(receipt);
  expect(JSON.parse(String(post.mock.calls[0]?.[1]?.body))).toEqual({
    ...edit,
    before: [1],
    after: [1, tags],
  });
});

test('plays count as sent only when the PC says so', async () => {
  const report = { events: [] } satisfies PlayReport;
  let status = 204;
  const post = vi.fn<typeof fetch>(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', post);
  await expect(sendPlays(pairing, report)).resolves.toBeUndefined();
  const [url, init = {}] = post.mock.calls[0]!;
  expect(url).toBe('http://192.168.150.102:41234/v1/plays');
  expect(init.headers).toMatchObject({ authorization: 'Bearer phone-token' });
  expect(JSON.parse(init.body as string)).toEqual(report);
  // a PC from before this route
  status = 404;
  await expect(sendPlays(pairing, report)).rejects.toBeInstanceOf(Error);
});

describe('findPc', () => {
  const name = 'tonic-0b7e2c4a-1f3d-4e5f-8a9b-0c1d2e3f4a5b.local';
  /** A LAN where each host answers hello as a PC that gave a phone that token; other hosts do not answer. */
  const lan = (
    tokens: Record<string, string>,
    ids: Record<string, PcId> = {},
  ) => {
    const get = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      const token = tokens[url.hostname];
      if (!token) throw new TypeError('Network request failed');
      const proof = sha256(`${url.searchParams.get('nonce')}.${sha256(token)}`);
      return Response.json({
        protocol: 2,
        pcId: ids[url.hostname],
        proofs: ['other phone', proof],
      });
    });
    vi.stubGlobal('fetch', get);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    return get;
  };

  test('finds the PC at the address it paired at, without mDNS', async () => {
    lan({ [pairing.host]: pairing.token });
    expect(await findPc(pairing)).toEqual(pairing);
  });

  test('finds the PC by its name after its IP changed', async () => {
    lan({ [name]: pairing.token });
    expect(await findPc(pairing)).toEqual({ ...pairing, host: name });
  });

  test('passes over another PC that took the old address', async () => {
    lan({ [pairing.host]: 'another', [name]: pairing.token });
    expect((await findPc(pairing))?.host).toBe(name);
  });

  test('finds the PC at a remembered address after the paired address and mDNS stop working', async () => {
    const wired = '192.168.1.20';
    const known = { ...pairing, lanAddresses: [wired] };
    lan({ [wired]: pairing.token }, { [wired]: pairing.pcId });
    expect(await findPc(known)).toEqual({ ...known, host: wired });
  });

  test('rejects a different PC id even with a valid proof and forgets that cached address', async () => {
    const other = '192.168.1.20';
    const known = { ...pairing, lanAddresses: [other] };
    secure.json = JSON.stringify(known);
    lan(
      { [other]: pairing.token },
      { [other]: 'acf59572-1910-4db9-a523-598739614069' as PcId },
    );
    expect(await findPc(known)).toBeNull();
    await vi.waitFor(async () =>
      expect((await loadPairing())?.lanAddresses).toEqual([]),
    );
  });

  test('returns the first verified reply while the other addresses stall', async () => {
    vi.useFakeTimers();
    const wired = '192.168.1.20';
    const known = {
      ...pairing,
      lanAddresses: [wired, '192.168.1.21', '192.168.1.22', '192.168.1.23'],
    };
    const reply = lan({ [wired]: pairing.token });
    vi.stubGlobal('fetch', async (input: RequestInfo) => {
      if (new URL(String(input)).hostname !== wired)
        return new Promise<Response>(() => {});
      await new Promise((resolve) => setTimeout(resolve, 50));
      return reply(input);
    });
    const found = vi.fn<(pc: Pairing | null) => void>();
    const lookup = findPc(known).then(found);
    await vi.advanceTimersByTimeAsync(50);
    expect(found).toHaveBeenCalledWith({ ...known, host: wired });
    await vi.advanceTimersByTimeAsync(4950);
    await lookup;
  });

  test('finds nothing when only other PCs answer, and never shows them the token', async () => {
    const get = lan({ [pairing.host]: 'another', [name]: 'another' });
    expect(await findPc(pairing)).toBeNull();
    expect(get).toHaveBeenCalledTimes(2);
    for (const [url, init] of get.mock.calls) {
      expect(String(url)).not.toContain(pairing.token);
      expect(init?.headers).toBeUndefined();
    }
  });
});
