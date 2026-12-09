import { expect, test } from 'vitest';

import { planScan, resolveScan } from './reconcile.ts';
import { toTrackTags } from './tags.ts';

import type {
  ContentHash,
  IndexedTrack,
  ReadFile,
  ScannedFile,
  TrackId,
} from './model.ts';

const track = (
  id: number,
  relPath: string,
  hash: string | null = null,
  size = 100,
): IndexedTrack => ({
  id: id as TrackId,
  relPath,
  size,
  mtimeMs: 1,
  hash: hash as ContentHash | null,
  needsMetadataRead: false,
});

const scanned = ({ relPath, size, mtimeMs }: ScannedFile): ScannedFile => ({
  relPath,
  size,
  mtimeMs,
});

/** Reads the files the plan asks for; the hash stands in for the worker's result on the spot. */
const read = (
  files: ScannedFile[],
  hashes: Record<string, string> = {},
): ReadFile[] =>
  files.map((file) => ({
    ...file,
    format: 'flac',
    tags: toTrackTags({ common: {}, format: {} }, file.relPath),
    cover: null,
    hash: (hashes[file.relPath] ?? null) as ContentHash | null,
  }));

function reconcile(
  indexed: IndexedTrack[],
  files: ScannedFile[],
  hashes: Record<string, string> = {},
) {
  const plan = planScan(indexed, files);
  return {
    plan,
    ops: resolveScan(indexed, read(plan.toRead, hashes), plan.missing),
  };
}

test('an unchanged folder reads nothing and changes nothing', () => {
  const indexed = [track(1, 'a.flac', 'h1'), track(2, 'b/c.flac')];
  const { plan, ops } = reconcile(indexed, indexed.map(scanned));
  expect(plan.toRead).toEqual([]);
  expect(ops).toEqual([]);
});

test('new files are added', () => {
  const { ops } = reconcile([], [{ relPath: 'a.flac', size: 1, mtimeMs: 1 }]);
  expect(ops).toMatchObject([{ type: 'add', file: { relPath: 'a.flac' } }]);
});

test('a changed file keeps its id and is read again', () => {
  const { ops } = reconcile(
    [track(7, 'a.flac', 'h1')],
    [{ relPath: 'a.flac', size: 100, mtimeMs: 2 }],
  );
  expect(ops).toMatchObject([
    { type: 'update', id: 7, file: { relPath: 'a.flac', mtimeMs: 2 } },
  ]);
});

test('a vanished file becomes a removal', () => {
  const { ops } = reconcile([track(7, 'a.flac', 'h1')], []);
  expect(ops).toEqual([{ type: 'remove', id: 7 }]);
});

test('a moved file keeps its id when its hash matches', () => {
  const indexed = [track(7, 'old/a.flac', 'h1', 500)];
  const moved = { relPath: 'new/a.flac', size: 500, mtimeMs: 9 };
  const { plan, ops } = reconcile(indexed, [moved], { 'new/a.flac': 'h1' });
  expect(plan.toHash).toEqual(new Set(['new/a.flac']));
  expect(ops).toMatchObject([{ type: 'move', id: 7, file: moved }]);
});

test('a metadata backfill rereads and hashes an unchanged file in place', () => {
  const file = { ...track(7, 'a.flac', 'h1'), needsMetadataRead: true };
  const { plan, ops } = reconcile([file], [scanned(file)], { 'a.flac': 'h1' });
  expect(plan.toHash).toEqual(new Set(['a.flac']));
  expect(ops).toMatchObject([{ type: 'update', id: 7, file: { hash: 'h1' } }]);
});

test('only new files the size of a vanished hashed track are hashed on the spot', () => {
  const plan = planScan(
    [
      track(1, 'gone-hashed.flac', 'h1', 500),
      track(2, 'gone-unhashed.flac', null, 600),
      track(3, 'kept.flac', 'h3', 500),
    ],
    [
      { relPath: 'kept.flac', size: 500, mtimeMs: 5 },
      { relPath: 'same-size.flac', size: 500, mtimeMs: 1 },
      { relPath: 'unhashed-size.flac', size: 600, mtimeMs: 1 },
      { relPath: 'other.flac', size: 700, mtimeMs: 1 },
    ],
  );
  expect(plan.toHash).toEqual(new Set(['same-size.flac']));
});

test('same size but another hash is a removal plus an add', () => {
  const { ops } = reconcile(
    [track(7, 'a.flac', 'h1', 500)],
    [{ relPath: 'b.flac', size: 500, mtimeMs: 1 }],
    { 'b.flac': 'h2' },
  );
  expect(ops).toMatchObject([
    { type: 'remove', id: 7 },
    { type: 'add', file: { relPath: 'b.flac', hash: 'h2' } },
  ]);
});

test('two moved copies of the same file each keep one id', () => {
  const { ops } = reconcile(
    [track(1, 'x/a.flac', 'h', 500), track(2, 'y/a.flac', 'h', 500)],
    [
      { relPath: 'z/a.flac', size: 500, mtimeMs: 1 },
      { relPath: 'w/a.flac', size: 500, mtimeMs: 1 },
    ],
    { 'z/a.flac': 'h', 'w/a.flac': 'h' },
  );
  expect(ops.map((op) => op.type)).toEqual(['move', 'move']);
  expect(new Set(ops.map((op) => (op.type === 'move' ? op.id : 0)))).toEqual(
    new Set([1, 2]),
  );
});
