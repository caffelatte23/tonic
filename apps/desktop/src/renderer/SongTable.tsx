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
import { button } from '../../styled-system/recipes';
import { Checkbox } from '../ui/checkbox.ts';
import { createMenuController, Menu } from '../ui/menu.ts';
import { Cover } from './Cover.tsx';
import { SyncDot } from './CoverGrid.tsx';
import { Icon } from './icons.tsx';
import { ellipsis, focusRing } from './libraryStyles.ts';
import { menuContent, menuItem } from './popup.ts';
import { selectSongs, type SongSelection } from './songSelection.ts';
import { WindowedList } from './WindowedList.tsx';

import type { PlaylistRow, TrackRow } from '../preload/bridge.ts';

export type OpenTags = (tracks: TrackRow[], trigger: HTMLButtonElement) => void;

const sub = css({ color: 'textSub' });
const data = css({ textStyle: 'data', color: 'textSub' });
const duration = css({ textAlign: 'right' });
const phone = css({ textAlign: 'center' });
const block = css({ display: 'block' });

// rows are grids, so a virtual <tbody> can scroll on its own and still line up with the header
const songRow = css.raw({
  display: 'grid',
  gridTemplateColumns:
    '[token(sizes.sliderControl) minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1.1fr) token(sizes.rowPc) token(sizes.touch)]',
  alignItems: 'center',
  gap: '3',
  px: '3',
  textAlign: 'left',
  borderBottomWidth: '1px',
  borderColor: 'line',
});
const songColumns = css(songRow);
const popularColumns = css(songRow, {
  gridTemplateColumns:
    '[minmax(0, 1.2fr) minmax(0, 1fr) token(sizes.rowPc) token(sizes.touch)]',
  px: '[0]',
});
// the header reserves the body's scrollbar width, so the columns line up
const gutter = css({ overflowY: 'hidden', scrollbarGutter: 'stable' });

const checkbox = css({
  display: 'inline-grid',
  placeItems: 'center',
  w: 'syncBadgePc',
  h: 'syncBadgePc',
  borderWidth: '1px',
  borderColor: 'control',
  rounded: 'thumb',
  cursor: 'pointer',
  _checked: { bg: 'accent', borderColor: 'accent', color: 'onAccent' },
});

const stopRowClick = (event: MouseEvent) => event.stopPropagation();

function SongCheckbox({
  track,
  index,
  checked,
  toggleSong,
}: {
  track: TrackRow;
  index: number;
  checked: boolean;
  toggleSong: (index: number) => void;
}) {
  const toggle = useCallback(() => toggleSong(index), [toggleSong, index]);
  return (
    <Checkbox.Root
      aria-label={`${track.title}を選択`}
      checked={checked}
      onCheckedChange={toggle}
      onClick={stopRowClick}
      onDoubleClick={stopRowClick}
      className={cx(checkbox, focusRing)}
    >
      <Checkbox.Indicator aria-hidden>
        <Icon name='check' size='inline' />
      </Checkbox.Indicator>
    </Checkbox.Root>
  );
}

function PlaylistItems({ playlists }: { playlists: PlaylistRow[] }) {
  return (
    <>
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
    </>
  );
}

function SelectionBar({
  tracks,
  total,
  playlists,
  onAdd,
  onEdit,
}: {
  tracks: TrackRow[];
  total: number;
  playlists: PlaylistRow[];
  onAdd: (value: string) => void;
  onEdit: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const hasSelection = tracks.length > 0;
  return (
    <div
      className={cx(
        // Keep the first-click target in place when a double-click reveals the bar.
        css({
          display: 'flex',
          alignItems: 'center',
          h: 'rowPc',
          flexShrink: 0,
          gap: '3',
          mb: '2',
        }),
        hasSelection && css({ px: '3', bg: 'surface', rounded: 'thumb' }),
      )}
    >
      <output
        className={cx(
          sub,
          ellipsis,
          css({ textStyle: 'label', marginInlineEnd: 'auto' }),
        )}
      >
        {hasSelection && (
          <>
            <span>{tracks.length} 曲を選択中</span>
            {' · '}
          </>
        )}
        <span>{total} 曲</span>
      </output>
      {hasSelection && (
        <div className={css({ display: 'flex', gap: '3', flexShrink: 0 })}>
          <button
            type='button'
            className={button({ kind: 'primary' })}
            onClick={onEdit}
          >
            タグを編集
          </button>
          <Menu.Root onAction={onAdd}>
            <Menu.Trigger className={button()}>プレイリストに追加</Menu.Trigger>
            <Menu.Content className={menuContent}>
              <PlaylistItems playlists={playlists} />
            </Menu.Content>
          </Menu.Root>
        </div>
      )}
    </div>
  );
}

export function SongTable({
  tracks,
  kind,
  label,
  playlists,
  syncedTracks,
  onEditTags,
}: {
  tracks: TrackRow[];
  kind: 'songs' | 'album' | 'popular';
  label: string;
  playlists: PlaylistRow[];
  syncedTracks: ReadonlySet<TrackId>;
  onEditTags: OpenTags;
}) {
  const grid = kind === 'popular' ? popularColumns : songColumns;
  const [playing, setPlaying] = useState<TrackId | null>(null);
  useEffect(
    () => window.tonic.onPlayer((player) => setPlaying(player.trackId)),
    [],
  );
  const [selection, setSelection] = useState<SongSelection>(() => ({
    ids: new Set(),
    anchor: 0,
  }));
  const selected = selection.ids;
  const toggleSong = useCallback(
    (index: number) => {
      setSelection((previous) =>
        selectSongs(tracks, previous, 'toggle', index),
      );
    },
    [tracks],
  );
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
      if (event.key === 'Enter' && event.target === event.currentTarget)
        void window.tonic.play(
          tracks.map((track) => track.id),
          Number(event.currentTarget.dataset.index),
        );
      if (event.key === 'a' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        setSelection((previous) => selectSongs(tracks, previous, 'all', 0));
      }
    },
    [tracks],
  );
  const selectRow = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      const index = Number(event.currentTarget.dataset.index);
      const mode = event.shiftKey
        ? 'range'
        : event.ctrlKey || event.metaKey
          ? 'toggle'
          : 'single';
      setSelection((previous) => selectSongs(tracks, previous, mode, index));
    },
    [tracks],
  );
  const chosen = useMemo(
    () => tracks.filter((track) => selected.has(track.id)),
    [tracks, selected],
  );
  const editChosen = useCallback(
    (event: MouseEvent<HTMLButtonElement>) =>
      onEditTags(chosen, event.currentTarget),
    [chosen, onEditTags],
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
  const addToPlaylist = useCallback(
    (value: string, songs: TrackId[]) => {
      if (value === 'new-playlist')
        return void window.tonic.createPlaylist('新しいプレイリスト', songs);
      const playlist = playlists.find((p) => value === `playlist:${p.id}`);
      if (playlist)
        void window.tonic.setPlaylistTracks(playlist.id, [
          ...playlist.trackIds,
          ...songs,
        ]);
    },
    [playlists],
  );
  const addChosen = useCallback(
    (value: string) =>
      addToPlaylist(
        value,
        chosen.map((track) => track.id),
      ),
    [addToPlaylist, chosen],
  );
  const runMenu = useCallback(
    (value: string) => {
      const id = menuFor.current;
      if (id === null) return;
      if (value === 'play-next') return void window.tonic.playNext([id]);
      if (selected.has(id)) addChosen(value);
      else addToPlaylist(value, [id]);
    },
    [addChosen, addToPlaylist, selected],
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
        {kind === 'album' && <td className={data}>{track.trackNo}</td>}
        {kind === 'songs' && (
          <td>
            <SongCheckbox
              track={track}
              index={index}
              checked={selected.has(track.id)}
              toggleSong={toggleSong}
            />
          </td>
        )}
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
        {kind !== 'popular' && (
          <td className={cx(ellipsis, sub)}>{track.artist}</td>
        )}
        <td className={cx(ellipsis, sub)}>{track.album}</td>
        <td className={cx(data, duration)}>{clock(track.durationMs)}</td>
        <td className={phone}>{syncedTracks.has(track.id) && <SyncDot />}</td>
      </tr>
    ),
    [
      grid,
      kind,
      playing,
      selected,
      selectRow,
      playRow,
      onKey,
      openMenu,
      syncedTracks,
      toggleSong,
    ],
  );

  return (
    <>
      {kind === 'songs' && (
        <SelectionBar
          tracks={chosen}
          total={tracks.length}
          playlists={playlists}
          onAdd={addChosen}
          onEdit={editChosen}
        />
      )}
      {(kind === 'album' || (kind === 'popular' && chosen.length > 0)) && (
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
          <button
            type='button'
            className={button()}
            disabled={chosen.length === 0}
            onClick={editChosen}
          >
            タグを編集
          </button>
        </div>
      )}
      <table
        aria-label={label}
        className={
          kind === 'popular'
            ? block
            : css({
                display: 'grid',
                gridTemplateRows: '[auto minmax(0, 1fr)]',
                flex: '1',
                minH: '[0]',
              })
        }
      >
        <thead className={cx(block, kind !== 'popular' && gutter)}>
          <tr
            className={cx(
              grid,
              css({
                py: '2',
                color: 'textSub',
                textStyle: 'label',
                // a narrow window cuts a heading short instead of breaking it onto a second line
                '& > th': {
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                },
              }),
            )}
          >
            {kind === 'album' && <th aria-label='曲番号'>#</th>}
            {kind === 'songs' && <th aria-label='選択' />}
            <th>タイトル</th>
            {kind !== 'popular' && <th>アーティスト</th>}
            <th>アルバム</th>
            <th className={duration}>長さ</th>
            <th className={phone}>スマホ</th>
          </tr>
        </thead>
        {kind === 'popular' ? (
          <tbody className={block}>{tracks.map(row)}</tbody>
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
                <PlaylistItems playlists={playlists} />
              </Menu.SubContent>
            </Menu.Sub>
          </Menu.Content>
        </Menu.Root>
      </table>
    </>
  );
}
