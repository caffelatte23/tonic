import { expect, test } from 'vitest';

import {
  dayMs,
  evaluate,
  parseSmartQuery,
  type SmartQuery,
  type SmartRule,
  type SmartTrack,
} from './smart.ts';

import type { TrackId } from './model.ts';

const now = Date.UTC(2026, 11, 3);

const song = (
  id: number,
  fields: Partial<Omit<SmartTrack, 'id'>> = {},
): SmartTrack => ({
  id: id as TrackId,
  title: `Song ${id}`,
  artist: null,
  genre: null,
  playCount: 0,
  lastPlayedAt: null,
  addedAt: now,
  ...fields,
});

const query = (fields: Partial<SmartQuery> = {}): SmartQuery => ({
  match: 'all',
  rules: [],
  sort: { by: 'title', desc: false },
  limit: null,
  ...fields,
});

const pick = (tracks: SmartTrack[], ...rules: SmartRule[]) =>
  evaluate(tracks, query({ rules }), now);

test('play count: at least, at most, exactly', () => {
  const songs = [0, 1, 2, 3].map((n) => song(n + 1, { playCount: n }));
  expect(pick(songs, { field: 'playCount', op: 'atLeast', value: 2 })).toEqual([
    3, 4,
  ]);
  expect(pick(songs, { field: 'playCount', op: 'atMost', value: 1 })).toEqual([
    1, 2,
  ]);
  expect(pick(songs, { field: 'playCount', op: 'is', value: 0 })).toEqual([1]);
});

test.each(['lastPlayedAt', 'addedAt'] as const)(
  '%s within 30 days: exactly 30 days ago is inside, one ms more is not',
  (field) => {
    const songs = [
      song(1, { [field]: now - 30 * dayMs }),
      song(2, { [field]: now - 30 * dayMs - 1 }),
      song(3, { [field]: now }),
    ];
    expect(pick(songs, { field, op: 'within', days: 30 })).toEqual([1, 3]);
    expect(pick(songs, { field, op: 'notWithin', days: 30 })).toEqual([2]);
  },
);

test('a song never played is never "played within" and always "not played within"', () => {
  const songs = [song(1), song(2, { lastPlayedAt: now - dayMs })];
  expect(pick(songs, { field: 'lastPlayedAt', op: 'within', days: 7 })).toEqual(
    [2],
  );
  expect(
    pick(songs, { field: 'lastPlayedAt', op: 'notWithin', days: 7 }),
  ).toEqual([1]);
});

test('genre is the exact tag; a song with no genre is never "is" and always "is not"', () => {
  const songs = [
    song(1, { genre: 'Jazz' }),
    song(2, { genre: 'jazz' }),
    song(3),
  ];
  expect(pick(songs, { field: 'genre', op: 'is', value: 'Jazz' })).toEqual([1]);
  expect(pick(songs, { field: 'genre', op: 'isNot', value: 'Jazz' })).toEqual([
    2, 3,
  ]);
});

test('all needs every rule, any needs one; no rules picks every song', () => {
  const songs = [
    song(1, { genre: 'Jazz', playCount: 5 }),
    song(2, { genre: 'Jazz' }),
    song(3, { playCount: 5 }),
    song(4),
  ];
  const rules: SmartRule[] = [
    { field: 'genre', op: 'is', value: 'Jazz' },
    { field: 'playCount', op: 'atLeast', value: 5 },
  ];
  expect(evaluate(songs, query({ rules }), now)).toEqual([1]);
  expect(evaluate(songs, query({ match: 'any', rules }), now)).toEqual([
    1, 2, 3,
  ]);
  expect(evaluate(songs, query(), now)).toEqual([1, 2, 3, 4]);
  expect(evaluate(songs, query({ match: 'any' }), now)).toEqual([1, 2, 3, 4]);
});

test('each sort key, both ways; null last either way; ties by title then id', () => {
  const songs = [
    song(1, {
      title: 'b',
      artist: 'Y',
      playCount: 2,
      lastPlayedAt: 10,
      addedAt: 3,
    }),
    song(2, { title: 'a', artist: null, playCount: 1, addedAt: 1 }),
    song(3, {
      title: 'c',
      artist: 'X',
      playCount: 2,
      lastPlayedAt: 20,
      addedAt: 2,
    }),
    song(4, { title: 'a', artist: 'X', playCount: 1, addedAt: 1 }),
  ];
  const sorted = (by: SmartQuery['sort']['by'], desc: boolean) =>
    evaluate(songs, query({ sort: { by, desc } }), now);
  expect(sorted('title', false)).toEqual([2, 4, 1, 3]);
  expect(sorted('title', true)).toEqual([3, 1, 2, 4]);
  expect(sorted('artist', false)).toEqual([4, 3, 1, 2]);
  expect(sorted('artist', true)).toEqual([1, 4, 3, 2]);
  expect(sorted('playCount', false)).toEqual([2, 4, 1, 3]);
  expect(sorted('playCount', true)).toEqual([1, 3, 2, 4]);
  expect(sorted('lastPlayedAt', false)).toEqual([1, 3, 2, 4]);
  expect(sorted('lastPlayedAt', true)).toEqual([3, 1, 2, 4]);
  expect(sorted('addedAt', false)).toEqual([2, 4, 3, 1]);
  expect(sorted('addedAt', true)).toEqual([1, 3, 2, 4]);
});

test('titles sort in Japanese order with numbers by value', () => {
  const songs = [
    song(1, { title: 'Song 10' }),
    song(2, { title: 'Song 2' }),
    song(3, { title: 'あ' }),
  ];
  expect(evaluate(songs, query(), now)).toEqual([2, 1, 3]);
});

test('the limit cuts after the sort', () => {
  const songs = [1, 2, 3, 4].map((n) => song(n, { playCount: n }));
  expect(
    evaluate(
      songs,
      query({ sort: { by: 'playCount', desc: true }, limit: 2 }),
      now,
    ),
  ).toEqual([4, 3]);
  expect(evaluate(songs, query({ limit: 10 }), now)).toEqual([1, 2, 3, 4]);
});

test('a query read back from JSON is the same query, with unknown keys dropped', () => {
  const q = query({
    match: 'any',
    rules: [
      { field: 'playCount', op: 'atLeast', value: 0 },
      { field: 'addedAt', op: 'notWithin', days: 1 },
      { field: 'genre', op: 'isNot', value: 'Jazz' },
    ],
    sort: { by: 'addedAt', desc: true },
    limit: 25,
  });
  // as the DB column stores it
  const stored = JSON.stringify(q);
  expect(parseSmartQuery(JSON.parse(stored))).toEqual(q);
  expect(parseSmartQuery({ ...q, extra: 1 })).toEqual(q);
});

test.each([
  ['not an object', 'rules'],
  ['no rules', { ...query(), rules: undefined }],
  ['unknown match', { ...query(), match: 'some' }],
  [
    'unknown field',
    { ...query(), rules: [{ field: 'year', op: 'is', value: 1 }] },
  ],
  [
    'an op of another field',
    { ...query(), rules: [{ field: 'playCount', op: 'within', value: 1 }] },
  ],
  [
    'a negative count',
    { ...query(), rules: [{ field: 'playCount', op: 'is', value: -1 }] },
  ],
  [
    'a count that is not an integer',
    { ...query(), rules: [{ field: 'playCount', op: 'is', value: 1.5 }] },
  ],
  [
    'zero days',
    { ...query(), rules: [{ field: 'addedAt', op: 'within', days: 0 }] },
  ],
  [
    'days as text',
    { ...query(), rules: [{ field: 'addedAt', op: 'within', days: '3' }] },
  ],
  [
    'a genre that is not text',
    { ...query(), rules: [{ field: 'genre', op: 'is', value: null }] },
  ],
  [
    'a field from the prototype',
    { ...query(), rules: [{ field: 'toString', op: 'is', value: 1 }] },
  ],
  ['unknown sort key', { ...query(), sort: { by: 'year', desc: false } }],
  ['no direction', { ...query(), sort: { by: 'title' } }],
  ['a zero limit', { ...query(), limit: 0 }],
  ['a fractional limit', { ...query(), limit: 2.5 }],
])('parseSmartQuery refuses %s', (_, value) => {
  expect(parseSmartQuery(value)).toBe(null);
});
