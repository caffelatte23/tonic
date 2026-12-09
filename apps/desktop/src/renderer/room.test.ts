import { expect, test } from 'vitest';

import { roomText } from './room.ts';

const storage = (freeBytes: number, songBytes = 0) => ({
  freeBytes,
  songBytes,
  totalBytes: 64e9,
  at: 0,
});

test('fits, counting the phone songs that will be replaced as room', () => {
  expect(roomText(10e6, storage(10e6))).toBe(
    '選んだ内容は、スマホの空きに収まります。',
  );
  expect(roomText(10e6, storage(4e6, 6e6))).toBe(
    '選んだ内容は、スマホの空きに収まります。',
  );
});

test('says how much is missing only when it does not fit', () => {
  expect(roomText(10e6, storage(7e6, 1e6))).toMatch(
    /^選んだ内容には、スマホの空きが 2\.0 MB 足りません。$/,
  );
});

test('says when the free space has not arrived yet', () => {
  expect(roomText(10e6, null)).toMatch(/^スマホの空き容量はまだ届いていません/);
});
