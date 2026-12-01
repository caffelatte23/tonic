import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import type { ThemePreference } from '@tonic/tokens';

export type Settings = { theme: ThemePreference };

const defaults: Settings = { theme: 'system' };
const themePreferences: readonly unknown[] = [
  'system',
  'dark',
  'mono',
] satisfies ThemePreference[];

export function isThemePreference(value: unknown): value is ThemePreference {
  return themePreferences.includes(value);
}

/** Missing, corrupt or unknown values fall back to the defaults instead of failing startup. */
export function parseSettings(text: string): Settings {
  try {
    const theme: unknown = JSON.parse(text)?.theme;
    return isThemePreference(theme) ? { theme } : defaults;
  } catch {
    return defaults;
  }
}

export function loadSettings(file: string): Settings {
  try {
    return parseSettings(readFileSync(file, 'utf8'));
  } catch {
    return defaults;
  }
}

/** Writes a temp file and renames it over the old one, so a crash mid-write never leaves a half file. */
export function saveSettings(file: string, settings: Settings) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(settings));
  renameSync(`${file}.tmp`, file);
}
