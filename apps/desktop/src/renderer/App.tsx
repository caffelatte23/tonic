import { useCallback, useEffect, useState, type MouseEvent } from 'react';

import { css, cx } from '../../styled-system/css';
import { button } from '../../styled-system/recipes';
import { Radio } from '../ui/radio.ts';
import { Library } from './Library.tsx';
import { PlayerBar } from './PlayerBar.tsx';
import { applyTheme } from './theme.ts';
import { useLibrary } from './useLibrary.ts';

import type { ThemePreference } from '@tonic/tokens';

const screens = { library: 'ライブラリ', settings: '設定' } as const;
type Screen = keyof typeof screens;

const themeOptions: [ThemePreference, string][] = [
  ['system', '端末に合わせる'],
  ['dark', 'ダーク'],
  ['mono', 'ライト'],
];

export function App() {
  const [screen, setScreen] = useState<Screen>('library');
  const [theme, setTheme] = useState(window.tonic.initialTheme);
  const [library, reloadLibrary] = useLibrary();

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
          {(Object.keys(screens) as Screen[]).map((key) => (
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
                }),
              )}
            >
              {screens[key]}
            </button>
          ))}
        </nav>
        <main
          className={css({ flex: '1', px: '9', py: '8', overflowY: 'auto' })}
        >
          <h1 className={css({ textStyle: 'title', mb: '6' })}>
            {screens[screen]}
          </h1>
          {screen === 'library' ? (
            <Library view={library} reload={reloadLibrary} />
          ) : (
            <section>
              <h2
                id='theme-heading'
                className={css({ textStyle: 'section', mb: '3' })}
              >
                テーマ
              </h2>
              <Radio.Group
                aria-labelledby='theme-heading'
                value={theme}
                onValueChange={chooseTheme}
                className={css({
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3',
                })}
              >
                {themeOptions.map(([value, label]) => (
                  <label
                    key={value}
                    className={css({
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '3',
                      cursor: 'pointer',
                    })}
                  >
                    <Radio.Root
                      value={value}
                      className={css({
                        display: 'inline-flex',
                        p: '1',
                        borderWidth: '1px',
                        borderColor: 'control',
                        rounded: 'pill',
                        cursor: 'pointer',
                        _checked: { borderColor: 'accent' },
                      })}
                    >
                      <Radio.Indicator
                        keepMounted
                        className={css({
                          p: '1',
                          rounded: 'pill',
                          bg: 'accent',
                          '[data-unchecked] > &': { visibility: 'hidden' },
                        })}
                      />
                    </Radio.Root>
                    {label}
                  </label>
                ))}
              </Radio.Group>
            </section>
          )}
        </main>
      </div>
      <PlayerBar tracks={library.tracks} />
    </div>
  );
}
