import { expect, test } from 'vitest';

import { added, moved, removed } from './playlistEdit.ts';

import type { TrackId } from '@tonic/core';

const list = ['a', 'b', 'c', 'd'] as unknown as TrackId[];
const id = (s: string) => s as unknown as TrackId;

test('moving a song down puts it after the ones it passes, the rest keep their order', () => {
  expect(moved(list, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
  expect(moved(list, 2, 3)).toEqual(['a', 'b', 'd', 'c']);
});

test('moving a song up puts it before the ones it passes', () => {
  expect(moved(list, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
  expect(moved(list, 1, 0)).toEqual(['b', 'a', 'c', 'd']);
});

test('moving a song onto its own place changes nothing, and the original list is untouched', () => {
  expect(moved(list, 1, 1)).toEqual(list);
  expect(list).toEqual(['a', 'b', 'c', 'd']);
});

test('removing a song drops only that one and keeps the order of the rest', () => {
  expect(removed(list, 0)).toEqual(['b', 'c', 'd']);
  expect(removed(list, 2)).toEqual(['a', 'b', 'd']);
  expect(removed(list, 3)).toEqual(['a', 'b', 'c']);
  expect(list).toEqual(['a', 'b', 'c', 'd']);
});

test('a move after a remove works on the shorter list', () => {
  expect(moved(removed(list, 1), 2, 0)).toEqual(['d', 'a', 'c']);
});

test('adding puts a new song last and never twice', () => {
  expect(added(list, id('e'))).toEqual(['a', 'b', 'c', 'd', 'e']);
  expect(added(list, id('b'))).toEqual(list);
});
