import { randomUUID } from 'expo-crypto';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import Storage from 'expo-sqlite/kv-store';
import { useCallback, useRef, useState } from 'react';
import { Alert, Platform } from 'react-native';

import {
  songFile,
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
  pendingPhonePlays,
  confirmPhonePlays,
  allPlays,
  allSongs,
  deleteDownloads,
  deleteSongs as deleteStoredSongs,
  hasPendingDownloadDeletion,
  removePlays,
  restoreMovedSong,
  restoreDeletedSongs,
  saveMetadata,
  allDrafts,
  editDraft,
  takePlaylistEdits,
  removePlaylistEdit,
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
import { nativeMusic } from '@/library/use-phone-music';
import { useStorage } from '@/library/use-storage';
import { player } from '@/player/use-player';
import { finishMoves, moveSongs, type Move } from '@/sync/move';
import {
  allowLocalNetwork,
  idsByHash,
  missingOnPc,
  uploadSong,
  downloadCover,
  findPc,
  forgetPairing,
  loadPairing,
  rememberPcAddresses,
  reportProgress,
  reportStorage,
  sendPlaylist,
  sendPlaylistEdit,
  phoneTrackIds,
  sendPlays,
  songRequest,
  syncSnapshot as pcSnapshot,
} from '@/sync/pc';
import {
  bring,
  heldTrackIds,
  previewSync,
  runSync,
  withoutDeleted,
  type PreparedSync,
  type SyncPorts,
  type SyncResult,
  type SyncState,
} from '@/sync/run';

import type { PhoneSong } from '@/library/phone-music';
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

function transfer(location: StorageLocation) {
  return {
    checkStorage: () => availableStorage(location),
    hasFile: (track) => hasFile({ ...track, location }),
    downloadPart: (pc, track, onBytes, signal) =>
      downloadPart(track, songRequest(pc, track.id), onBytes, signal, location),
    hashPart: (track) => hashPart(track, location),
    finishPart: (track) => finishPart(track, location),
    saveSong: (track, pcId) => saveSong(track, pcId, location),
  } satisfies Parameters<typeof bring>[0];
}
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

      freeBytes: () => availableStorage(location).freeBytes,
      reclaimableBytes: (tracks) =>
        reclaimableBytes(withLocation(tracks), location),
      ...transfer(location),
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

      saveMetadata,
      savePlaylists,
      drafts: {
        allDrafts,
        editDraft,
        sendPlaylist,
        notify: (message) => Alert.alert('同期', message),
      },
      playlistEdits: {
        takePlaylistEdits,
        removePlaylistEdit,
        sendPlaylistEdit,
        notify: (message) => Alert.alert('同期', message),
      },
      phonePlays: { pendingPhonePlays, confirmPhonePlays, phoneTrackIds },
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
export function useSync(onEnd: () => void, phone: PhoneSong[]) {
  const [outgoing, setOutgoing] = useState<{
    songs: PhoneSong[];
    message?: string;
    sending?: boolean;
  }>();

  const [lastSyncAt, setLastSyncAt] = useState(() => {
    const time = Number(Storage.getItemSync(lastSyncKey));
    return Number.isFinite(time) && time > 0 ? time : null;
  });
  const [view, setView] = useState<SyncView>({ status: 'unchecked' });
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
      setOutgoing(undefined);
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
          if (phone.length) {
            const result = await missingOnPc(pc, phone).catch(
              () => 'PC の曲を確認できませんでした。',
            );
            setOutgoing(
              typeof result === 'string'
                ? { songs: [], message: result }
                : { songs: result },
            );
          }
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
    [onEnd, storageReady, phone],
  );

  async function send() {
    if (busy.current || view.status !== 'ready' || !outgoing?.songs.length)
      return;
    busy.current = true;
    const controller = new AbortController();
    active.current = controller;
    let done = 0;
    const progress = (message: string) =>
      setOutgoing({ songs: [], sending: true, message });
    progress('PC に送る曲を確認しています…');
    try {
      await activateKeepAwakeAsync(awakeTag);
      const pairing = await loadPairing();
      const pc = pairing?.pcId === view.pcId && (await findPc(pairing));
      if (!pc) throw new Error('PC unavailable');
      const selected = new Set(phone);
      const songs = await missingOnPc(
        pc,
        outgoing.songs.filter((song) => selected.has(song)),
      );
      if (typeof songs === 'string')
        return setOutgoing({ songs: [], message: songs });
      for (const song of songs) {
        progress(`PC に送信中：${done} / ${songs.length} 曲`);
        // oxlint-disable-next-line react-doctor/async-await-in-loop -- keep one file in flight so cancel stops the transfer
        await uploadSong(
          pc,
          song,
          controller.signal,
          // oxlint-disable-next-line react-doctor/async-await-in-loop -- unknown sizes need an integrity check
          song.size === null ? await nativeMusic().sha256(song.uri) : undefined,
        );
        done++;
      }
      setOutgoing({
        songs: [],
        message: done
          ? `PC に ${done} 曲送りました。`
          : 'PC にないスマホの曲：0 曲',
      });
    } catch {
      setOutgoing({
        songs: outgoing.songs,
        message:
          (controller.signal.aborted
            ? '送信を中止しました。'
            : '送信できませんでした。') + `（${done} 曲送信済み）`,
      });
    } finally {
      active.current = undefined;
      busy.current = false;
      setCancelling(false);
      void deactivateKeepAwake(awakeTag);
    }
  }

  const [pending, setPending] = useState<Move[]>(() =>
    JSON.parse(Storage.getItemSync('moves') ?? '[]'),
  );
  const [moving, setMoving] = useState('');
  const [result, setResult] = useState('');
  const [confirming, setConfirming] = useState(false);
  function persist(records: Move[]) {
    Storage.setItemSync('moves', JSON.stringify(records));
    setPending(records);
  }
  const verified = pending.filter((move) => move.verifiedPcId);
  const interrupted = pending.filter((move) => !move.verifiedPcId);
  async function move(chosen?: PhoneSong[], records = pending) {
    if (busy.current) {
      setResult('同期が終わってからもう一度お試しください。');
      return;
    }
    busy.current = true;
    const controller = new AbortController();
    active.current = controller;
    setMoving(chosen ? 'PC を探しています…' : '元のファイルを確認中…');
    setResult('');
    let count = 0;
    let reason = 'ペアリングした PC に接続できません。';
    try {
      await activateKeepAwakeAsync(awakeTag);
      const pairing = chosen && (await loadPairing());
      const pc =
        pairing && (await allowLocalNetwork()) && (await findPc(pairing));
      if (chosen && !pc) return;
      reason = '保存場所と空き容量を確認してください。';
      const selection = await storageSelection();
      if (selection.source || hasPendingDownloadDeletion()) return;
      const { location } = selection;
      requireStorage(selection);
      const stored = await allSongs();
      let rows = stored;

      const native = nativeMusic();
      const check = () => {
        if (controller.signal.aborted) throw new Error('Cancelled');
      };
      const local = {
        persist,
        progress: setMoving,
        hash: (uri: string) => native.sha256(uri),
        async originals() {
          const scan = await native.read(null);
          if (!scan) throw new Error('Missing scan');
          return scan.songs;
        },
        async storedHash(record: Move) {
          const row = rows.find(
            (song) =>
              song.id === record.trackId &&
              song.pcId === (record.verifiedPcId ?? (pc && pc.pcId)),
          );
          if (!row || row.hash !== record.sha256) return null;
          return songFile(row)?.digest('SHA-256');
        },
        trash(records: Move[]) {
          availableStorage(location);
          reason = 'ゴミ箱に移せませんでした。もう一度お試しください。';
          active.current = undefined;
          setConfirming(true);
          return native.trash(JSON.stringify(records));
        },
      };
      if (!chosen) {
        reason = 'ファイルを確認できませんでした。もう一度お試しください。';
        count = await finishMoves(verified, records, local, check);
      } else if (pc) {
        const have = new Set(
          stored
            .filter((row) => row.pcId === pc.pcId && hasFile(row))
            .map((row) => row.hash),
        );
        const needed = chosen.reduce(
          (sum, song) =>
            sum +
            (records.some(
              (record) => record.uri === song.uri && have.has(record.sha256),
            )
              ? 0
              : (song.size ?? 0)),
          0,
        );
        if (needed > availableStorage(location).freeBytes) return;
        reason = '通信または保存に失敗しました。もう一度お試しください。';
        count = await moveSongs(
          chosen,
          records,
          {
            ...local,
            pcId: pc.pcId,
            lookup: (hashes) => idsByHash(pc, hashes),
            upload: (song, hash) =>
              uploadSong(pc, song, controller.signal, hash),
            async save(moves) {
              const ids = new Set(moves.map((record) => record.trackId!));
              const list = await pcSnapshot(pc, [
                ...new Set([...heldTrackIds(pc, stored), ...ids]),
              ]);
              const tracks = new Map(
                [...list.tracks, ...(list.metadataOnly ?? [])].map((track) => [
                  track.id,
                  track,
                ]),
              );
              let done = 0;
              for (const id of ids) {
                check();
                const track = tracks.get(id);
                if (
                  !track ||
                  moves.some(
                    (record) =>
                      record.trackId === id && record.sha256 !== track.hash,
                  )
                )
                  throw new Error('Different song');
                if (
                  !hasFile({ ...track, location }) &&
                  track.size > availableStorage(location).freeBytes
                )
                  throw new Error('No space');
                setMoving('保存中：' + done + ' / ' + ids.size + ' 曲');
                // oxlint-disable-next-line react-doctor/async-await-in-loop -- one download at a time
                await bring(
                  transfer(location),
                  pc,
                  track,
                  () => {},
                  check,
                  controller.signal,
                );
                // oxlint-disable-next-line react-doctor/async-await-in-loop -- only after the row is saved
                await restoreMovedSong(id, pc.pcId, pc.legacyPcId);
                done++;
              }
              rows = await allSongs();
            },
          },
          controller.signal,
        );
      }
      reason =
        Platform.OS === 'android' && Platform.Version < 30
          ? 'この Android ではゴミ箱に移せません。'
          : 'ファイルが変わったか、ゴミ箱への移動が許可されませんでした。';
    } catch (error) {
      console.warn('[move]', error);
    } finally {
      if (controller.signal.aborted) reason = '中止しました。';
      const total = chosen?.length ?? verified.length;
      setResult(
        count +
          (chosen ? ' 曲を移しました。' : ' 曲をゴミ箱へ移しました。') +
          (total - count) +
          ' 曲は元のファイルを残しました。' +
          (count < total ? reason : ''),
      );
      setMoving('');
      setConfirming(false);
      active.current = undefined;
      busy.current = false;
      setCancelling(false);
      setView({ status: 'unchecked' });
      void deactivateKeepAwake(awakeTag);
      onEnd();
    }
  }
  const storageView: SyncView | undefined = storage.missing
    ? { status: 'sd-missing' }
    : storage.selection?.source
      ? { status: 'moving-storage' }
      : undefined;
  return {
    busy,
    invalidate: storageChanged,
    view:
      view.status === 'running' || view.status === 'finishing'
        ? view
        : (storageView ?? view),
    check,
    outgoing,
    move,
    moving,
    confirming,
    result,
    pending: interrupted,
    originals: verified.length,
    retryTrash: () => move(),
    resume(scanned: PhoneSong[]) {
      if (busy.current) return;
      const songs = new Map(scanned.map((song) => [song.uri, song]));
      const remaining = interrupted.filter((record) => songs.has(record.uri));
      const records = [...verified, ...remaining];
      persist(records);
      if (remaining.length)
        void move(
          remaining.map((record) => songs.get(record.uri)!),
          records,
        );
      else setResult('元のファイルが見つかりませんでした。');
    },
    dismiss: () => setResult(''),
    send,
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
