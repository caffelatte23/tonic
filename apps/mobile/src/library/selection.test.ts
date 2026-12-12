import { expect, test } from 'vitest';

import { finder, groupLines, searchLines, viewLines } from '@/library/browse';
import { stillListed, toggled, type Selection } from '@/library/selection';

import type { StoredSong } from '@/library/songs';
import type { ContentHash, PcId, PlaylistId, TrackId } from '@tonic/core/sync';

const pcId = '0b7e2c4a-1f3d-4e5f-8a9b-0c1d2e3f4a5b' as PcId;
const otherPcId = 'a0af0e61-6231-4db1-ba90-bd74335f0b14' as PcId;
const song = (id: number, title: string, from: PcId | null = pcId) => ({
  id: id as TrackId,
  hash: 'a'.repeat(64) as ContentHash,
  size: 1,
  format: 'flac' as const,
  title,
  artist: 'Aoi',
  albumArtist: null,
  album: 'Album',
  trackNo: id,
  discNo: null,
  year: null,
  genre: null,
  durationMs: 185_000,
  pcId: from,
});
const listOf = (...songs: StoredSong[]) =>
  viewLines(finder(songs, []), 'songs');
const select = (...songs: StoredSong[]) =>
  songs.reduce(toggled, new Map() as Selection);
const idsOf = (selection: Selection) =>
  [...selection.values()].map(({ id }) => id);

const [red, green, blue] = [song(1, 'Red'), song(2, 'Green'), song(3, 'Blue')];

test('a tap chooses a song and another tap lets it go, down to none', () => {
  const two = select(red, blue);
  expect(idsOf(two)).toEqual([1, 3]);
  expect(idsOf(toggled(two, red))).toEqual([3]);
  expect(idsOf(select(red, blue, blue, red))).toEqual([]);
  // the list drawn before the tap keeps what it showed
  expect(idsOf(two)).toEqual([1, 3]);
});

test('a song that leaves the list is no longer chosen, also when it comes back', () => {
  const chosen = select(red, blue);
  expect(idsOf(stillListed(chosen, listOf(red, green, blue)))).toEqual([3, 1]);
  const left = stillListed(chosen, listOf(green, blue));
  expect(idsOf(left)).toEqual([3]);
  expect(idsOf(stillListed(left, listOf(red, green, blue)))).toEqual([3]);
  expect(idsOf(stillListed(left, []))).toEqual([]);
});

test('a search keeps the chosen songs it still finds', () => {
  const find = finder([red, green, blue], []);
  expect(
    idsOf(stillListed(select(red, green), searchLines(find, 'green'))),
  ).toEqual([2]);
});

test('another PC’s song that takes the id of a chosen one is not chosen', () => {
  const chosen = select(red, blue);
  const synced = listOf(song(1, 'Stranger', otherPcId), blue);
  expect(idsOf(stillListed(chosen, synced))).toEqual([3]);
  const unowned = select(song(1, 'Old', null));
  expect(idsOf(stillListed(unowned, listOf(song(1, 'Old', null))))).toEqual([
    1,
  ]);
  expect(idsOf(stillListed(unowned, synced))).toEqual([]);
});

test('both PCs’ same-number songs can be selected and deselected independently', () => {
  const other = song(red.id, 'Other PC', otherPcId);
  const both = select(red, other);
  expect([...both.values()]).toEqual([
    { id: red.id, pcId },
    { id: red.id, pcId: otherPcId },
  ]);
  expect([...toggled(both, red).values()]).toEqual([
    { id: red.id, pcId: otherPcId },
  ]);
});

test('a song that a playlist has twice is chosen once', () => {
  const find = finder(
    [red, blue],
    [
      {
        id: 1 as PlaylistId,
        pcId,
        name: 'Twice',
        trackIds: [red.id, blue.id, red.id],
      },
    ],
  );
  const lines = groupLines('playlists', find('playlists', '')[0]!);
  expect(lines).toHaveLength(3);
  expect(idsOf(stillListed(select(red), lines))).toEqual([1]);
});
