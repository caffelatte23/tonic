import { icon } from '@tonic/tokens';
import { useCallback, useEffect, useState } from 'react';

import { css } from '../../styled-system/css';
import { iconButton } from '../../styled-system/recipes';
import { Slider } from '../ui/slider.ts';
import { clock } from './clock.ts';

import type { PlayerView, TrackRow } from '../preload/bridge.ts';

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
};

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

/** The playback bar at the bottom of the window. `tracks` names the song that plays. */
export function PlayerBar({ tracks }: { tracks: TrackRow[] }) {
  const [view, setView] = useState(stopped);
  // the seek position while the thumb is held, so the position mpv reports does not pull it back
  const [held, setHeld] = useState<number | null>(null);
  useEffect(() => window.tonic.onPlayer(setView), []);

  const track = tracks.find((row) => row.id === view.trackId);
  const idle = view.trackId === null;

  const hold = useCallback((seconds: number | number[]) => {
    setHeld(Number(seconds));
  }, []);
  const seek = useCallback((seconds: number | number[]) => {
    setHeld(null);
    void window.tonic.seek(Number(seconds) * 1000);
  }, []);
  const prev = useCallback(() => void window.tonic.prev(), []);
  const toggle = useCallback(() => void window.tonic.toggle(), []);
  const next = useCallback(() => void window.tonic.next(), []);
  const readTime = useCallback((seconds: number) => clock(seconds * 1000), []);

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
            {clock(held === null ? view.positionMs : held * 1000)}
          </span>
          <Slider.Root
            value={held ?? view.positionMs / 1000}
            min={0}
            max={Math.max(view.durationMs / 1000, 1)}
            step={1}
            largeStep={10}
            disabled={idle}
            format={readTime}
            onValueChange={hold}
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
      <div />
    </footer>
  );
}
