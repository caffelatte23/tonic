import { expect, test } from 'vitest';

import {
  listen,
  playThresholdMs,
  shuffle,
  startListen,
  type Listen,
  type ListenEvent,
} from './listen.ts';

import type { TrackId } from './model.ts';

const song = 7 as TrackId;

/** Feeds the events in order; returns the final state and every record the rule asked for. */
function run(durationMs: number, events: ListenEvent[]) {
  let state: Listen = startListen(song, durationMs);
  const records: string[] = [];
  for (const event of events) {
    const [next, record] = listen(state, event);
    state = next;
    if (record) records.push(record);
  }
  return { state, records };
}

/** Position reports every `stepMs` from `fromMs` up to `toMs`, as a player sends them while it plays. */
const play = (fromMs: number, toMs: number, stepMs = 250): ListenEvent[] =>
  Array.from({ length: Math.floor((toMs - fromMs) / stepMs) + 1 }, (_, i) => ({
    type: 'position',
    ms: fromMs + i * stepMs,
  }));

test('the threshold is half the song, capped at four minutes', () => {
  expect(playThresholdMs(3000)).toBe(1500);
  expect(playThresholdMs(480_000)).toBe(240_000);
  expect(playThresholdMs(600_000)).toBe(240_000);
});

test('one play exactly when the heard time reaches half the song, not a moment before', () => {
  expect(run(10_000, play(0, 4999, 1)).records).toEqual([]);
  const at = run(10_000, play(0, 5000, 1));
  expect(at.records).toEqual(['play']);
  expect(at.state.heardMs).toBe(5000);
  expect(run(10_000, play(0, 10_000)).records).toEqual(['play']);
});

test('a long song counts at four minutes heard, not at its half', () => {
  const long = 20 * 60_000;
  expect(run(long, play(0, 239_999, 1)).records).toEqual([]);
  expect(run(long, play(0, 240_000)).records).toEqual(['play']);
});

test('seeking forward does not count as listening', () => {
  const seeked = run(10_000, [
    ...play(0, 1000),
    { type: 'seek' },
    ...play(9000, 10_000),
  ]);
  expect(seeked.state.heardMs).toBe(2000);
  expect(seeked.records).toEqual([]);
  expect(seeked.state.played).toBe(false);
});

test('a jump without a seek event is not counted either, nor is going back', () => {
  const jumped = run(10_000, [...play(0, 1000), ...play(8000, 9000)]);
  expect(jumped.state.heardMs).toBe(2000);
  const back = run(10_000, [...play(3000, 4000), ...play(0, 1000)]);
  expect(back.state.heardMs).toBe(2000);
});

test('a step up to the bound that its report gives is listening, a longer one is a jump', () => {
  const late = (maxStepMs?: number) =>
    run(100_000, [
      ...play(0, 1000),
      { type: 'position', ms: 41_000, maxStepMs },
      ...play(41_250, 42_000),
    ]).state.heardMs;
  expect(late(40_000)).toBe(42_000);
  expect(late(39_999)).toBe(2000);
  expect(late()).toBe(2000);
});

test('time played again after seeking back counts again', () => {
  const again = run(10_000, [
    ...play(0, 3000),
    { type: 'seek' },
    ...play(0, 2000),
  ]);
  expect(again.state.heardMs).toBe(5000);
  expect(again.records).toEqual(['play']);
});

test('leaving before the threshold is one skip; leaving after it records nothing more', () => {
  const early = run(10_000, [...play(0, 4000), { type: 'leave' }]);
  expect(early.records).toEqual(['skip']);
  const late = run(10_000, [...play(0, 6000), { type: 'leave' }]);
  expect(late.records).toEqual(['play']);
});

test('repeat one: each loop is its own listen and counts once', () => {
  const loops = [0, 1, 2].flatMap(() => run(3000, play(0, 3000)).records);
  expect(loops).toEqual(['play', 'play', 'play']);
});

test('shuffle keeps the current song first and every song exactly once', () => {
  const ids = Array.from({ length: 10 }, (_, i) => i + 1);
  let seed = 1;
  const random = () =>
    ((seed = (seed * 16_807) % 2_147_483_647) - 1) / 2_147_483_646;
  for (let current = 0; current < ids.length; current++) {
    const shuffled = shuffle(ids, current, random);
    expect(shuffled[0]).toBe(ids[current]);
    expect(shuffled.toSorted((a, b) => a - b)).toEqual(ids);
  }
  // the order really changes: a fixed random picks a fixed permutation
  expect(shuffle(ids, 0, () => 0)).toEqual([1, 3, 4, 5, 6, 7, 8, 9, 10, 2]);
  expect(shuffle([], 0)).toEqual([]);
});
