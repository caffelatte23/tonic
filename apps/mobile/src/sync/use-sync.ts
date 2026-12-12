import { randomUUID } from 'expo-crypto';
import { Paths } from 'expo-file-system';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import Storage from 'expo-sqlite/kv-store';
import { useCallback, useRef, useState } from 'react';

import {
  coverIds,
  downloadPart,
  finishPart,
  hasFile,
  hashPart,
  keepCovers,
  keepOnly,
  reclaimableBytes,
} from '@/library/files';
import {
  allDeletedSongs,
  allPlays,
  allSongs,
  deleteDownloads,
  deleteSongs as deleteStoredSongs,
  hasPendingDownloadDeletion,
  removePlays,
  removeSongs,
  restoreDeletedSongs,
  saveMetadata,
  savePlaylists,
  saveSong,
} from '@/library/songs';
import { player } from '@/player/use-player';
import {
  allowLocalNetwork,
  downloadCover,
  findPc,
  forgetPairing,
  loadPairing,
  rememberPcAddresses,
  reportProgress,
  reportStorage,
  sendPlays,
  songRequest,
  syncSnapshot as pcSnapshot,
} from '@/sync/pc';
import {
  previewSync,
  runSync,
  withoutDeleted,
  type PreparedSync,
  type SyncResult,
  type SyncState,
} from '@/sync/run';

import type { SongId } from '@/library/song-id';
import type { Pairing } from '@tonic/core/sync';

export type SyncView =
  | SyncState
  | Exclude<SyncResult, { status: 'changed' }>
  | ({ status: 'ready'; pcName: string; changed?: true } & PreparedSync)
  | { status: 'unchecked' }
  | { status: 'unpaired' }
  | { status: 'no-permission' }
  | { status: 'failed' };

const syncSnapshot = async (pc: Pairing) =>
  withoutDeleted(pc, await pcSnapshot(pc), await allDeletedSongs());

function syncNow(
  pairing: Pairing,
  confirmed: Extract<SyncView, { status: 'ready' }>,
  show: (view: SyncView) => void,
  signal: AbortSignal,
) {
  return runSync(
    {
      findPc: () => findPc(pairing),
      syncSnapshot,
      rememberPcAddresses,
      report: reportProgress,
      reportStorage,
      newRun: randomUUID,
      freeBytes: () => Paths.availableDiskSpace,
      reclaimableBytes,
      hasFile,
      downloadPart: (pc, track, onBytes, signal) =>
        downloadPart(track, songRequest(pc, track.id), onBytes, signal),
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
    signal,
  );
}

const awakeTag = 'sync';
const lastSyncKey = 'lastSyncAt';

/** The shared tab state. `onEnd` refreshes the library after each attempt to sync. */
export function useSync(onEnd: () => void) {
  const [lastSyncAt, setLastSyncAt] = useState(() => {
    const time = Number(Storage.getItemSync(lastSyncKey));
    return Number.isFinite(time) && time > 0 ? time : null;
  });
  const [view, setView] = useState<SyncView>({ status: 'looking' });
  const busy = useRef(false);
  const active = useRef<AbortController | undefined>(undefined);
  const [cancelling, setCancelling] = useState(false);
  const cancel = useCallback(() => {
    const controller = active.current;
    if (!controller || controller.signal.aborted) return;
    setCancelling(true);
    controller.abort();
  }, []);

  const unpair = async () => {
    if (busy.current) return false;
    busy.current = true;
    try {
      await forgetPairing();
      setView({ status: 'unpaired' });
      return true;
    } finally {
      busy.current = false;
    }
  };

  /** Not while something syncs, and what was checked before has to be checked again. */
  const changeSongs = async (change: () => Promise<void>) => {
    if (busy.current) return false;
    busy.current = true;
    try {
      await change();
      return true;
    } finally {
      setView({ status: 'unchecked' });
      onEnd();
      busy.current = false;
    }
  };
  const clearDownloads = () => changeSongs(() => deleteDownloads(player.stop));
  const deleteSongs = (ids: readonly SongId[]) =>
    changeSongs(() => deleteStoredSongs(ids, () => player.removeDeleted(ids)));
  const restoreSongs = () => changeSongs(restoreDeletedSongs);

  const check = useCallback(
    async (confirmed?: Extract<SyncView, { status: 'ready' }>) => {
      if (busy.current) return;
      busy.current = true;
      setView({ status: 'looking' });
      try {
        if (hasPendingDownloadDeletion()) {
          await deleteDownloads(player.stop);
          onEnd();
        }
        const pairing = await loadPairing();
        if (!pairing) return setView({ status: 'unpaired' });
        if (!(await allowLocalNetwork()))
          return setView({ status: 'no-permission' });

        if (confirmed) {
          await activateKeepAwakeAsync(awakeTag);
          const controller = new AbortController();
          active.current = controller;
          const result = await syncNow(
            pairing,
            confirmed,
            (state) => {
              if (
                state.status === 'finishing' ||
                (state.status === 'running' && !state.cancellable)
              )
                active.current = undefined;
              setView(state);
            },
            controller.signal,
          );
          if (result.status === 'done' && result.failed === 0) {
            const time = Date.now();
            setLastSyncAt(time);
            try {
              Storage.setItemSync(lastSyncKey, String(time));
            } catch (error) {
              console.warn('[sync] last sync time not kept', error);
            }
          }
          setView(
            result.status === 'changed'
              ? {
                  ...result,
                  status: 'ready',
                  pcName: pairing.pcName,
                  changed: true,
                }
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
          setView({
            status: 'ready',
            pcId: pc.pcId,
            pcName: pc.pcName,
            plan,
          });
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
          active.current = undefined;
          setCancelling(false);
          void deactivateKeepAwake(awakeTag);
          onEnd();
        }
      }
    },
    [onEnd],
  );

  return {
    view,
    check,
    cancel,
    cancelling,
    lastSyncAt,
    unpair,
    clearDownloads,
    deleteSongs,
    restoreSongs,
  };
}
