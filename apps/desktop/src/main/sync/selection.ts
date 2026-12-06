import { readFileSync } from 'node:fs';

import {
  emptySelection,
  parseSyncSelection,
  type SyncSelection,
} from '@tonic/core';

import { saveJson } from '../save-json.ts';

/** sync-selection.json; missing or corrupt reads as nothing chosen. */
export function loadSelection(file: string): SyncSelection {
  try {
    return (
      parseSyncSelection(JSON.parse(readFileSync(file, 'utf8'))) ??
      emptySelection
    );
  } catch {
    return emptySelection;
  }
}

export const saveSelection = (file: string, selection: SyncSelection) =>
  saveJson(file, selection);
