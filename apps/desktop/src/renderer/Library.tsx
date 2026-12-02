import {
  useCallback,
  useEffect,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';

import { css, cx } from '../../styled-system/css';
import { button } from '../../styled-system/recipes';
import { clock } from './clock.ts';

import type { LibraryView } from '../preload/bridge.ts';
import type { TrackId } from '@tonic/core';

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

export function Library({
  view,
  reload,
}: {
  view: LibraryView;
  reload: () => Promise<void>;
}) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<TrackId | null>(null);
  useEffect(
    () => window.tonic.onPlayer((player) => setPlaying(player.trackId)),
    [],
  );

  const addFolder = useCallback(async () => {
    setAdding(true);
    try {
      setError(await window.tonic.addFolder());
      await reload();
    } finally {
      setAdding(false);
    }
  }, [reload]);

  // the list played is the list shown, from the row picked
  const playRow = useCallback(
    (event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) => {
      if ('key' in event && event.key !== 'Enter') return;
      void window.tonic.play(
        view.tracks.map((track) => track.id),
        Number(event.currentTarget.dataset.index),
      );
    },
    [view.tracks],
  );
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
            {view.tracks.map((track, index) => (
              <tr
                key={track.id}
                data-index={index}
                tabIndex={0}
                aria-current={track.id === playing ? 'true' : undefined}
                onDoubleClick={playRow}
                onKeyDown={playRow}
                className={css({
                  cursor: 'default',
                  _hover: { bg: 'surface' },
                  '&[aria-current=true]': { bg: 'selected', color: 'mark' },
                })}
              >
                <td className={cell}>{track.title}</td>
                <td className={cell}>{track.artist}</td>
                <td className={cell}>{track.album}</td>
                <td
                  className={cx(
                    cell,
                    css({ textStyle: 'data', color: 'textSub' }),
                  )}
                >
                  {clock(track.durationMs)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
