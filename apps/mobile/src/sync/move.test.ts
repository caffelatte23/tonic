import { expect, test, vi } from 'vitest';

import { moveSongs } from './move';

import type { PhoneSong } from '@/library/phone-music';
import type { ContentHash, TrackId } from '@tonic/core/sync';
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
  ['changed on resume', 0],
  ['missing row', 0],
  ['existing', 1],
])('trash gate: %s', async (scenario, expected) => {
  const controller = new AbortController();
  const trash = vi.fn<() => Promise<string[]>>(async () => [song.uri]);
  let reads = 0;
  const persist = vi.fn<() => void>();
  const run = moveSongs(
    [song],
    scenario === 'changed on resume'
      ? [{ ...song, dateModified: 2, sha256: hash }]
      : [],
    {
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
        if (scenario === 'missing row') return;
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
  expect(trash).toHaveBeenCalledTimes(expected === 1 ? 1 : 0);
});
