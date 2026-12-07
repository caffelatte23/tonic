import { randomUUID } from 'expo-crypto';
import { Paths } from 'expo-file-system';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useState } from 'react';

import {
  downloadPart,
  finishPart,
  hasFile,
  hashPart,
  keepOnly,
} from '@/library/files';
import { allSongs, saveSong, songTotals } from '@/library/songs';
import {
  allowLocalNetwork,
  findPc,
  loadPairing,
  reportProgress,
  reportStorage,
  songRequest,
  wantedSongs,
} from '@/sync/pc';
import { runSync, type SyncState } from '@/sync/run';

export type SyncView =
  | SyncState
  | { status: 'idle' }
  | { status: 'unpaired' }
  | { status: 'no-permission' }
  | { status: 'failed' };

async function syncNow(show: (view: SyncView) => void): Promise<SyncView> {
  const pairing = await loadPairing();
  if (!pairing) return { status: 'unpaired' };
  if (!(await allowLocalNetwork())) return { status: 'no-permission' };
  return runSync(
    {
      findPc: () => findPc(pairing),
      wantedSongs,
      report: reportProgress,
      reportStorage,
      newRun: randomUUID,
      freeBytes: () => Paths.availableDiskSpace,
      hasFile,
      downloadPart: (pc, track, onBytes) =>
        downloadPart(track, songRequest(pc, track.id), onBytes),
      hashPart,
      finishPart,
      keepOnly,
      allSongs,
      saveSong,
    },
    show,
  );
}

const awakeTag = 'sync';
// outside the hook: one run at a time, whatever the screen does
let running = false;

/** 「同期」: the run's state, and how many songs are on the phone. */
export function useSync() {
  const [view, setView] = useState<SyncView>({ status: 'idle' });
  const [songCount, setSongCount] = useState<number | null>(null);
  const done = 'done' in view ? view.done : 0;

  useEffect(() => {
    songTotals().then(
      ({ count }) => setSongCount(count),
      (error: unknown) => console.warn('[library] not read', error),
    );
  }, [done, view.status]);

  const start = useCallback(async () => {
    if (running) return;
    running = true;
    setView({ status: 'looking' });
    try {
      await activateKeepAwakeAsync(awakeTag);
      setView(await syncNow(setView));
    } catch (error) {
      console.warn('[sync] failed', error);
      setView({ status: 'failed' });
    } finally {
      running = false;
      void deactivateKeepAwake(awakeTag);
    }
  }, []);

  return { view, songCount, start };
}
