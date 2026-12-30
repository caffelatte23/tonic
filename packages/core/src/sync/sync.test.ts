import * as v from 'valibot';
import { describe, expect, test } from 'vitest';

import {
  matchingSongs,
  mergePlaylistEdit,
  phoneSongKey,
  pairingUrl,
  parseHello,
  parsePairingOffer,
  parsePairResponse,
  parsePhoneStorage,
  parseTrackList,
  syncProgress,
  toDownload,
  type ContentHash,
  type PairingOffer,
  type PcId,
  type SyncTrack,
  type TrackId,
} from './index.ts';

const now = 1_800_000_000_000;
const offer: PairingOffer = {
  v: 2,
  pcId: '0b7e2c4a-1f3d-4e5f-8a9b-0c1d2e3f4a5b' as PcId,
  host: '192.168.150.102',
  port: 41234,
  code: 'Zm9vYmFyYmF6_-qux',
  expiresAt: now + 300_000,
};
const url = pairingUrl(offer);

test('phone identity ignores file changes and matches across duration buckets', () => {
  const tags = {
    title: 'Song',
    artist: 'Singer',
    album: 'Album',
    albumArtist: null,
    trackNo: 1,
    discNo: null,
    durationMs: 19999,
  };
  const moved = { ...tags, title: ' song ', id: 'new', uri: 'new.m4a' };
  expect(phoneSongKey(moved)).toBe(phoneSongKey(tags));
  expect(
    matchingSongs(
      [tags],
      [
        { ...moved, durationMs: 21999, trackNo: null },
        { ...tags, durationMs: 22000 },
        { ...tags, trackNo: 2 },
      ],
    ),
  ).toEqual([tags, null, null]);
});

describe('parsePairingOffer', () => {
  test('reads back the URL the PC puts in the QR code', () => {
    expect(url).toMatch(/^tonic:\/\/pair\?/);
    expect(parsePairingOffer(url, now)).toEqual(offer);
  });

  test('accepts the parameters in any order, and a host name', () => {
    expect(
      parsePairingOffer(
        `tonic://pair?code=${offer.code}&exp=${offer.expiresAt}&port=80&host=my-pc.local&pc=${offer.pcId}&v=2`,
        now,
      ),
    ).toEqual({ ...offer, host: 'my-pc.local', port: 80 });
  });

  test.each([
    ['another scheme', url.replace('tonic:', 'https:')],
    ['another route', url.replace('//pair', '//play')],
    ['another version', url.replace('v=2', 'v=1')],
    ['no version', url.replace('v=2&', '')],
    ['a bad pc id', url.replace(offer.pcId, 'not-a-uuid')],
    ['no host', url.replace(`host=${offer.host}`, 'host=')],
    ['a host with a path', url.replace(offer.host, 'evil.com/x')],
    ['port 0', url.replace('port=41234', 'port=0')],
    ['port 65536', url.replace('port=41234', 'port=65536')],
    ['a port that is not a number', url.replace('port=41234', 'port=8e3')],
    ['no code', url.replace(`code=${offer.code}`, 'code=')],
    ['a code with spaces', url.replace(offer.code, 'a%20b')],
    ['no expiry', url.replace(/&exp=\d+/, '')],
    ['an empty string', ''],
    ['no query', 'tonic://pair?'],
  ])('rejects %s', (_, broken) => {
    expect(parsePairingOffer(broken, now)).toBeNull();
  });

  test('rejects an offer once it expires', () => {
    expect(parsePairingOffer(url, offer.expiresAt - 1)).toEqual(offer);
    expect(parsePairingOffer(url, offer.expiresAt)).toBeNull();
  });
});

describe('responses from the PC', () => {
  test('parsePairResponse takes a token, the pc id and its name', () => {
    const response = { token: 'abc_-1', pcId: offer.pcId, pcName: 'DESK' };
    expect(parsePairResponse(response)).toEqual(response);
    expect(parsePairResponse({ ...response, token: 'a b' })).toBeNull();
    expect(parsePairResponse({ ...response, pcName: '' })).toBeNull();
    expect(parsePairResponse(null)).toBeNull();
  });

  test('parseHello takes only protocol 1', () => {
    const hello = { protocol: 2, proofs: ['ab12'] };
    expect(parseHello(hello)).toEqual(hello);
    expect(parseHello({ ...hello, protocol: 1 })).toBeNull();
    expect(parseHello({ ...hello, proofs: 'ab12' })).toBeNull();
    expect(parseHello('nope')).toBeNull();
  });
});

describe('parsePhoneStorage', () => {
  test('reads the byte counts the phone sends', () => {
    const storage = {
      freeBytes: 44_258_000_000,
      totalBytes: 128_000_000_000,
      songBytes: 3_000_000_000,
    };
    expect(parsePhoneStorage(storage)).toEqual(storage);
  });

  test('a phone that says nothing about its songs has none', () => {
    expect(parsePhoneStorage({ freeBytes: 0, totalBytes: 0 })).toEqual({
      freeBytes: 0,
      totalBytes: 0,
      songBytes: 0,
    });
  });

  test.each([
    null,
    'x',
    {},
    { freeBytes: 1 },
    { freeBytes: -1, totalBytes: 10 },
    { freeBytes: 1.5, totalBytes: 10 },
    { freeBytes: '1', totalBytes: 10 },
    { freeBytes: 11, totalBytes: 10 },
    { freeBytes: 1, totalBytes: 2 ** 60 },
    { freeBytes: 1, totalBytes: 10, songBytes: -1 },
  ])('rejects %j', (value) => {
    expect(parsePhoneStorage(value)).toBeNull();
  });
});

const song = (id: number, version = 'a'): SyncTrack => ({
  id: id as TrackId,
  hash: version.repeat(64) as ContentHash,
  size: 8_200_000,
  format: 'flac',
  title: `Song ${id}`,
  artist: 'Aoi Hoshino',
  albumArtist: null,
  album: 'Album 1',
  trackNo: 1,
  discNo: null,
  year: 2020,
  genre: null,
  durationMs: 180_000,
});

describe('toDownload', () => {
  const holds = (...songs: SyncTrack[]) =>
    new Map(songs.map(({ id, hash }) => [id, hash]));

  test('the first sync takes every song', () => {
    expect(toDownload([song(1), song(2)], holds())).toEqual([song(1), song(2)]);
  });

  test('nothing when the phone holds every song', () => {
    expect(toDownload([song(1), song(2)], holds(song(1), song(2)))).toEqual([]);
  });

  test('only the song whose file changed', () => {
    expect(
      toDownload([song(1), song(2, 'b')], holds(song(1), song(2))),
    ).toEqual([song(2, 'b')]);
  });

  test('a song the phone holds and the list does not changes nothing', () => {
    expect(toDownload([song(1)], holds(song(1), song(2)))).toEqual([]);
    expect(toDownload([], holds(song(1), song(2)))).toEqual([]);
  });
});

describe('parseTrackList', () => {
  test('reads the songs the PC lists', () => {
    const list = { tracks: [song(1), song(2, 'b')] };
    expect(parseTrackList(list)).toEqual(list);
    expect(parseTrackList({ tracks: [] })).toEqual({ tracks: [] });
  });

  test('reads metadata for unselected songs separately from songs to copy', () => {
    const list = {
      tracks: [],
      metadataOnly: [song(1)],
    };
    expect(parseTrackList(list)).toEqual(list);
  });

  test('tells no word about the playlists from no playlists', () => {
    const playlists = [
      { id: 2, name: '朝', trackIds: [3, 1] },
      { id: 5, name: 'Empty', trackIds: [] },
    ];
    expect(parseTrackList({ tracks: [], playlists })).toEqual({
      tracks: [],
      playlists,
    });
    expect(parseTrackList({ tracks: [], playlists: [] })?.playlists).toEqual(
      [],
    );
    expect(parseTrackList({ tracks: [] })?.playlists).toBeUndefined();
  });

  test.each([
    ['not an object', null],
    [
      'a playlist without a name',
      { tracks: [], playlists: [{ id: 1, trackIds: [] }] },
    ],
    [
      'a playlist with a bad song id',
      { tracks: [], playlists: [{ id: 1, name: 'A', trackIds: ['x'] }] },
    ],
    ['no list', {}],
    [
      'invalid metadata-only song',
      { tracks: [], metadataOnly: [{ ...song(1), id: 0 }] },
    ],
    ['id 0', { tracks: [{ ...song(1), id: 0 }] }],
    ['a short hash', { tracks: [{ ...song(1), hash: 'abc' }] }],
    [
      'a hash with a path',
      { tracks: [{ ...song(1), hash: '../'.repeat(22) }] },
    ],
    ['a negative size', { tracks: [{ ...song(1), size: -1 }] }],
    ['an unknown format', { tracks: [{ ...song(1), format: 'exe' }] }],
    ['no title', { tracks: [{ ...song(1), title: null }] }],
    ['one bad song of two', { tracks: [song(1), { ...song(2), id: 'x' }] }],
  ])('rejects %s', (_, json) => {
    expect(parseTrackList(json)).toBeNull();
  });
});

describe('syncProgress', () => {
  const progress = {
    run: '0b7e2c4a-1f3d-4e5f-8a9b-0c1d2e3f4a5b',
    state: 'running',
    done: 12,
    total: 50,
    failed: 0,
    bytes: 84_100_000,
  };

  test('takes the counts of a run', () => {
    expect(v.is(syncProgress, progress)).toBe(true);
  });

  test.each([
    { run: 'x' },
    { state: 'paused' },
    { done: -1 },
    { total: 1.5 },
    { bytes: '1' },
    { failed: undefined },
  ])('rejects %j', (change) => {
    expect(v.is(syncProgress, { ...progress, ...change })).toBe(false);
  });
});

describe('merging a phone edit into a PC playlist', () => {
  /** Each letter is a song. */
  const songs = (letters: string) =>
    [...letters].map((letter) => letter.charCodeAt(0) as TrackId);
  const merge = (current: string, before: string, after: string) =>
    String.fromCharCode(
      ...mergePlaylistEdit(songs(current), {
        before: songs(before),
        after: songs(after),
      }),
    );

  test.each([
    ['only the phone changed', 'abc', 'abc', 'cxa', 'cxa'],
    ['only the PC changed', 'cya', 'abc', 'abc', 'cya'],
    ['both added at the end: the PC first', 'aby', 'ab', 'abx', 'abyx'],
    ['both added at the start', 'yab', 'ab', 'xab', 'yxab'],
    ['both added to an empty list', 'y', '', 'x', 'yx'],
    ['both added the same song', 'xab', 'ab', 'abx', 'xab'],
    ['both added the same song, the phone moved', 'xab', 'ab', 'bax', 'xba'],
    ['the PC removed what the phone moved', 'ac', 'abc', 'bca', 'ca'],
    ['the phone removed what the PC moved', 'cab', 'abc', 'ab', 'ab'],
    ['each removed another song', 'ac', 'abc', 'ab', 'a'],
    ['both removed the same song', 'ac', 'abc', 'ac', 'ac'],
    ['the phone emptied it, the PC added', 'aby', 'ab', '', 'y'],
    ['only the phone moved', 'abcy', 'abc', 'cab', 'caby'],
    ['the phone moved, both added at the end', 'abcy', 'abc', 'cabx', 'cabyx'],
    ['both moved: the PC wins', 'bacy', 'abc', 'cabx', 'bacyx'],
    ['a move of a song now gone is no conflict', 'cab', 'abc', 'ba', 'ba'],
  ])('%s', (_, current, before, after, merged) => {
    expect(merge(current, before, after)).toBe(merged);
  });

  test('every small case keeps each song by the rules, once, and merging again changes nothing', () => {
    const lists = (letters: string): string[] => [
      '',
      ...[...letters].flatMap((letter) =>
        lists(letters.replace(letter, '')).map((rest) => letter + rest),
      ),
    ];
    for (const before of ['', 'a', 'ab', 'abc'])
      for (const current of lists('abcx'))
        for (const after of lists('abcx')) {
          const merged = merge(current, before, after);
          const expected = [...'abcx'].filter((song) =>
            before.includes(song)
              ? current.includes(song) && after.includes(song)
              : current.includes(song) || after.includes(song),
          );
          const again = merge(merged, before, after);
          expect({
            current,
            before,
            after,
            songs: [...merged].toSorted(),
            again,
          }).toEqual({
            current,
            before,
            after,
            songs: expected,
            again: merged,
          });
        }
  });
});
