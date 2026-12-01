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
} satisfies Bridge);
