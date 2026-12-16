import { expect, test, vi } from 'vitest';

import {
  browser,
  compareText,
  searchLibrary,
  views,
  type BrowseTrack,
} from './browse.ts';
import { collator } from './smart.ts';
import { groupAlbums } from './tags.ts';

type Song = BrowseTrack & { id: number };
type BrowseView = keyof typeof views;

let nextId = 1;
const track = (tags: Partial<Song>): Song => ({
  id: nextId++,
  title: `Song ${nextId}`,
  artist: null,
  albumArtist: null,
  album: null,
  trackNo: null,
  discNo: null,
  ...tags,
});

test('disc folders order a compilation without changing the file tags or grouping other roots', () => {
  const songs = (
    [
      ['A', 'CD2', 'Last'],
      ['A', 'Disc 1', 'First'],
      ['B', 'CD2', 'Other'],
    ] as const
  ).map(([root, folder, artist]) => ({
    ...track({ album: 'Festival', artist, trackNo: 1 }),
    root,
    folder,
  }));
  const grouped = groupAlbums(songs, (t) => t);
  const albums = browser(views, grouped)('albums', '');
  expect(albums).toHaveLength(2);
  expect(
    albums
      .find((a) => a.sub === '複数のアーティスト')
      ?.tracks.map((t) => t.artist),
  ).toEqual(['First', 'Last']);
  expect(
    grouped.every((t) => t.albumArtist === null && t.discNo === null),
  ).toBe(true);
});

const library = [
  track({ title: 'abc', artist: 'ハナレグミ', album: 'Blue', trackNo: 2 }),
  track({ title: 'Intro', artist: 'ハナレグミ', album: 'Blue', trackNo: 1 }),
  track({
    title: 'Last',
    artist: 'ハナレグミ',
    album: 'Blue',
    trackNo: 1,
    discNo: 2,
  }),
  track({ title: 'Mid', artist: 'ハナレグミ', album: 'Blue', trackNo: 10 }),
  track({ title: 'Nine', artist: 'ハナレグミ', album: 'Blue', trackNo: 9 }),
  // same album name, other album artist: another album
  track({
    title: 'Cover',
    artist: 'Guest',
    albumArtist: 'Various Artists',
    album: 'Blue',
  }),
  track({ title: 'Loose' }),
];
const browse = browser(views, library);
const titles = (view: BrowseView, query = '') =>
  browse(view, query).flatMap((g) => g.tracks.map((t) => t.title));

test('search is a partial match that ignores case and full or half width', () => {
  expect(titles('songs', 'ＡＢＣ')).toEqual(['abc']);
  expect(titles('songs', 'ﾊﾅﾚ')).toHaveLength(5);
  expect(titles('songs', 'ver')).toEqual(['Cover']);
  expect(titles('songs', 'INTRO')).toEqual(['Intro']);
  // album artist and album are searched too
  expect(titles('songs', 'various')).toEqual(['Cover']);
  expect(titles('songs', 'blu')).toHaveLength(6);
  expect(titles('songs', '  ')).toHaveLength(library.length);
  expect(titles('songs', 'nothing')).toEqual([]);
});

test('library search groups a song match and keeps the full album, artist and playlist', () => {
  const playlist = {
    key: '1',
    label: 'Drive',
    tracks: [library[0]!, library[6]!],
  };
  const empty = { key: '2', label: 'Morning', tracks: [] };
  const find: Parameters<typeof searchLibrary<Song>>[0] = (view, query) =>
    view === 'playlists' ? [playlist, empty] : browse(view, query);

  const result = searchLibrary(find, ' ＡＢＣ ');
  expect(
    result.songs.flatMap(({ tracks }) => tracks.map(({ title }) => title)),
  ).toEqual(['abc']);
  expect(
    result.albums.map(({ label, sub, tracks }) => [label, sub, tracks.length]),
  ).toEqual([['Blue', 'ハナレグミ', 5]]);
  expect(
    result.artists.map(({ label, tracks }) => [label, tracks.length]),
  ).toEqual([['ハナレグミ', 5]]);
  expect(result.playlists).toEqual([playlist]);
  expect(searchLibrary(find, 'morning')).toEqual({
    songs: [],
    albums: [],
    artists: [],
    playlists: [empty],
  });
  for (const query of ['  ', 'not found']) {
    expect(searchLibrary(find, query)).toEqual({
      songs: [],
      albums: [],
      artists: [],
      playlists: [],
    });
  }
});

test('every song lands in exactly one group of each grouped view', () => {
  for (const view of Object.keys(views) as BrowseView[]) {
    const ids = browse(view, '').flatMap((g) => g.tracks.map((t) => t.id));
    expect(ids.toSorted()).toEqual(library.map((t) => t.id).toSorted());
  }
});

test('unknown values share one group, listed last', () => {
  expect(browse('artists', '').map((g) => g.label)).toEqual([
    'Various Artists',
    'ハナレグミ',
    '不明なアーティスト',
  ]);
});

test('an album is one album artist and lists disc, then track number', () => {
  const albums = browse('albums', '');
  expect(albums.map((g) => [g.label, g.sub])).toEqual([
    ['Blue', 'Various Artists'],
    ['Blue', 'ハナレグミ'],
    ['不明なアルバム', undefined],
  ]);
  expect(albums[1]!.tracks.map((t) => t.title)).toEqual([
    'Intro',
    'abc',
    'Nine',
    'Mid',
    'Last',
  ]);
});

test('search keeps only the groups that still have a match', () => {
  const groups = browse('artists', 'cover');
  expect(groups.map((g) => [g.label, g.tracks.length])).toEqual([
    ['Various Artists', 1],
  ]);
});

test('text sorts Latin, kana, kanji, other scripts, whatever order the device gives them', () => {
  const inOrder = [
    '・点',
    '「序」',
    '2 Hearts',
    '10 Years',
    'ＡＢＣ',
    'artist',
    'Éclair',
    'Zoo',
    'さくら',
    'ハナレ',
    'ﾋｶﾘ',
    '雨',
    '東京',
    'Мир',
    '사랑',
  ];
  expect([...inOrder].reverse().sort(compareText)).toEqual(inOrder);
  // the PC's own collator already gives this order, so the rank changes nothing there
  expect([...inOrder].reverse().sort(collator.compare)).toEqual(inOrder);

  // Android's: Latin after everything else
  const latinLast = vi
    .spyOn(Intl.Collator.prototype, 'compare', 'get')
    .mockReturnValue((a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0));
  expect(['東京', 'Zoo', 'さくら'].sort(compareText)).toEqual([
    'Zoo',
    'さくら',
    '東京',
  ]);
  latinLast.mockRestore();
});
