import { useCallback, useEffect, useState, type MouseEvent } from 'react';

import { css, cx } from '../../styled-system/css';
import { button } from '../../styled-system/recipes';
import { views, type BrowseView } from './browse.ts';
import { Browse } from './Library.tsx';
import { PlayerBar } from './PlayerBar.tsx';
import { QueuePanel } from './Queue.tsx';
import { Settings } from './Settings.tsx';
import { applyTheme } from './theme.ts';

import type { LibraryView } from '../preload/bridge.ts';
import type { ThemePreference } from '@tonic/tokens';

type Screen = BrowseView | 'settings';

const screens: [Screen, string][] = [
  ...(Object.keys(views) as BrowseView[]).map((view): [Screen, string] => [
    view,
    views[view].label,
  ]),
  ['settings', '設定'],
];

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

  const openScreen = useCallback(
    (event: MouseEvent<HTMLButtonElement>) =>
      setScreen(event.currentTarget.value as Screen),
    [],
  );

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
            py: '8',
            borderRightWidth: '1px',
            borderColor: 'line',
          })}
        >
          {screens.map(([key, label]) => (
            <button
              key={key}
              type='button'
              aria-current={screen === key ? 'page' : undefined}
              value={key}
              onClick={openScreen}
              className={cx(
                button({ kind: 'ghost' }),
                css({
                  justifyContent: 'flex-start',
                  '&[aria-current=page]': { bg: 'selected', color: 'text' },
                  // 設定 sits apart from the five library views
                  _last: { mt: '4' },
                }),
              )}
            >
              {label}
            </button>
          ))}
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
          {screen === 'settings' ? (
            <Settings
              theme={theme}
              onTheme={chooseTheme}
              library={library}
              onAdded={reload}
            />
          ) : (
            <Browse view={screen} library={library} onAdded={reload} />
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
