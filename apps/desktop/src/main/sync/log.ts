import { readFileSync } from 'node:fs';

import { parseOrNull } from '@tonic/core';
import { syncProgress, type SyncProgress } from '@tonic/core/sync';
import * as v from 'valibot';

import { saveJson } from '../save-json.ts';

import type { SyncRun } from '../../preload/bridge.ts';

const syncRun = v.object({
  ...syncProgress.entries,
  device: v.string(),
  startedAt: v.number(),
  at: v.number(),
});

const maxRuns = 50;

/** sync-log.json; missing or corrupt reads as empty. */
function load(file: string): SyncRun[] {
  try {
    return (
      parseOrNull(v.array(syncRun), JSON.parse(readFileSync(file, 'utf8'))) ??
      []
    );
  } catch {
    return [];
  }
}

/** The last `maxRuns` runs, newest first. */
export function openLog(file: string) {
  let runs = load(file);
  return {
    runs: () => runs,

    /** Takes a phone's report. The file is written when a run starts and when it ends, not in between. */
    report(device: string, progress: SyncProgress) {
      const known = runs.find(({ run }) => run === progress.run);
      // reports can arrive out of order: a run that ended stays ended
      if (known && known.state !== 'running') return;
      const at = Date.now();
      const entry = {
        ...progress,
        device,
        startedAt: known?.startedAt ?? at,
        at,
      };
      runs = known
        ? runs.map((run) => (run === known ? entry : run))
        : [entry, ...runs].slice(0, maxRuns);
      if (known && entry.state === 'running') return;
      try {
        saveJson(file, runs);
      } catch (error) {
        console.error('[sync] log not saved', error);
      }
    },
  };
}
