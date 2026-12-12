import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

import * as v from 'valibot';

import { coverOf } from '../../preload/bridge.ts';
import { mbid, rankReleases, release } from './match-release.ts';

import type {
  LookupQuery,
  LookupResults,
  LookupTrack,
} from '../../tagLookup.ts';

const searchResults = v.object({ releases: v.array(v.object({ id: mbid })) });
const onlineError =
  '取得できませんでした。インターネット接続を確認して、もう一度お試しください。';
const maxCoverBytes = 24 * 1024 * 1024;
let lastRequest = -Infinity;
let requestQueue = Promise.resolve();

function request(url: URL, version: string) {
  const start = requestQueue.then(async () => {
    await sleep(
      Math.max(0, Math.ceil(1010 - (performance.now() - lastRequest))),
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

async function json(url: URL, version: string): Promise<unknown> {
  const result = await request(url, version);
  if (!result.ok) {
    await result.body?.cancel();
    throw new Error(`MusicBrainz HTTP ${result.status}`);
  }
  return result.json();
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
    limit: '8',
  }).toString();
  try {
    const { releases } = v.parse(searchResults, await json(url, version));
    const details = await Promise.allSettled(
      releases.map(async ({ id }) => {
        const detail = new URL(`https://musicbrainz.org/ws/2/release/${id}`);
        detail.search =
          'fmt=json&inc=recordings+artist-credits+release-groups+genres';
        return v.parse(release, await json(detail, version));
      }),
    );
    const editions = details.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
    const unavailable = details.length - editions.length;
    if (unavailable && !editions.length)
      throw new Error('No release details available');
    return { candidates: rankReleases(tracks, editions), unavailable };
  } catch (error) {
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
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        // oxlint-disable-next-line react-doctor/async-await-in-loop -- bound the bytes as they arrive
        const { value, done } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > maxCoverBytes) throw new Error('Cover exceeds 24 MiB');
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    return coverOf(Buffer.concat(chunks, length));
  } catch (error) {
    throw new Error(`Cover Art Archive から${onlineError}`, { cause: error });
  }
}
