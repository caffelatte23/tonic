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

import { writeAndVerifyTags } from '@tonic/core/tag-write';
import ffmpeg from 'ffmpeg-static';
import { parseFile } from 'music-metadata';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import {
  fixtureTrack,
  makeFixtureLibrary,
} from '../../../scripts/make-fixture-library.ts';
import { parseTagEdit, writeTags } from './write.ts';

import type { Cover, TagEdit } from '../../preload/bridge.ts';

const fail = vi.hoisted(() => ({ rename: false, readBackDiffers: false }));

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
      if (fail.readBackDiffers) meta.common.album = 'something else';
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

const formats = Array.from({ length: 4 }, (_, i) => fixtureTrack(i));

beforeAll(async () => {
  await makeFixtureLibrary(source, { count: 4, seconds: 2 });
  // writeTags loads taglib (170 files) on the first edit; loaded here, a cold load in a busy run counts against 60 s, not the first test's 5 s
  await import('node-taglib-sharp');
}, 60_000);

afterAll(() => rmSync(work, { recursive: true, force: true }));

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

    await writeTags(path, { album: '', cover: null, trackNo: null });
    const cleared = await parseFile(path);
    expect(cleared.common.picture ?? []).toEqual([]);
    expect(cleared.common.album).toBeUndefined();
    expect(cleared.common.trackNumber).toBeUndefined();
    expect(cleared.common.title).toBe('新しい曲名');
    expect(await audioMd5(path)).toBe(audio);
  });
});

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

async function seedPictures(
  path: string,
  track?: { number: number; total: number },
) {
  const { ByteVector, File, Picture, PictureType } =
    await import('node-taglib-sharp');
  const fixture = File.createFromPath(path);
  try {
    fixture.removeTags(fixture.tagTypes & ~fixture.tagTypesOnDisk);
    fixture.tag.discCount = 3;
    if (track) {
      fixture.tag.track = track.number;
      fixture.tag.trackCount = track.total;
    }
    fixture.tag.pictures = [
      Picture.fromFullData(
        ByteVector.fromByteArray(png),
        PictureType.FrontCover,
        'image/png',
        '',
      ),
      Picture.fromFullData(
        ByteVector.fromByteArray(back),
        PictureType.BackCover,
        'image/png',
        '',
      ),
    ];
    fixture.save();
  } finally {
    fixture.dispose();
  }
}

async function audioBytes(path: string) {
  const { stdout } = await run(
    ffmpeg as unknown as string,
    ['-v', 'error', '-i', path, '-map', '0:a', '-c', 'copy', '-f', 'data', '-'],
    { encoding: 'buffer' },
  );
  return stdout;
}

function vorbisTagBytes(bytes: Buffer, start: number, omit: RegExp) {
  const vendorEnd = start + 4 + bytes.readUInt32LE(start);
  const tags = [bytes.subarray(start, vendorEnd)];
  const count = bytes.readUInt32LE(vendorEnd);
  let offset = vendorEnd + 4;
  for (let i = 0; i < count; i++) {
    const end = offset + 4 + bytes.readUInt32LE(offset);
    const name = bytes.toString('utf8', offset + 4, end).split('=', 1)[0]!;
    if (name !== 'METADATA_BLOCK_PICTURE' && !omit.test(name))
      tags.push(bytes.subarray(offset, end));
    offset = end;
  }
  return tags;
}

/** Raw tag records, omitting covers, container padding and the field under edit. */
function nonPictureTagBytes(
  path: string,
  ext: (typeof formats)[number]['ext'],
  omit = /^$/,
) {
  const bytes = readFileSync(path);
  const tags: Buffer[] = [];
  if (ext === 'flac') {
    let offset = 4;
    for (;;) {
      const header = bytes.readUInt8(offset);
      const end = offset + 4 + bytes.readUIntBE(offset + 1, 3);
      if ((header & 0x7f) === 4)
        tags.push(...vorbisTagBytes(bytes, offset + 4, omit));
      if (header & 0x80) return tags;
      offset = end;
    }
  }
  if (ext === 'opus')
    return vorbisTagBytes(bytes, bytes.indexOf('OpusTags') + 8, omit);
  if (ext === 'm4a') {
    const start = bytes.indexOf('ilst') - 4;
    const end = start + bytes.readUInt32BE(start);
    for (let offset = start + 8; offset < end;) {
      const next = offset + bytes.readUInt32BE(offset);
      if (next <= offset || next > end)
        throw new Error('Invalid ilst atom size');
      const name = bytes.toString('ascii', offset + 4, offset + 8);
      if (name !== 'covr' && !omit.test(name))
        tags.push(bytes.subarray(offset, next));
      offset = next;
    }
    return tags;
  }
  const version = bytes.readUInt8(3);
  expect([3, 4]).toContain(version);
  expect(bytes.toString('ascii', 0, 3)).toBe('ID3');
  const syncSafe = (offset: number) =>
    bytes
      .subarray(offset, offset + 4)
      .reduce((size, byte) => size * 128 + byte, 0);
  const end = 10 + syncSafe(6);
  for (let offset = 10; offset < end && bytes[offset] !== 0;) {
    const size =
      version === 4 ? syncSafe(offset + 4) : bytes.readUInt32BE(offset + 4);
    const next = offset + 10 + size;
    const name = bytes.toString('ascii', offset, offset + 4);
    if (name !== 'APIC' && !omit.test(name))
      tags.push(bytes.subarray(offset, next));
    offset = next;
  }
  return tags;
}

const newFields = [
  {
    edit: { albumArtist: 'New Album Artist' },
    clear: { albumArtist: '' },
    key: 'albumArtist',
    value: 'New Album Artist',
    nativeId: /^(TPE2|AART|ALBUM[ _]?ARTIST)$/i,
  },
  {
    edit: { year: 2024 },
    clear: { year: null },
    key: 'year',
    value: 2024,
    nativeId: /^(TYER|TDRC|©day|DATE)$/i,
  },
  {
    edit: { genre: 'Electronic' },
    clear: { genre: '' },
    key: 'genres',
    value: ['Electronic'],
    nativeId: /^(TCON|©gen|gnre|GENRE)$/i,
  },
  {
    edit: { discNo: 2 },
    clear: { discNo: null },
    key: 'discNumber',
    value: 2,
    nativeId: /^(TPOS|disk|DISCNUMBER|DISCTOTAL|TOTALDISCS)$/i,
  },
] as const satisfies ReadonlyArray<{
  edit: TagEdit;
  clear: TagEdit;
  key: keyof Awaited<ReturnType<typeof parseFile>>['common'];
  value: unknown;
  nativeId: RegExp;
}>;

describe.each(formats)('$ext', ({ relPath, ext }) => {
  test('edits and clears each new field without touching the audio, other tags, or artwork', async () => {
    const { path } = copyOf(relPath);
    await seedPictures(path);
    const audio = await audioBytes(path);
    let before = await parseFile(path);
    expect(before.common.picture).toHaveLength(2);
    expect(before.common.discTotal).toBe(3);

    for (const { edit, clear, key, value, nativeId } of newFields) {
      const untouched = (meta: typeof before) =>
        Object.values(meta.native)
          .flat()
          .filter(({ id }) => !nativeId.test(id));
      for (const [change, wanted] of [
        [edit, value],
        [clear, undefined],
      ] as const) {
        await writeTags(path, change);
        const after = await parseFile(path);
        expect(after.common[key]).toEqual(wanted);
        const clearingDisc = key === 'discNumber' && wanted === undefined;
        expect(
          Object.values(after.native)
            .flat()
            .filter(({ id }) => clearingDisc && nativeId.test(id)),
        ).toEqual([]);
        expect(after.common.discTotal).toBe(clearingDisc ? undefined : 3);
        expect(untouched(after)).toEqual(untouched(before));
        expect(after.common.picture).toEqual(before.common.picture);
        expect(await audioBytes(path)).toEqual(audio);
        before = after;
      }
    }
  }, 30_000);
  test('replaces the front cover and preserves the other picture, tags, and audio bytes', async () => {
    const { path } = copyOf(relPath);
    await seedPictures(path);
    const before = await parseFile(path);
    const audio = await audioBytes(path);
    const tags = nonPictureTagBytes(path, ext);
    expect(tags.length).toBeGreaterThan(0);
    const [frontPicture, backPicture] = pictures(before);
    expect(frontPicture?.[1]).toBe(png.toString('base64'));
    expect(backPicture?.[1]).toBe(back.toString('base64'));
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

    await writeTags(path, { cover: { mime: 'image/jpeg', data: jpeg } });
    const after = await parseFile(path);
    expect(pictures(after)).toEqual([
      [frontPicture?.[0], jpeg.toString('base64')],
      backPicture,
    ]);
    expect(nonPictureTagBytes(path, ext)).toEqual(tags);
    expect(await audioBytes(path)).toEqual(audio);

    await writeTags(path, { cover: null });
    expect(pictures(await parseFile(path))).toEqual(
      ext === 'm4a' ? [] : [backPicture],
    );
  });
});

test.each(formats)('$ext reads back track number 255', async ({ relPath }) => {
  const { path } = copyOf(relPath);
  await writeTags(path, { trackNo: 255 });
  expect((await parseFile(path)).common.trackNumber).toBe(255);
});

describe.each(formats)('$ext with track 3 of 12', ({ ext, relPath }) => {
  test('changing the track number preserves the total, other tags, pictures, and audio bytes', async () => {
    const { path } = copyOf(relPath);
    await seedPictures(path, { number: 3, total: 12 });
    const before = await parseFile(path);
    const audio = await audioBytes(path);
    const trackTag = /^(TRCK|trkn|TRACKNUMBER)$/i;
    const otherTags = nonPictureTagBytes(path, ext, trackTag);
    expect(before.common).toMatchObject({ trackNumber: 3, trackTotal: 12 });
    expect(before.common.picture).toHaveLength(2);

    await writeTags(path, { trackNo: 1 });

    const after = await parseFile(path);
    expect(after.common).toEqual({ ...before.common, trackNumber: 1 });
    expect(nonPictureTagBytes(path, ext, trackTag)).toEqual(otherTags);
    expect(await audioBytes(path)).toEqual(audio);
  });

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

  test('an ID3v1-only MP3 can store new fields beyond what ID3v1 supports', async () => {
    const { path } = await remux('mp3', [...noId3v2, '-write_id3v1', '1']);
    const { File, TagTypes } = await import('node-taglib-sharp');
    const fixture = File.createFromPath(path);
    try {
      fixture.removeTags(fixture.tagTypes & ~TagTypes.Id3v1);
      fixture.tag.title = 'Legacy Song';
      fixture.tag.album = 'Legacy Album';
      fixture.tag.year = 1990;
      fixture.save();
    } finally {
      fixture.dispose();
    }
    const before = await parseFile(path);
    expect(before.format.tagTypes).toEqual(['ID3v1']);
    const audio = await audioMd5(path);
    const title = '日本語の長いタイトル'.repeat(5);
    await writeTags(path, { title });
    expect((await parseFile(path)).common.title).toBe(title);
    await writeTags(path, {
      albumArtist: 'New Album Artist',
      discNo: 2,
      genre: 'Custom Genre',
    });
    const after = await parseFile(path);
    expect(after.common).toMatchObject({
      title,
      album: 'Legacy Album',
      year: 1990,
      albumArtist: 'New Album Artist',
      discNumber: 2,
      genres: ['Custom Genre'],
    });
    expect(await audioMd5(path)).toBe(audio);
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
    [
      'the written file does not read back as asked',
      'readBackDiffers',
      /読み戻/,
    ],
    ['the file cannot be parsed', 'parse', /書き込めません/],
  ] as const)('when %s', async (_name, step, message) => {
    const { dir, path } = copyOf(formats[3]!.relPath);
    if (step === 'parse') writeFileSync(path, Buffer.alloc(4096, 7));
    else fail[step] = true;
    const original = readFileSync(path);
    try {
      await expect(writeTags(path, { album: 'X' })).rejects.toThrow(message);
    } finally {
      fail.rename = fail.readBackDiffers = false;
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
    ['an unknown field', [id], { discTotal: 3 }],
    ['a field of the wrong type', [id], { artist: 3 }],
    ['oversized tag text', [id], { title: 'T'.repeat(1001) }],
    ['a track number below 1', [id], { trackNo: 0 }],
    ['a fractional track number', [id], { trackNo: 1.5 }],
    ['a fractional year', [id], { year: 2024.5 }],
    [
      'cover bytes that are not bytes',
      [id],
      { cover: { ...cover, data: [1, 2] } },
    ],
    ['one title for several songs', [1, 2], { title: 'T' }],
    ['one track number for several songs', [1, 2], { trackNo: 1 }],
    ['renumbering one song', [1], { renumberTracks: true }],
    [
      'manual and automatic numbering together',
      [1, 2],
      { trackNo: 1, renumberTracks: true },
    ],
    [
      'renumbering more than 255 songs',
      Array.from({ length: 256 }, (_, i) => i + 1),
      { renumberTracks: true },
    ],
  ])('refuses %s', (_name, ids, edit) => {
    expect(() => parseTagEdit(ids, edit)).toThrow(/library:edit-tags/);
  });

  test('accepts renumbering by itself and keeps the requested song order', () => {
    expect(parseTagEdit([9, 2, 4], { renumberTracks: true })).toEqual({
      ids: [9, 2, 4],
      edit: { renumberTracks: true },
    });
  });

  test('takes track numbers up to 255, the most every format reads back', () => {
    expect(parseTagEdit([id], { trackNo: 255 }).edit).toEqual({ trackNo: 255 });
    expect(() => parseTagEdit([id], { trackNo: 256 })).toThrow(
      '曲番号は 1〜255 にしてください',
    );
  });

  test('accepts all four new fields in a batch edit and trims text', () => {
    expect(
      parseTagEdit([id, 2], {
        albumArtist: '  Ensemble ',
        year: 2024,
        genre: ' Jazz ',
        discNo: 2,
      }).edit,
    ).toEqual({
      albumArtist: 'Ensemble',
      year: 2024,
      genre: 'Jazz',
      discNo: 2,
    });
    expect(() => parseTagEdit([id], { year: 10000 })).toThrow(
      '年は 1〜9999 にしてください',
    );
    expect(() => parseTagEdit([id], { discNo: 256 })).toThrow(
      'ディスク番号は 1〜255 にしてください',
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

test('writes Ogg Vorbis with an explicit format', async () => {
  const { dir, path } = copyOf(formats[0]!.relPath);
  const out = join(dir, 'song.ogg');
  await run(ffmpeg as unknown as string, [
    '-v',
    'error',
    '-i',
    path,
    '-map',
    '0:a',
    '-c:a',
    'libvorbis',
    out,
  ]);
  const audio = await audioMd5(out);
  const { LocalFileAbstraction } = await import('node-taglib-sharp');
  await writeAndVerifyTags(
    new LocalFileAbstraction(out),
    'ogg',
    'song.ogg',
    { title: '新曲' },
    () => parseFile(out),
  );
  expect((await parseFile(out)).common.title).toBe('新曲');
  expect(await audioMd5(out)).toBe(audio);
});

test('refuses fragmented M4A without touching the file', async () => {
  const { path } = await remux('m4a', [
    '-map',
    '0:a',
    '-c',
    'copy',
    '-movflags',
    'frag_keyframe+empty_moov',
  ]);
  const original = readFileSync(path);
  await expect(writeTags(path, { title: 'New' })).rejects.toThrow(/断片化/);
  expect(readFileSync(path).equals(original)).toBe(true);
});

test('refuses redacted M4A metadata without touching the file', async () => {
  const { path } = copyOf(formats.find((f) => f.ext === 'm4a')!.relPath);
  const original = readFileSync(path);
  const offset = original.indexOf('meta');
  expect(offset).toBeGreaterThan(0);
  original.fill(0, offset, offset + 4);
  writeFileSync(path, original);
  await expect(writeTags(path, { title: 'New' })).rejects.toThrow(/位置情報/);
  expect(readFileSync(path).equals(original)).toBe(true);
});
