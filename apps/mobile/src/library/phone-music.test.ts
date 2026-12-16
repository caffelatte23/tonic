import { expect, test, vi } from 'vitest';

import { albumSongs, finder, viewLines } from '@/library/browse';
import {
  mergeSongs,
  off,
  readPhoneMusic,
  type PhoneSong,
} from '@/library/phone-music';
import { toggled } from '@/library/selection';
import { songKey } from '@/library/song-id';

import type { StoredSong } from '@/library/songs';
import type { ContentHash, TrackId } from '@tonic/core/sync';

const metadata = {
  title: 'Song',
  artist: 'Artist',
  album: 'Album',
  albumArtist: null,
  trackNo: 1,
  discNo: 2,
  year: null,
  genre: null,
  durationMs: 180001,
  size: 1,
};
const synced: StoredSong = {
  ...metadata,
  pcId: null,
  id: 1 as TrackId,
  hash: 'file' as ContentHash,
  format: 'flac',
};
const phone: PhoneSong = {
  ...metadata,
  id: '1',
  volume: 'sd',
  uri: 'content://media/sd/audio/media/1',
  relativePath: 'Music/',
  format: 'wav',
};

async function scanSongs(songs: PhoneSong[]) {
  const result = await readPhoneMusic(
    off,
    async () => true,
    async () => ({ songs, stamp: '1' }),
  );
  return result.songs;
}

test('a soundtrack with 27 artists and no album artist appears once', async () => {
  const songs = Array.from({ length: 27 }, (_, i) => ({
    ...phone,
    id: String(i),
    artist: `Band ${i}`,
  }));
  const scanned = await scanSongs(songs);
  expect(finder(scanned, [])('albums', '')).toHaveLength(1);
  expect(scanned).toEqual(
    songs.map((song) => ({ ...song, albumArtist: '複数のアーティスト' })),
  );
});

test('keeps a single artist and matching partial album tags unchanged', async () => {
  const songs = [phone, { ...phone, artist: ' ＡRTIST ' }];
  expect(await scanSongs(songs)).toEqual(songs);
  expect(
    await scanSongs([
      ...songs,
      { ...phone, albumArtist: 'Artist', artist: 'Guest' },
    ]),
  ).toEqual([...songs, { ...phone, albumArtist: 'Artist', artist: 'Guest' }]);
});

test('per-song album artists combine only with complete unique track numbers', async () => {
  const first = { ...phone, albumArtist: phone.artist, discNo: null };
  const second = {
    ...first,
    id: '2',
    artist: 'Guest',
    albumArtist: 'Guest',
    trackNo: 2,
  };
  const combined = await scanSongs([first, second]);
  expect(finder(combined, [])('albums', '')).toHaveLength(1);
  for (const trackNo of [1, null]) {
    const separate = await scanSongs([first, { ...second, trackNo }]);
    expect(finder(separate, [])('albums', '')).toHaveLength(2);
  }
  expect(
    (
      await scanSongs([
        first,
        { ...second, albumArtist: null, album: ' ＡLBUM ' },
      ])
    )[1]?.albumArtist,
  ).toBe('複数のアーティスト');
});

test('keeps unrelated folders, volumes and songs without albums separate', async () => {
  for (const change of [
    { relativePath: 'Elsewhere/' },
    { volume: 'other' },
    { album: null, relativePath: 'Music/CD4/', discNo: null },
  ]) {
    const songs = [phone, { ...phone, artist: 'Guest', ...change }];
    expect(await scanSongs(songs)).toEqual(songs);
  }
});

test('orders four disc folders, respects tags and still merges the synced copy', async () => {
  const songs = [4, 3, 2, 1].flatMap((disc) =>
    (disc === 2 ? [1] : [2, 1]).map((trackNo) => ({
      ...phone,
      id: `${disc}-${trackNo}`,
      trackNo,
      discNo: null,
      relativePath: disc === 2 ? 'Music/CD2/' : `Music/Disc ${disc}/`,
      artist: trackNo === 1 ? 'Artist' : 'Guest',
      albumArtist: trackNo === 1 ? 'Artist' : 'Guest',
    })),
  );
  const scanned = await scanSongs(songs);
  const find = finder(scanned, []);
  expect(find('albums', '')).toHaveLength(1);
  expect(find('albums', '')[0]!.tracks.map((song) => song.id)).toEqual([
    '1-1',
    '1-2',
    '2-1',
    '3-1',
    '3-2',
    '4-1',
    '4-2',
  ]);
  expect(mergeSongs([synced], scanned)).toEqual([
    synced,
    ...scanned.filter((song) => song.id !== '2-1'),
  ]);
  expect(
    (await scanSongs([{ ...phone, relativePath: 'Music/CD4/' }]))[0]?.discNo,
  ).toBe(2);
});

test('normalizes each tag and prefers the synced copy until deletion', () => {
  const other = {
    ...phone,
    title: ' ＳＯＮＧ ',
    artist: ' ＡＲＴＩＳＴ ',
    album: ' ＡＬＢＵＭ ',
  };
  expect(mergeSongs([synced], [other])).toEqual([synced]);
  expect(mergeSongs([], [other])).toEqual([other]);
});
test.each(['artist', 'title', 'album'] as const)(
  '%s must be present and match on both sides',
  (field) => {
    for (const value of ['other', '  ']) {
      expect(mergeSongs([{ ...synced, [field]: value }], [phone])).toHaveLength(
        2,
      );
      expect(mergeSongs([synced], [{ ...phone, [field]: value }])).toHaveLength(
        2,
      );
    }
    expect(
      mergeSongs([{ ...synced, [field]: '' }], [{ ...phone, [field]: '' }]),
    ).toHaveLength(2);
  },
);
test.each(['trackNo', 'discNo'] as const)(
  '%s may be missing on either side but cannot conflict',
  (field) => {
    for (const value of [null, 9]) {
      const count = value === null ? 1 : 2;
      expect(mergeSongs([{ ...synced, [field]: value }], [phone])).toHaveLength(
        count,
      );
      expect(mergeSongs([synced], [{ ...phone, [field]: value }])).toHaveLength(
        count,
      );
    }
  },
);
test.each([-2001, -2000, 2000, 2001])('duration difference %i ms', (delta) => {
  expect(
    mergeSongs([synced], [{ ...phone, durationMs: phone.durationMs + delta }]),
  ).toHaveLength(Math.abs(delta) > 2000 ? 2 : 1);
});
test('a display filename cannot stand in for a missing title', () => {
  expect(mergeSongs([synced], [{ ...phone, missingTitle: true }])).toHaveLength(
    2,
  );
});
test('duration buckets retain both edges across repeated tags', () => {
  const copies = Array.from({ length: 5000 }, (_, i) => ({
    ...synced,
    durationMs: i % 2 === 0 ? 180000 : 181999,
  }));
  const files = Array.from({ length: 2000 }, (_, i) => ({
    ...phone,
    durationMs: i % 2 === 0 ? 178000 : 183999,
  }));
  expect(mergeSongs(copies, files)).toHaveLength(5000);
});
test('ids are distinct across volumes and legacy rows, even with identical tags', () => {
  const other = { ...phone, volume: 'external_primary' };
  expect(new Set([synced, phone, other].map(songKey)).size).toBe(3);
  expect(mergeSongs([], [phone, other])).toEqual([phone, other]);
});
test('album and selection delete only synced tracks and phone-only albums have no action', () => {
  const find = finder([synced, { ...phone, title: 'Local' }], []);
  expect(albumSongs(find, find('albums', '')[0]!.key)).toEqual([synced]);
  expect([...toggled(toggled(new Map(), synced), phone).values()]).toEqual([
    { pcId: null, id: 1 },
  ]);
  expect(viewLines(finder([phone], []), 'albums')[0]).toMatchObject({
    phoneOnly: true,
  });
});
test('denied and revoked permission discard cached songs without reading', async () => {
  const read = vi.fn<(stamp: string | null) => Promise<null>>();
  for (const previous of [
    off,
    { ...off, status: 'ready' as const, songs: [phone], stamp: 'v1' },
  ]) {
    expect(await readPhoneMusic(previous, async () => false, read)).toEqual({
      ...off,
      status: 'denied',
    });
  }
  expect(read).not.toHaveBeenCalled();
});
test('unchanged generation reuses songs, a failed read keeps them', async () => {
  const previous = {
    ...off,
    status: 'ready' as const,
    songs: [phone],
    stamp: 'v1',
  };
  const unchanged = vi.fn<(stamp: string | null) => Promise<null>>(
    async () => null,
  );
  expect(await readPhoneMusic(previous, async () => true, unchanged)).toBe(
    previous,
  );
  expect(unchanged).toHaveBeenCalledWith('v1');
  const failed = await readPhoneMusic(
    previous,
    async () => true,
    async () => {
      throw new Error();
    },
  );
  // the next read must not be skipped as unchanged
  expect(failed).toEqual({ ...previous, stamp: null, status: 'failed' });
});
