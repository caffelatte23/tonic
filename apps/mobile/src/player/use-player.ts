import { randomUUID } from 'expo-crypto';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { savePlay } from '@/library/songs';
import { native } from '@/player/native';
import { createPlayer } from '@/player/player';

export const player = createPlayer(native, ({ id: trackId, pcId }, kind) => {
  savePlay({ id: randomUUID(), trackId, kind, at: Date.now(), pcId }).catch(
    (error: unknown) => {
      console.warn(`[player] ${kind} of song ${trackId} not kept`, error);
    },
  );
});

/** The song and whether it plays. It does not change as the song goes on. */
export const usePlayer = () =>
  useSyncExternalStore(player.onState, player.state);

/** Hears the position only while the app is on screen, and once when it comes back. */
function onVisiblePosition(listener: () => void) {
  const stop = player.onPosition(() => {
    if (AppState.currentState === 'active') listener();
  });
  const appState = AppState.addEventListener('change', (next) => {
    if (next === 'active') listener();
  });
  return () => {
    stop();
    appState.remove();
  };
}

export const usePositionMs = () =>
  useSyncExternalStore(onVisiblePosition, player.positionMs);
