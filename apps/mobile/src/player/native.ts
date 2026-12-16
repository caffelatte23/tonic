import {
  createAudioPlaylist,
  setAudioModeAsync,
  type AudioPlaylistStatus,
} from 'expo-audio';
import { Alert } from 'react-native';

import { artworkFile, playbackFile } from '@/library/files';
import { phoneCovers } from '@/library/native-covers';
import { lockScreenCover } from '@/library/phone-covers';
import { isSynced, type Song } from '@/library/phone-music';
import { sdMissingMessage } from '@/library/storage-volume';

import type { PlayerPorts, SongInfo } from '@/player/player';

let prepared: Promise<void> | undefined;
let cancelArtwork: (() => void) | undefined;
const sourceOf = (track: Song) => ({
  uri: !isSynced(track)
    ? track.uri
    : (playbackFile(track)?.uri ?? 'file:///__tonic_unmounted_sd__'),
});

export const native: PlayerPorts = {
  sdMissing: (track) => isSynced(track) && playbackFile(track) === null,
  showMissingSd: () => Alert.alert(sdMissingMessage),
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

  open(tracks, onEvent) {
    const list = createAudioPlaylist({
      sources: tracks.map(sourceOf),
      updateInterval: 1000,
    });
    cancelArtwork?.();
    const watch = lockScreenCover(phoneCovers.subscribe);
    cancelArtwork = watch;
    function metadataOf({ coverId, coverKey, ...info }: SongInfo) {
      const index = list.currentIndex;
      watch(coverKey, (artworkUrl) => {
        if (list.currentIndex === index)
          list.updateLockScreenMetadata({ ...info, artworkUrl });
      });
      return {
        ...info,
        artworkUrl: coverId ? artworkFile(coverId)?.uri : undefined,
      };
    }
    const statuses = list.addListener(
      'playlistStatusUpdate',
      // `error` comes from the Android side but is missing from the type
      (
        status: AudioPlaylistStatus & { error?: { message: string | null } },
      ) => {
        onEvent({
          finished: status.didJustFinish,
          error: status.error ? (status.error.message ?? 'unknown') : null,
        });
      },
    );
    return {
      status() {
        const { currentIndex, currentTime, playing, isLoaded } =
          list.currentStatus;
        return {
          index: currentIndex,
          positionMs: Math.round(currentTime * 1000),
          playing,
          loaded: isLoaded,
        };
      },
      play: () => list.play(),
      pause: () => list.pause(),
      next: () => list.next(),
      previous: () => list.previous(),
      seek(ms) {
        list.seekTo(ms / 1000).catch((error: unknown) => {
          console.warn('[player] seek failed', error);
        });
      },
      insert: (track, index) => list.insert(sourceOf(track), index),
      remove: (index) => list.remove(index),
      repeatOne(on) {
        list.loop = on ? 'single' : 'none';
      },
      takeControls: (song) =>
        list.setActiveForLockScreen(true, metadataOf(song), {
          showPreviousTrack: true,
          showNextTrack: true,
          showSeekBackward: false,
          showSeekForward: false,
        }),
      describe: (song) => list.updateLockScreenMetadata(metadataOf(song)),
      close() {
        watch();
        statuses.remove();
        // takes it off the lock screen and the sound focus; only `release` frees the ExoPlayer
        list.destroy();
        list.release();
      },
    };
  },
};
