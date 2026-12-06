import {
  closeSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from 'vitest';

import { saveJson } from './save-json.ts';

// Windows refuses to rename over a file another handle has open, even one that shares delete
test.runIf(process.platform === 'win32')(
  'a save over a file held open fails with the old file whole and no temp file left',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'tonic-save-'));
    const file = join(dir, 'settings.json');
    writeFileSync(file, '{"theme":"mono"}');
    const held = openSync(file, 'r');
    try {
      expect(() => saveJson(file, { theme: 'dark' })).toThrow(
        expect.objectContaining({ code: 'EPERM' }),
      );
    } finally {
      closeSync(held);
    }
    expect(readFileSync(file, 'utf8')).toBe('{"theme":"mono"}');
    expect(readdirSync(dir)).toEqual(['settings.json']);
    saveJson(file, { theme: 'dark' });
    expect(readFileSync(file, 'utf8')).toBe('{"theme":"dark"}');
  },
);
