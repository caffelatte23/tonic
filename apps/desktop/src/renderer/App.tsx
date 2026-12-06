import { newSmartQuery, type PlaylistId } from '@tonic/core';
import { useCallback, useEffect, useState, type MouseEvent } from 'react';

import { css, cx } from '../../styled-system/css';
import { button } from '../../styled-system/recipes';
import { views, type BrowseView } from './browse.ts';
import { Browse } from './Library.tsx';
import { PlayerBar } from './PlayerBar.tsx';
import { Playlist } from './Playlist.tsx';
import { QueuePanel } from './Queue.tsx';
import { Settings } from './Settings.tsx';
import { SmartPlaylist } from './SmartPlaylist.tsx';
import { Sync } from './Sync.tsx';
import { applyTheme } from './theme.ts';

import type { LibraryView } from '../preload/bridge.ts';
import type { ThemePreference } from '@tonic/tokens';

type Screen = BrowseView | 'sync' | 'settings' | `playlist:${PlaylistId}`;

const browseViews = Object.keys(views) as BrowseView[];

const navButton = cx(
  button({ kind: 'ghost' }),
  css({
    justifyContent: 'flex-start',
    flexShrink: 0,
    '&[aria-current=page]': { bg: 'selected', color: 'text' },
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
  const newPlaylist = useCallback(async () => {
    const id = await window.tonic.createPlaylist('新しいプレイリスト', []);
    setScreen(`playlist:${id}`);
    setFresh(id);
  }, []);
  const newSmartPlaylist = useCallback(async () => {
    const id = await window.tonic.createSmartPlaylist(
      '新しいスマートプレイリスト',
      newSmartQuery,
    );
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
            overflowY: 'auto',
            px: '3',
            py: '8',
            borderRightWidth: '1px',
            borderColor: 'line',
          })}
        >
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
              px: '4',
              mt: '4',
              mb: '1',
            })}
          >
            プレイリスト
          </h2>
          {library.playlists.map(({ id, name, smart }) => (
            <button
              key={id}
              type='button'
              aria-current={screen === `playlist:${id}` ? 'page' : undefined}
              value={`playlist:${id}`}
              title={
                smart ? 'スマートプレイリスト：条件で曲が決まります' : undefined
              }
              onClick={openScreen}
              className={cx(
                navButton,
                css({
                  display: 'block',
                  textAlign: 'left',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }),
              )}
            >
              {smart && (
                <span
                  aria-hidden
                  className={css({ color: 'textSub', mr: '2' })}
                >
                  ✦
                </span>
              )}
              {name}
            </button>
          ))}
          <button type='button' onClick={newPlaylist} className={navButton}>
            ＋ 新しいプレイリスト
          </button>
          <button
            type='button'
            onClick={newSmartPlaylist}
            className={navButton}
          >
            ＋ 新しいスマートプレイリスト
          </button>
          <button
            type='button'
            aria-current={screen === 'sync' ? 'page' : undefined}
            value='sync'
            onClick={openScreen}
            className={cx(navButton, css({ mt: '4' }))}
          >
            同期
          </button>
          <button
            type='button'
            aria-current={screen === 'settings' ? 'page' : undefined}
            value='settings'
            onClick={openScreen}
            className={navButton}
          >
            設定
          </button>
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
