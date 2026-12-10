import { readFileSync } from 'node:fs';

import { parseOrNull } from '@tonic/core';
import { isThemePreference, type ThemePreference } from '@tonic/tokens';
import * as v from 'valibot';

import { saveJson } from './save-json.ts';

export const volume = v.pipe(
  v.number(),
  v.safeInteger(),
  v.minValue(0),
  v.maxValue(100),
);
const settings = v.object({
  theme: v.fallback(v.custom<ThemePreference>(isThemePreference), 'system'),
  volume: v.fallback(volume, 100),
  audioDevice: v.fallback(v.pipe(v.string(), v.nonEmpty()), 'auto'),
  audioDeviceDescription: v.fallback(v.optional(v.string()), undefined),
});
export type Settings = v.InferOutput<typeof settings>;

const defaults: Settings = {
  theme: 'system',
  volume: 100,
  audioDevice: 'auto',
};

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

export const saveSettings = (file: string, value: Settings) =>
  saveJson(file, value);
