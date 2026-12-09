import { sizes, space, textStyles } from '@tonic/tokens';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react';

import { css, cx } from '../../styled-system/css';
import { Cover } from './Cover.tsx';
import { ellipsis, focusRing } from './libraryStyles.ts';
import { artistCovers, coverColumns, type Album } from './views.ts';
import { WindowedList } from './WindowedList.tsx';

import type { TrackRow } from '../preload/bridge.ts';
import type { Group } from '@tonic/core/browse';

const artistArt = css({ w: 'full', maxW: 'artistCoverPc' });
const trackLine = Math.ceil(textStyles.body.size * textStyles.body.lineHeight);
const captionLine = Math.ceil(
  textStyles.label.size * textStyles.label.lineHeight,
);

export function ArtistCover({ tracks }: { tracks: TrackRow[] }) {
  const { first, tiles } = useMemo(() => {
    const [first, second, third, fourth] = artistCovers(tracks);
    const tiles:
      | [TrackRow, TrackRow]
      | [TrackRow, TrackRow, TrackRow, TrackRow]
      | null =
      first && second
        ? third
          ? [first, second, third, fourth ?? first]
          : [first, second]
        : null;
    return { first, tiles };
  }, [tracks]);
  if (!first) return null;
  return tiles ? (
    <Cover round tiles={tiles} className={artistArt} />
  ) : (
    <Cover round track={first} className={artistArt} />
  );
}

export function SyncDot() {
  return (
    <span
      className={css({
        display: 'inline-block',
        w: 'syncDotPc',
        h: 'syncDotPc',
        rounded: 'pill',
        bg: 'mark',
      })}
    >
      <span className={css({ srOnly: true })}>スマホへの同期対象</span>
    </span>
  );
}

export type GridItems =
  | { kind: 'artists'; artists: Group<TrackRow>[] }
  | { kind: 'albums'; albums: Album[]; showYear?: boolean };

export type OpenCover = (key: string, restoreFocus: () => void) => void;

export function CoverGrid({
  items,
  label,
  onOpen,
  inline = false,
  resetKey,
}: {
  items: GridItems;
  label: string;
  onOpen: OpenCover;
  inline?: boolean;
  resetKey?: string;
}) {
  const [width, setWidth] = useState(0);
  const [list, setList] = useState<HTMLUListElement | null>(null);
  useEffect(() => {
    if (!list) return;
    const observer = new ResizeObserver(() => setWidth(list.clientWidth));
    observer.observe(list);
    return () => observer.disconnect();
  }, [list]);
  const { columns, tileWidth } = coverColumns(width);
  const isArtist = items.kind === 'artists';
  const groups = items.kind === 'artists' ? items.artists : items.albums;
  const showYear = items.kind === 'albums' && items.showYear;
  const rows = useMemo(
    () =>
      Array.from(
        { length: Math.ceil(groups.length / columns) },
        (_, index) => index * columns,
      ),
    [groups.length, columns],
  );
  const rowHeight =
    (isArtist ? Math.min(tileWidth, sizes.artistCoverPc) : tileWidth) +
    space[isArtist ? 3 : 2] +
    trackLine +
    (isArtist ? 0 : captionLine) +
    space[8];
  const layout = useRef({ columns, groups, rowHeight });
  useLayoutEffect(() => {
    layout.current = { columns, groups, rowHeight };
  }, [columns, groups, rowHeight]);
  const open = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const source = event.currentTarget;
      const group = groups[Number(source.dataset.coverIndex)];
      const list = source.closest('ul');
      if (!group || !list) return;
      onOpen(group.key, () => {
        const current = layout.current;
        const index = current.groups.findIndex(({ key }) => key === group.key);
        if (index < 0) return;
        const card = () =>
          list.querySelector<HTMLButtonElement>(
            `[data-cover-index="${index}"]`,
          );
        if (source === card() && current.columns === columns) {
          source.focus({ preventScroll: true });
          return;
        }
        // Resizing can move the cover to a row that has not been mounted yet.
        const target = card();
        if (target) {
          target.focus();
        } else {
          list.scrollTop =
            Math.floor(index / current.columns) * current.rowHeight;
          requestAnimationFrame(() =>
            requestAnimationFrame(() => card()?.focus()),
          );
        }
      });
    },
    [columns, groups, onOpen],
  );
  const rowStyle = useMemo(
    () => ({
      height: rowHeight,
      gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
    }),
    [columns, rowHeight],
  );
  const row = useCallback(
    (start: number) => (
      <li
        key={start}
        role='presentation'
        className={css({
          display: 'grid',
          alignItems: 'start',
          columnGap: '6',
        })}
        style={rowStyle}
      >
        {groups.slice(start, start + columns).map((group, index) => {
          const album =
            items.kind === 'albums' ? items.albums[start + index] : undefined;
          return (
            <button
              key={group.key}
              type='button'
              data-cover-index={start + index}
              onClick={open}
              className={cx(
                focusRing,
                css({
                  display: 'flex',
                  flexDirection: 'column',
                  minW: '[0]',
                  w: 'full',
                  rounded: 'control',
                  cursor: 'pointer',
                  _hover: { color: 'mark' },
                }),
                isArtist
                  ? css({ alignItems: 'center', gap: '3' })
                  : css({ textAlign: 'left', gap: '2' }),
              )}
            >
              {isArtist ? (
                <ArtistCover tracks={group.tracks} />
              ) : (
                album && (
                  <span
                    className={css({
                      display: 'block',
                      position: 'relative',
                      w: 'full',
                    })}
                  >
                    <Cover track={album.art} />
                    {album.synced && (
                      <span
                        className={css({
                          position: 'absolute',
                          display: 'grid',
                          placeItems: 'center',
                          bottom: '2',
                          right: '2',
                          w: 'syncBadgePc',
                          h: 'syncBadgePc',
                          rounded: 'pill',
                          bg: 'bg',
                        })}
                      >
                        <SyncDot />
                      </span>
                    )}
                  </span>
                )
              )}
              <span className={cx(ellipsis, css({ w: 'full' }))}>
                <span
                  title={group.label}
                  className={cx(
                    ellipsis,
                    css({
                      display: 'block',
                      textStyle: 'body',
                      fontWeight: 'semibold',
                    }),
                  )}
                >
                  {group.label}
                </span>
                {album && (
                  <span
                    className={cx(
                      ellipsis,
                      css({
                        display: 'block',
                        textStyle: 'label',
                        fontWeight: 'regular',
                        color: 'textSub',
                      }),
                    )}
                  >
                    {showYear ? album.year : album.sub}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </li>
    ),
    [columns, groups, isArtist, items, open, rowStyle, showYear],
  );

  return inline ? (
    <ul ref={setList} aria-label={label}>
      {rows.map(row)}
    </ul>
  ) : (
    <WindowedList
      key={resetKey}
      as='ul'
      items={rows}
      rowHeight={rowHeight}
      row={row}
      label={label}
      onWidth={setWidth}
      overscanRows={2}
      className={css({ flex: '1', scrollbarGutter: 'stable' })}
    />
  );
}
