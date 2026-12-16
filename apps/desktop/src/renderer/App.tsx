import { albumKey } from '@tonic/core';
import { discOf } from '@tonic/core/browse';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
} from 'react';

import { css, cx } from '../../styled-system/css';
import { button } from '../../styled-system/recipes';
import { Icon } from './icons.tsx';
import { Browse } from './Library.tsx';
import { NewPlaylist } from './NewPlaylist.tsx';
import { PlayerBar } from './PlayerBar.tsx';
import { Playlist } from './Playlist.tsx';
import { QueuePanel } from './Queue.tsx';
import { Settings } from './Settings.tsx';
import { SmartPlaylist } from './SmartPlaylist.tsx';
import { Sync } from './Sync.tsx';
import { EditTags } from './TagEditor.tsx';
import { applyTheme } from './theme.ts';
import { views, type BrowseView } from './views.ts';
import { Welcome } from './Welcome.tsx';

import type { LibraryView, TrackRow } from '../preload/bridge.ts';
import type { OpenTags } from './SongTable.tsx';
import type { PlaylistId } from '@tonic/core';
import type { ThemePreference } from '@tonic/tokens';

type Screen =
  | BrowseView
  | 'sync'
  | 'settings'
  | 'new'
  | `playlist:${PlaylistId}`;

const browseViews = ['songs', 'albums', 'artists'] satisfies BrowseView[];

const navButton = cx(
  button({ kind: 'ghost' }),
  css({
    justifyContent: 'flex-start',
    flexShrink: 0,
    px: '2',
    fontSize: '14',
    '&[aria-current=page]': {
      bg: 'selected',
      color: 'text',
      fontWeight: 'semibold',
    },
  }),
);

/** The library as main has it, reloaded whenever songs change; `reload` also catches a new, empty folder. */
function useLibrary() {
  const [state, setState] = useState<{
    view: LibraryView;
    welcome: boolean;
  } | null>(null);
  const reload = useCallback(() => {
    void window.tonic.library().then((view) =>
      setState((current) => ({
        view,
        welcome: current?.welcome ?? view.roots.length === 0,
      })),
    );
  }, []);
  const completeImport = useCallback(async (completed: boolean) => {
    const view = await window.tonic.library();
    setState({ view, welcome: !completed });
  }, []);
  useEffect(() => {
    reload();
    return window.tonic.onLibraryChanged(reload);
  }, [reload]);
  return { state, reload, completeImport };
}

function PlaylistScreen({
  screen,
  library: { playlists, tracks },
  onDeleted,
}: {
  screen: Screen;
  library: LibraryView;
  onDeleted: () => void;
}) {
  const playlist = playlists.find((p) => screen === `playlist:${p.id}`);
  // null for the moment between making a playlist and the library reload that brings it
  if (!playlist) return null;
  return playlist.smart ? (
    <SmartPlaylist playlist={playlist} tracks={tracks} onDeleted={onDeleted} />
  ) : (
    <Playlist playlist={playlist} tracks={tracks} onDeleted={onDeleted} />
  );
}

function LibraryScreen({
  view,
  library,
  onAdded,
  tagTracks,
  openTags,
  closeTags,
}: {
  view: BrowseView;
  library: LibraryView;
  onAdded: () => void;
  tagTracks: TrackRow[] | undefined;
  openTags: OpenTags;
  closeTags: () => void;
}) {
  const albumTracks = useMemo(() => {
    const first = tagTracks?.[0];
    const key = first && albumKey(first);
    if (!key || !tagTracks?.every((track) => albumKey(track) === key))
      return [];
    return library.tracks
      .filter((track) => albumKey(track) === key)
      .sort(
        (a, b) => discOf(a) - discOf(b) || (a.trackNo ?? 0) - (b.trackNo ?? 0),
      );
  }, [tagTracks, library.tracks]);
  return (
    <>
      <div
        hidden={tagTracks !== undefined}
        className={css({
          display: 'contents',
          '&[hidden]': { display: 'none' },
        })}
      >
        <Browse
          view={view}
          library={library}
          onAdded={onAdded}
          onEditTags={openTags}
        />
      </div>
      {tagTracks && (
        <EditTags
          tracks={tagTracks}
          albumTracks={albumTracks}
          from={views[view].label}
          onDone={closeTags}
        />
      )}
    </>
  );
}

function useTagEditor() {
  const [tagEdit, setTagEdit] = useState<{
    tracks: TrackRow[];
    trigger: HTMLButtonElement;
  } | null>(null);
  const openTags = useCallback(
    (tracks: TrackRow[], trigger: HTMLButtonElement) => {
      setTagEdit({ tracks, trigger });
    },
    [],
  );
  const closeTags = useCallback(() => {
    setTagEdit((current) => (current === tagEdit ? null : current));
    requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        tagEdit?.trigger.focus({ preventScroll: true });
    });
  }, [tagEdit]);
  const leaveTags = useCallback(() => setTagEdit(null), []);
  return { tagTracks: tagEdit?.tracks, openTags, closeTags, leaveTags };
}

export function App() {
  const [theme, setTheme] = useState(window.tonic.initialTheme);
  const { state, reload, completeImport } = useLibrary();
  // a phone does not stay connected, so the nav says only whether one is paired
  const [paired, setPaired] = useState(false);
  useEffect(() => {
    const reload = () =>
      void window.tonic
        .pairedDevices()
        .then((devices) => setPaired(devices.length > 0));
    reload();
    return window.tonic.onPaired(reload);
  }, []);

  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const follow = () => applyTheme('system');
    query.addEventListener('change', follow);
    return () => query.removeEventListener('change', follow);
  }, [theme]);

  const chooseTheme = useCallback((pref: ThemePreference | null) => {
    if (!pref) return; // a form reset, which this screen never triggers
    setTheme(pref);
    void window.tonic.setTheme(pref);
  }, []);

  if (!state) return null;
  const { view: library, welcome } = state;
  return welcome ? (
    <Welcome
      paired={paired}
      hasFolders={library.roots.length > 0}
      onImported={completeImport}
    />
  ) : (
    <LibraryApp
      library={library}
      paired={paired}
      theme={theme}
      chooseTheme={chooseTheme}
      reload={reload}
    />
  );
}

function LibraryApp({
  library,
  paired,
  theme,
  chooseTheme,
  reload,
}: {
  library: LibraryView;
  paired: boolean;
  theme: ThemePreference;
  chooseTheme: (pref: ThemePreference | null) => void;
  reload: () => void;
}) {
  const [screen, setScreen] = useState<Screen>('songs');
  const { tagTracks, openTags, closeTags, leaveTags } = useTagEditor();
  const [queueOpen, setQueueOpen] = useState(false);
  const toggleQueue = useCallback(() => setQueueOpen((open) => !open), []);
  const openScreen = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      leaveTags();
      setScreen(event.currentTarget.value as Screen);
    },
    [leaveTags],
  );
  const openPlaylist = useCallback(
    (id: PlaylistId) => {
      leaveTags();
      setScreen(`playlist:${id}`);
    },
    [leaveTags],
  );
  const showSongs = useCallback(() => setScreen('songs'), []);

  return (
    <div
      className={css({
        display: 'flex',
        flexDirection: 'column',
        h: '[100vh]',
      })}
    >
      <div className={css({ display: 'flex', flex: '1', minH: '[0]' })}>
        <nav
          aria-label='メイン'
          className={css({
            w: 'sidebar',
            flexShrink: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: '1',
            px: '3',
            py: '5',
            borderRightWidth: '1px',
            borderColor: 'line',
          })}
        >
          <div className={css({ textStyle: 'section', px: '2', mb: '5' })}>
            Tonic
          </div>
          {browseViews.map((view) => (
            <button
              key={view}
              type='button'
              aria-current={screen === view ? 'page' : undefined}
              value={view}
              onClick={openScreen}
              className={navButton}
            >
              {views[view].label}
            </button>
          ))}
          <h2
            className={css({
              textStyle: 'label',
              color: 'textSub',
              px: '2',
              mt: '5',
              mb: '1',
              flexShrink: 0,
            })}
          >
            プレイリスト
          </h2>
          <div
            className={css({
              display: 'flex',
              flexDirection: 'column',
              gap: '1',
              minH: '[0]',
              overflowX: 'hidden',
              overflowY: 'auto',
            })}
          >
            {library.playlists.map(({ id, name, smart }) => (
              <button
                key={id}
                type='button'
                aria-current={screen === `playlist:${id}` ? 'page' : undefined}
                value={`playlist:${id}`}
                title={
                  smart
                    ? 'スマートプレイリスト：条件で曲が決まります'
                    : undefined
                }
                onClick={openScreen}
                className={navButton}
              >
                <span className={css({ minW: '[0]', truncate: true })}>
                  {name}
                </span>
                {smart && (
                  <Icon
                    name='smart'
                    size='inline'
                    className={css({ ml: 'auto', color: 'accent' })}
                  />
                )}
              </button>
            ))}
          </div>
          <button
            type='button'
            aria-current={screen === 'new' ? 'page' : undefined}
            value='new'
            onClick={openScreen}
            className={navButton}
          >
            <Icon name='add' size='inline' />
            新しいプレイリスト
          </button>
          <div className={css({ flex: '1', pt: '3' })} />
          <div
            className={css({
              display: 'flex',
              flexDirection: 'column',
              gap: '1',
              flexShrink: 0,
              borderTopWidth: '1px',
              borderColor: 'line',
              pt: '3',
            })}
          >
            <button
              type='button'
              aria-current={screen === 'sync' ? 'page' : undefined}
              aria-label='スマホ'
              aria-describedby='phone-state'
              value='sync'
              onClick={openScreen}
              className={cx(navButton, css({ color: 'text' }))}
            >
              <Icon name='phone' size='inline' />
              スマホ
              <span
                id='phone-state'
                className={css({
                  ml: 'auto',
                  color: 'textSub',
                  textStyle: 'caption',
                })}
              >
                {paired ? 'ペアリング済み' : '未接続'}
              </span>
            </button>
            <button
              type='button'
              aria-current={screen === 'settings' ? 'page' : undefined}
              value='settings'
              onClick={openScreen}
              className={cx(navButton, css({ color: 'text' }))}
            >
              <Icon name='settings' size='inline' />
              設定
            </button>
          </div>
        </nav>
        <main
          className={css({
            flex: '1',
            minW: '[0]',
            display: 'flex',
            flexDirection: 'column',
            px: '9',
            py: '8',
          })}
        >
          {screen === 'sync' ? (
            <Sync library={library} />
          ) : screen === 'settings' ? (
            <Settings
              theme={theme}
              onTheme={chooseTheme}
              library={library}
              onAdded={reload}
            />
          ) : screen === 'new' ? (
            <NewPlaylist
              tracks={library.tracks}
              onCreated={openPlaylist}
              onCancel={showSongs}
            />
          ) : screen.startsWith('playlist:') ? (
            <PlaylistScreen
              key={screen}
              screen={screen}
              library={library}
              onDeleted={showSongs}
            />
          ) : (
            <LibraryScreen
              key={screen}
              view={screen as BrowseView}
              library={library}
              onAdded={reload}
              tagTracks={tagTracks}
              openTags={openTags}
              closeTags={closeTags}
            />
          )}
        </main>
        {queueOpen && <QueuePanel tracks={library.tracks} />}
      </div>
      <PlayerBar
        tracks={library.tracks}
        queueOpen={queueOpen}
        onToggleQueue={toggleQueue}
      />
    </div>
  );
}
