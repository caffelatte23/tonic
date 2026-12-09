import { selectedTracks } from '@tonic/core';
import { browser, views as shared } from '@tonic/core/browse';
import { expect, test } from 'vitest';

import {
  albumsOf,
  coverColumns,
  popularTracks,
  sortAlbums,
  views,
  type BrowseView,
} from './views.ts';

import type { TrackRow } from '../preload/bridge.ts';
import type { ContentHash, SyncTrack, TrackId } from '@tonic/core/sync';

let nextId = 1;
const track = (tags: Partial<TrackRow>): TrackRow => ({
  id: nextId++ as TrackId,
  title: `Song ${nextId}`,
  artist: null,
  albumArtist: null,
  album: null,
  trackNo: null,
  discNo: null,
  year: null,
  genre: null,
  durationMs: 1000,
  sampleRate: null,
  bitDepth: null,
  cover: null,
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
  track({ title: 'b10', artist: 'ハナレグミ', album: 'Blue', trackNo: 10 }),
  track({ title: 'b2', artist: 'ハナレグミ', album: 'Blue', trackNo: 2 }),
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
const browse = browser(views, library);

test('album order uses the newest song, album name or album artist', () => {
  const tracks = [
    track({ artist: 'Z', album: 'Beta', trackNo: 1, addedAt: 20 }),
    track({ artist: 'Z', album: 'Beta', trackNo: 2, addedAt: 40 }),
    track({ artist: 'B', album: 'Gamma', addedAt: 30 }),
    track({ artist: 'A', album: 'Alpha', addedAt: 10 }),
  ];
  const albums = albumsOf(browser(views, tracks)('albums', ''), new Set());
  expect(sortAlbums(albums, 'recent').map(({ label }) => label)).toEqual([
    'Beta',
    'Gamma',
    'Alpha',
  ]);
  expect(sortAlbums(albums, 'name').map(({ label }) => label)).toEqual([
    'Alpha',
    'Beta',
    'Gamma',
  ]);
  expect(sortAlbums(albums, 'artist').map(({ label }) => label)).toEqual([
    'Alpha',
    'Gamma',
    'Beta',
  ]);
});

test('cover grid fits columns and gaps within the available width', () => {
  expect(coverColumns(1148)).toEqual({ columns: 5, tileWidth: 210.4 });
  expect(coverColumns(647).columns).toBe(2);
  expect(coverColumns(648)).toEqual({ columns: 3, tileWidth: 200 });
  expect(coverColumns(150)).toEqual({ columns: 1, tileWidth: 150 });
});

test('a sync dot requires all the album tracks to be chosen', () => {
  const [album] = browse('albums', '').filter(
    ({ sub }) => sub === 'ハナレグミ',
  );
  expect(album?.tracks).toHaveLength(2);
  const chosen = (tracks: TrackId[], albums: string[]) =>
    selectedTracks(
      { tracks, albums, playlists: [] },
      { tracks: library, playlists: [] },
      0,
    );
  expect(
    albumsOf([album!], chosen([album!.tracks[0]!.id], []))[0]?.synced,
  ).toBe(false);
  expect(albumsOf([album!], chosen([], [album!.key]))[0]?.synced).toBe(true);
});

test('popular songs are the five most played and exclude unplayed songs', () => {
  const tracks = [0, 1, 5, 3, 4, 6, 2].map((playCount) => track({ playCount }));
  expect(popularTracks(tracks).map((song) => song.playCount)).toEqual([
    6, 5, 4, 3, 2,
  ]);
  expect(popularTracks(tracks.slice(0, 2))).toEqual(tracks.slice(1, 2));
});

test('every song lands in exactly one group of each view', () => {
  for (const view of Object.keys(views) as BrowseView[]) {
    const ids = browse(view, '').flatMap((g) => g.tracks.map((t) => t.id));
    expect(ids.toSorted()).toEqual(library.map((t) => t.id).toSorted());
  }
});

test('search keeps only the groups that still have a match', () => {
  const groups = browse('albums', 'cover');
  expect(groups.map((g) => [g.label, g.sub, g.tracks.length])).toEqual([
    ['Blue', 'Various Artists', 1],
  ]);
});

test('the phone groups, orders and finds the songs as the PC does', () => {
  const synced = library.map((t): SyncTrack => ({
    id: t.id,
    hash: 'a'.repeat(64) as ContentHash,
    size: t.size,
    format: t.format,
    title: t.title,
    artist: t.artist,
    albumArtist: t.albumArtist,
    album: t.album,
    trackNo: t.trackNo,
    discNo: t.discNo,
    year: 2020,
    genre: t.genre,
    durationMs: t.durationMs,
  }));
  const phone = browser(shared, synced);
  for (const view of ['artists', 'albums', 'songs'] as const)
    for (const query of ['', 'ＢＬＵＥ', 'ﾊﾅﾚ'])
      expect(
        phone(view, query).map((g) => ({
          ...g,
          tracks: g.tracks.map((t) => t.id),
        })),
      ).toEqual(
        browse(view, query).map((g) => ({
          ...g,
          tracks: g.tracks.map((t) => t.id),
        })),
      );
});
