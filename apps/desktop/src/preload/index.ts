import { contextBridge, ipcRenderer } from 'electron';

import type { Bridge } from './bridge.ts';
import type { ThemePreference } from '@tonic/tokens';

// main validated the setting before passing it in additionalArguments
const themeArg = '--tonic-theme=';
const initialTheme = process.argv
  .find((arg) => arg.startsWith(themeArg))
  ?.slice(themeArg.length) as ThemePreference;

contextBridge.exposeInMainWorld('tonic', {
  initialTheme,
  setTheme: async (pref) => {
    await ipcRenderer.invoke('theme:set', pref);
  },
  library: () => ipcRenderer.invoke('library:get'),
  addFolder: () => ipcRenderer.invoke('library:add-folder'),
  onLibraryChanged(listener) {
    const handler = () => listener();
    ipcRenderer.on('library:changed', handler);
    return () => ipcRenderer.off('library:changed', handler);
  },
  pairedDevices: () => ipcRenderer.invoke('sync:devices'),
  pairingQr: () => ipcRenderer.invoke('sync:offer'),
  onPaired(listener) {
    const handler = () => listener();
    ipcRenderer.on('sync:paired', handler);
    return () => ipcRenderer.off('sync:paired', handler);
  },
} satisfies Bridge);
