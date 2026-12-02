import { join } from 'node:path';

import {
  isThemePreference,
  resolveTheme,
  themes,
  type ThemePreference,
} from '@tonic/tokens';
import { app, BrowserWindow, dialog, ipcMain, nativeTheme } from 'electron';

import { openLibrary } from './library/library.ts';
import { loadSettings, saveSettings } from './settings.ts';

// e2e runs each launch against its own throwaway profile
if (process.env.TONIC_USER_DATA) {
  app.setPath('userData', process.env.TONIC_USER_DATA);
}

const themeSource = {
  system: 'system',
  dark: 'dark',
  mono: 'light',
} as const satisfies Record<ThemePreference, typeof nativeTheme.themeSource>;

app.on('window-all-closed', () => app.quit());

// no top-level await: Electron emits 'ready' only after this module finishes evaluating
void app.whenReady().then(() => {
  const settingsFile = join(app.getPath('userData'), 'settings.json');
  const { theme } = loadSettings(settingsFile);
  nativeTheme.themeSource = themeSource[theme];

  ipcMain.handle('theme:set', (_event, pref: unknown) => {
    if (!isThemePreference(pref))
      throw new Error(`unknown theme: ${String(pref)}`);
    saveSettings(settingsFile, { theme: pref });
    nativeTheme.themeSource = themeSource[pref];
  });

  const library = openLibrary(join(app.getPath('userData'), 'library.db'), () =>
    BrowserWindow.getAllWindows().forEach((w) =>
      w.webContents.send('library:changed'),
    ),
  );
  app.on('will-quit', () => void library.close());
  ipcMain.handle('library:get', () => library.view());

  const scheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  const win = new BrowserWindow({
    title: 'Tonic',
    width: 1200,
    height: 800,
    show: false,
    // painted before the page loads, so the first frame already has the theme's background
    backgroundColor: themes[resolveTheme(theme, scheme)].bg,
    webPreferences: {
      preload: join(import.meta.dirname, 'preload.mjs'),
      additionalArguments: [`--tonic-theme=${theme}`],
    },
  });

  ipcMain.handle('library:add-folder', async () => {
    const picked = await dialog.showOpenDialog(win, {
      title: '音楽フォルダを選ぶ',
      properties: ['openDirectory'],
    });
    const [path] = picked.filePaths;
    return picked.canceled || !path ? null : library.addRoot(path);
  });

  win.once('ready-to-show', () => {
    win.show();
    if (!app.isPackaged) {
      console.log(
        `[startup] window shown ${Math.round(process.uptime() * 1000)}ms`,
      );
    }
  });

  // started once the window is up, so the phone's server never delays it
  const sync = new Promise<void>((resolve) =>
    win.once('ready-to-show', () => resolve()),
  )
    .then(() => import('./sync/server.ts'))
    .then(({ startSync }) =>
      startSync(join(app.getPath('userData'), 'pairing.json'), () =>
        win.webContents.send('sync:paired'),
      ),
    );
  sync.catch((error: unknown) => console.error('[sync] not started', error));
  ipcMain.handle('sync:devices', async () => (await sync).devices());
  ipcMain.handle('sync:offer', async () => (await sync).offer());

  void (process.env.VITE_DEV_SERVER_URL
    ? win.loadURL(process.env.VITE_DEV_SERVER_URL)
    : win.loadFile(join(import.meta.dirname, '../dist/index.html')));
});
