import { afterEach, expect, test, vi } from 'vitest';

import { reportStorage } from '@/sync/pc';

import type { DeviceToken, Pairing, PcId } from '@tonic/core/sync';

// the native modules pc.ts reaches for; only the storage numbers matter here
vi.mock('react-native', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-file-system', () => ({
  Paths: {
    availableDiskSpace: 44_258_000_000,
    totalDiskSpace: 110_000_000_000,
  },
}));

const pairing: Pairing = {
  pcId: '0b7e2c4a-1f3d-4e5f-8a9b-0c1d2e3f4a5b' as PcId,
  host: '192.168.150.102',
  port: 41234,
  token: 'abc' as DeviceToken,
  pcName: 'DESK',
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
  expect(init.headers).toMatchObject({ authorization: 'Bearer abc' });
  expect(JSON.parse(init.body as string)).toEqual({
    freeBytes: 44_258_000_000,
    totalBytes: 110_000_000_000,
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
