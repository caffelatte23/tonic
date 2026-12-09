import { clock, playTime, withPlaylist, type TrackId } from '@tonic/core';
import { sizes } from '@tonic/tokens';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';

import { css, cx } from '../../styled-system/css';
import { button, iconButton, input } from '../../styled-system/recipes';
import {
  maxPlaylistName,
  type PlaylistRow,
  type TrackRow,
} from '../preload/bridge.ts';
import { AlertDialog } from '../ui/alert-dialog.ts';
import { Input } from '../ui/input.ts';
import { Switch } from '../ui/switch.ts';
import { Cover } from './Cover.tsx';
import { Icon } from './icons.tsx';
import { artistCovers } from './views.ts';
import { WindowedList } from './WindowedList.tsx';

type Entry = { id: TrackId; index: number };

const ellipsis = css({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});
const sub = css({ color: 'textSub' });

/** `list` with the entry at `from` moved to `to`. */
const moved = (list: readonly TrackId[], from: number, to: number) => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/**
 * One playlist: its name (click to rename), the songs in order, play and delete. Drag a row, or Alt+↑/↓ on it,
 * to move it; × or Delete takes it out; double-click or Enter plays from it.
 */
export function Playlist({
  playlist,
  tracks,
  renaming,
  onDeleted,
}: {
  playlist: PlaylistRow;
  tracks: TrackRow[];
  /** Opens with the name field focused, as a new playlist does. */
  renaming: boolean;
  onDeleted: () => void;
}) {
  const { id } = playlist;
  // an edit shows, and the next one builds on it, before the library's reload lands (Alt+↓ held repeats faster)
  const [sent, setSent] = useState({
    over: playlist.trackIds,
    list: playlist.trackIds,
  });
  const trackIds =
    sent.over === playlist.trackIds ? sent.list : playlist.trackIds;
  const byId = useMemo(
    () => new Map(tracks.map((track) => [track.id, track])),
    [tracks],
  );
  const entries = useMemo(
    () => trackIds.map((trackId, index): Entry => ({ id: trackId, index })),
    [trackIds],
  );
  const ordered = useMemo(
    () => trackIds.flatMap((t) => byId.get(t) ?? []),
    [trackIds, byId],
  );
  const durationMs = useMemo(
    () => ordered.reduce((sum, track) => sum + track.durationMs, 0),
    [ordered],
  );
  const [playing, setPlaying] = useState<TrackId | null>(null);
  useEffect(
    () => window.tonic.onPlayer((player) => setPlaying(player.trackId)),
    [],
  );

  const save = useCallback(
    (next: TrackId[]) => {
      setSent({ over: playlist.trackIds, list: next });
      void window.tonic.setPlaylistTracks(id, next);
    },
    [id, playlist.trackIds],
  );
  const indexOf = (element: HTMLElement) => Number(element.dataset.index);
  // a row moved down is re-inserted by React and loses the focus: give it back once the new order lands
  const list = useRef<HTMLElement>(null);
  const focusAfterMove = useRef<number | null>(null);
  useEffect(() => {
    if (focusAfterMove.current === null) return;
    list.current
      ?.querySelector<HTMLElement>(`li[data-index="${focusAfterMove.current}"]`)
      ?.focus();
    focusAfterMove.current = null;
  }, [trackIds]);

  const play = useCallback(
    (index: number) => void window.tonic.play(trackIds, index),
    [trackIds],
  );
  const playFromTop = useCallback(() => play(0), [play]);
  const playRow = useCallback(
    (event: MouseEvent<HTMLElement>) => play(indexOf(event.currentTarget)),
    [play],
  );
  const remove = useCallback(
    (index: number) => save(trackIds.toSpliced(index, 1)),
    [save, trackIds],
  );
  const removeRow = useCallback(
    (event: MouseEvent<HTMLButtonElement>) =>
      remove(Number(event.currentTarget.value)),
    [remove],
  );
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return;
      const from = indexOf(event.currentTarget);
      if (event.key === 'Enter') return play(from);
      if (event.key === 'Delete') return remove(from);
      if (!event.altKey) return;
      const to =
        event.key === 'ArrowUp'
          ? from - 1
          : event.key === 'ArrowDown'
            ? from + 1
            : null;
      if (to === null || to < 0 || to >= trackIds.length) return;
      event.preventDefault();
      focusAfterMove.current = to;
      save(moved(trackIds, from, to));
    },
    [play, remove, save, trackIds],
  );

  const [dragged, setDragged] = useState<number | null>(null);
  const onDragStart = useCallback((event: DragEvent<HTMLElement>) => {
    event.dataTransfer.effectAllowed = 'move';
    setDragged(indexOf(event.currentTarget));
  }, []);
  const onDragOver = useCallback(
    (event: DragEvent<HTMLElement>) => {
      if (dragged !== null) event.preventDefault();
    },
    [dragged],
  );
  const onDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      const to = indexOf(event.currentTarget);
      if (dragged !== null && dragged !== to)
        save(moved(trackIds, dragged, to));
      setDragged(null);
    },
    [dragged, save, trackIds],
  );
  const onDragEnd = useCallback(() => setDragged(null), []);

  const row = useCallback(
    ({ id: trackId, index }: Entry) => {
      const track = byId.get(trackId);
      const title = track?.title ?? '（見つからない曲）';
      return (
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the row is the keyboard target: Enter plays, Delete removes, Alt+↑/↓ moves
        <li
          key={trackId}
          data-index={index}
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- see above
          tabIndex={0}
          draggable
          aria-label={title}
          aria-keyshortcuts='Enter Delete Alt+ArrowUp Alt+ArrowDown'
          aria-current={trackId === playing ? 'true' : undefined}
          data-dragging={dragged === index ? 'true' : undefined}
          onDoubleClick={playRow}
          onKeyDown={onKeyDown}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDrop={onDrop}
          onDragEnd={onDragEnd}
          className={css({
            display: 'grid',
            gridTemplateColumns:
              '[2.5rem minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) 4rem auto]',
            alignItems: 'center',
            gap: '4',
            h: 'rowPc',
            px: '3',
            borderBottomWidth: '1px',
            borderColor: 'line',
            cursor: 'grab',
            userSelect: 'none',
            _hover: { bg: 'surface' },
            '&[aria-current=true]': { color: 'mark' },
            '&[data-dragging=true]': { opacity: 0.4 },
          })}
        >
          <span className={css({ textStyle: 'data', color: 'textSub' })}>
            {index + 1}
          </span>
          <span className={ellipsis}>{title}</span>
          <span className={cx(ellipsis, sub)}>{track?.artist}</span>
          <span className={cx(ellipsis, sub)}>{track?.album}</span>
          <span className={css({ textStyle: 'data', color: 'textSub' })}>
            {track && clock(track.durationMs)}
          </span>
          <button
            type='button'
            value={index}
            tabIndex={-1}
            aria-label={`${title} をプレイリストから外す`}
            onClick={removeRow}
            className={cx(iconButton(), css({ color: 'textSub' }))}
          >
            <Icon name='close' size='inline' />
          </button>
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
      playRow,
      playing,
      removeRow,
    ],
  );

  return (
    <section
      ref={list}
      className={css({
        flex: '1',
        minH: '[0]',
        display: 'flex',
        flexDirection: 'column',
      })}
    >
      <PlaylistHeader
        playlist={playlist}
        tracks={ordered}
        renaming={renaming}
        onPlay={playFromTop}
        onDeleted={onDeleted}
      />
      <output className={cx(sub, css({ textStyle: 'label', mb: '4' }))}>
        {trackIds.length} 曲 · {playTime(durationMs)}
      </output>
      {trackIds.length === 0 ? (
        <p className={sub}>
          まだ曲がありません。曲を右クリックして「プレイリストに追加」から足せます
        </p>
      ) : (
        <WindowedList
          as='ul'
          items={entries}
          rowHeight={sizes.rowPc}
          row={row}
          label={playlist.name}
        />
      )}
    </section>
  );
}

/** A playlist page's top: four covers, the name, play, and whether the phone gets it. */
export function PlaylistHeader({
  playlist,
  tracks,
  renaming,
  onPlay,
  onDeleted,
}: {
  playlist: PlaylistRow;
  /** The songs in playlist order. */
  tracks: readonly TrackRow[];
  renaming: boolean;
  onPlay: () => void;
  onDeleted: () => void;
}) {
  const { id } = playlist;
  // fewer than four albums repeat, so the square stays four tiles; an empty playlist draws from its name
  const art = useMemo(() => {
    const covers = artistCovers([...tracks]);
    if (covers.length < 2)
      return { track: covers[0] ?? { album: playlist.name, cover: null } };
    const tile = (i: number) => covers[i % covers.length]!;
    return { tiles: [tile(0), tile(1), tile(2), tile(3)] as const };
  }, [tracks, playlist.name]);

  const [synced, setSynced] = useState<boolean | null>(null);
  useEffect(() => {
    let current = true;
    void window.tonic.syncSelection().then((saved) => {
      if (current) setSynced(saved.playlists.includes(id));
    });
    return () => {
      current = false;
    };
  }, [id]);
  const setSync = useCallback(
    async (on: boolean) => {
      setSynced(on);
      // read the file again: the スマホ screen may have changed it since this page opened
      const saved = await window.tonic.syncSelection();
      await window.tonic.setSyncSelection(withPlaylist(saved, id, on));
    },
    [id],
  );
  const onSyncChange = useCallback(
    (on: boolean) => void setSync(on),
    [setSync],
  );

  return (
    <header
      className={css({
        display: 'flex',
        alignItems: 'flex-end',
        columnGap: '7',
        mb: '6',
      })}
    >
      <div
        className={css({
          w: 'albumHeroPc',
          maxW: '[30%]',
          flexShrink: 0,
          '& > *': { rounded: 'hero' },
        })}
      >
        <Cover {...art} />
      </div>
      <div
        className={css({
          display: 'grid',
          flex: '1',
          gridTemplateColumns: '[minmax(0, 1fr)]',
          gap: '4',
          minW: '[0]',
        })}
      >
        <Name key={id} playlist={playlist} renaming={renaming} />
        <div
          className={css({
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '4',
          })}
        >
          <button
            type='button'
            aria-label='再生'
            disabled={tracks.length === 0}
            onClick={onPlay}
            className={cx(
              iconButton({ size: 'touch', filled: true }),
              css({ color: 'onAccent', _disabled: { opacity: 0.4 } }),
            )}
          >
            <Icon name='play' className={css({ fill: 'currentColor' })} />
          </button>
          {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- Switch.Root renders the control inside the label */}
          <label
            className={css({
              display: 'inline-flex',
              alignItems: 'center',
              gap: '2',
              cursor: 'pointer',
              userSelect: 'none',
            })}
          >
            <Switch.Root
              checked={synced ?? false}
              disabled={synced === null}
              onCheckedChange={onSyncChange}
              className={css({
                display: 'inline-flex',
                alignItems: 'center',
                w: '[36px]',
                h: '[20px]',
                p: '[2px]',
                rounded: 'pill',
                bg: 'control',
                cursor: 'pointer',
                _checked: { bg: 'accent' },
              })}
            >
              <Switch.Thumb
                className={css({
                  w: '[16px]',
                  h: '[16px]',
                  rounded: 'pill',
                  bg: 'text',
                  _checked: { transform: 'translateX(16px)', bg: 'onAccent' },
                })}
              />
            </Switch.Root>
            スマホに同期する
          </label>
          <span className={css({ ml: 'auto' })}>
            <DeletePlaylist playlist={playlist} onDeleted={onDeleted} />
          </span>
        </div>
      </div>
    </header>
  );
}

/** The playlist's name; click it to rename. Enter or leaving the field saves, Esc puts the old name back. */
export function Name({
  playlist,
  renaming,
}: {
  playlist: PlaylistRow;
  renaming: boolean;
}) {
  // oxlint-disable-next-line react-doctor/no-derived-useState -- read once on purpose: Name is keyed by playlist, and only its first open starts in the field
  const [editing, setEditing] = useState(renaming);
  const [value, setValue] = useState(playlist.name);
  const cancelled = useRef(false);
  const startEditing = useCallback(() => {
    setValue(playlist.name);
    setEditing(true);
  }, [playlist.name]);
  // every way out of the field ends here, once
  const onBlur = useCallback(() => {
    setEditing(false);
    const name = value.trim();
    // an empty name is not a name: the old one stays
    if (!cancelled.current && name && name !== playlist.name)
      void window.tonic.renamePlaylist(playlist.id, name);
    cancelled.current = false;
  }, [playlist, value]);
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    cancelled.current = event.key === 'Escape';
    event.currentTarget.blur();
  }, []);
  const focus = useCallback((element: HTMLInputElement | null) => {
    element?.focus();
    element?.select();
  }, []);

  if (!editing)
    return (
      <h1 className={css({ textStyle: 'display', minW: '[0]' })}>
        <button
          type='button'
          title='クリックして名前を変える'
          onClick={startEditing}
          className={cx(
            ellipsis,
            css({
              maxW: 'full',
              textAlign: 'left',
              cursor: 'text',
              rounded: 'control',
              _hover: { bg: 'surface' },
            }),
          )}
        >
          {playlist.name}
        </button>
      </h1>
    );
  return (
    <Input.Root
      ref={focus}
      aria-label='プレイリストの名前'
      value={value}
      maxLength={maxPlaylistName}
      onValueChange={setValue}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      className={cx(input(), css({ textStyle: 'display', h: 'auto' }))}
    />
  );
}

export function DeletePlaylist({
  playlist,
  onDeleted,
}: {
  playlist: PlaylistRow;
  onDeleted: () => void;
}) {
  const remove = useCallback(async () => {
    await window.tonic.deletePlaylist(playlist.id);
    onDeleted();
  }, [playlist.id, onDeleted]);
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger className={button({ kind: 'ghost' })}>
        削除
      </AlertDialog.Trigger>
      <AlertDialog.Backdrop
        className={css({ position: 'fixed', inset: '[0]', bg: 'bg/70' })}
      />
      <AlertDialog.Content
        className={css({
          position: 'fixed',
          inset: '[0]',
          w: '[26rem]',
          h: 'fit-content',
          maxW: '[calc(100vw - 4rem)]',
          m: 'auto',
          p: '6',
          display: 'flex',
          flexDirection: 'column',
          gap: '4',
          bg: 'surface',
          color: 'text',
          borderWidth: '1px',
          borderColor: 'line',
          rounded: 'hero',
        })}
      >
        <AlertDialog.Title className={css({ textStyle: 'sheetTitle' })}>
          「{playlist.name}」を削除しますか？
        </AlertDialog.Title>
        <AlertDialog.Description className={sub}>
          曲そのものは残ります。スマホに同期した曲も消えません。
        </AlertDialog.Description>
        <div
          className={css({
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '2',
          })}
        >
          <AlertDialog.Close className={button({ kind: 'ghost' })}>
            キャンセル
          </AlertDialog.Close>
          <AlertDialog.Close
            action={remove}
            className={button({ kind: 'danger' })}
          >
            削除
          </AlertDialog.Close>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
}
