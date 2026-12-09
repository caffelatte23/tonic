import { expect, test } from 'vitest';

import {
  clearQueue,
  moveSong,
  nextIndex,
  playNext,
  removeSong,
  setShuffled,
  skipIndex,
  startOrder,
  type Order,
} from './queue.ts';

const five = ['a', 'b', 'c', 'd', 'e'];
const at = (order: Order<string>) => order.list[order.index];
// a fixed shuffle: Fisher-Yates with random() = 0 puts the second song last
const random = () => 0;

test('the next song: in order, then nothing, the first again, or the same one', () => {
  expect(nextIndex(five, 1, 'off')).toBe(2);
  expect(nextIndex(five, 4, 'off')).toBeNull();
  expect(nextIndex(five, 4, 'all')).toBe(0);
  expect(nextIndex(five, 2, 'one')).toBe(2);
  expect(nextIndex([], 0, 'all')).toBeNull();
  expect(skipIndex(five, 2, 'one')).toBe(3);
  expect(skipIndex(five, 4, 'one')).toBe(0);
  expect(skipIndex(five, 4, 'off')).toBeNull();
});

test('a song queued twice: an edit takes one of the two, and shuffle off still has the other', () => {
  const twice = playNext(startOrder(five, 0, true, random), ['c']);
  expect(twice.list).toEqual(['a', 'c', 'c', 'd', 'e', 'b']);
  const removed = removeSong(twice, 2);
  expect(removed.list).toEqual(['a', 'c', 'd', 'e', 'b']);
  expect(setShuffled(removed, false).list).toEqual(five);
  expect(setShuffled(twice, false).list).toEqual([
    'a',
    'c',
    'b',
    'c',
    'd',
    'e',
  ]);
});

test('an edit that asks for nothing possible changes nothing', () => {
  const order = startOrder(five, 2, false);
  expect(removeSong(order, 2)).toBe(order);
  expect(removeSong(order, 9)).toBe(order);
  expect(moveSong(order, 1, 5)).toBe(order);
  expect(moveSong(order, -1, 1)).toBe(order);
  expect(setShuffled(order, false)).toBe(order);
  expect(at(moveSong(order, 0, 4))).toBe('c');
});

test('clear leaves only the current song, also in the order shuffle off goes back to', () => {
  const shuffled = startOrder(five, 2, true, random);
  const cleared = clearQueue(moveSong(shuffled, 0, 3));
  expect(cleared).toEqual({ list: ['c'], index: 0, unshuffled: ['c'] });
  expect(setShuffled(cleared, false)).toEqual({
    list: ['c'],
    index: 0,
    unshuffled: null,
  });
  expect(clearQueue(startOrder(five, 4, false))).toEqual({
    list: ['e'],
    index: 0,
    unshuffled: null,
  });
  expect(clearQueue(cleared)).toBe(cleared);
});
