import { expect, test } from 'vitest';

import { mp4Notice, mp4RenameResult, mp4Scope } from './phone-music';

test('名前を変えなかった曲はキャンセルした分も含めて知らせる', () => {
  expect(mp4RenameResult(2, 1)).toBe(
    '1 曲の名前を変えました。1 曲はスキップしました。',
  );
  expect(mp4RenameResult(2, 0)).toBe(
    '0 曲の名前を変えました。2 曲はスキップしました。',
  );
});

const files = ['Music/', 'Music/Sub/', 'Music2/'].map((relativePath) => ({
  volume: 'sd',
  relativePath,
  uri: relativePath,
}));
files.push({ ...files[0]!, volume: 'other' });
test('only selected folders on the selected volume count', () => {
  const scope = { mode: 'folders' as const, folders: ['sd/Music/'] };
  expect(mp4Scope(scope)).toEqual(scope.folders);
  expect(mp4Notice(files, scope)).toEqual({
    matches: files.slice(0, 2),
    text: '拡張子が .mp4 の曲が 2 曲あります。.m4a に変えると取り込めます',
  });
  expect(mp4Notice(files, { mode: 'folders', folders: [] })).toBeNull();
});
test('off ignores saved folders and all counts every volume', () => {
  const off = { mode: 'off' as const, folders: ['sd/'] };
  expect(mp4Scope(off)).toEqual([]);
  expect(mp4Notice(files, off)).toBeNull();
  const all = { ...off, mode: 'all' as const };
  expect(mp4Scope(all)).toBeNull();
  expect(mp4Notice(files, all)?.matches).toHaveLength(4);
});
