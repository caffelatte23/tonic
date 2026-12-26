import { expect, test } from 'vitest';

import { writeCopy } from './tag-stream';
test('the phone stream verifies Japanese tags without changing MP3 frames', async () => {
  const audio = new Uint8Array(417 * 12);
  for (let i = 0; i < audio.length; i += 417) audio.set([255, 251, 144, 0], i);
  let file = audio.slice();
  function truncateCopy(size: number) {
    const next = new Uint8Array(size);
    next.set(file.subarray(0, size));
    file = next;
  }
  const length = await writeCopy(
    {
      readCopy: (start, size) => file.slice(start, start + size),
      writeCopy(start, bytes) {
        if (start + bytes.length > file.length)
          truncateCopy(start + bytes.length);
        file.set(bytes, start);
      },
      truncateCopy,
    },
    'song.mp3',
    'mp3',
    audio.length,
    { title: '東京 𠮷' },
  );
  expect(length).toBe(file.length);
  expect(file.slice(-audio.length)).toEqual(audio);
});
