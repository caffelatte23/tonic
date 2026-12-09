import { newSmartQuery, type SmartQuery } from '@tonic/core';
import { describe, expect, test } from 'vitest';

import {
  sentence,
  sortChoice,
  sortChoices,
  withField,
  withNumber,
  withoutRule,
  withRule,
  withSort,
  type Part,
} from './smartSentence.ts';

/** The sentence as text, each chip in brackets. */
const read = (query: SmartQuery) =>
  sentence(query)
    .map((part: Part) => (part.slot ? `[${part.text}]` : part.text))
    .join(' ');

const base: SmartQuery = {
  match: 'all',
  rules: [
    { field: 'playCount', op: 'atLeast', value: 10 },
    { field: 'lastPlayedAt', op: 'within', days: 90 },
  ],
  sort: { by: 'playCount', desc: true },
  limit: null,
};

describe('sentence', () => {
  test('reads the reference rule', () => {
    expect(read(base)).toBe(
      '再生回数が [10回以上] [かつ] 最後に聴いたのが [90日以内] の曲を、 [よく聴いた順] に [すべて] 並べる',
    );
  });

  test('every field and comparison', () => {
    const rules: SmartQuery['rules'] = [
      { field: 'playCount', op: 'atMost', value: 0 },
      { field: 'playCount', op: 'is', value: 3 },
      { field: 'lastPlayedAt', op: 'notWithin', days: 7 },
      { field: 'addedAt', op: 'within', days: 30 },
      { field: 'addedAt', op: 'notWithin', days: 365 },
      { field: 'genre', op: 'is', value: 'Jazz' },
      { field: 'genre', op: 'isNot', value: 'ロック' },
      { field: 'genre', op: 'is', value: '' },
    ];
    expect(
      sentence({ ...base, rules }).flatMap((part) =>
        part.slot?.kind === 'rule' ? part.text : [],
      ),
    ).toEqual([
      '0回以下',
      '3回ちょうど',
      '7日以内でない',
      '30日以内',
      '365日以内でない',
      'Jazz',
      'ロック 以外',
      'ジャンル未選択',
    ]);
    expect(read({ ...base, rules: rules.slice(3, 4) })).toContain(
      '追加したのが [30日以内] の曲を',
    );
  });

  test('"any" joins every pair of rules with a chip for the match', () => {
    const three = {
      ...base,
      match: 'any' as const,
      rules: [...base.rules, base.rules[0]!],
    };
    const joints = sentence(three).filter(
      (part) => part.slot?.kind === 'match',
    );
    expect(joints).toEqual([
      { key: 'match1', slot: { kind: 'match' }, text: 'または' },
      { key: 'match2', slot: { kind: 'match' }, text: 'または' },
    ]);
    expect(read({ ...base, rules: base.rules.slice(0, 1) })).not.toContain(
      'かつ',
    );
  });

  test('no rules reads as every song; a limit reads as a count', () => {
    expect(read({ ...base, rules: [], limit: 50 })).toBe(
      'すべての曲を、 [よく聴いた順] に [50曲まで] 並べる',
    );
  });

  test('each chip points at the rule it edits', () => {
    expect(
      sentence(base).flatMap((part) => (part.slot ? [part.slot] : [])),
    ).toEqual([
      { kind: 'rule', index: 0 },
      { kind: 'match' },
      { kind: 'rule', index: 1 },
      { kind: 'sort' },
      { kind: 'limit' },
    ]);
  });

  test('every order and direction has a label', () => {
    for (const by of [
      'title',
      'artist',
      'playCount',
      'lastPlayedAt',
      'addedAt',
    ] as const)
      for (const desc of [false, true]) {
        const choice = sortChoice({ by, desc });
        expect(sortChoices.map(([key]) => key)).toContain(choice);
        expect(withSort(base, choice).sort).toEqual({ by, desc });
      }
  });
});

describe('edits change only what they touch', () => {
  test('a number', () => {
    const next = withRule(base, 1, withNumber(base.rules[1]!, 30));
    expect(next).toEqual({
      ...base,
      rules: [base.rules[0], { field: 'lastPlayedAt', op: 'within', days: 30 }],
    });
    expect(withNumber(base.rules[0]!, 2)).toEqual({
      field: 'playCount',
      op: 'atLeast',
      value: 2,
    });
  });

  test('a field starts over; the same field is kept', () => {
    expect(withField(base.rules[0]!, 'genre', ['Jazz', 'Pop'])).toEqual({
      field: 'genre',
      op: 'is',
      value: 'Jazz',
    });
    expect(withField(base.rules[1]!, 'lastPlayedAt', [])).toBe(base.rules[1]);
    expect(withField(base.rules[1]!, 'addedAt', [])).toEqual({
      field: 'addedAt',
      op: 'within',
      days: 30,
    });
  });

  test('removing a rule and changing the order', () => {
    expect(withoutRule(base, 0)).toEqual({
      ...base,
      rules: [base.rules[1]],
    });
    expect(withSort(base, 'title:asc')).toEqual({
      ...base,
      sort: { by: 'title', desc: false },
    });
    // the default query reads too
    expect(read(newSmartQuery)).toBe(
      '再生回数が [1回以上] の曲を、 [最近聴いた順] に [すべて] 並べる',
    );
  });
});
