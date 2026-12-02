import { contextBridge, ipcRenderer } from 'electron';

import type { Bridge, PlayerView } from './bridge.ts';
import type { ThemePreference } from '@tonic/tokens';

// main validated the setting before passing it in additionalArguments
const themeArg = '--tonic-theme=';
const initialTheme = process.argv
  .find((arg) => arg.startsWith(themeArg))
  ?.slice(themeArg.length) as ThemePreference;

let lastView: PlayerView | undefined;
const viewListeners = new Set<(view: PlayerView) => void>();
ipcRenderer.on('player:view', (_event, view: PlayerView) => {
  lastView = view;
  for (const listener of viewListeners) listener(view);
});

contextBridge.exposeInMainWorld('tonic', {
  initialTheme,
  setTheme: async (pref) => {
    await ipcRenderer.invoke('theme:set', pref);
  },
  library: () => ipcRenderer.invoke('library:get'),
  addFolder: () => ipcRenderer.invoke('library:add-folder'),
  editTags: (ids, edit) => ipcRenderer.invoke('library:edit-tags', ids, edit),
  pickCover: () => ipcRenderer.invoke('library:pick-cover'),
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
  onPlayer(listener) {
    if (lastView) listener(lastView);
    viewListeners.add(listener);
    return () => viewListeners.delete(listener);
  },
  pairedDevices: () => ipcRenderer.invoke('sync:devices'),
  pairingQr: () => ipcRenderer.invoke('sync:offer'),
  onPaired(listener) {
    const handler = () => listener();
    ipcRenderer.on('sync:paired', handler);
    return () => ipcRenderer.off('sync:paired', handler);
  },
} satisfies Bridge);
