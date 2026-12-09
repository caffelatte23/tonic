import {
  bytes,
  selectedTracks,
  totalBytes,
  type PlaylistId,
  type SyncSelection,
  type TrackId,
} from '@tonic/core';
import { browser, views } from '@tonic/core/browse';
import { sizes } from '@tonic/tokens';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { css, cx } from '../../styled-system/css';
import { input } from '../../styled-system/recipes';
import { Checkbox } from '../ui/checkbox.ts';
import { Input } from '../ui/input.ts';
import { dateTime } from './clock.ts';
import { Icon } from './icons.tsx';
import { SyncLog } from './SyncLog.tsx';
import { WindowedList } from './WindowedList.tsx';

import type { LibraryView, PairedDevice } from '../preload/bridge.ts';

const sub = css({ color: 'textSub' });
const ellipsis = css({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});
const heading = css({ textStyle: 'section', mb: '3' });

type Album = {
  key: string;
  label: string;
  artist: string | undefined;
  count: number;
  bytes: number;
};

/**
 * What goes to the phone: playlists and albums to check, and the chosen songs' total against each phone's
 * free space.
 */
export function Sync({ library }: { library: LibraryView }) {
  const [selection, setSelection] = useState<SyncSelection | null>(null);
  /** The songs of deleted playlists when the screen opened, so that an uncheck can be taken back. */
  const [kept, setKept] = useState<TrackId[]>([]);
  useEffect(() => {
    void window.tonic.syncSelection().then((saved) => {
      setSelection(saved);
      setKept(saved.tracks ?? []);
    });
  }, []);
  const change = useCallback((next: SyncSelection) => {
    void window.tonic.setSyncSelection(next);
    setSelection(next);
  }, []);

  const byId = useMemo(
    () => new Map(library.tracks.map((track) => [track.id, track])),
    [library.tracks],
  );
  const chosen = useMemo(
    () =>
      selection
        ? // the time of the last reload or check is 'now' for smart playlists, as on their own screen
          // oxlint-disable-next-line react/purity -- see above
          selectedTracks(selection, library, Date.now())
        : new Set<never>(),
    [selection, library],
  );
  const total = useMemo(
    () => totalBytes(chosen, (id) => byId.get(id)?.size ?? 0),
    [chosen, byId],
  );

  const togglePlaylist = useCallback(
    (id: string, on: boolean) => {
      if (!selection) return;
      const playlistId = Number(id) as PlaylistId;
      const rest = selection.playlists.filter((p) => p !== playlistId);
      change({
        ...selection,
        playlists: on ? [...rest, playlistId] : rest,
      });
    },
    [change, selection],
  );
  const keptCount = useMemo(
    () => kept.filter((id) => byId.has(id)).length,
    [kept, byId],
  );
  const toggleKept = useCallback(
    (_: string, on: boolean) => {
      if (selection) change({ ...selection, tracks: on ? kept : undefined });
    },
    [change, selection, kept],
  );
  const toggleAlbum = useCallback(
    (key: string, on: boolean) => {
      if (!selection) return;
      const rest = selection.albums.filter((k) => k !== key);
      change({ ...selection, albums: on ? [...rest, key] : rest });
    },
    [change, selection],
  );

  return (
    <section
      className={css({
        flex: '1',
        minH: '[0]',
        display: 'flex',
        flexDirection: 'column',
      })}
    >
      <h1 className={css({ textStyle: 'title', mb: '6' })}>同期</h1>
      <Room count={chosen.size} total={total} />
      <SyncLog />
      {selection && (
        <div
          className={css({
            flex: '1',
            minH: '[0]',
            display: 'grid',
            gridTemplateColumns: '[18rem minmax(0, 1fr)]',
            gap: '6',
            mt: '6',
          })}
        >
          <Playlists
            library={library}
            chosen={selection.playlists}
            onToggle={togglePlaylist}
          >
            {keptCount > 0 && (
              <li>
                <Pick
                  value='kept'
                  checked={selection.tracks !== undefined}
                  onToggle={toggleKept}
                  className={css({ h: 'control' })}
                >
                  <span className={cx(ellipsis, sub)}>
                    削除したリストの {keptCount} 曲
                  </span>
                </Pick>
              </li>
            )}
          </Playlists>
          <Albums
            library={library}
            chosen={selection.albums}
            onToggle={toggleAlbum}
          />
        </div>
      )}
    </section>
  );
}

/** Each paired phone's free space, with the chosen songs against it and what Tonic's songs already take. */
function Room({ count, total }: { count: number; total: number }) {
  const [devices, setDevices] = useState<PairedDevice[] | null>(null);
  useEffect(() => {
    const reload = () => void window.tonic.pairedDevices().then(setDevices);
    reload();
    const offPaired = window.tonic.onPaired(reload);
    const offStorage = window.tonic.onStorage(reload);
    return () => {
      offPaired();
      offStorage();
    };
  }, []);
  const chosen = `選んだ曲 ${count} 曲・${bytes(total)}`;
  // the exact count, to set against Explorer's properties
  const exact = `${total.toLocaleString()} バイト`;

  if (!devices) return null;
  if (devices.length === 0) {
    return (
      <div>
        <p className={css({ mb: '2' })}>
          スマホがまだペアリングされていません。設定の「スマホ」からペアリングできます
        </p>
        <output title={exact}>{chosen}</output>
      </div>
    );
  }
  return (
    <div
      className={css({ display: 'flex', flexDirection: 'column', gap: '5' })}
    >
      {devices.map(({ name, storage }) => {
        if (!storage) {
          return (
            <div key={name}>
              <p className={css({ mb: '2' })}>
                {name}
                ：スマホの空き容量はまだ届いていません。スマホの Tonic
                で設定を開くと届きます
              </p>
              <output title={exact}>{chosen}</output>
            </div>
          );
        }
        const { freeBytes: free, songBytes } = storage;
        const room = free + songBytes;
        const over = total > room;
        const share = room === 0 ? 0 : total / room;
        return (
          <div key={name}>
            <p className={css({ mb: '2' })}>
              {name} の空き{' '}
              <span title={`${free.toLocaleString()} バイト`}>
                {bytes(free)}
              </span>{' '}
              / {bytes(storage.totalBytes)}
              {songBytes > 0 && `・Tonic の曲 ${bytes(songBytes)}`}
              <span className={sub}>
                （{dateTime.format(storage.at)} 時点）
              </span>
            </p>
            <meter
              aria-label={`${name} に入る量に対する選んだ曲`}
              min={0}
              max={Math.max(room, 1)}
              value={Math.min(total, room)}
              data-over={over || undefined}
              className={css({
                display: 'block',
                appearance: 'none',
                w: 'full',
                h: '[8px]',
                mb: '2',
                '&::-webkit-meter-bar': {
                  bg: 'surface',
                  borderWidth: '1px',
                  borderColor: 'line',
                  rounded: 'pill',
                },
                '&::-webkit-meter-optimum-value': {
                  bg: 'accent',
                  rounded: 'pill',
                },
                '&[data-over]::-webkit-meter-optimum-value': { bg: 'danger' },
              })}
            />
            <output
              title={exact}
              className={over ? css({ color: 'danger' }) : undefined}
            >
              {chosen}
              {over
                ? `（入る量より ${bytes(total - room)} 多く、入りきりません）`
                : `（入る量の ${total > 0 && share < 0.01 ? '1% 未満' : `${Math.round(share * 100)}%`}）`}
            </output>
          </div>
        );
      })}
    </div>
  );
}

/** One checkable line; `value` comes back with the new state. */
function Pick({
  value,
  checked,
  onToggle,
  children,
  className,
}: {
  value: string;
  checked: boolean;
  onToggle: (value: string, on: boolean) => void;
  children: ReactNode;
  className?: string;
}) {
  const onCheckedChange = useCallback(
    (next: boolean | 'indeterminate') => onToggle(value, next === true),
    [onToggle, value],
  );
  return (
    <label
      className={cx(
        css({
          display: 'flex',
          alignItems: 'center',
          gap: '3',
          cursor: 'pointer',
          userSelect: 'none',
        }),
        className,
      )}
    >
      <Checkbox.Root
        checked={checked}
        onCheckedChange={onCheckedChange}
        className={css({
          flexShrink: 0,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          w: '[18px]',
          h: '[18px]',
          borderWidth: '1px',
          borderColor: 'control',
          rounded: 'thumb',
          cursor: 'pointer',
          _checked: { bg: 'accent', borderColor: 'accent' },
        })}
      >
        <Checkbox.Indicator
          aria-hidden
          className={css({ color: 'onAccent', textStyle: 'caption' })}
        >
          <Icon name='check' size='inline' />
        </Checkbox.Indicator>
      </Checkbox.Root>
      {children}
    </label>
  );
}

function Playlists({
  library,
  chosen,
  onToggle,
  children,
}: {
  library: LibraryView;
  chosen: readonly PlaylistId[];
  onToggle: (id: string, on: boolean) => void;
  /** Rows after the playlists. */
  children: ReactNode;
}) {
  const checked = useMemo(() => new Set(chosen), [chosen]);
  return (
    <section
      aria-labelledby='sync-playlists'
      className={css({ overflowY: 'auto', minH: '[0]' })}
    >
      <h2 id='sync-playlists' className={heading}>
        プレイリスト
      </h2>
      {library.playlists.length === 0 && (
        <p className={sub}>プレイリストはまだありません</p>
      )}
      <ul className={css({ display: 'flex', flexDirection: 'column' })}>
        {library.playlists.map(({ id, name, smart }) => (
          <li key={id}>
            <Pick
              value={String(id)}
              checked={checked.has(id)}
              onToggle={onToggle}
              className={css({ h: 'control' })}
            >
              <span className={ellipsis}>
                {smart && (
                  <span
                    aria-hidden
                    title='スマートプレイリスト：条件で曲が決まります'
                    className={css({
                      display: 'inline-block',
                      verticalAlign: 'middle',
                      color: 'textSub',
                      mr: '2',
                    })}
                  >
                    <Icon name='smart' size='inline' />
                  </span>
                )}
                {name}
              </span>
            </Pick>
          </li>
        ))}
        {children}
      </ul>
    </section>
  );
}

function Albums({
  library,
  chosen,
  onToggle,
}: {
  library: LibraryView;
  chosen: string[];
  onToggle: (key: string, on: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const find = useMemo(() => browser(views, library.tracks), [library.tracks]);
  // every album with its whole song count and size; the unknown-album group ('') cannot be chosen
  const albums = useMemo(
    () =>
      find('albums', '').flatMap((group): Album[] =>
        group.key === ''
          ? []
          : [
              {
                key: group.key,
                label: group.label,
                artist: group.sub,
                count: group.tracks.length,
                bytes: group.tracks.reduce((sum, t) => sum + t.size, 0),
              },
            ],
      ),
    [find],
  );
  const shown = useMemo(() => {
    if (!query.trim()) return albums;
    const keys = new Set(find('albums', query).map((group) => group.key));
    return albums.filter((album) => keys.has(album.key));
  }, [albums, find, query]);
  const checked = useMemo(() => new Set(chosen), [chosen]);

  const row = useCallback(
    (album: Album) => (
      <li key={album.key}>
        <Pick
          value={album.key}
          checked={checked.has(album.key)}
          onToggle={onToggle}
          className={css({
            display: 'grid',
            gridTemplateColumns:
              '[auto minmax(0, 2fr) minmax(0, 1fr) 4rem 5rem]',
            gap: '4',
            h: 'rowPc',
            px: '3',
            borderBottomWidth: '1px',
            borderColor: 'line',
            _hover: { bg: 'surface' },
          })}
        >
          <span className={ellipsis}>{album.label}</span>
          <span className={cx(ellipsis, sub)}>{album.artist}</span>
          <span
            className={css({
              textStyle: 'data',
              color: 'textSub',
              textAlign: 'right',
            })}
          >
            {album.count} 曲
          </span>
          <span
            className={css({
              textStyle: 'data',
              color: 'textSub',
              textAlign: 'right',
            })}
          >
            {bytes(album.bytes)}
          </span>
        </Pick>
      </li>
    ),
    [checked, onToggle],
  );

  return (
    <section
      aria-labelledby='sync-albums'
      className={css({ display: 'flex', flexDirection: 'column', minH: '[0]' })}
    >
      <div
        className={css({
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '4',
          mb: '3',
        })}
      >
        <h2 id='sync-albums' className={css({ textStyle: 'section' })}>
          アルバム
        </h2>
        <Input.Root
          type='search'
          aria-label='アルバムを検索'
          placeholder='アルバム・アーティスト・曲名'
          value={query}
          onValueChange={setQuery}
          className={cx(input(), css({ w: '[18rem]' }))}
        />
      </div>
      {shown.length === 0 ? (
        <p className={sub}>
          {albums.length === 0
            ? 'アルバムのある曲はまだありません'
            : '見つかりませんでした'}
        </p>
      ) : (
        <WindowedList
          as='ul'
          items={shown}
          rowHeight={sizes.rowPc}
          row={row}
          label='アルバム'
        />
      )}
    </section>
  );
}
