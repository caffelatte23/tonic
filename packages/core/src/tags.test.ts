import { describe, expect, test } from 'vitest';

import { formatOf } from './model.ts';
import { albumKey, audioFormatLabel, toTrackTags } from './tags.ts';

describe('toTrackTags', () => {
  test('copies the tags a song shows', () => {
    expect(
      toTrackTags(
        {
          common: {
            title: 'Blue',
            artist: 'Ann',
            albumArtist: 'Various',
            album: 'Songs',
            trackNumber: 3,
            discNumber: 2,
            year: 2019,
            genres: ['Jazz', 'Pop'],
          },
          format: {
            duration: 201.4567,
            sampleRate: 96000,
            bitsPerSample: 24,
            lossless: true,
          },
        },
        'Ann/Songs/03 Blue.flac',
      ),
    ).toEqual({
      title: 'Blue',
      artist: 'Ann',
      albumArtist: 'Various',
      album: 'Songs',
      trackNo: 3,
      discNo: 2,
      year: 2019,
      genre: 'Jazz',
      durationMs: 201_457,
      sampleRate: 96000,
      bitDepth: 24,
    });
  });

  test.each([
    { codec: 'AAC', lossless: false, bitDepth: null },
    { codec: 'ALAC', lossless: true, bitDepth: 16 },
  ])('stores $codec bit depth as $bitDepth', ({ lossless, bitDepth }) => {
    const format = { lossless, bitsPerSample: 16, sampleRate: 44100 };
    expect(toTrackTags({ common: {}, format }, 'song.m4a')).toMatchObject({
      bitDepth,
      sampleRate: 44100,
    });
  });

  test('a file with no tags is titled by its name, everything else empty', () => {
    expect(
      toTrackTags({ common: {}, format: {} }, 'Unsorted/demo take.2.mp3'),
    ).toEqual({
      title: 'demo take.2',
      artist: null,
      albumArtist: null,
      album: null,
      trackNo: null,
      discNo: null,
      year: null,
      genre: null,
      durationMs: 0,
      sampleRate: null,
      bitDepth: null,
    });
  });

  test('blank strings and zero numbers count as missing', () => {
    const tags = toTrackTags(
      {
        common: { title: '  ', artist: '', trackNumber: 0, year: 0 },
        format: {},
      },
      'x.opus',
    );
    expect(tags).toMatchObject({
      title: 'x',
      artist: null,
      trackNo: null,
      year: null,
    });
  });
});

test('the format label keeps fractional kHz and omits unknown values', () => {
  expect(
    audioFormatLabel({ format: 'flac', sampleRate: 96000, bitDepth: 24 }),
  ).toBe('FLAC 24/96');
  expect(
    audioFormatLabel({ format: 'flac', sampleRate: 44100, bitDepth: 16 }),
  ).toBe('FLAC 16/44.1');
  expect(
    audioFormatLabel({ format: 'mp3', sampleRate: null, bitDepth: null }),
  ).toBe('MP3');
});

describe('albumKey', () => {
  test('the album artist wins over the track artist', () => {
    const a = albumKey({ album: 'Hits', albumArtist: 'V.A.', artist: 'Ann' });
    const b = albumKey({ album: 'Hits', albumArtist: 'V.A.', artist: 'Bob' });
    expect(a).toBe(b);
  });

  test('the same album name by different artists is two albums', () => {
    const a = albumKey({ album: 'Hits', albumArtist: null, artist: 'Ann' });
    const b = albumKey({ album: 'Hits', albumArtist: null, artist: 'Bob' });
    expect(a).not.toBe(b);
  });

  test('no album, no key', () => {
    expect(albumKey({ album: null, albumArtist: 'x', artist: 'y' })).toBe(null);
  });
});

test('a NUL that some MP4 taggers leave at the end of a text is not part of it', () => {
  const common = { title: 'Title\0', artist: '\0', album: 'Album\0' };
  expect(toTrackTags({ common, format: {} }, 'a/b.mp4')).toMatchObject({
    title: 'Title',
    artist: null,
    album: 'Album',
  });
});

test('formatOf reads the extension, case-insensitively', () => {
  expect(formatOf('a/b.FLAC')).toBe('flac');
  expect(formatOf('b.m4a')).toBe('m4a');
  expect(formatOf('b.mp4')).toBe('m4a');
  expect(formatOf('b.MP4')).toBe('m4a');
  expect(formatOf('cover.jpg')).toBe(null);
  expect(formatOf('noext')).toBe(null);
});
