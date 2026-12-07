import { browser, views } from '@tonic/core/browse';
import { getStateFromPath } from 'expo-router/build/fork/getStateFromPath';
import { resolveHref } from 'expo-router/build/link/href';
import { expect, test } from 'vitest';

import {
  groupFacts,
  groupHref,
  groupLines,
  matching,
  openedGroup,
  queueFrom,
  viewLines,
  type BrowseView,
  type GroupView,
  type Line,
} from '@/library/browse';

import type { ContentHash, SyncTrack, TrackId } from '@tonic/core/sync';

let nextId = 1;
const song = (tags: Partial<SyncTrack>): SyncTrack => ({
  id: nextId++ as TrackId,
  hash: 'a'.repeat(64) as ContentHash,
  size: 1,
  format: 'flac',
  title: 'Song',
  artist: null,
  albumArtist: null,
  album: null,
  trackNo: null,
  discNo: null,
  year: null,
  genre: null,
  durationMs: 185_000,
  ...tags,
});

const best = { albumArtist: 'Aoi', album: 'Best' };
const library = [
  song({ ...best, title: 'D2', artist: 'Aoi', discNo: 2, trackNo: 1 }),
  song({ ...best, title: 'B', artist: 'Aoi', trackNo: 2, year: 2020 }),
  song({ ...best, title: 'A', artist: 'Aoi feat. Ken', trackNo: 1 }),
  song({ title: 'Early', artist: 'Aoi', album: 'Album 1', trackNo: 1 }),
  song({ title: 'Single', artist: 'Aoi' }),
  song({ title: 'Nameless' }),
];
const find = browser(views, library);
const open = (view: GroupView, label: string) =>
  find(view, '').find((group) => group.label === label)!;
const texts = (lines: Line[]) =>
  lines.map((line) => {
    if (line.type === 'heading') return `# ${line.title}`;
    if (line.type === 'group') return [line.title, line.sub];
    return [line.no, line.title, line.sub, line.time];
  });
const searched = (view: BrowseView, query: string) =>
  texts(matching(viewLines(find, view), find, view, query));

test('each view says what its lines are', () => {
  expect(searched('artists', '')).toEqual([
    ['Aoi', '2 枚・5 曲'],
    ['不明なアーティスト', '1 曲'],
  ]);
  expect(searched('albums', '')).toEqual([
    ['Album 1', 'Aoi · 1 曲'],
    ['Best', 'Aoi · 3 曲'],
    ['不明なアルバム', '2 曲'],
  ]);
  expect(searched('songs', '').slice(0, 2)).toEqual([
    [undefined, 'A', 'Aoi feat. Ken · Best', '3:05'],
    [undefined, 'B', 'Aoi · Best', '3:05'],
  ]);
  expect(searched('songs', 'nameless')).toEqual([
    [undefined, 'Nameless', '', '3:05'],
  ]);
});

test('a search keeps the matching lines, and a group still counts all of its songs', () => {
  expect(searched('artists', 'ｋｅｎ')).toEqual([['Aoi', '2 枚・5 曲']]);
  expect(searched('albums', 'early')).toEqual([['Album 1', 'Aoi · 1 曲']]);
  expect(searched('songs', 'nothing')).toEqual([]);
});

test("an artist's songs are under album headings, and another artist is named", () => {
  const aoi = open('artists', 'Aoi');
  expect(groupFacts('artists', aoi)).toEqual(['2 枚・5 曲']);
  expect(texts(groupLines('artists', aoi))).toEqual([
    '# Album 1',
    [undefined, 'Early', '', '3:05'],
    '# Best',
    [undefined, 'A', 'Aoi feat. Ken', '3:05'],
    [undefined, 'B', '', '3:05'],
    [undefined, 'D2', '', '3:05'],
    '# 不明なアルバム',
    [undefined, 'Single', '', '3:05'],
  ]);
});

test('an album has track numbers, and disc headings only with more than one disc', () => {
  const album = open('albums', 'Best');
  expect(groupFacts('albums', album)).toEqual(['Aoi', '2020 · 3 曲 · 9:15']);
  expect(texts(groupLines('albums', album))).toEqual([
    '# ディスク 1',
    ['1', 'A', 'Aoi feat. Ken', '3:05'],
    ['2', 'B', '', '3:05'],
    '# ディスク 2',
    ['1', 'D2', '', '3:05'],
  ]);
  expect(texts(groupLines('albums', open('albums', 'Album 1')))).toEqual([
    ['1', 'Early', '', '3:05'],
  ]);
});

test('the songs without an album are one list, with no numbers', () => {
  const rest = open('albums', '不明なアルバム');
  expect(groupFacts('albums', rest)).toEqual(['2 曲 · 6:10']);
  expect(texts(groupLines('albums', rest))).toEqual([
    [undefined, 'Nameless', '', '3:05'],
    [undefined, 'Single', 'Aoi', '3:05'],
  ]);
});

test('a tap on a song plays the list it is in, in the order shown, from that song', () => {
  const tap = (lines: Line[], title: string) => {
    const line = lines.find((each) => each.title === title)!;
    const { queue, index } = queueFrom(lines, line.key);
    return [queue.map((track) => track.title).join(' '), queue[index]?.title];
  };
  const shown = matching(viewLines(find, 'songs'), find, 'songs', '');
  expect(tap(shown, 'Early')).toEqual([
    'A B D2 Early Nameless Single',
    'Early',
  ]);
  const searching = matching(viewLines(find, 'songs'), find, 'songs', 'best');
  expect(tap(searching, 'B')).toEqual(['A B D2', 'B']);

  const artist = groupLines('artists', open('artists', 'Aoi'));
  expect(tap(artist, 'A')).toEqual(['Early A B D2 Single', 'A']);
  const album = groupLines('albums', open('albums', 'Best'));
  expect(tap(album, 'D2')).toEqual(['A B D2', 'D2']);
});

/** The parameters a screen gets: expo-router's own way there, and the extra decoding in useLocalSearchParams. */
function arrive(href: ReturnType<typeof groupHref>) {
  let state = getStateFromPath(resolveHref(href), {
    screens: {
      '(tabs)': {
        path: '(tabs)',
        screens: {
          '(library)': {
            path: '(library)',
            screens: { index: '', group: 'group' },
          },
          settings: 'settings',
        },
      },
      player: 'player',
    },
  } as never);
  while (state?.routes[0]?.state) state = state.routes[0].state as typeof state;
  expect(state?.routes[0]?.name).toBe('group');
  const params = (state?.routes[0]?.params ?? {}) as Record<string, string>;
  return Object.fromEntries(
    Object.entries(params).map(([name, value]) => {
      try {
        return [name, decodeURIComponent(value)];
      } catch {
        return [name, value];
      }
    }),
  );
}

test('any tag text opens its own artist and album', () => {
  const names = [
    'AC/DC',
    '100%',
    '100%25',
    '%2F',
    'a+b c',
    'a&key=b?#',
    '../settings',
    '.',
    ' ',
    'ザ・ビートルズ',
    '🎵 𠮷野家',
    'broken \ud83c tag',
    '[view]',
    'undefined',
  ];
  const songs = [
    ...names.map((name) => song({ artist: name, album: name })),
    song({}),
  ];
  const all = browser(views, songs);
  for (const view of ['artists', 'albums'] as const) {
    const groups = all(view, '');
    expect(groups).toHaveLength(names.length + 1);
    for (const group of groups)
      expect(openedGroup(all, arrive(groupHref(view, group.key)))).toEqual({
        view,
        group,
      });
  }
});

test('parameters that name no group open none', () => {
  expect(openedGroup(find, arrive(groupHref('artists', 'Gone')))).toBe(null);
  expect(openedGroup(find, { view: 'artists' })).toBe(null);
  expect(openedGroup(find, { view: 'songs', key: '' })).toBe(null);
  expect(openedGroup(find, { view: 'albums', key: ['', ''] })).toBe(null);
});
