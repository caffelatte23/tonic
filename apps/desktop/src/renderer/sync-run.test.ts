import { expect, test } from 'vitest';

import { dateTime } from './clock.ts';
import { lastSync } from './sync-run.ts';

import type { SyncRun } from '../preload/bridge.ts';

const at = 1_800_000_000_000;
const when = dateTime.format(at);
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
  ['同期しています。12 / 50 曲・84.1 MB', {}],
  [`前回は${when}に同期しました。`, { state: 'done', done: 50 }],
  [
    `前回は${when}に同期しました。2 曲は送れませんでした。`,
    { state: 'done', done: 48, failed: 2 },
  ],
  [
    `前回の同期は${when}に 0 / 50 曲で止まりました。スマホの空きが足りなかったためです。`,
    { state: 'stopped', done: 0, bytes: 0 },
  ],
  [
    `前回の同期は${when}に 12 / 50 曲で止まりました。スマホで中止しました。`,
    { state: 'cancelled' },
  ],
])('%s', (text, change) => {
  expect(lastSync(run(change), at)).toBe(text);
});

test('a run not heard from for 30 s lost the PC', () => {
  expect(lastSync(run({}), at + 29_999)).toBe(
    '同期しています。12 / 50 曲・84.1 MB',
  );
  expect(lastSync(run({}), at + 30_000)).toBe(
    `前回の同期は${when}に 12 / 50 曲で止まりました。スマホとの接続が切れたためです。`,
  );
});

test('a phone that never synced says so', () => {
  expect(lastSync(undefined, at)).toBe('まだ同期していません。');
});
