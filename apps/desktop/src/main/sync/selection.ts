import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import {
  emptySelection,
  parseSyncSelection,
  type SyncSelection,
} from '@tonic/core';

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

/** Same temp-file-then-rename as settings.json: a crash mid-write never leaves a half file. */
export function saveSelection(file: string, selection: SyncSelection) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(selection));
  renameSync(`${file}.tmp`, file);
}
