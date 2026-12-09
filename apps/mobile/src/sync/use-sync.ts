import { randomUUID } from 'expo-crypto';
import { Paths } from 'expo-file-system';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useRef, useState } from 'react';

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
import {
  previewSync,
  runSync,
  type PreparedSync,
  type SyncResult,
  type SyncState,
} from '@/sync/run';

import type { Pairing } from '@tonic/core/sync';

export type SyncView =
  | SyncState
  | Exclude<SyncResult, { status: 'changed' }>
  | ({ status: 'ready'; changed?: true } & PreparedSync)
  | { status: 'unpaired' }
  | { status: 'no-permission' }
  | { status: 'failed' };

function syncNow(
  pairing: Pairing,
  confirmed: Extract<SyncView, { status: 'ready' }>,
  show: (view: SyncView) => void,
) {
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
    confirmed,
  );
}

const awakeTag = 'sync';

/** The shared tab state. `onEnd` refreshes the library after each attempt to sync. */
export function useSync(onEnd: () => void) {
  const [view, setView] = useState<SyncView>({ status: 'looking' });
  const busy = useRef(false);

  const check = useCallback(
    async (confirmed?: Extract<SyncView, { status: 'ready' }>) => {
      if (busy.current) return;
      busy.current = true;
      setView({ status: 'looking' });
      try {
        const pairing = await loadPairing();
        if (!pairing) return setView({ status: 'unpaired' });
        if (!(await allowLocalNetwork()))
          return setView({ status: 'no-permission' });

        if (confirmed) {
          await activateKeepAwakeAsync(awakeTag);
          const result = await syncNow(pairing, confirmed, setView);
          setView(
            result.status === 'changed'
              ? { ...result, status: 'ready', changed: true }
              : result,
          );
        } else {
          const pc = await findPc(pairing);
          if (!pc) return setView({ status: 'no-pc' });
          const started = performance.now();
          const plan = await previewSync(pc, {
            allSongs,
            syncSnapshot,
            hasFile,
          });
          setView({ status: 'ready', pcId: pc.pcId, plan });
          console.log(
            `[sync] preview ${Math.round(performance.now() - started)} ms`,
          );
        }
      } catch (error) {
        console.warn('[sync] failed', error);
        setView({ status: 'failed' });
      } finally {
        busy.current = false;
        if (confirmed) {
          void deactivateKeepAwake(awakeTag);
          onEnd();
        }
      }
    },
    [onEnd],
  );

  return { view, check };
}
