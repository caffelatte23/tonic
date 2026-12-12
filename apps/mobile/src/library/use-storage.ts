import { useCallback, useEffect, useState, type RefObject } from 'react';
import { AppState } from 'react-native';

import { moveDownloads } from '@/library/move-downloads';
import {
  deleteDownloads,
  hasPendingDownloadDeletion,
  storageSelection,
  type StorageSelection,
} from '@/library/songs';
import {
  availableStorage,
  sdVolume,
  SdMissing,
  type StorageLocation,
} from '@/library/storage-volume';
import { player } from '@/player/use-player';

export function useStorage(busyRef: RefObject<boolean>, changed: () => void) {
  const [selection, setSelection] = useState<StorageSelection>();
  const [internal, setInternal] = useState(
    () => availableStorage('internal').freeBytes,
  );
  const [sd, setSd] = useState(sdVolume);
  const [progress, setProgress] = useState<{ done: number; total: number }>();

  const refreshSpace = useCallback(() => {
    setInternal(availableStorage('internal').freeBytes);
    const next = sdVolume();
    setSd((before) =>
      before?.location === next?.location &&
      before?.freeBytes === next?.freeBytes
        ? before
        : next,
    );
  }, []);

  const change = useCallback(
    async (target?: StorageLocation) => {
      if (busyRef.current) return false;
      busyRef.current = true;
      try {
        const saved = await storageSelection();
        setSelection(saved);
        if (hasPendingDownloadDeletion()) {
          await deleteDownloads(player.stop);
          if (hasPendingDownloadDeletion()) throw new SdMissing();
        }
        const destination = target ?? saved.location;
        if (saved.source && saved.location !== destination) return false;
        await moveDownloads(
          saved,
          destination,
          (done, total) => {
            setSelection({
              location: destination,
              source: saved.source ?? saved.location,
            });
            setProgress({ done, total });
          },
          player.refresh,
        );
        return true;
      } finally {
        try {
          setSelection(await storageSelection());
          refreshSpace();
        } finally {
          setProgress(undefined);
          busyRef.current = false;
          changed();
        }
      }
    },
    [busyRef, changed, refreshSpace],
  );

  const mounted = sd?.location;
  useEffect(() => {
    let cancelled = false;
    void storageSelection()
      .then((saved) => {
        if (cancelled) return;
        setSelection(saved);
        if (saved.source || hasPendingDownloadDeletion()) return change();
      })
      .catch((error: unknown) => {
        if (!(error instanceof SdMissing))
          console.warn('[library] move paused', error);
      });
    return () => {
      cancelled = true;
    };
  }, [change, mounted]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshSpace();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') refreshSpace();
    }, 2000);
    return () => {
      listener.remove();
      clearInterval(timer);
    };
  }, [refreshSpace]);

  const missing = [selection?.location, selection?.source].some(
    (place) => place && place !== 'internal' && place !== mounted,
  );
  return { selection, internal, sd, progress, change, missing };
}
