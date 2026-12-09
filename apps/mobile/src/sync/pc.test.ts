import { createHash } from 'node:crypto';

import { afterEach, describe, expect, test, vi } from 'vitest';

import { findPc, loadPairing, pair, reportStorage, sendPlays } from '@/sync/pc';

import type {
  DeviceToken,
  Pairing,
  PairingOffer,
  PcId,
  PlayReport,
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

vi.mock('@/library/songs', () => ({
  songTotals: async () => ({ count: 100, bytes: 3_000_000_000 }),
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('pairing with another PC does not transfer permission to remove legacy songs', async () => {
  secure.json = JSON.stringify(pairing);
  const offer: PairingOffer = {
    v: 1,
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
  const lan = (tokens: Record<string, string>) => {
    const get = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      const token = tokens[url.hostname];
      if (!token) throw new TypeError('Network request failed');
      const proof = sha256(`${url.searchParams.get('nonce')}.${sha256(token)}`);
      return Response.json({ protocol: 1, proofs: ['other phone', proof] });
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
