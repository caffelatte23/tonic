import { sizes } from '@tonic/tokens';
import {
  useCallback,
  useMemo,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';

import { css, cx } from '../../styled-system/css';
import { iconButton } from '../../styled-system/recipes';
import { Cover } from './Cover.tsx';
import { Icon } from './icons.tsx';
import { useQueue } from './useQueue.ts';
import { WindowedList } from './WindowedList.tsx';

import type { TrackRow } from '../preload/bridge.ts';
import type { TrackId } from '@tonic/core';

type Entry = { id: TrackId; index: number; key: string };

const ellipsis = css({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

/** The current song and the ones after it. Drag a row, or Alt+↑/↓ on it, to move it; × takes it out. */
export function QueuePanel({ tracks }: { tracks: TrackRow[] }) {
  const queue = useQueue();
  const byId = useMemo(
    () => new Map(tracks.map((track) => [track.id, track])),
    [tracks],
  );
  // the same song can be queued twice: its nth copy keeps its key while rows move around it
  const entries = useMemo(() => {
    const seen = new Map<TrackId, number>();
    return queue.list.flatMap((id, index): Entry[] => {
      const copy = seen.get(id) ?? 0;
      seen.set(id, copy + 1);
      return index < queue.index ? [] : [{ id, index, key: `${id}:${copy}` }];
    });
  }, [queue]);

  const [dragged, setDragged] = useState<number | null>(null);
  const indexOf = (element: HTMLElement) => Number(element.dataset.index);
  // songs move only within what is still to come
  const movable = useCallback(
    (index: number) => index > queue.index && index < queue.list.length,
    [queue],
  );

  const onDragStart = useCallback((event: DragEvent<HTMLElement>) => {
    event.dataTransfer.effectAllowed = 'move';
    setDragged(indexOf(event.currentTarget));
  }, []);
  const onDragOver = useCallback(
    (event: DragEvent<HTMLElement>) => {
      if (dragged !== null && movable(indexOf(event.currentTarget)))
        event.preventDefault();
    },
    [dragged, movable],
  );
  const onDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      const to = indexOf(event.currentTarget);
      if (dragged !== null && dragged !== to)
        void window.tonic.moveInQueue(dragged, to);
      setDragged(null);
    },
    [dragged],
  );
  const onDragEnd = useCallback(() => setDragged(null), []);
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (!event.altKey) return;
      const from = indexOf(event.currentTarget);
      const to =
        event.key === 'ArrowUp'
          ? from - 1
          : event.key === 'ArrowDown'
            ? from + 1
            : null;
      if (to === null || !movable(from) || !movable(to)) return;
      event.preventDefault();
      void window.tonic.moveInQueue(from, to);
    },
    [movable],
  );
  const remove = useCallback(
    (event: MouseEvent<HTMLButtonElement>) =>
      void window.tonic.removeFromQueue(Number(event.currentTarget.value)),
    [],
  );

  const row = useCallback(
    ({ id, index, key }: Entry) => {
      const track = byId.get(id);
      const current = index === queue.index;
      return (
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- dragging is the pointer path; the handle button is the keyboard one
        <li
          key={key}
          data-index={index}
          draggable={!current}
          aria-current={current ? 'true' : undefined}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDrop={onDrop}
          onDragEnd={onDragEnd}
          className={css({
            display: 'grid',
            gridTemplateColumns: '[1.5rem minmax(0, 1fr) auto]',
            alignItems: 'center',
            gap: '2',
            h: 'rowPc',
            px: '1',
            borderBottomWidth: '1px',
            borderColor: 'line',
            cursor: 'grab',
            _hover: { bg: 'surface' },
            '&[aria-current=true]': {
              bg: 'selected',
              color: 'mark',
              cursor: 'default',
            },
            '&[data-dragging=true]': { opacity: 0.4 },
          })}
          data-dragging={dragged === index ? 'true' : undefined}
        >
          {current ? (
            <span />
          ) : (
            <button
              type='button'
              data-index={index}
              aria-label={`${track?.title ?? '曲'} を移動`}
              aria-keyshortcuts='Alt+ArrowUp Alt+ArrowDown'
              onKeyDown={onKeyDown}
              className={css({
                h: 'control',
                color: 'textSub',
                cursor: 'grab',
                rounded: 'control',
                _hover: { color: 'text' },
              })}
            >
              ⠿
            </button>
          )}
          <div
            className={css({
              display: 'flex',
              alignItems: 'center',
              minW: '[0]',
              gap: '2',
            })}
          >
            {track && <Cover track={track} className={css({ w: 'thumbPc' })} />}
            <div className={css({ minW: '[0]' })}>
              <p className={ellipsis}>{track?.title ?? '（見つからない曲）'}</p>
              <p
                className={cx(
                  ellipsis,
                  css({ color: 'textSub', textStyle: 'caption' }),
                )}
              >
                {track?.artist}
              </p>
            </div>
          </div>
          {!current && (
            <button
              type='button'
              value={index}
              aria-label={`${track?.title ?? '曲'} をキューから外す`}
              onClick={remove}
              className={cx(iconButton(), css({ color: 'textSub' }))}
            >
              <Icon name='close' size='inline' />
            </button>
          )}
        </li>
      );
    },
    [
      byId,
      dragged,
      onDragEnd,
      onDragOver,
      onDragStart,
      onDrop,
      onKeyDown,
      queue.index,
      remove,
    ],
  );

  return (
    <aside
      aria-label='キュー'
      className={css({
        w: '[20rem]',
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        minH: '[0]',
        py: '8',
        px: '3',
        borderLeftWidth: '1px',
        borderColor: 'line',
      })}
    >
      <h2 className={css({ textStyle: 'section', px: '3', mb: '1' })}>
        キュー
      </h2>
      <p
        className={css({
          textStyle: 'caption',
          color: 'textSub',
          px: '3',
          mb: '4',
        })}
      >
        {entries.length === 0
          ? '再生中の曲はありません'
          : `あと ${entries.length - 1} 曲`}
      </p>
      <WindowedList
        as='ul'
        items={entries}
        rowHeight={sizes.rowPc}
        row={row}
        label='再生順'
      />
    </aside>
  );
}
