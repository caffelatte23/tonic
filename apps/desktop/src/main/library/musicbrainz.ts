import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

import * as v from 'valibot';

import { coverOf, invalidCover } from '../../preload/bridge.ts';
import { mbid, rankReleases, release } from './match-release.ts';

import type {
  LookupQuery,
  LookupResults,
  LookupTrack,
} from '../../tagLookup.ts';

const maxSearchResults = 8;
const searchResults = v.object({
  releases: v.pipe(
    v.array(v.unknown()),
    v.transform((hits) => hits.slice(0, maxSearchResults)),
    v.array(v.object({ id: mbid })),
  ),
});
const onlineError =
  '取得できませんでした。インターネット接続を確認して、もう一度お試しください。';
const maxJsonBytes = 4 * 1024 * 1024;
const maxCoverBytes = 24 * 1024 * 1024;
let lastRequest = -Infinity;
let requestQueue = Promise.resolve();

function request(url: URL, version: string) {
  const start = requestQueue.then(async () => {
    await sleep(
      Math.max(0, Math.ceil(1200 - (performance.now() - lastRequest))),
    );
    lastRequest = performance.now();
  });
  requestQueue = start;
  return start.then(() =>
    fetch(url, {
      headers: {
        'User-Agent': `Tonic/${version} ( https://github.com/caffelatte23/tonic )`,
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(12_000),
    }),
  );
}

class LookupResponseError extends Error {}
class MusicBrainzBusyError extends LookupResponseError {}

async function readBytes(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  tooLarge: string,
) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- bound the bytes as they arrive
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.byteLength;
      if (length > maxBytes) throw new LookupResponseError(tooLarge);
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

const busy = (status: number) => status === 429 || status === 503;

async function json(url: URL, version: string): Promise<unknown> {
  let result = await request(url, version);
  if (busy(result.status)) {
    // MusicBrainz's limiter answers 503 to a request that lands just under 1 s after the last one
    await result.body?.cancel().catch(() => {});
    await sleep(3000);
    result = await request(url, version);
  }
  if (!result.ok) {
    await result.body?.cancel().catch(() => {});
    if (busy(result.status))
      throw new MusicBrainzBusyError(
        'MusicBrainz が混み合っています。しばらくしてから、もう一度お試しください。',
      );
    throw new LookupResponseError(
      `MusicBrainz から取得できませんでした（HTTP ${result.status}）。`,
    );
  }
  if (!result.body) throw new SyntaxError('Empty MusicBrainz response');
  const bytes = await readBytes(
    result.body,
    maxJsonBytes,
    'MusicBrainz の応答が大きすぎるため、取得できませんでした。',
  );
  return JSON.parse(new TextDecoder().decode(bytes));
}

const quoted = (term: string) => `"${term.replace(/["\\]/g, '\\$&')}"`;

export async function searchReleases(
  query: LookupQuery,
  tracks: LookupTrack[],
  version: string,
): Promise<LookupResults> {
  const url = new URL('https://musicbrainz.org/ws/2/release');
  url.search = new URLSearchParams({
    query: `release:${quoted(query.album)}${query.artist ? ` AND artist:${quoted(query.artist)}` : ''}`,
    fmt: 'json',
    limit: String(maxSearchResults),
  }).toString();
  try {
    const { releases } = v.parse(searchResults, await json(url, version));
    const editions: v.InferOutput<typeof release>[] = [];
    const failures: unknown[] = [];
    for (const { id } of releases) {
      const detail = new URL(`https://musicbrainz.org/ws/2/release/${id}`);
      detail.search =
        'fmt=json&inc=recordings+artist-credits+release-groups+genres';
      try {
        // oxlint-disable-next-line react-doctor/async-await-in-loop -- stop before issuing the next request if MusicBrainz is busy
        editions.push(v.parse(release, await json(detail, version)));
      } catch (error) {
        if (error instanceof MusicBrainzBusyError) throw error;
        failures.push(error);
      }
    }
    if (failures.length && !editions.length) throw failures[0];
    return {
      candidates: rankReleases(tracks, editions),
      unavailable: failures.length,
    };
  } catch (error) {
    if (error instanceof LookupResponseError) throw error;
    if (error instanceof SyntaxError || error instanceof v.ValiError)
      throw new Error('MusicBrainz の応答を読み取れませんでした。', {
        cause: error,
      });
    throw new Error(`MusicBrainz から${onlineError}`, { cause: error });
  }
}

function archiveURL(next: URL) {
  const { hostname } = next;
  if (next.protocol === 'http:') next.protocol = 'https:';
  if (
    next.protocol !== 'https:' ||
    next.port ||
    next.username ||
    next.password ||
    !(
      hostname === 'coverartarchive.org' ||
      hostname === 'archive.org' ||
      hostname.endsWith('.archive.org')
    )
  )
    throw new Error('Unexpected cover redirect');
  return next;
}

async function coverResponse(url: URL, version: string) {
  for (let hop = 0; hop < 5; hop++) {
    // oxlint-disable-next-line react-doctor/async-await-in-loop -- each redirect supplies the next URL
    const response = await request(url, version);
    if (response.ok) return response;
    // oxlint-disable-next-line react-doctor/async-await-in-loop -- release the response before following the redirect
    await response.body?.cancel();
    if (response.status === 404) return null;
    const next = response.headers.get('location');
    if (!next || response.status < 300 || response.status >= 400) break;
    url = archiveURL(new URL(next, url));
  }
  throw new Error('Unexpected cover response');
}

export async function fetchReleaseCover(
  id: string,
  preview: boolean,
  version: string,
) {
  const url = new URL(
    `https://coverartarchive.org/release/${id}/front${preview ? '-250' : ''}`,
  );
  try {
    const response = await coverResponse(url, version);
    if (!response?.body) return null;
    return coverOf(
      await readBytes(
        response.body,
        maxCoverBytes,
        'ジャケットが大きすぎるため使えません（上限 24 MiB）。',
      ),
    );
  } catch (error) {
    if (error instanceof LookupResponseError) throw error;
    if (error instanceof Error && error.message === invalidCover)
      throw new Error('このジャケットは JPEG か PNG ではないため使えません。', {
        cause: error,
      });
    throw new Error(`Cover Art Archive から${onlineError}`, { cause: error });
  }
}
