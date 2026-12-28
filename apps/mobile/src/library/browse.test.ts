import { matchingSongs } from '@tonic/core/sync';
import { getStateFromPath } from 'expo-router/build/fork/getStateFromPath';
import { resolveHref } from 'expo-router/build/link/href';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import {
  albumSongs,
  artistAlbums,
  finder,
  groupFacts,
  groupHref,
  groupLines,
  isAlbum,
  mostPlayed,
  openedGroup,
  pcOnlyCount,
  queueFrom,
  searchLines,
  viewLines,
  type BrowseView,
  type GroupView,
  type Line,
} from '@/library/browse';
import { isSynced, type PhoneSong } from '@/library/phone-music';

import type { Draft, StoredSong } from '@/library/songs';
import type { ContentHash, PcId, PlaylistId, TrackId } from '@tonic/core/sync';

vi.mock('@tonic/core/sync', { spy: true });

let nextId = 1;
const song = (tags: Partial<StoredSong>): StoredSong => ({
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
  pcId: null,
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
const playlist = (id: number, name: string, ...trackIds: number[]) => ({
  id: id as PlaylistId,
  pcId: null,
  name,
  trackIds: trackIds as TrackId[],
});
// the songs are 1 to 6; 99 is not on the phone
const find = finder(library, [
  playlist(3, 'ドライブ', 5, 99, 2, 1),
  playlist(4, 'ＡＭ 7:00', 6),
  playlist(12, 'Empty'),
]);
const open = (view: GroupView, label: string) =>
  find(view, '').find((group) => group.label === label)!;
const texts = (lines: Line[]) =>
  lines.map((line) => {
    if (line.type === 'heading') return `# ${line.title}`;
    if (line.type === 'group') return [line.title, line.sub];
    return [line.no, line.title, line.sub, line.time];
  });

test('an album lists both PCs’ same-number songs and each row starts its own track', () => {
  const home = song({
    ...best,
    title: 'Home',
    trackNo: 1,
    pcId: 'home-pc' as PcId,
  });
  const away = { ...home, title: 'Away', trackNo: 2, pcId: 'away-pc' as PcId };
  const [album] = finder([home, away], [])('albums', '');
  const lines = groupLines('albums', album!);
  expect(lines.map(({ key }) => key)).toHaveLength(2);
  expect(lines[0]?.key).not.toBe(lines[1]?.key);
  expect(queueFrom(lines, lines[0]!.key)).toEqual({
    queue: [home, away],
    index: 0,
  });
  expect(queueFrom(lines, lines[1]!.key)).toEqual({
    queue: [home, away],
    index: 1,
  });
  const counted = mostPlayed(album!, [
    { id: 'one', trackId: home.id, pcId: home.pcId, kind: 'play', at: 1 },
  ]);
  expect(counted).toMatchObject([{ type: 'song', track: home }]);
});
function sectionLines(view: BrowseView, query: string) {
  const lines = searchLines(find, query);
  const start = lines.findIndex(
    (line) => line.type === 'heading' && line.key === view,
  );
  if (start === -1) return [];
  const end = lines.findIndex(
    (line, index) => index > start && line.type === 'heading',
  );
  return lines.slice(start + 1, end === -1 ? undefined : end);
}
const searched = (view: BrowseView, query: string) =>
  texts(query ? sectionLines(view, query) : viewLines(find, view));

test('each view says what its lines are', () => {
  expect(searched('artists', '')).toEqual([
    ['Aoi', '2 枚・5 曲'],
    ['不明なアーティスト', '1 曲'],
  ]);
  expect(searched('albums', '')).toEqual([
    ['Album 1', 'Aoi'],
    ['Best', 'Aoi'],
    ['不明なアルバム', ''],
  ]);
  expect(searched('songs', '').slice(0, 2)).toEqual([
    [undefined, 'A', 'Aoi feat. Ken · Best', '3:05'],
    [undefined, 'B', 'Aoi · Best', '3:05'],
  ]);
  expect(searched('playlists', '')).toEqual([
    ['ドライブ', '3 曲'],
    ['ＡＭ 7:00', '1 曲'],
    ['Empty', '0 曲'],
  ]);
  expect(searched('songs', 'nameless')).toEqual([
    [undefined, 'Nameless', '', '3:05'],
  ]);
});

test('an album shows the cover of one of its songs that has one', () => {
  const art = { id: 'c'.repeat(64), color: '#123456' } as StoredSong['cover'];
  const covered = finder(
    [
      song({ album: 'X', title: '1' }),
      song({ album: 'X', title: '2', cover: art }),
      song({ album: 'Y', title: '3' }),
    ],
    [],
  );
  const covers = viewLines(covered, 'albums').map((line) =>
    line.type === 'group' ? line.cover?.title : null,
  );
  expect(covers).toEqual(['2', '3']);
});

test('deleting an album takes its songs on the phone, and no other album’s', () => {
  const blue = (title: string, tags: Partial<StoredSong>) =>
    song({ album: 'Blue', title, ...tags });
  const songs = [
    blue('Joni 2', { albumArtist: 'Joni', artist: 'Joni', trackNo: 2 }),
    blue('Joni 1', { albumArtist: 'Joni', artist: 'Guest', trackNo: 1 }),
    blue('Other', { albumArtist: 'Other', artist: 'Joni' }),
    blue('Nobody', {}),
    song({ title: 'Loose', artist: 'Joni' }),
  ];
  const held = finder(songs, [playlist(1, 'Blue', songs[0]!.id)]);
  const titlesOf = (line: Line) =>
    albumSongs(held, line.key).map(({ title }) => title);

  // the same album, from every place that shows it
  const joni = held('artists', '').find(({ label }) => label === 'Joni')!;
  const shown = [
    ...viewLines(held, 'albums'),
    ...artistAlbums(joni),
    ...searchLines(held, 'joni 1'),
  ];
  expect(
    shown.filter((line) => isAlbum(line) && line.sub === 'Joni').map(titlesOf),
  ).toEqual([
    ['Joni 1', 'Joni 2'],
    ['Joni 1', 'Joni 2'],
  ]);
  expect(artistAlbums(joni).filter(isAlbum).map(titlesOf)).toEqual([
    ['Joni 1', 'Joni 2'],
  ]);

  // only what is called an album is one
  expect(
    viewLines(held, 'albums')
      .filter((line) => !isAlbum(line))
      .map(({ title }) => title),
  ).toEqual(['不明なアルバム']);
  for (const view of ['artists', 'songs', 'playlists'] as const)
    expect(viewLines(held, view).filter(isAlbum)).toEqual([]);

  // it went in the meantime
  expect(albumSongs(finder([], []), 'Joni\u0000Blue')).toEqual([]);
});

test('a search keeps the matching lines, and a group still counts all of its songs', () => {
  expect(searched('artists', 'ｋｅｎ')).toEqual([['Aoi', '2 枚・5 曲']]);
  expect(searched('albums', 'early')).toEqual([['Album 1', 'Aoi']]);
  expect(searched('songs', 'nothing')).toEqual([]);
});

test('a search finds a playlist by its name or by a song in it', () => {
  expect(searched('playlists', 'ﾄﾞﾗｲﾌﾞ')).toEqual([['ドライブ', '3 曲']]);
  expect(searched('playlists', ' am ')).toEqual([['ＡＭ 7:00', '1 曲']]);
  expect(searched('playlists', 'single')).toEqual([['ドライブ', '3 曲']]);
  expect(searched('playlists', 'em')).toEqual([['Empty', '0 曲']]);
  // "Early" is on the phone, in no playlist
  expect(searched('playlists', 'early')).toEqual([]);
});

test('a playlist has its songs in its own order, without numbers, headings or a song not on the phone', () => {
  const drive = open('playlists', 'ドライブ');
  expect(groupFacts('playlists', drive)).toEqual(['3 曲 · 9:15']);
  expect(texts(groupLines('playlists', drive))).toEqual([
    [undefined, 'Single', 'Aoi', '3:05'],
    [undefined, 'B', 'Aoi · Best', '3:05'],
    [undefined, 'D2', 'Aoi · Best', '3:05'],
  ]);
  const empty = open('playlists', 'Empty');
  expect(groupFacts('playlists', empty)).toEqual(['0 曲 · 0:00']);
  expect(groupLines('playlists', empty)).toEqual([]);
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
  expect(groupFacts('albums', album)).toEqual(['Aoi · 2020']);
  expect(texts(groupLines('albums', album))).toEqual([
    '# ディスク 1',
    ['01', 'A', 'Aoi feat. Ken', '3:05'],
    ['02', 'B', '', '3:05'],
    '# ディスク 2',
    ['01', 'D2', '', '3:05'],
  ]);
  expect(texts(groupLines('albums', open('albums', 'Album 1')))).toEqual([
    ['01', 'Early', '', '3:05'],
  ]);
});

test("an album counts the PC's songs that are not on the phone", () => {
  const album = (...counts: (number | null | undefined)[]) =>
    pcOnlyCount({
      key: 'X',
      label: 'X',
      tracks: counts.map((albumTrackCount) =>
        song({ album: 'X', albumTrackCount }),
      ),
    });
  expect(album(9, 9, 9, 9, 9, 9, 9)).toBe(2);
  expect(album(3, 3, 3)).toBe(0);
  // songs saved before the count was kept say nothing; the PC may have changed between syncs
  expect(album(null, undefined)).toBe(0);
  expect(album(null, 4, 5)).toBe(2);
  // the phone keeps a song the PC no longer counts
  expect(album(1, 1)).toBe(0);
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
  const shown = viewLines(find, 'songs');
  expect(tap(shown, 'Early')).toEqual([
    'A B D2 Early Nameless Single',
    'Early',
  ]);
  const searching = searchLines(find, 'best');
  expect(tap(searching, 'B')).toEqual(['A B D2', 'B']);

  const artist = groupLines('artists', open('artists', 'Aoi'));
  expect(tap(artist, 'A')).toEqual(['Early A B D2 Single', 'A']);
  const album = groupLines('albums', open('albums', 'Best'));
  expect(tap(album, 'D2')).toEqual(['A B D2', 'D2']);
  const drive = groupLines('playlists', open('playlists', 'ドライブ'));
  expect(tap(drive, 'B')).toEqual(['Single B D2', 'B']);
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
            screens: { library: 'library', group: 'group' },
          },
          '(home)': {
            path: '(home)',
            screens: { index: '', settings: 'settings' },
          },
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
  const all = finder(songs, []);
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

test('a playlist opens whole, also from a search, and not once a sync took it', () => {
  const [line] = sectionLines('playlists', 'single');
  const params = arrive(groupHref('playlists', line!.key));
  expect(openedGroup(find, params)).toEqual({
    view: 'playlists',
    group: open('playlists', 'ドライブ'),
  });
  const empty = open('playlists', 'Empty');
  expect(
    openedGroup(find, arrive(groupHref('playlists', empty.key)))?.group,
  ).toEqual(empty);
  const after = finder(library, [playlist(4, 'ドライブ', 5)]);
  expect(openedGroup(after, params)).toBe(null);
});

test('parameters that name no group open none', () => {
  expect(openedGroup(find, arrive(groupHref('artists', 'Gone')))).toBe(null);
  expect(openedGroup(find, { view: 'artists' })).toBe(null);
  expect(openedGroup(find, { view: 'songs', key: '' })).toBe(null);
  expect(openedGroup(find, { view: 'albums', key: ['', ''] })).toBe(null);
});

test("an artist's albums are tiles with their titles only, songs without an album as one more", () => {
  expect(texts(artistAlbums(open('artists', 'Aoi')))).toEqual([
    ['Album 1', ''],
    ['Best', ''],
    ['不明なアルバム', ''],
  ]);
});

test("an artist's most played songs add the PC's count to this phone's plays, and skips or no plays leave a song out", () => {
  const mika = { artist: 'Mika' };
  const [mikaGroup] = finder(
    [
      song({ ...mika, album: 'Low', title: 'Echo', playCount: 3 }),
      song({ ...mika, album: 'Low', title: 'Slow', playCount: 1 }),
      song({ ...mika, album: 'Blue', title: 'Hour' }),
      song({ ...mika, title: 'Never', playCount: 0 }),
    ],
    [],
  )('artists', '');
  const [echo, slow, hour] = ['Echo', 'Slow', 'Hour'].map((title) =>
    mikaGroup!.tracks.filter(isSynced).find((track) => track.title === title),
  );
  const play = (track: StoredSong, kind: 'play' | 'skip', at: number) => ({
    id: String(at),
    trackId: track.id,
    kind,
    at,
    pcId: null,
  });
  const plays = [
    play(slow!, 'play', 1),
    play(slow!, 'play', 2),
    play(slow!, 'play', 3),
    play(hour!, 'skip', 4),
    play(echo!, 'skip', 5),
  ];
  expect(texts(mostPlayed(mikaGroup!, plays))).toEqual([
    [undefined, 'Slow', 'Low', '3:05'],
    [undefined, 'Echo', 'Low', '3:05'],
  ]);
  expect(texts(mostPlayed(mikaGroup!, plays, 1))).toEqual([
    [undefined, 'Slow', 'Low', '3:05'],
  ]);
  // the PC's counts alone
  expect(texts(mostPlayed(mikaGroup!, [])).map(([, title]) => title)).toEqual([
    'Echo',
    'Slow',
  ]);
});

describe('the songs of a draft', () => {
  const tagged = (title: string, more: Partial<StoredSong> = {}) =>
    song({ title, artist: 'Mio', album: 'Tide', trackNo: 1, ...more });
  const one = tagged('One');
  const two = tagged('Two');
  const three = tagged('Three');
  const pcSong = tagged('One', { pcId: 'away-pc' as PcId, durationMs: 9000 });
  /** What a draft stores of a song that had no id: its tags. */
  const tags = (
    from: StoredSong | PhoneSong,
    durationMs = from.durationMs,
  ) => ({
    title: from.title,
    artist: from.artist,
    albumArtist: from.albumArtist,
    album: from.album,
    trackNo: from.trackNo,
    discNo: from.discNo,
    durationMs,
  });
  const phone: PhoneSong = {
    ...tags(tagged('Phone')),
    year: null,
    genre: null,
    id: 'p1',
    volume: 'external',
    coverKey: 'p1',
    uri: 'content://p1',
    relativePath: null,
    format: 'flac',
    size: 1,
  };
  const draft = (id: string, ...songs: Draft['songs']): Draft => ({
    id,
    name: id,
    songs,
    sentTo: null,
    playlistId: null,
    dropped: null,
  });
  const tracks = (...drafts: Draft[]) =>
    finder(
      [one, two, three, pcSong, phone],
      [],
      drafts,
    )('playlists', '').map((group) => group.tracks);

  beforeEach(() => {
    vi.mocked(matchingSongs).mockClear();
  });

  test('are found by id, exact tags or a near length, in the order of each draft', () => {
    const near = tags(two, two.durationMs + 2000);
    expect(
      tracks(
        draft(
          'mixed',
          near,
          { id: pcSong.id, pcId: pcSong.pcId },
          tags(tagged('Gone')),
          tags(phone),
          { id: 9999 as TrackId, pcId: null },
          tags(one),
          near,
          tags(two),
        ),
        draft('empty'),
        // only synced songs match a near length, up to two seconds
        draft(
          'other',
          tags(three, three.durationMs - 1000),
          tags(phone, phone.durationMs + 1000),
          tags(three, three.durationMs + 2001),
          tags(two, two.durationMs + 1),
        ),
      ),
    ).toEqual([[two, pcSong, phone, one, two, two], [], [three, two]]);
  });

  test('are matched by length at most once for all drafts', () => {
    tracks(
      draft('a', tags(one, one.durationMs + 1), tags(two, 1)),
      draft('b', tags(three, three.durationMs + 1)),
    );
    expect(matchingSongs).toHaveBeenCalledTimes(1);
  });

  test('are not matched by length when ids and exact tags find them all', () => {
    tracks(draft('a', tags(one), { id: two.id, pcId: null }, tags(phone)));
    expect(matchingSongs).not.toHaveBeenCalled();
  });
});
