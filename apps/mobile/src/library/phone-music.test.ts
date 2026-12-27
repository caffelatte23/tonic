import { expect, test, vi } from 'vitest';

import { albumSongs, finder, viewLines } from '@/library/browse';
import {
  folderRows,
  parseChoice,
  selectedSongs,
  toggleFolder,
} from '@/library/phone-folders';
import {
  mergeSongs,
  off,
  readPhoneMusic,
  type PhoneSong,
} from '@/library/phone-music';
import { toggled } from '@/library/selection';
import { songKey } from '@/library/song-id';

import { tagFields } from './tag-form';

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
  coverKey: 'sd-1-123',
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
  expect(scanned).toMatchObject(
    songs.map((song) => ({ ...song, albumArtist: '複数のアーティスト' })),
  );
});

test('the editor leaves missing tags blank even when browsing infers an album artist and disc', async () => {
  const first = { ...phone, relativePath: 'Music/CD3/', discNo: null };
  const songs = await scanSongs([
    first,
    { ...first, id: '2', artist: 'Guest', albumArtist: 'Guest', trackNo: 2 },
  ]);
  expect(songs[0]).toMatchObject({
    albumArtist: '複数のアーティスト',
    discNo: 3,
  });
  const initial = (tracks: PhoneSong[], key: string) =>
    tagFields(tracks).find((field) => field.key === key)?.initial;
  expect(initial(songs.slice(0, 1), 'albumArtist')).toBe('');
  expect(initial(songs.slice(1), 'albumArtist')).toBe('Guest');
  expect(initial(songs, 'albumArtist')).toBeUndefined();
  expect(initial(songs, 'discNo')).toBe('');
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
test('selection mixes sources, album deletion only includes synced tracks and phone-only albums have no action', () => {
  const find = finder([synced, { ...phone, title: 'Local' }], []);
  expect(albumSongs(find, find('albums', '')[0]!.key)).toEqual([synced]);
  expect([...toggled(toggled(new Map(), phone), synced).values()]).toEqual([
    phone,
    { pcId: null, id: 1 },
  ]);
  expect([...toggled(toggled(new Map(), synced), phone).values()]).toEqual([
    { pcId: null, id: 1 },
    phone,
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

test('keeps legacy all and remembered folders but rejects malformed settings', () => {
  expect(selectedSongs([phone], parseChoice('all'))).toEqual([phone]);
  const saved = { mode: 'off', folders: ['sd/Music/'] };
  expect(parseChoice(JSON.stringify(saved))).toEqual(saved);
  for (const raw of [
    null,
    '{',
    'null',
    '{}',
    '{"mode":"other","folders":[]}',
    '{"mode":"all","folders":[1]}',
    '{"mode":"folders","folders":["sd/A"]}',
  ]) {
    expect(parseChoice(raw)).toEqual({ mode: 'off', folders: [] });
  }
});

test('matches whole folders and future descendants on one volume only', () => {
  const a = { ...phone, relativePath: 'Music/A' };
  const child = { ...phone, relativePath: 'Music/A/Live/' };
  const songs = [
    a,
    child,
    { ...phone, relativePath: 'Music/AB/' },
    { ...a, volume: 'external_primary' },
  ];
  expect(selectedSongs(songs, { mode: 'folders', folders: [] })).toEqual([]);
  expect(
    selectedSongs(songs, { mode: 'folders', folders: ['sd/Music/A/'] }),
  ).toEqual([a, child]);
  expect(folderRows(songs, [], '')).toEqual([
    { key: 'external_primary/', count: 1, hasChildren: true },
    { key: 'sd/', count: 3, hasChildren: true },
  ]);
  expect(folderRows(songs, [], 'sd/Music/')).toEqual([
    { key: 'sd/Music/A/', count: 2, hasChildren: true },
    { key: 'sd/Music/AB/', count: 1, hasChildren: false },
  ]);
});

test('choosing a storage replaces its children and protects inherited checks', () => {
  const folders = toggleFolder(['sd/A/', 'sd/B/', 'other/A/'], 'sd/');
  expect(folders).toEqual(['other/A/', 'sd/']);
  expect(toggleFolder(folders, 'sd/A/')).toEqual(folders);
  expect(toggleFolder(folders, 'sd/')).toEqual(['other/A/']);
  expect(selectedSongs([phone], { mode: 'folders', folders })).toEqual([phone]);
});

test('a missing card remains browsable and matches again when reinserted', () => {
  const folders = ['sd/Music/'];
  expect(folderRows([], folders, '')).toEqual([
    { key: 'sd/', count: 0, hasChildren: true },
  ]);
  expect(folderRows([], folders, 'sd/')).toEqual([
    { key: 'sd/Music/', count: 0, hasChildren: false },
  ]);
  expect(selectedSongs([phone], { mode: 'folders', folders })).toEqual([phone]);
});

test('a draft plays both sources in order and shows that it is pending', () => {
  const local = { ...phone, title: 'Local' };
  const find = finder(
    [synced, local],
    [],
    [
      {
        id: 'draft',
        name: '朝',
        songs: [
          { ...metadata, title: local.title },
          { id: synced.id, pcId: null },
        ],
        sentTo: null,
        playlistId: null,
        dropped: null,
      },
    ],
  );
  expect(find('playlists', '')[0]?.tracks).toEqual([local, synced]);
  expect(viewLines(find, 'playlists')[0]).toMatchObject({
    sub: expect.stringContaining('PC に送る前'),
  });
});
