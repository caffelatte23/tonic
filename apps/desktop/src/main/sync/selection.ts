import { readFileSync } from 'node:fs';

import {
  emptySelection,
  parseSyncSelection,
  type SyncSelection,
} from '@tonic/core';

import { saveJson } from '../save-json.ts';

export function readSelection(
  file: string,
  missing: SyncSelection | null = null,
): SyncSelection | null {
  try {
    return parseSyncSelection(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? missing : null;
  }
}

/** sync-selection.json; missing or corrupt reads as nothing chosen in the UI. */
export const loadSelection = (file: string) =>
  readSelection(file) ?? emptySelection;

export const saveSelection = (file: string, selection: SyncSelection) =>
  saveJson(file, selection);
