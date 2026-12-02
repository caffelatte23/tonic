import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, expect, test } from 'vitest';

import { unscannedTempName, walk } from './scan.ts';

const root = mkdtempSync(join(tmpdir(), 'tonic-scan-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test('a file being written under an unscanned temp name is not walked as a song', async () => {
  writeFileSync(join(root, 'song.mp3'), '');
  writeFileSync(join(root, unscannedTempName()), '');

  const { files } = await walk(root, ['']);
  expect(files.map((file) => file.relPath)).toEqual(['song.mp3']);
});
