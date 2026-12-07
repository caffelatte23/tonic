import { clock } from '@tonic/core';
import { icon } from '@tonic/tokens';
import { useCallback, useEffect, useState } from 'react';

import { css, cx } from '../../styled-system/css';
import { iconButton } from '../../styled-system/recipes';
import { Slider } from '../ui/slider.ts';
import { useQueue } from './useQueue.ts';

import type { PlayerView, Repeat, TrackRow } from '../preload/bridge.ts';

const stopped: PlayerView = {
  trackId: null,
  paused: false,
  positionMs: 0,
  durationMs: 0,
  error: null,
};

const glyph = {
  prev: 'M6 5v14M18 5 9 12l9 7z',
  play: 'M7 4.5v15L19.5 12z',
  pause: 'M8 5v14M16 5v14',
  next: 'M18 5v14M6 5l9 7-9 7z',
  shuffle:
    'M3 7h3c6 0 6 10 12 10h3M3 17h3c2 0 3.2-1.3 4.3-3M13.7 10c1.1-1.7 2.3-3 4.3-3h3M18 4l3 3-3 3M18 14l3 3-3 3',
  repeat:
    'M4 11V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H4M7 21l-3-3 3-3',
  queue: 'M4 6h12M4 12h12M4 18h7M15 15l5 3-5 3z',
};

const nextRepeat: Record<Repeat, Repeat> = {
  off: 'all',
  all: 'one',
  one: 'off',
};
const repeatLabel: Record<Repeat, string> = {
  off: 'リピート：オフ',
  all: 'リピート：すべて',
  one: 'リピート：1曲',
};
// a pressed toggle takes the accent and a dot under it; the dot is what shows in the mono theme
const toggled = css({
  position: 'relative',
  '&[aria-pressed=true]': {
    color: 'accent',
    _after: {
      content: '""',
      position: 'absolute',
      bottom: '[2px]',
      left: '[calc(50% - 2px)]',
      w: '[4px]',
      h: '[4px]',
      rounded: 'pill',
      bg: 'currentColor',
    },
  },
});

function Icon({ d }: { d: string }) {
  return (
    <svg
      aria-hidden
      width={icon.header}
      height={icon.header}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth={icon.stroke}
      strokeLinejoin='round'
    >
      <path d={d} />
    </svg>
  );
}

const time = css({ textStyle: 'data', color: 'textSub', minW: '[5ch]' });

export function PlayerBar({
  tracks,
  queueOpen,
  onToggleQueue,
}: {
  tracks: TrackRow[];
  queueOpen: boolean;
  onToggleQueue: () => void;
}) {
  const [view, setView] = useState(stopped);
  const { repeat, shuffle } = useQueue();
  const [draggedTo, setDraggedTo] = useState<number | null>(null);
  useEffect(() => window.tonic.onPlayer(setView), []);

  const track = tracks.find((row) => row.id === view.trackId);
  const idle = view.trackId === null;

  const dragTo = useCallback((seconds: number | number[]) => {
    setDraggedTo(Number(seconds));
  }, []);
  const seek = useCallback((seconds: number | number[]) => {
    setDraggedTo(null);
    void window.tonic.seek(Number(seconds) * 1000);
  }, []);
  const prev = useCallback(() => void window.tonic.prev(), []);
  const toggle = useCallback(() => void window.tonic.toggle(), []);
  const next = useCallback(() => void window.tonic.next(), []);
  const readTime = useCallback((seconds: number) => clock(seconds * 1000), []);
  const toggleShuffle = useCallback(
    () => void window.tonic.setShuffle(!shuffle),
    [shuffle],
  );
  const cycleRepeat = useCallback(
    () => void window.tonic.setRepeat(nextRepeat[repeat]),
    [repeat],
  );

  return (
    <footer
      aria-label='再生'
      className={css({
        display: 'grid',
        gridTemplateColumns: '[minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr)]',
        alignItems: 'center',
        gap: '6',
        px: '6',
        py: '3',
        bg: 'bar',
        borderTopWidth: '1px',
        borderColor: 'line',
      })}
    >
      <div className={css({ minW: '[0]' })}>
        {view.error ? (
          <p role='alert' className={css({ color: 'danger' })}>
            {view.error}
          </p>
        ) : (
          track && (
            <>
              <p
                className={css({
                  fontWeight: 'semibold',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                })}
              >
                {track.title}
              </p>
              <p
                className={css({
                  color: 'textSub',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                })}
              >
                {track.artist}
              </p>
            </>
          )
        )}
      </div>

      <div
        className={css({
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '1',
        })}
      >
        <div
          className={css({ display: 'flex', alignItems: 'center', gap: '3' })}
        >
          <button
            type='button'
            aria-label='前の曲'
            disabled={idle}
            onClick={prev}
            className={iconButton()}
          >
            <Icon d={glyph.prev} />
          </button>
          <button
            type='button'
            aria-label={view.paused || idle ? '再生' : '一時停止'}
            disabled={idle}
            onClick={toggle}
            className={iconButton({ filled: true })}
          >
            <Icon d={view.paused || idle ? glyph.play : glyph.pause} />
          </button>
          <button
            type='button'
            aria-label='次の曲'
            disabled={idle}
            onClick={next}
            className={iconButton()}
          >
            <Icon d={glyph.next} />
          </button>
        </div>
        <div
          className={css({
            display: 'flex',
            alignItems: 'center',
            gap: '3',
            w: 'full',
          })}
        >
          <span className={time} data-testid='elapsed'>
            {clock(draggedTo === null ? view.positionMs : draggedTo * 1000)}
          </span>
          <Slider.Root
            value={draggedTo ?? view.positionMs / 1000}
            min={0}
            max={Math.max(view.durationMs / 1000, 1)}
            step={1}
            largeStep={10}
            disabled={idle}
            format={readTime}
            onValueChange={dragTo}
            onValueCommit={seek}
            className={css({ flex: '1' })}
          >
            <Slider.Control
              className={css({
                display: 'flex',
                alignItems: 'center',
                h: '[20px]',
                cursor: 'pointer',
                _disabled: { cursor: 'default' },
              })}
            >
              <Slider.Track
                className={css({
                  position: 'relative',
                  w: 'full',
                  h: '[4px]',
                  rounded: 'pill',
                  bg: 'line',
                })}
              >
                <Slider.Indicator
                  className={css({ h: 'full', rounded: 'pill', bg: 'accent' })}
                />
                <Slider.Thumb
                  aria-label='再生位置'
                  className={css({
                    w: '[12px]',
                    h: '[12px]',
                    top: '[50%]',
                    rounded: 'pill',
                    bg: 'text',
                    '&:has(:focus-visible)': {
                      outline: '2px solid token(colors.focus)',
                      outlineOffset: '[2px]',
                    },
                  })}
                />
              </Slider.Track>
            </Slider.Control>
          </Slider.Root>
          <span className={time}>{clock(view.durationMs)}</span>
        </div>
      </div>
      <div
        className={css({
          display: 'flex',
          justifyContent: 'flex-end',
          alignItems: 'center',
          gap: '1',
        })}
      >
        <button
          type='button'
          aria-label='シャッフル'
          aria-pressed={shuffle}
          onClick={toggleShuffle}
          className={cx(iconButton(), toggled)}
        >
          <Icon d={glyph.shuffle} />
        </button>
        <button
          type='button'
          aria-label={repeatLabel[repeat]}
          aria-pressed={repeat !== 'off'}
          onClick={cycleRepeat}
          className={cx(iconButton(), toggled)}
        >
          <Icon d={glyph.repeat} />
          {repeat === 'one' && (
            <span
              aria-hidden
              className={css({
                position: 'absolute',
                top: '[3px]',
                right: '[3px]',
                textStyle: 'data',
                fontSize: '[10px]',
                lineHeight: '[1]',
              })}
            >
              1
            </span>
          )}
        </button>
        <button
          type='button'
          aria-label='キュー'
          aria-pressed={queueOpen}
          onClick={onToggleQueue}
          className={cx(iconButton(), toggled)}
        >
          <Icon d={glyph.queue} />
        </button>
      </div>
    </footer>
  );
}
