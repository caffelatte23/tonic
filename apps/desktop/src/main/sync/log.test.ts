import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { openLog } from './log.ts';

import type { SyncProgress } from '@tonic/core/sync';

const tempFile = () =>
  join(mkdtempSync(join(tmpdir(), 'tonic-log-')), 'sync-log.json');
const start = 1_800_000_000_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: start });
});
afterEach(() => {
  vi.useRealTimers();
});

const progress = (change: Partial<SyncProgress> = {}): SyncProgress => ({
  run: '0b7e2c4a-1f3d-4e5f-8a9b-0c1d2e3f4a5b',
  state: 'running',
  done: 0,
  total: 2,
  failed: 0,
  bytes: 0,
  ...change,
});

test('a run is one entry from start to end, and reads back after a restart', () => {
  const file = tempFile();
  const log = openLog(file);
  expect(log.runs()).toEqual([]);
  log.report('XQ-FS44', progress());
  vi.setSystemTime(start + 1000);
  log.report('XQ-FS44', progress({ done: 1, bytes: 50 }));
  expect(log.runs()).toEqual([
    {
      ...progress({ done: 1, bytes: 50 }),
      device: 'XQ-FS44',
      startedAt: start,
      at: start + 1000,
    },
  ]);
  vi.setSystemTime(start + 2000);
  const done = progress({ state: 'done', done: 2, bytes: 100 });
  log.report('XQ-FS44', done);
  // sent before the last one, arrived after it
  log.report('XQ-FS44', progress({ done: 1, bytes: 70 }));
  const expected = [
    { ...done, device: 'XQ-FS44', startedAt: start, at: start + 2000 },
  ];
  expect(log.runs()).toEqual(expected);
  expect(openLog(file).runs()).toEqual(expected);
});

test('keeps the last 50 runs, newest first', () => {
  const file = tempFile();
  const log = openLog(file);
  const runs = Array.from({ length: 51 }, () => randomUUID());
  for (const run of runs) log.report('A', progress({ run, state: 'done' }));
  const kept = runs.slice(1).toReversed();
  expect(log.runs().map(({ run }) => run)).toEqual(kept);
  expect(
    openLog(file)
      .runs()
      .map(({ run }) => run),
  ).toEqual(kept);
});

test.each(['', '{', 'null', '[{"run":"x"}]'])(
  'a corrupt file reads as empty: %j',
  (text) => {
    const file = tempFile();
    writeFileSync(file, text);
    expect(openLog(file).runs()).toEqual([]);
  },
);

test('a log that cannot be saved still shows the run', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const dir = mkdtempSync(join(tmpdir(), 'tonic-log-'));
  const log = openLog(dir);
  log.report('A', progress());
  expect(log.runs()).toHaveLength(1);
  expect(error).toHaveBeenCalledOnce();
  error.mockRestore();
});
