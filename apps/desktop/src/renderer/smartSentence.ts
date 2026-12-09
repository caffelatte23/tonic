import type {
  smartOps,
  SmartField,
  SmartQuery,
  SmartRule,
  SmartSortKey,
} from '@tonic/core';

/** A value in the sentence the user can press to change: one rule, the joint between rules, the order, the limit. */
export type Slot =
  | { kind: 'rule'; index: number }
  | { kind: 'match' }
  | { kind: 'sort' }
  | { kind: 'limit' };
/** Plain words, or with a slot a value shown as a chip. `key` stays the same while the query keeps its shape. */
export type Part = { key: string; text: string; slot?: Slot };

export const fieldLabels: Record<SmartField, string> = {
  playCount: '再生回数',
  lastPlayedAt: '最後に聴いた日',
  addedAt: '追加した日',
  genre: 'ジャンル',
};
// the words before a rule's chip: "再生回数が [10回以上]"
const subjects: Record<SmartField, string> = {
  playCount: '再生回数が',
  lastPlayedAt: '最後に聴いたのが',
  addedAt: '追加したのが',
  genre: 'ジャンルが',
};
/** A comparison, given the rule's number or genre. */
export const opLabels: {
  [F in SmartField]: Record<
    (typeof smartOps)[F][number],
    (value: string) => string
  >;
} = {
  playCount: {
    atLeast: (n) => `${n}回以上`,
    atMost: (n) => `${n}回以下`,
    is: (n) => `${n}回ちょうど`,
  },
  lastPlayedAt: {
    within: (n) => `${n}日以内`,
    notWithin: (n) => `${n}日以内でない`,
  },
  addedAt: {
    within: (n) => `${n}日以内`,
    notWithin: (n) => `${n}日以内でない`,
  },
  genre: { is: (g) => g, isNot: (g) => `${g} 以外` },
};
export const matchLabels: Record<SmartQuery['match'], string> = {
  all: 'かつ',
  any: 'または',
};

/** The order and its direction as one choice, `by:asc` or `by:desc`, in the order the menu lists them. */
export const sortChoices = [
  ['playCount:desc', 'よく聴いた順'],
  ['playCount:asc', 'あまり聴いていない順'],
  ['lastPlayedAt:desc', '最近聴いた順'],
  ['lastPlayedAt:asc', '聴いたのが古い順'],
  ['addedAt:desc', '新しく追加した順'],
  ['addedAt:asc', '古く追加した順'],
  ['title:asc', 'タイトル順'],
  ['title:desc', 'タイトルの逆順'],
  ['artist:asc', 'アーティスト順'],
  ['artist:desc', 'アーティストの逆順'],
] as const satisfies readonly (readonly [
  `${SmartSortKey}:${'asc' | 'desc'}`,
  string,
])[];
export type SortChoice = (typeof sortChoices)[number][0];
const sortLabels = Object.fromEntries(sortChoices) as Record<
  SortChoice,
  string
>;
export const sortChoice = ({ by, desc }: SmartQuery['sort']) =>
  `${by}:${desc ? 'desc' : 'asc'}` as SortChoice;
export function withSort(query: SmartQuery, choice: SortChoice): SmartQuery {
  const [by, direction] = choice.split(':') as [SmartSortKey, string];
  return { ...query, sort: { by, desc: direction === 'desc' } };
}

/** What a rule's chip says: "10回以上", "90日以内", "Jazz 以外". */
export function ruleText(rule: SmartRule): string {
  const value =
    rule.field === 'genre'
      ? rule.value || 'ジャンル未選択'
      : String(rule.field === 'playCount' ? rule.value : rule.days);
  return (opLabels[rule.field] as Record<string, (value: string) => string>)[
    rule.op
  ]!(value);
}

export const limitText = (limit: number | null) =>
  limit === null ? 'すべて' : `${limit}曲まで`;

/**
 * The query read as one sentence:
 * "再生回数が [10回以上] [かつ] 最後に聴いたのが [90日以内] の曲を、[よく聴いた順] に [すべて] 並べる".
 */
export function sentence(query: SmartQuery): Part[] {
  const parts: Part[] = [];
  query.rules.forEach((rule, index) => {
    if (index > 0)
      parts.push({
        key: `match${index}`,
        slot: { kind: 'match' },
        text: matchLabels[query.match],
      });
    parts.push(
      { key: `subject${index}`, text: subjects[rule.field] },
      {
        key: `rule${index}`,
        slot: { kind: 'rule', index },
        text: ruleText(rule),
      },
    );
  });
  parts.push(
    {
      key: 'songs',
      text: query.rules.length === 0 ? 'すべての曲を、' : 'の曲を、',
    },
    {
      key: 'sort',
      slot: { kind: 'sort' },
      text: sortLabels[sortChoice(query.sort)],
    },
    { key: 'in', text: 'に' },
    { key: 'limit', slot: { kind: 'limit' }, text: limitText(query.limit) },
    { key: 'end', text: '並べる' },
  );
  return parts;
}

/** The rule a field starts with when the user picks it. */
export const firstRule: {
  [F in SmartField]: (genres: string[]) => SmartRule;
} = {
  playCount: () => ({ field: 'playCount', op: 'atLeast', value: 1 }),
  lastPlayedAt: () => ({ field: 'lastPlayedAt', op: 'within', days: 30 }),
  addedAt: () => ({ field: 'addedAt', op: 'within', days: 30 }),
  genre: (genres) => ({ field: 'genre', op: 'is', value: genres[0] ?? '' }),
};

/** A rule moved to another field starts over; the same field keeps it. */
export const withField = (
  rule: SmartRule,
  field: SmartField,
  genres: string[],
): SmartRule => (field === rule.field ? rule : firstRule[field](genres));

/** A rule with its count (play count) or days (the dates) set to `n`. */
export const withNumber = (rule: SmartRule, n: number): SmartRule =>
  rule.field === 'playCount'
    ? { ...rule, value: n }
    : rule.field === 'genre'
      ? rule
      : { ...rule, days: n };

export const withRule = (
  query: SmartQuery,
  index: number,
  rule: SmartRule,
): SmartQuery => ({ ...query, rules: query.rules.with(index, rule) });

export const withoutRule = (query: SmartQuery, index: number): SmartQuery => ({
  ...query,
  rules: query.rules.toSpliced(index, 1),
});
