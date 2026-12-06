import { expect, test } from 'vitest';

import { browser, views, type BrowseView } from './browse.ts';

import type { TrackRow } from '../preload/bridge.ts';
import type { TrackId } from '@tonic/core';

let nextId = 1;
const track = (tags: Partial<TrackRow>): TrackRow => ({
  id: nextId++ as TrackId,
  title: `Song ${nextId}`,
  artist: null,
  albumArtist: null,
  album: null,
  trackNo: null,
  discNo: null,
  genre: null,
  durationMs: 1000,
  format: 'flac',
  root: 'D:\\Music',
  folder: '',
  playCount: 0,
  lastPlayedAt: null,
  addedAt: 0,
  size: 0,
  ...tags,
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
    genre: 'Jazz',
    folder: 'VA',
  }),
  track({ title: 'Loose', genre: 'Jazz' }),
];
const browse = browser(library);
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
  expect(browse('genres', '').map((g) => g.label)).toEqual([
    'Jazz',
    'ジャンルなし',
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
  const groups = browse('folders', 'cover');
  expect(groups.map((g) => [g.label, g.sub, g.tracks.length])).toEqual([
    ['VA', 'Music', 1],
  ]);
});

test('a folder shows its own name, and where it sits under its music folder', () => {
  const folders = browser([
    track({ root: 'E:\\', folder: '' }),
    track({ root: 'E:\\', folder: 'Live/2024' }),
    track({ root: 'D:\\Music', folder: 'Live/2024' }),
    track({ root: '/home/me/Music', folder: '' }),
  ])('folders', '');
  expect(folders.map((g) => [g.label, g.sub])).toEqual([
    ['2024', 'Music\\Live'],
    ['2024', 'E:\\Live'],
    ['E:', 'E:\\'],
    ['Music', '/home/me/Music'],
  ]);
});
