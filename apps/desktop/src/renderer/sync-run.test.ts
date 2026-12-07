import { expect, test } from 'vitest';

import { outcome } from './sync-run.ts';

import type { SyncRun } from '../preload/bridge.ts';

const at = 1_800_000_000_000;
const run = (change: Partial<SyncRun>): SyncRun => ({
  run: '0b7e2c4a-1f3d-4e5f-8a9b-0c1d2e3f4a5b',
  device: 'XQ-FS44',
  startedAt: at,
  at,
  state: 'running',
  done: 12,
  total: 50,
  failed: 0,
  bytes: 84_100_000,
  ...change,
});

test.each<[string, Partial<SyncRun>]>([
  ['12 / 50 曲・84.1 MB', {}],
  ['12 / 50 曲・84.1 MB・失敗 2 曲', { failed: 2 }],
  ['完了・1 曲・8.2 MB', { state: 'done', done: 1, total: 1, bytes: 8.2e6 }],
  ['完了・変更なし', { state: 'done', done: 0, total: 0, bytes: 0 }],
  ['途中で止まりました・12 / 50 曲', { state: 'stopped' }],
])('%s', (text, change) => {
  expect(outcome(run(change), at)).toBe(text);
});

test('a run not heard from for 30 s has stopped', () => {
  expect(outcome(run({}), at + 29_999)).toBe('12 / 50 曲・84.1 MB');
  expect(outcome(run({}), at + 30_000)).toBe('途中で止まりました・12 / 50 曲');
});
