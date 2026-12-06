import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { parseSmartQuery, parseSyncSelection } from '@tonic/core';
import {
  isThemePreference,
  resolveTheme,
  themes,
  type ThemePreference,
} from '@tonic/tokens';
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  nativeTheme,
  powerMonitor,
  powerSaveBlocker,
} from 'electron';

import { repeats, type Repeat } from '../preload/bridge.ts';
import { openLibrary, parsePlaylistName } from './library/library.ts';
import { coverOf, parseTagEdit } from './library/write.ts';
import { createPlayer } from './player/player.ts';
import { loadSettings, saveSettings } from './settings.ts';
import { loadSelection, saveSelection } from './sync/selection.ts';

import type { Cover } from '../preload/bridge.ts';
import type { PlaylistId, TrackId } from '@tonic/core';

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
  const isId = (id: unknown): id is number =>
    Number.isSafeInteger(id) && (id as number) > 0;
  const playlistId = (id: unknown) => {
    if (!isId(id)) throw new Error('wants a playlist id');
    return id as PlaylistId;
  };
  const songIds = (ids: unknown) => {
    if (!Array.isArray(ids) || !ids.every(isId))
      throw new Error('wants song ids');
    return ids as TrackId[];
  };
  ipcMain.handle(
    'library:create-playlist',
    (_event, name: unknown, ids: unknown) =>
      library.createPlaylist(parsePlaylistName(name), songIds(ids)),
  );
  const smartQuery = (query: unknown) => {
    const parsed = parseSmartQuery(query);
    if (!parsed) throw new Error('wants a smart playlist rule');
    return parsed;
  };
  ipcMain.handle(
    'library:create-smart-playlist',
    (_event, name: unknown, query: unknown) =>
      library.createSmartPlaylist(parsePlaylistName(name), smartQuery(query)),
  );
  ipcMain.handle(
    'library:set-smart-query',
    (_event, id: unknown, query: unknown) =>
      library.setSmartQuery(playlistId(id), smartQuery(query)),
  );
  ipcMain.handle(
    'library:rename-playlist',
    (_event, id: unknown, name: unknown) =>
      library.renamePlaylist(playlistId(id), parsePlaylistName(name)),
  );
  ipcMain.handle(
    'library:set-playlist-tracks',
    (_event, id: unknown, ids: unknown) =>
      library.setPlaylistTracks(playlistId(id), songIds(ids)),
  );
  ipcMain.handle('library:delete-playlist', (_event, id: unknown) =>
    library.deletePlaylist(playlistId(id)),
  );

  // mpv's output alone does not keep Windows awake (powercfg /requests lists nothing while it plays)
  let awake: number | null = null;
  const player = createPlayer({
    // packaging copies resources/mpv/mpv.exe out of the asar into process.resourcesPath (electron-builder.yml)
    binary: app.isPackaged
      ? join(process.resourcesPath, 'mpv', 'mpv.exe')
      : join(app.getAppPath(), 'resources', 'mpv', 'mpv.exe'),
    pathOf: (id) => library.pathOf(id),
    durationOf: (id) => library.durationOf(id),
    onPlayEvent: (event) => library.record(event),
    onQueue: (queue) =>
      BrowserWindow.getAllWindows().forEach((w) =>
        w.webContents.send('player:queue', queue),
      ),
    onView: (view) => {
      const playing =
        view.trackId !== null && !view.paused && view.error === null;
      if (playing && awake === null)
        awake = powerSaveBlocker.start('prevent-app-suspension');
      if (!playing && awake !== null) {
        powerSaveBlocker.stop(awake);
        awake = null;
      }
      BrowserWindow.getAllWindows().forEach((w) =>
        w.webContents.send('player:view', view),
      );
    },
    args: process.env.TONIC_MPV_AO ? [`--ao=${process.env.TONIC_MPV_AO}`] : [],
  });
  app.on('will-quit', () => player.quit());
  powerMonitor.on('resume', () => void player.recover());
  const isTrackId = (id: unknown): id is TrackId => Number.isSafeInteger(id);
  ipcMain.handle(
    'player:play',
    async (_event, ids: unknown, index: unknown) => {
      if (
        !Array.isArray(ids) ||
        !ids.every(isTrackId) ||
        !Number.isSafeInteger(index)
      )
        throw new Error('player:play wants song ids and an index');
      await player.play(ids, index as number);
    },
  );
  ipcMain.handle('player:toggle', () => player.toggle());
  ipcMain.handle('player:seek', async (_event, ms: unknown) => {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0)
      throw new Error('player:seek wants a position in ms');
    await player.seek(ms);
  });
  ipcMain.handle('player:next', () => player.next());
  ipcMain.handle('player:prev', () => player.prev());
  ipcMain.handle('player:play-next', async (_event, ids: unknown) => {
    if (!Array.isArray(ids) || !ids.every(isTrackId))
      throw new Error('player:play-next wants song ids');
    await player.playNext(ids);
  });
  ipcMain.handle('player:move', async (_event, from: unknown, to: unknown) => {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to))
      throw new Error('player:move wants two queue positions');
    await player.move(from as number, to as number);
  });
  ipcMain.handle('player:remove', async (_event, index: unknown) => {
    if (!Number.isSafeInteger(index))
      throw new Error('player:remove wants a queue position');
    await player.remove(index as number);
  });
  ipcMain.handle('player:repeat', async (_event, repeat: unknown) => {
    if (!repeats.includes(repeat as Repeat))
      throw new Error(`unknown repeat: ${String(repeat)}`);
    await player.setRepeat(repeat as Repeat);
  });
  ipcMain.handle('player:shuffle', async (_event, on: unknown) => {
    if (typeof on !== 'boolean')
      throw new Error('player:shuffle wants a boolean');
    await player.setShuffle(on);
  });

  ipcMain.handle(
    'library:edit-tags',
    async (_event, ids: unknown, edit: unknown) => {
      const parsed = parseTagEdit(ids, edit);
      await player.release(parsed.ids);
      return library.editTags(parsed.ids, parsed.edit);
    },
  );

  // the keyboard's media keys, wherever the focus is
  const mediaKeys = {
    MediaPlayPause: player.toggle,
    MediaNextTrack: player.next,
    MediaPreviousTrack: player.prev,
  };
  for (const [key, run] of Object.entries(mediaKeys)) {
    if (!globalShortcut.register(key, () => void run()))
      console.warn(`[player] ${key} is held by another app`);
  }
  app.on('will-quit', () => globalShortcut.unregisterAll());

  const scheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  const win = new BrowserWindow({
    title: 'Tonic',
    icon: app.isPackaged
      ? join(process.resourcesPath, 'icon', 'icon.png')
      : join(app.getAppPath(), 'resources', 'icon', 'icon.png'),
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

  ipcMain.handle(
    'library:pick-cover',
    async (): Promise<Cover | string | null> => {
      const picked = await dialog.showOpenDialog(win, {
        title: 'ジャケットの画像を選ぶ',
        properties: ['openFile'],
        filters: [{ name: 'JPEG / PNG', extensions: ['jpg', 'jpeg', 'png'] }],
      });
      const [path] = picked.filePaths;
      if (picked.canceled || !path) return null;
      try {
        return coverOf(await readFile(path));
      } catch (error) {
        return (error as Error).message;
      }
    },
  );

  win.webContents.on('did-finish-load', () => player.resendView());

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
      startSync(
        join(app.getPath('userData'), 'pairing.json'),
        () => win.webContents.send('sync:paired'),
        () => win.webContents.send('sync:storage'),
      ),
    );
  sync.catch((error: unknown) => console.error('[sync] not started', error));
  ipcMain.handle('sync:devices', async () => (await sync).devices());
  ipcMain.handle('sync:offer', async () => (await sync).offer());
  const selectionFile = join(app.getPath('userData'), 'sync-selection.json');
  ipcMain.handle('sync:selection', () => loadSelection(selectionFile));
  ipcMain.handle('sync:set-selection', (_event, selection: unknown) => {
    const parsed = parseSyncSelection(selection);
    if (!parsed) throw new Error('wants a sync selection');
    saveSelection(selectionFile, parsed);
  });

  void (process.env.VITE_DEV_SERVER_URL
    ? win.loadURL(process.env.VITE_DEV_SERVER_URL)
    : win.loadFile(join(import.meta.dirname, '../dist/index.html')));
});
