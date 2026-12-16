import { describe, expect, test } from 'vitest';

import {
  emptySelection,
  followAlbums,
  keepSongsOf,
  parseSyncSelection,
  selectedPlaylists,
  selectedTracks,
  totalBytes,
  withPlaylist,
  type SelectablePlaylist,
  type SyncSelection,
} from './selection.ts';
import { dayMs } from './smart.ts';
import { albumKey } from './tags.ts';

import type { PlaylistId, TrackId } from './model.ts';

const now = Date.UTC(2026, 11, 6);

// Songs 1-3 are album A, 4-5 album B (same name, other artist), 6 has no album. Song n is n MB.
const song = (id: number, album: string | null, artist: string) => ({
  id: id as TrackId,
  title: `Song ${id}`,
  artist,
  albumArtist: null,
  album,
  genre: id % 2 === 0 ? 'Jazz' : 'Pop',
  playCount: id === 5 ? 3 : 0,
  lastPlayedAt: id === 5 ? now - dayMs : null,
  addedAt: now,
});
const tracks = [
  song(1, 'A', 'X'),
  song(2, 'A', 'X'),
  song(3, 'A', 'X'),
  song(4, 'A', 'Y'),
  song(5, 'A', 'Y'),
  song(6, null, 'X'),
];
const albumA = albumKey({ album: 'A', albumArtist: null, artist: 'X' })!;
const albumB = albumKey({ album: 'A', albumArtist: null, artist: 'Y' })!;

const manual = (id: number, ...trackIds: number[]): SelectablePlaylist => ({
  id: id as PlaylistId,
  name: `Playlist ${id}`,
  trackIds: trackIds as TrackId[],
  rule: null,
});
const playlists: SelectablePlaylist[] = [
  manual(1, 3, 6),
  {
    id: 2 as PlaylistId,
    name: 'Played',
    trackIds: [],
    rule: {
      match: 'all',
      rules: [{ field: 'playCount', op: 'atLeast', value: 1 }],
      sort: { by: 'title', desc: false },
      limit: null,
    },
  },
];

const pick = (playlistIds: number[], albums: string[]) =>
  [
    ...selectedTracks(
      { playlists: playlistIds as PlaylistId[], albums },
      { tracks, playlists },
      now,
    ),
  ].toSorted((a, b) => a - b);

describe('selectedTracks', () => {
  test('a manual playlist picks only its songs', () => {
    expect(pick([1], [])).toEqual([3, 6]);
  });

  test('a song in both an album and a playlist counts once', () => {
    expect(pick([1], [albumA])).toEqual([1, 2, 3, 6]);
  });

  test('albums with the same name under other artists stay apart', () => {
    expect(pick([], [albumB])).toEqual([4, 5]);
  });

  test('a smart playlist picks by its rule at `now`', () => {
    expect(pick([2], [])).toEqual([5]);
    expect(pick([2], [albumB])).toEqual([4, 5]);
  });

  test('a limited smart playlist still picks in playlist order', () => {
    const playlist = playlists[1]!;
    const rule = {
      ...playlist.rule!,
      rules: [],
      sort: { by: 'title' as const, desc: true },
      limit: 1,
    };
    const library = { tracks, playlists: [{ ...playlist, rule }] };
    const selection = { playlists: [playlist.id], albums: [] };
    expect([...selectedTracks(selection, library, now)]).toEqual(
      selectedPlaylists(selection, library, now)[0]!.trackIds,
    );
  });
  test('a missing playlist or an album no song has adds nothing', () => {
    expect(pick([99], ['gone\u0000album'])).toEqual([]);
    expect(pick([], [])).toEqual([]);
  });
});

describe('selectedPlaylists', () => {
  const chosen = (...ids: number[]): SyncSelection => ({
    playlists: ids as PlaylistId[],
    albums: [albumA],
  });

  test('the chosen ones that still exist, in the order of the library, a manual one as the user ordered it', () => {
    const library = {
      tracks,
      playlists: [manual(1, 6, 1, 3), manual(4), manual(5, 2)],
    };
    expect(selectedPlaylists(chosen(4, 99, 1), library, now)).toEqual([
      { id: 1, name: 'Playlist 1', trackIds: [6, 1, 3] },
      { id: 4, name: 'Playlist 4', trackIds: [] },
    ]);
    expect(selectedPlaylists(chosen(), library, now)).toEqual([]);
  });

  test('a smart one has what its rule picks at `now`, in the order of the rule', () => {
    const recent: SelectablePlaylist = {
      id: 3 as PlaylistId,
      name: 'Recent',
      trackIds: [],
      rule: {
        match: 'all',
        rules: [{ field: 'addedAt', op: 'within', days: 7 }],
        sort: { by: 'title', desc: true },
        limit: 2,
      },
    };
    const at = (time: number) =>
      selectedPlaylists(chosen(3), { tracks, playlists: [recent] }, time);
    expect(at(now)).toEqual([{ id: 3, name: 'Recent', trackIds: [6, 5] }]);
    expect(at(now + 8 * dayMs)).toEqual([
      { id: 3, name: 'Recent', trackIds: [] },
    ]);
  });
});

test('totalBytes adds each song once', () => {
  const ids = new Set(pick([1], [albumA]) as TrackId[]);
  expect(totalBytes(ids, (id) => id * 1_000_000)).toBe(12_000_000);
  expect(totalBytes(new Set(), () => 1)).toBe(0);
});

describe('parseSyncSelection', () => {
  test('reads back what it would be given', () => {
    const selection: SyncSelection = {
      playlists: [1, 2] as PlaylistId[],
      albums: [albumA],
    };
    expect(parseSyncSelection(selection)).toEqual(selection);
    expect(parseSyncSelection(emptySelection)).toEqual(emptySelection);
    const kept = { ...selection, tracks: [4] };
    expect(parseSyncSelection(kept)).toEqual(kept);
  });

  test.each([
    null,
    'x',
    [],
    {},
    { playlists: [] },
    { albums: [] },
    { playlists: [0], albums: [] },
    { playlists: [1.5], albums: [] },
    { playlists: ['1'], albums: [] },
    { playlists: [], albums: [1] },
    { playlists: {}, albums: [] },
    { playlists: [], albums: [], tracks: ['1'] },
  ])('rejects %j', (value) => {
    expect(parseSyncSelection(value)).toBeNull();
  });
});

describe('keepSongsOf', () => {
  const library = { tracks, playlists };
  const select = (ids: number[], albums: string[] = []): SyncSelection => ({
    playlists: ids as PlaylistId[],
    albums,
  });
  const remove = (id: number, from: SyncSelection) =>
    keepSongsOf(id as PlaylistId, from, library, now);

  test('every song stays chosen once the playlist is deleted, manual or smart', () => {
    const before = select([1, 2]);
    const after = remove(2, remove(1, before));
    expect(after.playlists).toEqual([]);
    expect(selectedTracks(after, { tracks, playlists: [] }, now)).toEqual(
      new Set([3, 5, 6]),
    );
  });

  test('a song that an album also chose still goes with the album', () => {
    expect(remove(1, select([1], [albumA]))).toEqual({
      ...select([], [albumA]),
      tracks: [6],
    });
  });

  test('a playlist that was not chosen chooses nothing', () => {
    expect(remove(1, select([2]))).toEqual(select([2]));
  });

  test('a kept song that left the library is not chosen', () => {
    const after = remove(1, select([1]));
    const left = { tracks: tracks.filter(({ id }) => id !== 3), playlists: [] };
    expect(selectedTracks(after, left, now)).toEqual(new Set([6]));
  });
});

test('a grouped album follows an album artist edit for both saved keys', () => {
  const track = { ...song(1, 'A', 'X'), derivedAlbumArtist: 'Group' };
  const grouped = albumKey(track)!;
  expect(grouped).toBe('Group\u0000A');
  for (const key of [albumA, grouped]) {
    const selection = { playlists: [], albums: [key] };
    expect(
      followAlbums(selection, [track], { albumArtist: 'New' }).albums,
    ).toContain('New\u0000A');
  }
});

describe('followAlbums', () => {
  const chosen: SyncSelection = { playlists: [], albums: [albumA] };
  const key = (album: string, artist: string) =>
    albumKey({ album, albumArtist: null, artist })!;

  test.each([
    ['a new album name', { album: ' New ' }, key('New', 'X')],
    [
      'a new artist, where no album artist is set',
      { artist: 'Z' },
      key('A', 'Z'),
    ],
  ])('%s is chosen too, and the old one stays', (_, edit, after) => {
    expect(followAlbums(chosen, tracks.slice(0, 2), edit)).toEqual({
      playlists: [],
      albums: [albumA, after],
    });
  });

  test.each([
    [null, 'Compilation'],
    ['Compilation', 'New Compilation'],
    ['Compilation', ''],
  ])(
    'keeps songs selected when album artist changes from %s to %j',
    (before, after) => {
      const original = tracks.slice(0, 2).map((track) => ({
        ...track,
        albumArtist: before,
      }));
      const selection = { playlists: [], albums: [albumKey(original[0]!)!] };
      const edit = { albumArtist: after };
      const edited = original.map((track) => ({
        ...track,
        albumArtist: after || null,
      }));

      expect([
        ...selectedTracks(
          followAlbums(selection, original, edit),
          { tracks: edited, playlists: [] },
          now,
        ),
      ]).toEqual([1, 2]);
    },
  );

  test.each([
    ['songs of an album that is not chosen', tracks.slice(3), { album: 'New' }],
    ['another tag', tracks.slice(0, 3), {}],
    ['the album name removed', tracks.slice(0, 3), { album: '' }],
    [
      'an artist under an album artist',
      [{ album: 'A', albumArtist: 'X', artist: 'Y' }],
      { artist: 'Z' },
    ],
  ])('nothing is added for %s', (_, edited, edit) => {
    expect(followAlbums(chosen, edited, edit)).toEqual(chosen);
  });
});

describe('withPlaylist', () => {
  const selection: SyncSelection = {
    playlists: [1, 2] as PlaylistId[],
    albums: ['a'],
    tracks: [7] as TrackId[],
  };

  test('turning one on adds only it', () => {
    expect(withPlaylist(selection, 3 as PlaylistId, true)).toEqual({
      ...selection,
      playlists: [1, 2, 3],
    });
  });

  test('turning one off takes out only it', () => {
    expect(withPlaylist(selection, 1 as PlaylistId, false)).toEqual({
      ...selection,
      playlists: [2],
    });
  });

  test('a repeat changes nothing', () => {
    expect(withPlaylist(selection, 2 as PlaylistId, true).playlists).toEqual([
      1, 2,
    ]);
    expect(withPlaylist(selection, 3 as PlaylistId, false)).toEqual(selection);
  });
});
