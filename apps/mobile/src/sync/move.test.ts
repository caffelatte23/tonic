import { expect, test, vi } from 'vitest';

import { finishMoves, type Move, moveSongs } from './move';

import type { PhoneSong } from '@/library/phone-music';
import type { ContentHash, PcId, TrackId } from '@tonic/core/sync';
const song = {
  uri: 'content://media/external/audio/media/1',
  size: 2,
  dateModified: 1,
} as PhoneSong;
const hash = 'a'.repeat(64) as ContentHash;
test.each([
  ['mismatch', 0],
  ['changed', 0],
  ['timeout', 'timeout'],
  ['cancel', 'Cancelled'],
  ['success', 1],
  ['declined', 0],
  ['failed', 'dialog'],
  ['changed on resume', 0],
  ['missing row', 0],
  ['existing', 1],
])('trash gate: %s', async (scenario, expected) => {
  const controller = new AbortController();
  const trash = vi.fn<() => Promise<string[]>>(async () => {
    if (scenario === 'failed') throw new Error('dialog');
    return scenario === 'declined' ? [] : [song.uri];
  });
  let reads = 0;
  const persist = vi.fn<(moves: Move[]) => void>();
  const run = moveSongs(
    [song],
    scenario === 'changed on resume'
      ? [{ ...song, dateModified: 2, sha256: hash }]
      : [],
    {
      pcId: 'pc' as PcId,
      originals: async () => [song],
      hash: async () =>
        ++reads === 2 && scenario === 'changed'
          ? ('b'.repeat(64) as ContentHash)
          : hash,
      lookup: async () => [scenario === 'existing' ? (1 as TrackId) : null],
      upload: async () => {
        expect(scenario).not.toBe('existing');
        expect(persist).toHaveBeenCalled();
        return 1 as TrackId;
      },
      save: async () => {
        if (scenario === 'timeout') throw new Error('timeout');
      },
      storedHash: async () => {
        if (scenario === 'cancel') controller.abort();
        if (scenario === 'missing row') return null;
        return scenario === 'mismatch' ? 'b'.repeat(64) : hash;
      },
      persist,
      progress: () => {},
      trash,
    },
    controller.signal,
  );
  const result = await run.catch((error: Error) => error.message);
  expect(result).toBe(expected);
  const retained = scenario === 'declined' || scenario === 'failed';
  expect(trash).toHaveBeenCalledTimes(expected === 1 || retained ? 1 : 0);
  expect(
    persist.mock.lastCall?.[0].filter((move) => move.verifiedPcId),
  ).toEqual(
    retained ? [{ ...song, sha256: hash, trackId: 1, verifiedPcId: 'pc' }] : [],
  );
});

test.each([
  'size',
  'dateModified',
  'sha256',
  'gone',
  'missing row',
  'bad copy',
  'valid',
])('local retry: %s', async (scenario) => {
  const move = {
    ...song,
    sha256: hash,
    verifiedPcId: 'pc' as PcId,
    trackId: 1 as TrackId,
  };
  const persist = vi.fn<(moves: Move[]) => void>();
  const trash = vi.fn<(moves: Move[]) => Promise<string[]>>(async () => [
    song.uri,
  ]);
  await finishMoves(
    [move],
    [move],
    {
      originals: async () =>
        scenario === 'gone' ? [] : [{ ...song, [scenario]: 9 }],
      storedHash: async () =>
        scenario === 'missing row'
          ? null
          : scenario === 'bad copy'
            ? 'bad'
            : hash,
      hash: async () =>
        scenario === 'sha256' ? ('changed' as ContentHash) : hash,
      persist,
      trash,
      progress: () => {},
    },
    () => {},
  );
  expect(trash.mock.calls).toEqual(scenario === 'valid' ? [[[move]]] : []);
  expect(persist).toHaveBeenLastCalledWith(
    scenario === 'bad copy' ? [move] : [],
  );
});
