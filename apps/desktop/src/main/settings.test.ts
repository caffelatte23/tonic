import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from 'vitest';

import { loadSettings, parseSettings, saveSettings } from './settings.ts';

test.each(['', 'not json', 'null', '[]', '{}', '{"theme":"light"}'])(
  'parseSettings falls back to system for %j',
  (text) => {
    expect(parseSettings(text)).toEqual({
      theme: 'system',
      volume: 100,
      audioDevice: 'auto',
    });
  },
);

test('saved preferences read back, and only settings.json is left', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tonic-settings-'));
  const file = join(dir, 'nested', 'settings.json');
  expect(loadSettings(file)).toEqual({
    theme: 'system',
    volume: 100,
    audioDevice: 'auto',
  });

  const mono = {
    theme: 'mono',
    volume: 0,
    audioDevice: 'wasapi/headphones',
    audioDeviceDescription: 'Headphones',
  } as const;
  saveSettings(file, mono);
  expect(loadSettings(file)).toEqual(mono);
  const dark = { theme: 'dark', volume: 37, audioDevice: 'auto' } as const;
  saveSettings(file, dark);

  expect(loadSettings(file)).toEqual(dark);
  expect(readdirSync(join(dir, 'nested'))).toEqual(['settings.json']);
});

test.each([
  '{"theme":"mono"}',
  '{"theme":"mono","volume":101}',
  '{"theme":"mono","volume":-1}',
  '{"theme":"mono","volume":"50"}',
  '{"theme":"mono","volume":null}',
])(
  'missing or invalid volume falls back to 100 while keeping the theme in %s',
  (text) => {
    expect(parseSettings(text)).toEqual({
      theme: 'mono',
      volume: 100,
      audioDevice: 'auto',
    });
  },
);

test('a corrupt file reads as system at volume 100', () => {
  const file = join(
    mkdtempSync(join(tmpdir(), 'tonic-settings-')),
    'settings.json',
  );
  writeFileSync(file, '{"theme":');
  expect(loadSettings(file)).toEqual({
    theme: 'system',
    volume: 100,
    audioDevice: 'auto',
  });
});
