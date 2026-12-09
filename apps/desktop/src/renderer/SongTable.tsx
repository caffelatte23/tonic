import { clock, type TrackId } from '@tonic/core';
import { sizes } from '@tonic/tokens';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';

import { css, cx } from '../../styled-system/css';
import { createMenuController, Menu } from '../ui/menu.ts';
import { Cover } from './Cover.tsx';
import { SyncDot } from './CoverGrid.tsx';
import { Icon } from './icons.tsx';
import { ellipsis, focusRing } from './libraryStyles.ts';
import { menuContent, menuItem } from './popup.ts';
import { EditTags } from './TagEditor.tsx';
import { WindowedList } from './WindowedList.tsx';

import type { PlaylistRow, TrackRow } from '../preload/bridge.ts';

const sub = css({ color: 'textSub' });
const data = css({ textStyle: 'data', color: 'textSub' });

// rows are grids, so a virtual <tbody> can scroll on its own and still line up with the header
const songRow = css.raw({
  display: 'grid',
  gridTemplateColumns:
    '[minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) 4rem 3rem 6rem]',
  alignItems: 'center',
  gap: '4',
  px: '3',
  textAlign: 'left',
  borderBottomWidth: '1px',
  borderColor: 'line',
});
const columns = {
  plain: css(songRow),
  numbered: css(songRow, {
    gridTemplateColumns:
      '[token(sizes.controlSm) minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) token(sizes.touch) token(sizes.controlSm) token(sizes.volumePc)]',
    gap: '2',
  }),
  popular: css(songRow, {
    gridTemplateColumns:
      '[minmax(0, 1.2fr) minmax(0, 1fr) token(sizes.rowPc) token(sizes.touch)]',
    px: '[0]',
  }),
};
// the header reserves the body's scrollbar width, so the columns line up
const gutter = css({ overflowY: 'hidden', scrollbarGutter: 'stable' });

const day = new Intl.DateTimeFormat('ja-JP', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function SongTable({
  tracks,
  numbered,
  label,
  playlists,
  syncedTracks,
}: {
  tracks: TrackRow[];
  numbered: boolean;
  label: string;
  playlists: PlaylistRow[];
  syncedTracks?: ReadonlySet<TrackId>;
}) {
  const grid =
    columns[syncedTracks ? 'popular' : numbered ? 'numbered' : 'plain'];
  const [playing, setPlaying] = useState<TrackId | null>(null);
  useEffect(
    () => window.tonic.onPlayer((player) => setPlaying(player.trackId)),
    [],
  );
  const [selected, setSelected] = useState<ReadonlySet<TrackId>>(new Set());
  const [anchor, setAnchor] = useState(0);
  const playRow = useCallback(
    (event: MouseEvent<HTMLElement>) =>
      void window.tonic.play(
        tracks.map((track) => track.id),
        Number(event.currentTarget.dataset.index),
      ),
    [tracks],
  );
  const onKey = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === 'Enter')
        void window.tonic.play(
          tracks.map((track) => track.id),
          Number(event.currentTarget.dataset.index),
        );
      if (event.key === 'a' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        setSelected(new Set(tracks.map((track) => track.id)));
      }
    },
    [tracks],
  );
  const selectRow = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      const index = Number(event.currentTarget.dataset.index);
      const { id } = tracks[index]!;
      if (event.shiftKey) {
        const [from, to] = [Math.min(anchor, index), Math.max(anchor, index)];
        setSelected(new Set(tracks.slice(from, to + 1).map((t) => t.id)));
        return;
      }
      setAnchor(index);
      if (!event.ctrlKey && !event.metaKey) return setSelected(new Set([id]));
      setSelected((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
      });
    },
    [tracks, anchor],
  );
  const chosen = useMemo(
    () => tracks.filter((track) => selected.has(track.id)),
    [tracks, selected],
  );

  // one menu for the whole table; a right-click (or Shift+F10) on a row opens it for that row
  const [menu] = useState(() => createMenuController());
  const menuFor = useRef<TrackId | null>(null);
  const openMenu = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      event.preventDefault();
      menuFor.current =
        tracks[Number(event.currentTarget.dataset.index)]?.id ?? null;
      const { clientX: x, clientY: y } = event;
      void menu.open({ anchor: x || y ? { x, y } : event.currentTarget });
    },
    [menu, tracks],
  );
  const runMenu = useCallback(
    (value: string) => {
      const id = menuFor.current;
      if (id === null) return;
      if (value === 'play-next') return void window.tonic.playNext([id]);
      // the selected songs when the right-clicked one is among them, else that one alone
      const songs = selected.has(id)
        ? tracks.filter((track) => selected.has(track.id)).map((t) => t.id)
        : [id];
      if (value === 'new-playlist')
        return void window.tonic.createPlaylist('新しいプレイリスト', songs);
      const playlist = playlists.find((p) => value === `playlist:${p.id}`);
      if (playlist)
        void window.tonic.setPlaylistTracks(playlist.id, [
          ...playlist.trackIds,
          ...songs,
        ]);
    },
    [playlists, selected, tracks],
  );

  const row = useCallback(
    (track: TrackRow, index: number) => (
      <tr
        key={track.id}
        data-index={index}
        tabIndex={0}
        aria-current={track.id === playing ? 'true' : undefined}
        aria-selected={selected.has(track.id)}
        onClick={selectRow}
        onDoubleClick={playRow}
        onKeyDown={onKey}
        onContextMenu={openMenu}
        className={cx(
          grid,
          focusRing,
          css({
            h: 'rowPc',
            cursor: 'default',
            userSelect: 'none',
            _hover: { bg: 'surface' },
            '&[aria-selected=true]': { bg: 'selected' },
            '&[aria-current=true]': { color: 'mark' },
          }),
        )}
      >
        {numbered && <td className={data}>{track.trackNo}</td>}
        {syncedTracks ? (
          <td
            className={css({
              display: 'flex',
              alignItems: 'center',
              gap: '3',
              fontWeight: 'semibold',
            })}
          >
            <Cover track={track} className={css({ w: 'thumbPc' })} />
            <span className={ellipsis}>{track.title}</span>
          </td>
        ) : (
          <>
            <td className={ellipsis}>{track.title}</td>
            <td className={cx(ellipsis, sub)}>{track.artist}</td>
          </>
        )}
        <td className={cx(ellipsis, sub)}>{track.album}</td>
        <td className={data}>{clock(track.durationMs)}</td>
        {syncedTracks ? (
          <td className={css({ w: 'touch', textAlign: 'center' })}>
            {syncedTracks.has(track.id) && <SyncDot />}
          </td>
        ) : (
          <>
            <td className={data}>{track.playCount || ''}</td>
            <td className={data}>
              {track.lastPlayedAt !== null && day.format(track.lastPlayedAt)}
            </td>
          </>
        )}
      </tr>
    ),
    [
      grid,
      numbered,
      playing,
      selected,
      selectRow,
      playRow,
      onKey,
      openMenu,
      syncedTracks,
    ],
  );

  return (
    <>
      {(!syncedTracks || chosen.length > 0) && (
        <div
          className={css({
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: '3',
            mb: '2',
          })}
        >
          {chosen.length > 0 && (
            <span className={cx(sub, css({ textStyle: 'label' }))}>
              {chosen.length} 曲を選択中
            </span>
          )}
          <EditTags tracks={chosen} />
        </div>
      )}
      <table
        aria-label={label}
        className={css({
          display: 'grid',
          gridTemplateRows: '[auto minmax(0, 1fr)]',
          flex: '1',
          minH: '[0]',
        })}
      >
        <thead
          className={cx(!syncedTracks && gutter, css({ display: 'block' }))}
        >
          <tr
            className={cx(
              grid,
              css({ py: '2', color: 'textSub', textStyle: 'label' }),
              numbered &&
                css({
                  '& > th': {
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  },
                }),
            )}
          >
            {numbered && <th aria-label='曲番号'>#</th>}
            <th>タイトル</th>
            {!syncedTracks && <th>アーティスト</th>}
            <th>アルバム</th>
            <th>{syncedTracks ? '長さ' : '時間'}</th>
            {syncedTracks ? (
              <th className={css({ w: 'touch', textAlign: 'center' })}>
                スマホ
              </th>
            ) : (
              <>
                <th aria-label='再生回数'>回数</th>
                <th>最終再生</th>
              </>
            )}
          </tr>
        </thead>
        {syncedTracks ? (
          <tbody>{tracks.map(row)}</tbody>
        ) : (
          <WindowedList
            as='tbody'
            items={tracks}
            rowHeight={sizes.rowPc}
            row={row}
            className={gutter}
          />
        )}
        <Menu.Root controller={menu} onAction={runMenu}>
          <Menu.Content className={menuContent}>
            <Menu.Item value='play-next' className={menuItem}>
              次に再生
            </Menu.Item>
            <Menu.Sub>
              <Menu.SubTrigger className={menuItem}>
                プレイリストに追加
              </Menu.SubTrigger>
              <Menu.SubContent className={menuContent}>
                {playlists
                  .filter((playlist) => !playlist.smart)
                  .map((playlist) => (
                    <Menu.Item
                      key={playlist.id}
                      value={`playlist:${playlist.id}`}
                      className={menuItem}
                    >
                      {playlist.name}
                    </Menu.Item>
                  ))}
                <Menu.Item value='new-playlist' className={menuItem}>
                  <Icon name='add' size='inline' /> 新しいプレイリスト
                </Menu.Item>
              </Menu.SubContent>
            </Menu.Sub>
          </Menu.Content>
        </Menu.Root>
      </table>
    </>
  );
}
