import { newSmartQuery, type PlaylistId } from '@tonic/core';
import { useCallback, useEffect, useState, type MouseEvent } from 'react';

import { css, cx } from '../../styled-system/css';
import { button } from '../../styled-system/recipes';
import { Menu } from '../ui/menu.ts';
import { Icon } from './icons.tsx';
import { Browse } from './Library.tsx';
import { PlayerBar } from './PlayerBar.tsx';
import { Playlist } from './Playlist.tsx';
import { menuContent, menuItem } from './popup.ts';
import { QueuePanel } from './Queue.tsx';
import { Settings } from './Settings.tsx';
import { SmartPlaylist } from './SmartPlaylist.tsx';
import { Sync } from './Sync.tsx';
import { applyTheme } from './theme.ts';
import { views, type BrowseView } from './views.ts';

import type { LibraryView } from '../preload/bridge.ts';
import type { ThemePreference } from '@tonic/tokens';

type Screen = BrowseView | 'sync' | 'settings' | `playlist:${PlaylistId}`;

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
  const [view, setView] = useState<LibraryView>({
    roots: [],
    tracks: [],
    playlists: [],
  });
  const reload = useCallback(
    () => void window.tonic.library().then(setView),
    [],
  );
  useEffect(() => {
    reload();
    return window.tonic.onLibraryChanged(reload);
  }, [reload]);
  return [view, reload] as const;
}

export function App() {
  const [screen, setScreen] = useState<Screen>('songs');
  // the playlist just made from the nav, which opens with its name ready to type
  const [fresh, setFresh] = useState<PlaylistId | null>(null);
  const [theme, setTheme] = useState(window.tonic.initialTheme);
  const [library, reload] = useLibrary();
  const [queueOpen, setQueueOpen] = useState(false);
  const toggleQueue = useCallback(() => setQueueOpen((open) => !open), []);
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

  const openScreen = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    setScreen(event.currentTarget.value as Screen);
    setFresh(null);
  }, []);
  const newPlaylist = useCallback(async (kind: string) => {
    const id =
      kind === 'smart'
        ? await window.tonic.createSmartPlaylist(
            '新しいスマートプレイリスト',
            newSmartQuery,
          )
        : await window.tonic.createPlaylist('新しいプレイリスト', []);
    setScreen(`playlist:${id}`);
    setFresh(id);
  }, []);
  const showSongs = useCallback(() => setScreen('songs'), []);
  const playlist = library.playlists.find((p) => screen === `playlist:${p.id}`);

  const chooseTheme = useCallback((pref: ThemePreference | null) => {
    if (!pref) return; // a form reset, which this screen never triggers
    setTheme(pref);
    void window.tonic.setTheme(pref);
  }, []);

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
          <Menu.Root onAction={newPlaylist}>
            <Menu.Trigger className={navButton}>
              <Icon name='add' size='inline' />
              新しいプレイリスト
            </Menu.Trigger>
            <Menu.Content className={menuContent}>
              <Menu.Item value='manual' className={menuItem}>
                自分で選ぶ
              </Menu.Item>
              <Menu.Item value='smart' className={menuItem}>
                条件で集める
              </Menu.Item>
            </Menu.Content>
          </Menu.Root>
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
          ) : screen.startsWith('playlist:') ? (
            // null for the moment between making a playlist and the library reload that brings it
            playlist &&
            (playlist.smart ? (
              <SmartPlaylist
                key={playlist.id}
                playlist={playlist}
                tracks={library.tracks}
                renaming={playlist.id === fresh}
                onDeleted={showSongs}
              />
            ) : (
              <Playlist
                key={playlist.id}
                playlist={playlist}
                tracks={library.tracks}
                renaming={playlist.id === fresh}
                onDeleted={showSongs}
              />
            ))
          ) : (
            <Browse
              key={screen}
              view={screen as BrowseView}
              library={library}
              onAdded={reload}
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
