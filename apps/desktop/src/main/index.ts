import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  followAlbums,
  parseOrThrow,
  keepSongsOf,
  parseSyncSelection,
  repeats,
  rowId,
  smartQuery,
} from '@tonic/core';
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
  protocol,
} from 'electron';
import * as v from 'valibot';

import { coverOf } from '../preload/bridge.ts';
import { openCovers } from './library/covers.ts';
import { openLibrary, parsePlaylistName } from './library/library.ts';
import { mbid } from './library/match-release.ts';
import { fetchReleaseCover, searchReleases } from './library/musicbrainz.ts';
import { readLookupTags } from './library/read.ts';
import { parseTagEdit, type FileTagEdit } from './library/write.ts';
import { createPlayer } from './player/player.ts';
import { userDataPath } from './profile.ts';
import { loadSettings, saveSettings, volume } from './settings.ts';
import { openLog } from './sync/log.ts';
import {
  loadSelection,
  readSelection,
  saveSelection,
} from './sync/selection.ts';

import type { Cover } from '../preload/bridge.ts';
import type { LookupTrack } from '../tagLookup.ts';
import type { PlaylistId, TrackId } from '@tonic/core';

const profile = userDataPath(
  app.getPath('appData'),
  process.env.TONIC_USER_DATA,
);
mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
if (!app.requestSingleInstanceLock()) app.exit();

app.on('second-instance', () => {
  const [win] = BrowserWindow.getAllWindows();
  if (win?.isMinimized()) win.restore();
  win?.focus();
});

const themeSource = {
  system: 'system',
  dark: 'dark',
  mono: 'light',
} as const satisfies Record<ThemePreference, typeof nativeTheme.themeSource>;

const lookupQuery = v.strictObject({
  album: v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(300)),
  artist: v.pipe(v.string(), v.trim(), v.maxLength(300)),
});
const lookupEdits = v.pipe(
  v.array(
    v.strictObject({
      id: rowId<TrackId>(),
      edit: v.record(v.string(), v.union([v.string(), v.number()])),
      cover: v.optional(v.literal(true)),
    }),
  ),
  v.nonEmpty(),
  v.check((edits) => new Set(edits.map(({ id }) => id)).size === edits.length),
);

app.on('window-all-closed', () => app.quit());
protocol.registerSchemesAsPrivileged([
  { scheme: 'tonic-cover', privileges: { secure: true } },
]);

// no top-level await: Electron emits 'ready' only after this module finishes evaluating
void app.whenReady().then(() => {
  const settingsFile = join(app.getPath('userData'), 'settings.json');
  const selectionFile = join(app.getPath('userData'), 'sync-selection.json');
  let preferences = loadSettings(settingsFile);
  const { theme } = preferences;
  nativeTheme.themeSource = themeSource[theme];

  ipcMain.handle('theme:set', (_event, pref: unknown) => {
    if (!isThemePreference(pref))
      throw new Error(`unknown theme: ${String(pref)}`);
    const updated = { ...preferences, theme: pref };
    saveSettings(settingsFile, updated);
    preferences = updated;
    nativeTheme.themeSource = themeSource[pref];
  });

  const covers = openCovers(join(app.getPath('userData'), 'covers'));
  protocol.handle('tonic-cover', covers.serve);
  const library = openLibrary(
    join(app.getPath('userData'), 'library.db'),
    () =>
      BrowserWindow.getAllWindows().forEach((w) =>
        w.webContents.send('library:changed'),
      ),
    covers.remember,
    (progress) =>
      BrowserWindow.getAllWindows().forEach((w) =>
        w.webContents.send('library:import-progress', progress),
      ),
  );
  app.once('before-quit', (event) => {
    event.preventDefault();
    covers.close();
    void library
      .close()
      .catch(console.error)
      .finally(() => app.quit());
  });
  ipcMain.handle('library:get', () => library.view());
  const playlistId = (id: unknown) =>
    parseOrThrow(v.message(rowId<PlaylistId>(), 'wants a playlist id'), id);
  const songIds = (ids: unknown) =>
    parseOrThrow(v.message(v.array(rowId<TrackId>()), 'wants song ids'), ids);
  ipcMain.handle(
    'library:create-playlist',
    (_event, name: unknown, ids: unknown) =>
      library.createPlaylist(parsePlaylistName(name), songIds(ids)),
  );
  const rule = (query: unknown) =>
    parseOrThrow(v.message(smartQuery, 'wants a smart playlist rule'), query);
  ipcMain.handle(
    'library:create-smart-playlist',
    (_event, name: unknown, query: unknown) =>
      library.createSmartPlaylist(parsePlaylistName(name), rule(query)),
  );
  ipcMain.handle(
    'library:set-smart-query',
    (_event, id: unknown, query: unknown) =>
      library.setSmartQuery(playlistId(id), rule(query)),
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
  ipcMain.handle('library:delete-playlist', (_event, id: unknown) => {
    const parsed = playlistId(id);
    // before the delete: a phone that syncs in between would be told to remove the songs
    const selection = readSelection(selectionFile);
    if (selection)
      saveSelection(
        selectionFile,
        keepSongsOf(parsed, selection, library.view(), Date.now()),
      );
    library.deletePlaylist(parsed);
  });

  // mpv's output alone does not keep Windows awake (powercfg /requests lists nothing while it plays)
  let awake: number | null = null;
  const player = createPlayer({
    // packaging copies resources/mpv/mpv.exe out of the asar into process.resourcesPath (electron-builder.yml)
    binary: app.isPackaged
      ? join(process.resourcesPath, 'mpv', 'mpv.exe')
      : join(app.getAppPath(), 'resources', 'mpv', 'mpv.exe'),
    pathOf: (id) => library.pathOf(id),
    durationOf: (id) => library.durationOf(id),
    volume: preferences.volume,
    audioDevice: preferences.audioDevice,
    onAudioOutput: (output) => {
      BrowserWindow.getAllWindows().forEach((w) =>
        w.webContents.send('player:audio-output', {
          ...output,
          ...(output.selected === preferences.audioDevice && {
            description: preferences.audioDeviceDescription,
          }),
        }),
      );
    },
    onPlayEvent: (event) => library.record([event]),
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
  // queue positions and the ids the queue holds are only checked to be whole numbers; the player looks them up
  const position = v.pipe(v.number(), v.safeInteger());
  const trackIds = v.array(
    v.pipe(
      position,
      v.transform((id) => id as TrackId),
    ),
  );
  ipcMain.handle(
    'player:play',
    async (_event, ids: unknown, index: unknown) => {
      const [list, at] = parseOrThrow(
        v.message(
          v.tuple([trackIds, position]),
          'player:play wants song ids and an index',
        ),
        [ids, index],
      );
      await player.play(list, at);
    },
  );
  ipcMain.handle('player:toggle', () => player.toggle());
  ipcMain.handle('player:seek', async (_event, ms: unknown) => {
    await player.seek(
      parseOrThrow(
        v.message(
          v.pipe(v.number(), v.finite(), v.minValue(0)),
          'player:seek wants a position in ms',
        ),
        ms,
      ),
    );
  });
  ipcMain.handle('player:next', () => player.next());
  ipcMain.handle('player:prev', () => player.prev());
  ipcMain.handle('player:play-next', async (_event, ids: unknown) => {
    await player.playNext(
      parseOrThrow(v.message(trackIds, 'player:play-next wants song ids'), ids),
    );
  });
  ipcMain.handle('player:move', async (_event, from: unknown, to: unknown) => {
    const [a, b] = parseOrThrow(
      v.message(
        v.tuple([position, position]),
        'player:move wants two queue positions',
      ),
      [from, to],
    );
    await player.move(a, b);
  });
  ipcMain.handle('player:remove', async (_event, index: unknown) => {
    await player.remove(
      parseOrThrow(
        v.message(position, 'player:remove wants a queue position'),
        index,
      ),
    );
  });
  ipcMain.handle('player:repeat', async (_event, repeat: unknown) => {
    await player.setRepeat(
      parseOrThrow(
        v.picklist(
          repeats,
          (issue) => `unknown repeat: ${String(issue.input)}`,
        ),
        repeat,
      ),
    );
  });
  ipcMain.handle('player:shuffle', async (_event, on: unknown) => {
    await player.setShuffle(
      parseOrThrow(v.boolean('player:shuffle wants a boolean'), on),
    );
  });
  ipcMain.handle('player:volume', (_event, value: unknown) => {
    const updated = { ...preferences, volume: parseOrThrow(volume, value) };
    saveSettings(settingsFile, updated);
    preferences = updated;
    return player.setVolume(updated.volume);
  });
  ipcMain.handle(
    'player:audio-device',
    (_event, device: unknown, description: unknown) => {
      const audioDevice = parseOrThrow(
        v.union([
          v.literal('auto'),
          v.pipe(v.string(), v.startsWith('wasapi/')),
        ]),
        device,
      );
      if (audioDevice === preferences.audioDevice) return;
      const updated = {
        ...preferences,
        audioDevice,
        audioDeviceDescription: parseOrThrow(
          v.optional(v.string()),
          description,
        ),
      };
      saveSettings(settingsFile, updated);
      preferences = updated;
      return player.setAudioDevice(audioDevice);
    },
  );

  ipcMain.handle(
    'library:edit-tags',
    async (_event, ids: unknown, edit: unknown) => {
      const parsed = parseTagEdit(ids, edit);
      followEditedAlbums(new Map(parsed.ids.map((id) => [id, parsed.edit])));
      await player.release(parsed.ids);
      return library.editTags(parsed.ids, parsed.edit);
    },
  );

  function followEditedAlbums(edits: ReadonlyMap<TrackId, FileTagEdit>) {
    // Before the files change, so a sync in between keeps the songs selected.
    const selection = readSelection(selectionFile);
    if (!selection) return;
    const albums = new Set(selection.albums);
    for (const track of library.view().tracks) {
      const edit = edits.get(track.id);
      if (
        !edit ||
        !('album' in edit || 'albumArtist' in edit || 'artist' in edit)
      )
        continue;
      for (const key of followAlbums(selection, [track], edit).albums)
        albums.add(key);
    }
    saveSelection(selectionFile, { ...selection, albums: [...albums] });
  }

  ipcMain.handle(
    'library:lookup-releases',
    async (_event, ids: unknown, query: unknown) => {
      const terms = parseOrThrow(lookupQuery, query);
      const chosen = new Set(songIds(ids));
      const tracks = library.view().tracks.filter(({ id }) => chosen.has(id));
      const local: LookupTrack[] = [];
      for (const track of tracks) {
        const path = library.pathOf(track.id);
        // oxlint-disable-next-line react-doctor/async-await-in-loop -- embedded art can be large, so read one file at a time
        const tags = path ? await readLookupTags(path).catch(() => null) : null;
        local.push({
          ...track,
          taggedTitle: tags?.taggedTitle ?? null,
          hasCover: tags?.hasCover ?? false,
          readable: tags !== null,
        });
      }
      return searchReleases(terms, local, app.getVersion());
    },
  );

  ipcMain.handle('library:preview-release-cover', (_event, id: unknown) =>
    fetchReleaseCover(parseOrThrow(mbid, id), true, app.getVersion()),
  );

  ipcMain.handle(
    'library:save-lookup-tags',
    async (_event, id: unknown, input: unknown) => {
      const releaseId = parseOrThrow(mbid, id);
      const changes = parseOrThrow(lookupEdits, input);
      const edits = new Map<TrackId, FileTagEdit>();
      for (const { id: trackId, edit, cover } of changes) {
        if (cover && Object.keys(edit).length === 0) continue;
        const parsed = parseTagEdit([trackId], edit).edit;
        edits.set(trackId, parsed);
      }
      if (changes.some(({ cover }) => cover)) {
        const cover = await fetchReleaseCover(
          releaseId,
          false,
          app.getVersion(),
        );
        if (!cover) throw new Error('ジャケットが見つかりませんでした。');
        for (const { id: trackId, cover: picked } of changes) {
          if (picked) edits.set(trackId, { ...edits.get(trackId), cover });
        }
      }
      followEditedAlbums(edits);
      await player.release([...edits.keys()]);
      return library.editTrackTags(edits);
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

  async function pickFolder() {
    const picked = await dialog.showOpenDialog(win, {
      title: '音楽フォルダを選ぶ',
      properties: ['openDirectory'],
    });
    const [path] = picked.filePaths;
    return picked.canceled ? null : (path ?? null);
  }

  const pickedFolders = new Set<string>();
  ipcMain.handle('library:pick-folder', async () => {
    const path = await pickFolder();
    if (path) pickedFolders.add(path);
    return path;
  });
  ipcMain.handle('library:add-folder', async (_event, pickedPath?: unknown) => {
    if (pickedPath === undefined) {
      const path = await pickFolder();
      return path ? library.addRoot(path) : null;
    }
    if (typeof pickedPath !== 'string' || !pickedFolders.has(pickedPath))
      throw new TypeError('Folder must be selected in the file dialog');
    const error = await library.addRoot(pickedPath);
    if (!error) pickedFolders.delete(pickedPath);
    return error;
  });

  ipcMain.handle('library:remove-folder', (_event, path: unknown) => {
    if (typeof path !== 'string') throw new TypeError('path must be a string');
    return library.removeRoot(path);
  });
  ipcMain.handle('library:check-folders', () => library.checkFolders());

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

  const log = openLog(join(app.getPath('userData'), 'sync-log.json'));
  // started once the window is up, so the phone's server never delays it
  const sync = new Promise<void>((resolve) =>
    win.once('ready-to-show', () => resolve()),
  )
    .then(() => import('./sync/server.ts'))
    .then(({ startSync }) =>
      startSync(join(app.getPath('userData'), 'pairing.json'), {
        library,
        coverPath: covers.smallPath,
        saveSelection: (selection) => saveSelection(selectionFile, selection),
        selection: (missing) => readSelection(selectionFile, missing),
        onPaired: () => win.webContents.send('sync:paired'),
        onStorage: () => win.webContents.send('sync:storage'),
        onProgress: (device, progress) => {
          log.report(device, progress);
          win.webContents.send('sync:progress');
        },
      }),
    );
  sync.catch((error: unknown) => console.error('[sync] not started', error));
  ipcMain.handle('sync:devices', async () => (await sync).devices());
  ipcMain.handle('sync:unpair', async (_event, name: unknown) => {
    if (typeof name === 'string') (await sync).unpair(name);
  });
  ipcMain.handle('sync:offer', async () => (await sync).offer());
  ipcMain.handle('sync:log', () => log.runs());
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
