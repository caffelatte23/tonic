import { contextBridge, ipcRenderer } from 'electron';

import type {
  AudioOutputView,
  Bridge,
  ImportProgress,
  PlayerView,
  QueueView,
} from './bridge.ts';
import type { ThemePreference } from '@tonic/tokens';

// main validated the setting before passing it in additionalArguments
const themeArg = '--tonic-theme=';
const initialTheme = process.argv
  .find((arg) => arg.startsWith(themeArg))
  ?.slice(themeArg.length) as ThemePreference;

/** Keeps the latest message on `channel`, so a listener that subscribes later gets it at once. */
function latest<T>(channel: string) {
  let last: T | undefined;
  const listeners = new Set<(value: T) => void>();
  ipcRenderer.on(channel, (_event, value: T) => {
    last = value;
    for (const listener of listeners) listener(value);
  });
  return (listener: (value: T) => void) => {
    if (last !== undefined) listener(last);
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
}

contextBridge.exposeInMainWorld('tonic', {
  initialTheme,
  setTheme: async (pref) => {
    await ipcRenderer.invoke('theme:set', pref);
  },
  library: () => ipcRenderer.invoke('library:get'),
  pickFolder: () => ipcRenderer.invoke('library:pick-folder'),
  addFolder: (path) => ipcRenderer.invoke('library:add-folder', path),
  removeFolder: (path) => ipcRenderer.invoke('library:remove-folder', path),
  checkFolders: () => ipcRenderer.invoke('library:check-folders'),
  onImportProgress: latest<ImportProgress | null>('library:import-progress'),
  editTags: (ids, edit) => ipcRenderer.invoke('library:edit-tags', ids, edit),
  lookupReleases: (ids, query) =>
    ipcRenderer.invoke('library:lookup-releases', ids, query),
  previewReleaseCover: (id) =>
    ipcRenderer.invoke('library:preview-release-cover', id),
  saveLookupTags: (id, edits) =>
    ipcRenderer.invoke('library:save-lookup-tags', id, edits),
  pickCover: () => ipcRenderer.invoke('library:pick-cover'),
  createPlaylist: (name, trackIds) =>
    ipcRenderer.invoke('library:create-playlist', name, trackIds),
  createSmartPlaylist: (name, query) =>
    ipcRenderer.invoke('library:create-smart-playlist', name, query),
  setSmartQuery: (id, query) =>
    ipcRenderer.invoke('library:set-smart-query', id, query),
  renamePlaylist: (id, name) =>
    ipcRenderer.invoke('library:rename-playlist', id, name),
  setPlaylistTracks: (id, trackIds) =>
    ipcRenderer.invoke('library:set-playlist-tracks', id, trackIds),
  deletePlaylist: (id) => ipcRenderer.invoke('library:delete-playlist', id),
  onLibraryChanged(listener) {
    const handler = () => listener();
    ipcRenderer.on('library:changed', handler);
    return () => ipcRenderer.off('library:changed', handler);
  },
  play: (ids, index) => ipcRenderer.invoke('player:play', ids, index),
  toggle: () => ipcRenderer.invoke('player:toggle'),
  seek: (ms) => ipcRenderer.invoke('player:seek', ms),
  next: () => ipcRenderer.invoke('player:next'),
  prev: () => ipcRenderer.invoke('player:prev'),
  playNext: (ids) => ipcRenderer.invoke('player:play-next', ids),
  moveInQueue: (from, to) => ipcRenderer.invoke('player:move', from, to),
  removeFromQueue: (index) => ipcRenderer.invoke('player:remove', index),
  setRepeat: (repeat) => ipcRenderer.invoke('player:repeat', repeat),
  setShuffle: (on) => ipcRenderer.invoke('player:shuffle', on),
  setVolume: (value) => ipcRenderer.invoke('player:volume', value),
  setAudioDevice: (device, description) =>
    ipcRenderer.invoke('player:audio-device', device, description),
  onAudioOutput: latest<AudioOutputView>('player:audio-output'),
  onPlayer: latest<PlayerView>('player:view'),
  onQueue: latest<QueueView>('player:queue'),
  pairedDevices: () => ipcRenderer.invoke('sync:devices'),
  pairingQr: () => ipcRenderer.invoke('sync:offer'),
  unpair: (name) => ipcRenderer.invoke('sync:unpair', name),
  onPaired(listener) {
    const handler = () => listener();
    ipcRenderer.on('sync:paired', handler);
    return () => ipcRenderer.off('sync:paired', handler);
  },
  onStorage(listener) {
    const handler = () => listener();
    ipcRenderer.on('sync:storage', handler);
    return () => ipcRenderer.off('sync:storage', handler);
  },
  syncLog: () => ipcRenderer.invoke('sync:log'),
  onSyncProgress(listener) {
    const handler = () => listener();
    ipcRenderer.on('sync:progress', handler);
    return () => ipcRenderer.off('sync:progress', handler);
  },
  syncSelection: () => ipcRenderer.invoke('sync:selection'),
  setSyncSelection: (selection) =>
    ipcRenderer.invoke('sync:set-selection', selection),
} satisfies Bridge);
