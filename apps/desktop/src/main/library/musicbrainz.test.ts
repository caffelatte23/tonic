import { afterEach, expect, test, vi } from 'vitest';

import bootleg from './fixtures/bootleg.json';
import { fetchReleaseCover, searchReleases } from './musicbrainz.ts';

vi.mock('node:timers/promises', () => ({ setTimeout: async () => {} }));

afterEach(() => vi.unstubAllGlobals());

const search = () => searchReleases({ album: 'Album', artist: '' }, [], '1');
const results = (count: number) =>
  Response.json({
    releases: Array.from({ length: count }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    })),
  });

function largeResponse(mebibytes: number, cancel: () => void) {
  const chunk = new Uint8Array(1024 * 1024).fill(32);
  let remaining = mebibytes;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (remaining-- > 0) controller.enqueue(chunk);
        else {
          controller.enqueue(new TextEncoder().encode('{}'));
          controller.close();
        }
      },
      cancel,
    }),
  );
}

test('requests detail only for the first eight search hits', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json(bootleg),
  );
  fetch.mockResolvedValueOnce(results(10));
  vi.stubGlobal('fetch', fetch);

  expect((await search()).candidates).toHaveLength(8);
  expect(fetch).toHaveBeenCalledTimes(9);
  expect(new URL(String(fetch.mock.calls.at(-1)?.[0])).pathname).toBe(
    '/ws/2/release/00000000-0000-4000-8000-000000000007',
  );
});

test('cancels an oversized JSON response without finishing the download', async () => {
  const cancel = vi.fn<() => void>();
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockResolvedValue(largeResponse(12, cancel)),
  );

  await expect(search()).rejects.toThrow(/応答.*大きすぎ/);
  expect(cancel).toHaveBeenCalledOnce();
});

test.each([
  ['title', { ...bootleg, title: 'T'.repeat(1001) }],
  ['media', { ...bootleg, media: Array(33).fill(bootleg.media[0]) }],
  [
    'tracks',
    {
      ...bootleg,
      media: [
        {
          ...bootleg.media[0],
          tracks: Array(256).fill(bootleg.media[0]!.tracks[0]),
        },
      ],
    },
  ],
  ['genres', { ...bootleg, genres: Array(65).fill({ name: 'Jazz' }) }],
])(
  'rejects a release with oversized %s and still offers valid releases',
  async (_field, oversized) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(results(2))
        .mockResolvedValueOnce(Response.json(oversized))
        .mockResolvedValueOnce(Response.json(bootleg)),
    );

    const found = await search();
    expect(found.unavailable).toBe(1);
    expect(found.candidates).toHaveLength(1);
    expect(found.candidates[0]?.title).toBe(bootleg.title);
  },
);

test.each([429, 503])(
  'stops lookup on HTTP %s even after a detail succeeded',
  async (status) => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(results(3))
      .mockResolvedValueOnce(Response.json(bootleg))
      .mockResolvedValueOnce(new Response('Busy', { status }))
      .mockResolvedValueOnce(new Response('Busy', { status }));
    vi.stubGlobal('fetch', fetch);

    await expect(search()).rejects.toThrow(
      'MusicBrainz が混み合っています。しばらくしてから、もう一度お試しください。',
    );
    expect(fetch).toHaveBeenCalledTimes(4);
  },
);

test('retries a busy request once before giving up', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(results(1))
    .mockResolvedValueOnce(new Response('Busy', { status: 503 }))
    .mockResolvedValueOnce(Response.json(bootleg));
  vi.stubGlobal('fetch', fetch);

  const found = await search();
  expect(found.candidates).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(3);
});

test('keeps the connection message for network and timeout errors', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError('fetch failed'))
    .mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
  vi.stubGlobal('fetch', fetch);

  await expect(search()).rejects.toThrow('インターネット接続を確認');
  await expect(search()).rejects.toThrow('インターネット接続を確認');
});

test('explains an unsupported cover format', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockResolvedValue(new Response('GIF89a')),
  );

  await expect(fetchReleaseCover(bootleg.id, false, '1')).rejects.toThrow(
    /JPEG か PNG/,
  );
});

test('explains and cancels an oversized cover download', async () => {
  const cancel = vi.fn<() => void>();
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockResolvedValue(largeResponse(26, cancel)),
  );

  await expect(fetchReleaseCover(bootleg.id, false, '1')).rejects.toThrow(
    /ジャケット.*大きすぎ/,
  );
  expect(cancel).toHaveBeenCalledOnce();
});
