import { randomUUID } from 'expo-crypto';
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
  type Version,
} from '@/library/files';
import {
  allDeletedSongs,
  allPlays,
  allSongs,
  deleteDownloads,
  deleteSongs as deleteStoredSongs,
  hasPendingDownloadDeletion,
  removePlays,
  restoreDeletedSongs,
  saveMetadata,
  savePlaylists,
  saveSong,
  storageSelection,
} from '@/library/songs';
import {
  availableStorage,
  requireStorage,
  SdMissing,
  sdVolume,
  type StorageLocation,
} from '@/library/storage-volume';
import { useStorage } from '@/library/use-storage';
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
  type SyncPorts,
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
  | { status: 'sd-missing' }
  | { status: 'moving-storage' }
  | { status: 'failed' };

const syncSnapshot: SyncPorts['syncSnapshot'] = async (pc, heldTrackIds) =>
  withoutDeleted(
    pc,
    await pcSnapshot(pc, heldTrackIds),
    await allDeletedSongs(),
  );

function syncNow(
  pairing: Pairing,
  confirmed: Extract<SyncView, { status: 'ready' }>,
  show: (view: SyncView) => void,
  signal: AbortSignal,
  location: StorageLocation,
) {
  const withLocation = (tracks: readonly Version[]) =>
    tracks.map((track) => ({ ...track, location: track.location ?? location }));
  return runSync(
    {
      findPc: () => findPc(pairing),
      syncSnapshot,
      rememberPcAddresses,
      report: reportProgress,
      reportStorage: (pc) =>
        reportStorage(pc, () => availableStorage(location)),
      newRun: randomUUID,
      checkStorage: () => availableStorage(location),
      freeBytes: () => availableStorage(location).freeBytes,
      reclaimableBytes: (tracks) =>
        reclaimableBytes(withLocation(tracks), location),
      hasFile: (track) => hasFile({ ...track, location }),
      downloadPart: (pc, track, onBytes, signal) =>
        downloadPart(
          track,
          songRequest(pc, track.id),
          onBytes,
          signal,
          location,
        ),
      hashPart: (track) => hashPart(track, location),
      finishPart: (track) => finishPart(track, location),
      keepOnly: (tracks) => keepOnly(withLocation(tracks)),
      coverIds: () => coverIds(location),
      downloadCover: (pc, id) => downloadCover(pc, id, location),
      keepCovers: (ids) => {
        const other =
          location === 'internal' ? sdVolume()?.location : 'internal';
        if (other) keepCovers(new Set(), [other]);
        keepCovers(ids, [location]);
      },
      allSongs,
      saveSong: (track, pcId) => saveSong(track, pcId, location),
      saveMetadata,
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
  const storageChanged = useCallback(() => {
    setView({ status: 'unchecked' });
    onEnd();
  }, [onEnd]);
  const storage = useStorage(busy, storageChanged);
  const storageReady = storage.selection !== undefined;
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
      if (busy.current || !storageReady) return;
      busy.current = true;
      setView({ status: 'looking' });
      let monitor: ReturnType<typeof setInterval> | undefined;
      let location: StorageLocation = 'internal';
      let lostCard = false;
      try {
        const selection = await storageSelection();
        location = selection.location;
        requireStorage(selection);
        if (selection.source) {
          if (!hasPendingDownloadDeletion())
            return setView({ status: 'moving-storage' });
        }
        if (hasPendingDownloadDeletion()) {
          await deleteDownloads(player.stop);
          onEnd();
          if (selection.source) return setView({ status: 'moving-storage' });
        }
        const pairing = await loadPairing();
        if (!pairing) return setView({ status: 'unpaired' });
        if (!(await allowLocalNetwork()))
          return setView({ status: 'no-permission' });

        if (confirmed) {
          await activateKeepAwakeAsync(awakeTag);
          const controller = new AbortController();
          active.current = controller;
          if (location !== 'internal') {
            // oxlint-disable-next-line react-doctor/effect-needs-cleanup -- cleared in this attempt's finally block
            monitor = setInterval(() => {
              try {
                availableStorage(location);
              } catch (error) {
                if (!(error instanceof SdMissing)) throw error;
                lostCard = true;
                controller.abort();
              }
            }, 1000);
          }
          const result = await syncNow(
            pairing,
            confirmed,
            (state) => {
              if (state.status === 'finishing') active.current = undefined;
              setView(state);
            },
            controller.signal,
            location,
          );
          if (lostCard) return setView({ status: 'sd-missing' });
          availableStorage(location);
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
            hasFile: (track) => hasFile({ ...track, location }),
          });
          availableStorage(location);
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
        if (lostCard || error instanceof SdMissing)
          return setView({ status: 'sd-missing' });
        try {
          availableStorage(location);
        } catch (storageError) {
          if (storageError instanceof SdMissing)
            return setView({ status: 'sd-missing' });
          throw storageError;
        }
        console.warn('[sync] failed', error);
        setView({ status: 'failed' });
      } finally {
        clearInterval(monitor);
        busy.current = false;
        if (confirmed) {
          active.current = undefined;
          setCancelling(false);
          void deactivateKeepAwake(awakeTag);
          onEnd();
        }
      }
    },
    [onEnd, storageReady],
  );

  const storageView: SyncView | undefined = storage.missing
    ? { status: 'sd-missing' }
    : storage.selection?.source
      ? { status: 'moving-storage' }
      : undefined;
  return {
    view:
      view.status === 'running' || view.status === 'finishing'
        ? view
        : (storageView ?? view),
    check,
    cancel,
    cancelling,
    lastSyncAt,
    unpair,
    clearDownloads,
    deleteSongs,
    restoreSongs,
    storage,
  };
}
