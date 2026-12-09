import { randomUUID } from 'expo-crypto';
import { Paths } from 'expo-file-system';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useState } from 'react';

import {
  coverIds,
  downloadPart,
  finishPart,
  hasFile,
  hashPart,
  keepCovers,
  keepOnly,
} from '@/library/files';
import {
  allPlays,
  allSongs,
  removePlays,
  removeSongs,
  saveMetadata,
  savePlaylists,
  saveSong,
} from '@/library/songs';
import {
  allowLocalNetwork,
  downloadCover,
  findPc,
  loadPairing,
  reportProgress,
  reportStorage,
  sendPlays,
  songRequest,
  syncSnapshot,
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
      syncSnapshot,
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
      coverIds,
      downloadCover,
      keepCovers,
      allSongs,
      saveSong,
      saveMetadata,
      removeSongs,
      savePlaylists,
      allPlays,
      sendPlays,
      removePlays,
    },
    show,
  );
}

const awakeTag = 'sync';
// outside the hook: one run at a time, whatever the screen does
let running = false;

/** 「同期」: the run's state. `onEnd` is called after each run, whatever came of it. */
export function useSync(onEnd: () => void) {
  const [view, setView] = useState<SyncView>({ status: 'idle' });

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
      onEnd();
    }
  }, [onEnd]);

  /** Takes a finished run off the screen; one with songs missing stays until the next run. */
  const dismiss = useCallback(
    () =>
      setView((now) =>
        now.status === 'done' && now.failed === 0 ? { status: 'idle' } : now,
      ),
    [],
  );

  return { view, start, dismiss };
}
