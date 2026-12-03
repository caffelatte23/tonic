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
import { button, input } from '../../styled-system/recipes';
import { Input } from '../ui/input.ts';
import { createMenuController, Menu } from '../ui/menu.ts';
import { browser, views, type BrowseView, type Group } from './browse.ts';
import { clock } from './clock.ts';
import { EditTags } from './TagEditor.tsx';
import { WindowedList } from './WindowedList.tsx';

import type { LibraryView, PlaylistRow, TrackRow } from '../preload/bridge.ts';
import type { TrackId } from '@tonic/core';

export function AddFolder({ onAdded }: { onAdded: () => void }) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addFolder = useCallback(async () => {
    setAdding(true);
    try {
      setError(await window.tonic.addFolder());
      onAdded();
    } finally {
      setAdding(false);
    }
  }, [onAdded]);

  return (
    <div>
      <button
        type='button'
        disabled={adding}
        onClick={addFolder}
        className={button()}
      >
        {adding ? '読み込み中…' : 'フォルダを追加'}
      </button>
      {error && (
        <p role='alert' className={css({ color: 'danger', mt: '2' })}>
          {error}
        </p>
      )}
    </div>
  );
}

const ellipsis = css({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});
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
      '[2.5rem minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) 4rem 3rem 6rem]',
  }),
};
// the header reserves the body's scrollbar width, so the columns line up
const gutter = css({ overflowY: 'hidden', scrollbarGutter: 'stable' });

const noTracks: TrackRow[] = [];

const day = new Intl.DateTimeFormat('ja-JP', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const menuContent = css({
  minW: '[10rem]',
  maxW: '[20rem]',
  p: '1',
  bg: 'surface',
  borderWidth: '1px',
  borderColor: 'line',
  rounded: 'control',
  outline: 'none',
});
const menuItem = css({
  display: 'flex',
  alignItems: 'center',
  h: 'controlSm',
  px: '3',
  rounded: 'control',
  cursor: 'default',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  '&[data-highlighted]': { bg: 'selected' },
});

function SongTable({
  tracks,
  numbered,
  label,
  playlists,
}: {
  tracks: TrackRow[];
  numbered: boolean;
  label: string;
  playlists: PlaylistRow[];
}) {
  const grid = columns[numbered ? 'numbered' : 'plain'];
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
        <td className={ellipsis}>{track.title}</td>
        <td className={cx(ellipsis, sub)}>{track.artist}</td>
        <td className={cx(ellipsis, sub)}>{track.album}</td>
        <td className={data}>{clock(track.durationMs)}</td>
        <td className={data}>{track.playCount || ''}</td>
        <td className={data}>
          {track.lastPlayedAt !== null && day.format(track.lastPlayedAt)}
        </td>
      </tr>
    ),
    [grid, numbered, playing, selected, selectRow, playRow, onKey, openMenu],
  );

  return (
    <>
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
      <table
        aria-label={label}
        className={css({
          display: 'grid',
          gridTemplateRows: '[auto minmax(0, 1fr)]',
          flex: '1',
          minH: '[0]',
        })}
      >
        <thead className={cx(gutter, css({ display: 'block' }))}>
          <tr
            className={cx(
              grid,
              css({ py: '2', color: 'textSub', textStyle: 'label' }),
            )}
          >
            {numbered && <th aria-label='曲番号'>#</th>}
            <th>タイトル</th>
            <th>アーティスト</th>
            <th>アルバム</th>
            <th>時間</th>
            <th aria-label='再生回数'>回数</th>
            <th>最終再生</th>
          </tr>
        </thead>
        <WindowedList
          as='tbody'
          items={tracks}
          rowHeight={sizes.rowPc}
          row={row}
          className={gutter}
        />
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
                {playlists.map((playlist) => (
                  <Menu.Item
                    key={playlist.id}
                    value={`playlist:${playlist.id}`}
                    className={menuItem}
                  >
                    {playlist.name}
                  </Menu.Item>
                ))}
                <Menu.Item value='new-playlist' className={menuItem}>
                  ＋ 新しいプレイリスト
                </Menu.Item>
              </Menu.SubContent>
            </Menu.Sub>
          </Menu.Content>
        </Menu.Root>
      </table>
    </>
  );
}

function GroupList({
  groups,
  selected,
  label,
  onSelect,
}: {
  groups: Group[];
  selected: Group | undefined;
  label: string;
  onSelect: (key: string) => void;
}) {
  const choose = useCallback(
    (event: MouseEvent<HTMLButtonElement>) =>
      onSelect(event.currentTarget.value),
    [onSelect],
  );
  const row = useCallback(
    (group: Group) => (
      <li key={group.key}>
        <button
          type='button'
          value={group.key}
          aria-current={group === selected ? 'true' : undefined}
          onClick={choose}
          className={css({
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            w: 'full',
            h: 'rowPc',
            px: '3',
            textAlign: 'left',
            rounded: 'control',
            cursor: 'pointer',
            _hover: { bg: 'selected' },
            '&[aria-current=true]': { bg: 'selected' },
          })}
        >
          <span className={cx(ellipsis, css({ w: 'full' }))}>
            {group.label}
          </span>
          <span
            className={cx(
              ellipsis,
              sub,
              css({ w: 'full', textStyle: 'caption' }),
            )}
          >
            {group.sub ? `${group.sub} · ` : ''}
            {group.tracks.length} 曲
          </span>
        </button>
      </li>
    ),
    [choose, selected],
  );
  return (
    <WindowedList
      as='ul'
      items={groups}
      rowHeight={sizes.rowPc}
      row={row}
      label={label}
    />
  );
}

/** One of the five views: a search box, then the groups on the left and the chosen group's songs on the right. */
export function Browse({
  view,
  library,
  onAdded,
}: {
  view: BrowseView;
  library: LibraryView;
  onAdded: () => void;
}) {
  const [query, setQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const find = useMemo(() => browser(library.tracks), [library.tracks]);
  const groups = useMemo(() => find(view, query), [find, view, query]);
  const { label, grouping } = views[view];
  // the selection stays while its group still exists, else the first group
  const selected = groups.find((g) => g.key === selectedKey) ?? groups[0];
  const songCount = useMemo(
    () => groups.reduce((sum, g) => sum + g.tracks.length, 0),
    [groups],
  );

  if (library.tracks.length === 0) {
    return (
      <section>
        <h1 className={css({ textStyle: 'title', mb: '6' })}>{label}</h1>
        <p className={css({ color: 'textSub', mb: '4' })}>まだ曲がありません</p>
        <AddFolder onAdded={onAdded} />
      </section>
    );
  }

  return (
    <section
      className={css({
        flex: '1',
        minH: '[0]',
        display: 'flex',
        flexDirection: 'column',
      })}
    >
      <div
        className={css({
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '4',
          mb: '2',
        })}
      >
        <h1 className={css({ textStyle: 'title' })}>{label}</h1>
        <Input.Group
          className={css({
            position: 'relative',
            w: '[18rem]',
            '& input::-webkit-search-cancel-button': { display: 'none' },
          })}
        >
          <Input.Root
            type='search'
            aria-label='ライブラリを検索'
            placeholder='曲名・アーティスト・アルバム'
            value={query}
            onValueChange={setQuery}
            className={cx(input(), css({ pr: '9' }))}
          />
          <Input.Clear
            aria-label='検索を消す'
            className={css({
              position: 'absolute',
              right: '1',
              top: '1',
              w: '[28px]',
              h: '[28px]',
              color: 'textSub',
              cursor: 'pointer',
              rounded: 'control',
              _hover: { color: 'text' },
            })}
          >
            ×
          </Input.Clear>
        </Input.Group>
      </div>
      <output
        className={cx(
          sub,
          css({ display: 'flex', gap: '3', textStyle: 'label', mb: '4' }),
        )}
      >
        {grouping && (
          <span>
            {groups.length} {label}
          </span>
        )}
        <span>{songCount} 曲</span>
      </output>
      {groups.length === 0 ? (
        <p className={sub}>見つかりませんでした</p>
      ) : grouping ? (
        <div
          className={css({
            flex: '1',
            minH: '[0]',
            display: 'grid',
            gridTemplateColumns: '[18rem minmax(0, 1fr)]',
            gap: '6',
          })}
        >
          <GroupList
            groups={groups}
            selected={selected}
            label={label}
            onSelect={setSelectedKey}
          />
          {selected && (
            <div
              className={css({
                display: 'flex',
                flexDirection: 'column',
                minH: '[0]',
              })}
            >
              <h2 className={cx(ellipsis, css({ textStyle: 'section' }))}>
                {selected.label}
              </h2>
              <p className={cx(ellipsis, sub, css({ textStyle: 'caption' }))}>
                {selected.sub ? `${selected.sub} · ` : ''}
                {selected.tracks.length} 曲
              </p>
              <SongTable
                key={`${view}\u0000${selected.key}`}
                tracks={selected.tracks}
                numbered={view === 'albums'}
                label={selected.label}
                playlists={library.playlists}
              />
            </div>
          )}
        </div>
      ) : (
        <SongTable
          tracks={selected?.tracks ?? noTracks}
          numbered={false}
          label='曲'
          playlists={library.playlists}
        />
      )}
    </section>
  );
}
