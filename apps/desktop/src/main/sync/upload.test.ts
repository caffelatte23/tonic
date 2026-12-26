import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { missingSongs } from '@tonic/core/sync';
import { test, expect } from 'vitest';

import { receiveSong } from './upload.ts';

test('matching ignores album artist, allows missing numbers and checks duration and conflicts', () => {
  const song = {
    title: 'Song',
    artist: 'Artist',
    album: 'Album',
    albumArtist: null,
    trackNo: 1,
    discNo: 2,
    durationMs: 5000,
  };
  expect(
    missingSongs(
      [song],
      [
        { ...song, albumArtist: 'Various', trackNo: null, durationMs: 7000 },
        { ...song, durationMs: 7001 },
        { ...song, discNo: 1 },
        { ...song, missingTitle: true },
      ],
    ),
  ).toEqual([false, true, true, true]);
});

test('safe paths, identical retries, collisions and incomplete uploads', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tonic-upload-'));
  try {
    const info = {
      albumArtist: 'CON',
      artist: 'Artist',
      album: '..',
      fileName: 'a?b.mp3',
      size: 3,
    };
    const send = (text: string) =>
      receiveSong(root, info, new Response(text).body!);
    const dir = join(root, 'スマホから', '_CON', '_');
    expect(await send('one')).toBe(join(dir, 'a_b.mp3'));
    expect(await send('two')).toBe(join(dir, 'a_b (2).mp3'));
    expect(await send('two')).toBe(join(dir, 'a_b (2).mp3'));
    expect(await send('x')).toBe(false);
    await expect(
      receiveSong(
        root,
        info,
        new ReadableStream({
          start(controller) {
            controller.error(new Error('cancel'));
          },
        }),
      ),
    ).rejects.toThrow('cancel');
    expect(await readdir(dir)).toHaveLength(2);
    expect(await readFile(join(dir, 'a_b.mp3'), 'utf8')).toBe('one');
    expect(await readFile(join(dir, 'a_b (2).mp3'), 'utf8')).toBe('two');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
