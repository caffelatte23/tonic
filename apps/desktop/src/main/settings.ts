import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { parseOrNull } from '@tonic/core';
import { isThemePreference, type ThemePreference } from '@tonic/tokens';
import * as v from 'valibot';

export const settings = v.object({
  theme: v.custom<ThemePreference>(isThemePreference),
});
export type Settings = v.InferOutput<typeof settings>;

const defaults: Settings = { theme: 'system' };

/** Missing, corrupt or unknown values fall back to the defaults instead of failing startup. */
export function parseSettings(text: string): Settings {
  try {
    return parseOrNull(settings, JSON.parse(text)) ?? defaults;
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
