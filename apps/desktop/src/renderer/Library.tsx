import { useCallback, useEffect, useState } from 'react';

import { css, cx } from '../../styled-system/css';
import { button } from '../../styled-system/recipes';

import type { LibraryView } from '../preload/bridge.ts';

const duration = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

const cell = css({
  py: '2',
  pr: '4',
  textAlign: 'left',
  borderBottomWidth: '1px',
  borderColor: 'line',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

export function Library() {
  const [view, setView] = useState<LibraryView>({ roots: [], tracks: [] });
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = () => void window.tonic.library().then(setView);
    load();
    return window.tonic.onLibraryChanged(load);
  }, []);

  const addFolder = useCallback(async () => {
    setAdding(true);
    try {
      setError(await window.tonic.addFolder());
      setView(await window.tonic.library());
    } finally {
      setAdding(false);
    }
  }, []);

  return (
    <section>
      <div
        className={css({
          display: 'flex',
          alignItems: 'center',
          gap: '4',
          mb: '4',
        })}
      >
        <p aria-live='polite' className={css({ textStyle: 'section' })}>
          {view.tracks.length} 曲
        </p>
        <button
          type='button'
          disabled={adding}
          onClick={addFolder}
          className={button()}
        >
          {adding ? '読み込み中…' : 'フォルダを追加'}
        </button>
      </div>
      {view.roots.map((root) => (
        <p
          key={root}
          className={css({ textStyle: 'data', color: 'textSub', mb: '1' })}
        >
          {root}
        </p>
      ))}
      {error && (
        <p role='alert' className={css({ color: 'danger', mt: '2' })}>
          {error}
        </p>
      )}
      {view.tracks.length === 0 ? (
        <p className={css({ color: 'textSub', mt: '4' })}>まだ曲がありません</p>
      ) : (
        <table
          className={css({
            w: 'full',
            mt: '4',
            tableLayout: 'fixed',
            borderCollapse: 'collapse',
          })}
        >
          <thead className={css({ color: 'textSub', textStyle: 'label' })}>
            <tr>
              <th className={cell}>タイトル</th>
              <th className={cell}>アーティスト</th>
              <th className={cell}>アルバム</th>
              <th className={cx(cell, css({ w: '[5rem]' }))}>時間</th>
            </tr>
          </thead>
          <tbody>
            {view.tracks.map((track) => (
              <tr key={track.id}>
                <td className={cell}>{track.title}</td>
                <td className={cell}>{track.artist}</td>
                <td className={cell}>{track.album}</td>
                <td
                  className={cx(
                    cell,
                    css({ textStyle: 'data', color: 'textSub' }),
                  )}
                >
                  {duration(track.durationMs)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
