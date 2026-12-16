import * as v from 'valibot';

import { parseOrNull } from './valid.ts';

import type { TrackId } from './model.ts';

export const dayMs = 86_400_000;

/** Each field a rule can test, with the comparisons it takes. Parsing and the rule editor both read it. */
export const smartOps = {
  playCount: ['atLeast', 'atMost', 'is'],
  lastPlayedAt: ['within', 'notWithin'],
  addedAt: ['within', 'notWithin'],
  genre: ['is', 'isNot'],
} as const;
export type SmartField = keyof typeof smartOps;

const atLeast = (min: number) =>
  v.pipe(v.number(), v.safeInteger(), v.minValue(min));

export const smartRule = v.variant('field', [
  v.object({
    field: v.literal('playCount'),
    op: v.picklist(smartOps.playCount),
    value: atLeast(0),
  }),
  v.object({
    field: v.picklist(['lastPlayedAt', 'addedAt']),
    op: v.picklist(smartOps.lastPlayedAt),
    days: atLeast(1),
  }),
  // the exact genre tag, the key the genre view groups by
  v.object({
    field: v.literal('genre'),
    op: v.picklist(smartOps.genre),
    value: v.string(),
  }),
]);
export type SmartRule = v.InferOutput<typeof smartRule>;

export const smartSortKeys = [
  'title',
  'artist',
  'playCount',
  'lastPlayedAt',
  'addedAt',
] as const;
export type SmartSortKey = (typeof smartSortKeys)[number];

/** No rules picks every song; a null `limit` is no limit. */
export const smartQuery = v.object({
  match: v.picklist(['all', 'any']),
  rules: v.array(smartRule),
  sort: v.object({ by: v.picklist(smartSortKeys), desc: v.boolean() }),
  limit: v.nullable(atLeast(1)),
});
export type SmartQuery = v.InferOutput<typeof smartQuery>;

/** What a new smart playlist starts with: the songs played at least once, the latest first. */
export const newSmartQuery: SmartQuery = {
  match: 'all',
  rules: [{ field: 'playCount', op: 'atLeast', value: 1 }],
  sort: { by: 'lastPlayedAt', desc: true },
  limit: null,
};

/** What the rules read from a song. */
export type SmartTrack = {
  id: TrackId;
  title: string;
  artist: string | null;
  genre: string | null;
  playCount: number;
  /** epoch ms, null if never played. */
  lastPlayedAt: number | null;
  /** epoch ms. */
  addedAt: number;
};

/** Japanese order with "2" before "10"; the browse views sort with it too. */
export const collator = new Intl.Collator('ja', { numeric: true });

/** Inclusive: exactly `days` ago is within. A time that is null (never played) is never within. */
const within = (
  at: number | null,
  rule: { op: 'within' | 'notWithin'; days: number },
  now: number,
) => (at !== null && at >= now - rule.days * dayMs) === (rule.op === 'within');

const matches: {
  [F in SmartField]: (
    track: SmartTrack,
    rule: SmartRule & { field: F },
    now: number,
  ) => boolean;
} = {
  playCount: ({ playCount }, { op, value }) =>
    op === 'atLeast'
      ? playCount >= value
      : op === 'atMost'
        ? playCount <= value
        : playCount === value,
  lastPlayedAt: (track, rule, now) => within(track.lastPlayedAt, rule, now),
  addedAt: (track, rule, now) => within(track.addedAt, rule, now),
  // a song with no genre is never `is` and always `isNot`
  genre: (track, { op, value }) => (track.genre === value) === (op === 'is'),
};
const test = (track: SmartTrack, rule: SmartRule, now: number) =>
  (
    matches[rule.field] as (
      track: SmartTrack,
      rule: SmartRule,
      now: number,
    ) => boolean
  )(track, rule, now);

const sortValue: Record<
  SmartSortKey,
  (track: SmartTrack) => string | number | null
> = {
  title: (t) => t.title,
  artist: (t) => t.artist,
  playCount: (t) => t.playCount,
  lastPlayedAt: (t) => t.lastPlayedAt,
  addedAt: (t) => t.addedAt,
};

/** Null sorts last whichever the direction. */
function compare(
  x: string | number | null,
  y: string | number | null,
  desc: boolean,
) {
  if (x === y) return 0;
  if (x === null) return 1;
  if (y === null) return -1;
  const order =
    typeof x === 'number'
      ? x - (y as number)
      : collator.compare(x, y as string);
  return desc ? -order : order;
}

/** The songs the query picks, in its order, cut to its limit. Ties go by title, then id. */
export function evaluate(
  tracks: readonly SmartTrack[],
  { match, rules, sort, limit }: SmartQuery,
  now: number,
  order: 'playlist' | 'membership' = 'playlist',
): TrackId[] {
  const picked = tracks.filter((track) =>
    match === 'all'
      ? rules.every((rule) => test(track, rule, now))
      : rules.length === 0 || rules.some((rule) => test(track, rule, now)),
  );
  if (order === 'membership' && limit === null)
    return picked.map((track) => track.id);
  const value = sortValue[sort.by];
  return picked
    .sort(
      (a, b) =>
        compare(value(a), value(b), sort.desc) ||
        collator.compare(a.title, b.title) ||
        a.id - b.id,
    )
    .slice(0, limit ?? undefined)
    .map((track) => track.id);
}

/** Untrusted JSON (IPC, the DB column) to a query, with only the keys it knows; null when anything is off. */
export const parseSmartQuery = (value: unknown) =>
  parseOrNull(smartQuery, value);
