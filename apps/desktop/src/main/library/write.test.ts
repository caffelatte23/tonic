import { execFile } from 'node:child_process';
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import ffmpeg from 'ffmpeg-static';
import { parseFile } from 'music-metadata';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import {
  fixtureTrack,
  makeFixtureLibrary,
} from '../../../scripts/make-fixture-library.ts';
import { parseTagEdit, writeTags } from './write.ts';

import type { Cover } from '../../preload/bridge.ts';

const fail = vi.hoisted(() => ({ rename: false, verify: false }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...fs,
    rename: (from: string, to: string) =>
      fail.rename
        ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' }))
        : fs.rename(from, to),
  };
});

vi.mock('music-metadata', async (importOriginal) => {
  const mm = await importOriginal<typeof import('music-metadata')>();
  return {
    ...mm,
    parseFile: async (...args: Parameters<typeof mm.parseFile>) => {
      const meta = await mm.parseFile(...args);
      // a write that the reader sees differently from what was asked
      if (fail.verify) meta.common.album = 'something else';
      return meta;
    },
  };
});

const run = promisify(execFile);
const work = mkdtempSync(join(tmpdir(), 'tonic-write-'));
const source = join(work, 'source');
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const cover: Cover = { mime: 'image/png', data: new Uint8Array(png) };

// tracks 0-3 of the fixture library are MP3, M4A, Opus and FLAC
const formats = ['mp3', 'm4a', 'opus', 'flac'].map((ext, i) => ({
  ext,
  relPath: fixtureTrack(i).relPath,
}));

beforeAll(async () => {
  await makeFixtureLibrary(source, { count: 4, seconds: 2 });
}, 60_000);

afterAll(() => rmSync(work, { recursive: true, force: true }));

/** A hash of the audio packets only, so tag bytes moving around do not count. */
async function audioMd5(path: string) {
  const { stdout } = await run(ffmpeg as unknown as string, [
    ...['-v', 'error', '-i', path, '-map', '0:a', '-c', 'copy'],
    ...['-f', 'md5', '-'],
  ]);
  return stdout.trim();
}

let copies = 0;
function copyOf(relPath: string) {
  const dir = mkdtempSync(join(work, `copy-${copies++}-`));
  const path = join(dir, relPath.slice(relPath.lastIndexOf('/') + 1));
  copyFileSync(join(source, relPath), path);
  return { dir, path };
}

describe.each(formats)('$ext', ({ relPath }) => {
  test('writes every field and a cover, and leaves the audio as it was', async () => {
    const { dir, path } = copyOf(relPath);
    const audio = await audioMd5(path);
    const before = await parseFile(path);

    await writeTags(path, {
      title: '新しい曲名',
      artist: 'Artist B',
      album: 'アルバム X',
      trackNo: 7,
      cover,
    });

    const after = await parseFile(path);
    expect(after.common).toMatchObject({
      title: '新しい曲名',
      artist: 'Artist B',
      album: 'アルバム X',
      trackNumber: 7,
      // untouched fields stay
      albumArtist: before.common.albumArtist,
      genres: before.common.genres,
      year: before.common.year,
    });
    expect(after.common.picture).toHaveLength(1);
    expect(after.common.picture![0]!.format).toBe('image/png');
    expect(Buffer.from(after.common.picture![0]!.data)).toEqual(png);
    expect(Math.round(after.format.duration! * 10)).toBe(
      Math.round(before.format.duration! * 10),
    );
    expect(await audioMd5(path)).toBe(audio);
    expect(readdirSync(dir)).toEqual([path.slice(dir.length + 1)]);

    // clearing: the cover and the album go, the rest stays
    await writeTags(path, { album: '', cover: null, trackNo: null });
    const cleared = await parseFile(path);
    expect(cleared.common.picture ?? []).toEqual([]);
    expect(cleared.common.album).toBeUndefined();
    expect(cleared.common.trackNumber).toBeUndefined();
    expect(cleared.common.title).toBe('新しい曲名');
    expect(await audioMd5(path)).toBe(audio);
  });
});

/** A copy of a fixture song with whatever ffmpeg `args` add: pictures, tags the fixture library does not have. */
async function remux(ext: string, args: string[]) {
  const { dir, path } = copyOf(formats.find((f) => f.ext === ext)!.relPath);
  const out = join(dir, `out.${ext}`);
  await run(ffmpeg as unknown as string, [
    ...['-v', 'error', '-i', path, ...args, out],
  ]);
  rmSync(path);
  return { dir, path: out };
}

const back = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNgYGAAAAAEAAEnNCcKAAAAAElFTkSuQmCC',
  'base64',
);
const pictures = (meta: Awaited<ReturnType<typeof parseFile>>) =>
  (meta.common.picture ?? []).map(({ type, data }) => [
    type,
    Buffer.from(data).toString('base64'),
  ]);

describe.each([
  ['mp3', ['-id3v2_version', '3']],
  ['flac', []],
])('%s with a front and a back cover', (ext, extra) => {
  test('a new cover replaces only the front one, and removing it keeps the back one', async () => {
    writeFileSync(join(work, 'front.png'), png);
    writeFileSync(join(work, 'back.png'), back);
    const { path } = await remux(ext, [
      ...['-i', join(work, 'front.png'), '-i', join(work, 'back.png')],
      ...['-map', '0:a', '-map', '1', '-map', '2', '-c', 'copy'],
      ...['-disposition:v', 'attached_pic'],
      ...['-metadata:s:v:0', 'comment=Cover (front)'],
      ...['-metadata:s:v:1', 'comment=Cover (back)', ...extra],
    ]);
    expect(pictures(await parseFile(path))).toEqual([
      ['Cover (front)', png.toString('base64')],
      ['Cover (back)', back.toString('base64')],
    ]);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

    await writeTags(path, { cover: { mime: 'image/jpeg', data: jpeg } });
    expect(pictures(await parseFile(path))).toEqual([
      ['Cover (front)', jpeg.toString('base64')],
      ['Cover (back)', back.toString('base64')],
    ]);

    await writeTags(path, { cover: null });
    expect(pictures(await parseFile(path))).toEqual([
      ['Cover (back)', back.toString('base64')],
    ]);
  });
});

test.each(formats)('$ext reads back track number 255', async ({ relPath }) => {
  const { path } = copyOf(relPath);
  await writeTags(path, { trackNo: 255 });
  expect((await parseFile(path)).common.trackNumber).toBe(255);
});

describe.each(formats)('$ext with track 3 of 12', ({ ext }) => {
  test('clearing the track number leaves no track number or total in the file', async () => {
    const { path } = await remux(ext, [
      ...['-map', '0:a', '-c', 'copy', '-metadata', 'track=3/12'],
    ]);
    expect((await parseFile(path)).common.trackNumber).toBe(3);

    await writeTags(path, { trackNo: null });
    const { common, native } = await parseFile(path);
    expect(common.trackNumber).toBeUndefined();
    expect(common.trackTotal).toBeUndefined();
    expect(
      Object.values(native)
        .flat()
        .filter(({ id }) => /^(TRCK|trkn|TRACK.*|TOTALTRACKS)$/i.test(id)),
    ).toEqual([]);
  });
});

describe('an MP3 keeps the kinds of tag it had', () => {
  const noId3v2 = ['-map', '0:a', '-c', 'copy', '-id3v2_version', '0'];
  test.each([
    ['ID3v2', ['-map', '0:a', '-c', 'copy'], ['ID3v2.4']],
    [
      'ID3v2 and ID3v1',
      ['-map', '0:a', '-c', 'copy', '-write_id3v1', '1'],
      ['ID3v2.4', 'ID3v1'],
    ],
    ['APEv2', noId3v2, ['APEv2']],
    ['no tag at all, which gets ID3v2', noId3v2, ['ID3v2.3']],
  ] as const)('%s', async (kind, args, after) => {
    const { path } = await remux('mp3', [...args]);
    if (kind === 'APEv2') {
      const { File, TagTypes } = await import('node-taglib-sharp');
      const file = File.createFromPath(path);
      file.removeTags(file.tagTypes);
      file.getTag(TagTypes.Ape, true).title = 'Song';
      file.save();
      file.dispose();
    }

    await writeTags(path, { album: 'New' });
    const { format, native } = await parseFile(path);
    expect(format.tagTypes).toEqual(after);
    for (const type of after)
      expect(
        native[type]!.find(({ id }) => /^(TALB|album)$/i.test(id))?.value,
      ).toBe('New');
  });
});

test('a song whose name is as long as a name can be', async () => {
  const { dir, path } = copyOf(formats[3]!.relPath);
  const long = join(dir, `${'a'.repeat(250)}.flac`);
  renameSync(path, long);

  await writeTags(long, { album: 'X' });
  expect((await parseFile(long)).common.album).toBe('X');
  expect(readdirSync(dir)).toEqual([long.slice(dir.length + 1)]);
});

describe('a write that fails leaves the original byte for byte, and no temp file', () => {
  test.each([
    ['the file is in use and cannot be replaced', 'rename', /使用中/],
    ['the written file does not read back as asked', 'verify', /読み戻/],
    ['the file cannot be parsed', 'parse', /書き込めません/],
  ] as const)('when %s', async (_name, step, message) => {
    const { dir, path } = copyOf(formats[3]!.relPath);
    if (step === 'parse') writeFileSync(path, Buffer.alloc(4096, 7));
    else fail[step] = true;
    const original = readFileSync(path);
    try {
      await expect(writeTags(path, { album: 'X' })).rejects.toThrow(message);
    } finally {
      fail.rename = fail.verify = false;
    }
    expect(readFileSync(path).equals(original)).toBe(true);
    expect(readdirSync(dir)).toEqual([path.slice(dir.length + 1)]);
  });
});

describe('parseTagEdit', () => {
  const id = 1;
  test('keeps only the fields that are there, trimmed', () => {
    expect(parseTagEdit([id, 2], { album: '  A  ', cover: null })).toEqual({
      ids: [1, 2],
      edit: { album: 'A', cover: null },
    });
    expect(parseTagEdit([id], { title: 'T', trackNo: 3, cover }).edit).toEqual({
      title: 'T',
      trackNo: 3,
      cover,
    });
  });

  test.each([
    ['no songs', [], { album: 'A' }],
    ['a song id that is not one', ['1'], { album: 'A' }],
    ['the same song twice', [1, 1], { album: 'A' }],
    ['nothing to change', [id], {}],
    ['an unknown field', [id], { genre: 'Jazz' }],
    ['a field of the wrong type', [id], { artist: 3 }],
    ['a track number below 1', [id], { trackNo: 0 }],
    ['a fractional track number', [id], { trackNo: 1.5 }],
    [
      'cover bytes that are not bytes',
      [id],
      { cover: { ...cover, data: [1, 2] } },
    ],
    ['one title for several songs', [1, 2], { title: 'T' }],
    ['one track number for several songs', [1, 2], { trackNo: 1 }],
  ])('refuses %s', (_name, ids, edit) => {
    expect(() => parseTagEdit(ids, edit)).toThrow(/library:edit-tags/);
  });

  test('takes track numbers up to 255, the most every format reads back', () => {
    expect(parseTagEdit([id], { trackNo: 255 }).edit).toEqual({ trackNo: 255 });
    expect(() => parseTagEdit([id], { trackNo: 256 })).toThrow(
      '曲番号は 1〜255 にしてください',
    );
  });

  test('tells a JPEG or PNG cover by its bytes, whatever type it claims', () => {
    const named = (mime: string, data: Uint8Array) =>
      parseTagEdit([id], { cover: { mime, data } }).edit.cover;
    expect(named('image/jpeg', cover.data)).toEqual(cover);
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
    expect(named('image/png', jpeg)).toEqual({
      mime: 'image/jpeg',
      data: jpeg,
    });
    for (const data of [
      new Uint8Array([1, 2, 3]),
      new Uint8Array(),
      new TextEncoder().encode('GIF89a'),
      new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '),
    ])
      expect(() => named('image/jpeg', data)).toThrow(
        'ジャケットは JPEG か PNG の画像にしてください',
      );
  });
});
