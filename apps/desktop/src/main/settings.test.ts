import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from 'vitest';

import { loadSettings, parseSettings, saveSettings } from './settings.ts';

test.each(['', 'not json', 'null', '[]', '{}', '{"theme":"light"}'])(
  'parseSettings falls back to system for %j',
  (text) => {
    expect(parseSettings(text)).toEqual({ theme: 'system' });
  },
);

test('a saved theme reads back, and only settings.json is left', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tonic-settings-'));
  const file = join(dir, 'nested', 'settings.json');
  expect(loadSettings(file)).toEqual({ theme: 'system' });

  saveSettings(file, { theme: 'mono' });
  saveSettings(file, { theme: 'dark' });

  expect(loadSettings(file)).toEqual({ theme: 'dark' });
  expect(readdirSync(join(dir, 'nested'))).toEqual(['settings.json']);
});

test('a corrupt file reads as system', () => {
  const file = join(
    mkdtempSync(join(tmpdir(), 'tonic-settings-')),
    'settings.json',
  );
  writeFileSync(file, '{"theme":');
  expect(loadSettings(file)).toEqual({ theme: 'system' });
});
