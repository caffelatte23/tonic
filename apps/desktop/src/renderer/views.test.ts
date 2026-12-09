import { browser, views as shared } from '@tonic/core/browse';
import { expect, test } from 'vitest';

import { views, type BrowseView } from './views.ts';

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
