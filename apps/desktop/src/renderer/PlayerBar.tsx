import { audioFormatLabel, clock, nextRepeat, repeatLabel } from '@tonic/core';
import { useCallback, useEffect, useState } from 'react';

import { css, cx } from '../../styled-system/css';
import { iconButton } from '../../styled-system/recipes';
import { Slider } from '../ui/slider.ts';
import { Cover } from './Cover.tsx';
import { Icon } from './icons.tsx';
import { useQueue } from './useQueue.ts';

import type { PlayerView, TrackRow } from '../preload/bridge.ts';

const stopped: PlayerView = {
  trackId: null,
  paused: false,
  positionMs: 0,
  durationMs: 0,
  volume: 100,
  error: null,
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

const data = css({ textStyle: 'data', color: 'textSub' });
const time = cx(data, css({ minW: '[5ch]' }));
const control = css({
  display: 'flex',
  alignItems: 'center',
  h: 'sliderControl',
  cursor: 'pointer',
  _disabled: { cursor: 'default' },
});
const rail = css({
  position: 'relative',
  w: 'full',
  h: 'sliderRail',
  rounded: 'pill',
  bg: 'line',
});
const fill = css({ h: 'full', rounded: 'pill', bg: 'text' });
const thumb = css({
  w: 'sliderThumb',
  h: 'sliderThumb',
  top: '[50%]',
  rounded: 'pill',
  bg: 'text',
  '&:has(:focus-visible)': {
    outline: '2px solid token(colors.focus)',
    outlineOffset: '[2px]',
  },
});
const volumeThumb = cx(
  thumb,
  css({
    opacity: 0,
    '&:has(:focus-visible), [data-slot=slider-control]:hover &': { opacity: 1 },
  }),
);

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
  const [volumePreview, setVolumePreview] = useState<number | null>(null);
  useEffect(() => window.tonic.onPlayer(setView), []);

  const track = tracks.find((row) => row.id === view.trackId);
  const idle = view.trackId === null;

  const seek = useCallback((seconds: number) => {
    setDraggedTo(null);
    void window.tonic.seek(seconds * 1000);
  }, []);
  const setVolume = useCallback((value: number) => {
    setVolumePreview(null);
    void window.tonic.setVolume(value);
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
        gap: '3',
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
            <div
              className={css({
                display: 'flex',
                alignItems: 'center',
                gap: '3',
              })}
            >
              <Cover track={track} className={css({ w: 'playerCoverPc' })} />
              <div className={css({ minW: '[0]' })}>
                <p
                  className={css({
                    fontSize: '14',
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
                    textStyle: 'caption',
                    color: 'textSub',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  })}
                >
                  {track.artist}
                </p>
              </div>
            </div>
          )
        )}
      </div>

      <div
        className={css({
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        })}
      >
        <div
          className={css({ display: 'flex', alignItems: 'center', gap: '2' })}
        >
          <button
            type='button'
            aria-label='シャッフル'
            aria-pressed={shuffle}
            onClick={toggleShuffle}
            className={cx(iconButton(), toggled)}
          >
            <Icon name='shuffle' size='inline' />
          </button>
          <button
            type='button'
            aria-label='前の曲'
            disabled={idle}
            onClick={prev}
            className={iconButton()}
          >
            <Icon name='prev' size='inline' />
          </button>
          <button
            type='button'
            aria-label={view.paused || idle ? '再生' : '一時停止'}
            disabled={idle}
            onClick={toggle}
            className={cx(
              iconButton({ filled: true }),
              css({ w: 'playPc', h: 'playPc' }),
            )}
          >
            <Icon name={view.paused || idle ? 'play' : 'pause'} />
          </button>
          <button
            type='button'
            aria-label='次の曲'
            disabled={idle}
            onClick={next}
            className={iconButton()}
          >
            <Icon name='next' size='inline' />
          </button>
          <button
            type='button'
            aria-label={repeatLabel[repeat]}
            aria-pressed={repeat !== 'off'}
            onClick={cycleRepeat}
            className={cx(iconButton(), toggled)}
          >
            <Icon name='repeat' size='inline' />
            {repeat === 'one' && (
              <span
                aria-hidden
                className={css({
                  position: 'absolute',
                  top: '[3px]',
                  right: '[3px]',
                  textStyle: 'data',
                  fontSize: '11',
                  lineHeight: '[1]',
                })}
              >
                1
              </span>
            )}
          </button>
        </div>
        <div
          className={css({
            display: 'flex',
            alignItems: 'center',
            gap: '3',
            w: 'full',
            px: '2',
          })}
        >
          <span
            className={cx(time, css({ textAlign: 'right' }))}
            data-testid='elapsed'
          >
            {clock(draggedTo === null ? view.positionMs : draggedTo * 1000)}
          </span>
          <Slider.Root<number>
            value={draggedTo ?? view.positionMs / 1000}
            min={0}
            max={Math.max(view.durationMs / 1000, 1)}
            step={1}
            largeStep={10}
            disabled={idle}
            format={readTime}
            onValueChange={setDraggedTo}
            onValueCommit={seek}
            className={css({ flex: '1' })}
          >
            <Slider.Control className={control}>
              <Slider.Track className={rail}>
                <Slider.Indicator className={fill} />
                <Slider.Thumb aria-label='再生位置' className={thumb} />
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
          gap: '2',
        })}
      >
        {track && (
          <span className={cx(data, css({ whiteSpace: 'nowrap' }))}>
            {audioFormatLabel(track)}
          </span>
        )}
        <button
          type='button'
          aria-label='キュー'
          aria-pressed={queueOpen}
          onClick={onToggleQueue}
          className={cx(iconButton(), toggled)}
        >
          <Icon name='queue' size='inline' />
        </button>
        <Icon name='volume' size='inline' />
        <Slider.Root<number>
          value={volumePreview ?? view.volume}
          min={0}
          max={100}
          step={1}
          largeStep={10}
          onValueChange={setVolumePreview}
          onValueCommit={setVolume}
          className={css({ w: 'volumePc', minW: '[0]', ml: '2' })}
        >
          <Slider.Control className={control}>
            <Slider.Track className={rail}>
              <Slider.Indicator className={fill} />
              <Slider.Thumb aria-label='音量' className={volumeThumb} />
            </Slider.Track>
          </Slider.Control>
        </Slider.Root>
      </div>
    </footer>
  );
}
