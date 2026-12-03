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

export type SmartRule =
  /** `value` is an integer >= 0. */
  | { field: 'playCount'; op: 'atLeast' | 'atMost' | 'is'; value: number }
  /** `days` is an integer >= 1. */
  | {
      field: 'lastPlayedAt' | 'addedAt';
      op: 'within' | 'notWithin';
      days: number;
    }
  /** The exact genre tag, the key the genre view groups by. */
  | { field: 'genre'; op: 'is' | 'isNot'; value: string };

export const smartSortKeys = [
  'title',
  'artist',
  'playCount',
  'lastPlayedAt',
  'addedAt',
] as const;
export type SmartSortKey = (typeof smartSortKeys)[number];

export type SmartQuery = {
  match: 'all' | 'any';
  /** None: every song. */
  rules: SmartRule[];
  sort: { by: SmartSortKey; desc: boolean };
  /** An integer >= 1, or null for no limit. */
  limit: number | null;
};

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
): TrackId[] {
  const picked = tracks.filter((track) =>
    match === 'all'
      ? rules.every((rule) => test(track, rule, now))
      : rules.length === 0 || rules.some((rule) => test(track, rule, now)),
  );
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isInt = (value: unknown, min: number): value is number =>
  Number.isSafeInteger(value) && (value as number) >= min;
const oneOf = <T>(list: readonly T[], value: unknown): value is T =>
  list.includes(value as T);

function parseRule(value: unknown): SmartRule | null {
  if (!isRecord(value)) return null;
  const { field, op } = value;
  if (typeof field !== 'string' || !Object.hasOwn(smartOps, field)) return null;
  if (!oneOf(smartOps[field as SmartField], op)) return null;
  switch (field as SmartField) {
    case 'playCount':
      return isInt(value.value, 0)
        ? ({ field, op, value: value.value } as SmartRule)
        : null;
    case 'genre':
      return typeof value.value === 'string'
        ? ({ field, op, value: value.value } as SmartRule)
        : null;
    case 'lastPlayedAt':
    case 'addedAt':
      return isInt(value.days, 1)
        ? ({ field, op, days: value.days } as SmartRule)
        : null;
  }
}

/** Untrusted JSON (IPC, the DB column) to a query, with only the keys it knows; null when anything is off. */
export function parseSmartQuery(value: unknown): SmartQuery | null {
  if (!isRecord(value) || !isRecord(value.sort)) return null;
  const { match, rules, sort, limit } = value;
  if (!oneOf(['all', 'any'] as const, match) || !Array.isArray(rules))
    return null;
  if (!oneOf(smartSortKeys, sort.by) || typeof sort.desc !== 'boolean')
    return null;
  if (limit !== null && !isInt(limit, 1)) return null;
  const parsed = rules.map(parseRule);
  if (parsed.includes(null)) return null;
  return {
    match,
    rules: parsed as SmartRule[],
    sort: { by: sort.by, desc: sort.desc },
    limit,
  };
}
