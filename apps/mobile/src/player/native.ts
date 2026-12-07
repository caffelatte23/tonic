import {
  createAudioPlaylist,
  setAudioModeAsync,
  type AudioPlaylistStatus,
} from 'expo-audio';

import { songFile } from '@/library/files';

import type { PlayerPorts } from '@/player/player';
import type { SyncTrack } from '@tonic/core/sync';

let prepared: Promise<void> | undefined;
const sourceOf = (track: SyncTrack) => ({ uri: songFile(track).uri });

export const native: PlayerPorts = {
  // not at app start: it also resets the phone's call sound route, so it waits until there is something to play
  prepare: () =>
    (prepared ??= setAudioModeAsync({
      interruptionMode: 'doNotMixPersistent',
      shouldPlayInBackground: true,
      playsInSilentMode: true,
    }).catch((error: unknown) => {
      console.warn('[player] audio mode not set', error);
      prepared = undefined;
    })),

  open(tracks, onStatus) {
    const list = createAudioPlaylist({
      sources: tracks.map(sourceOf),
      updateInterval: 1000,
    });
    const statuses = list.addListener(
      'playlistStatusUpdate',
      // `error` comes from the Android side but is missing from the type
      (
        status: AudioPlaylistStatus & { error?: { message: string | null } },
      ) => {
        onStatus({
          index: status.currentIndex,
          count: status.trackCount,
          positionMs: Math.round(status.currentTime * 1000),
          playing: status.playing,
          buffering: status.isBuffering,
          loaded: status.isLoaded,
          finished: status.didJustFinish,
          error: status.error ? (status.error.message ?? 'unknown') : null,
        });
      },
    );
    return {
      play: () => list.play(),
      pause: () => list.pause(),
      next: () => list.next(),
      previous: () => list.previous(),
      seek(ms) {
        list.seekTo(ms / 1000).catch((error: unknown) => {
          console.warn('[player] seek failed', error);
        });
      },
      add(track, end) {
        if (end === 'front') list.insert(sourceOf(track), 0);
        else list.add(sourceOf(track));
      },
      takeControls: (song) =>
        list.setActiveForLockScreen(true, song, {
          showPreviousTrack: true,
          showNextTrack: true,
          showSeekBackward: false,
          showSeekForward: false,
        }),
      describe: (song) => list.updateLockScreenMetadata(song),
      close() {
        statuses.remove();
        // takes it off the lock screen and the sound focus; only `release` frees the ExoPlayer
        list.destroy();
        list.release();
      },
    };
  },
};
