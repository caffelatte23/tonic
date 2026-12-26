import {
  albumKey,
  plainAlbumKey,
  bytes,
  selectedTracks,
  totalBytes,
  withPlaylist,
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
import { Cover } from './Cover.tsx';
import { Icon } from './icons.tsx';
import { Pairing } from './Pairing.tsx';
import { roomText } from './room.ts';
import { isRunning, lastSync } from './sync-run.ts';
import { WindowedList } from './WindowedList.tsx';

import type {
  LibraryView,
  PairedDevice,
  SyncRun,
  TrackRow,
} from '../preload/bridge.ts';

const sub = css({ color: 'textSub' });
const ellipsis = css({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});
const data = css({ textStyle: 'data', color: 'textSub', textAlign: 'right' });

type Art = Pick<TrackRow, 'album' | 'cover'>;
/** One line of the list. `value` is `p:<id>` for a playlist, `a:<albumKey>` for an album, `kept` for the songs of deleted playlists. */
type Item = {
  value: string;
  name: string;
  detail: string;
  art: Art | null;
  plainKeys?: string[];
  smart?: boolean;
  count?: number;
  bytes?: number;
};

/**
 * What goes to the phone: playlists and albums in one list to check, the chosen ones first, and whether the chosen
 * songs fit each phone's free space.
 */
export function Sync({ library }: { library: LibraryView }) {
  const devices = usePairedDevices();
  const [selection, setSelection] = useState<SyncSelection | null>(null);
  /** The selection when the screen opened: it orders the list, and its deleted playlists' songs can be checked back. */
  const [opened, setOpened] = useState<SyncSelection | null>(null);
  useEffect(() => {
    void window.tonic.syncSelection().then((saved) => {
      setSelection(saved);
      setOpened((previous) => previous ?? saved);
    });
  }, [library.playlists.length]);
  // the only write: opening and leaving the screen leaves the saved file as it was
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

  const kept = useMemo(() => opened?.tracks ?? [], [opened]);
  const keptCount = useMemo(
    () => kept.filter((id) => byId.has(id)).length,
    [kept, byId],
  );
  const toggle = useCallback(
    (value: string, on: boolean) => {
      if (!selection) return;
      if (value === 'kept') {
        change({ ...selection, tracks: on ? kept : undefined });
      } else if (value.startsWith('p:')) {
        const id = Number(value.slice(2)) as PlaylistId;
        change(withPlaylist(selection, id, on));
      } else {
        const key = value.slice(2);
        // the plain keys too, so the songs stay chosen if a tag edit or a new file splits the album
        const keys = new Set([key]);
        for (const track of library.tracks)
          if (track.derivedAlbumArtist && albumKey(track) === key)
            keys.add(plainAlbumKey(track)!);
        const rest = selection.albums.filter((k) => !keys.has(k));
        change({ ...selection, albums: on ? [...rest, ...keys] : rest });
      }
    },
    [change, selection, kept, library.tracks],
  );
  const checked = useMemo(
    () =>
      new Set([
        ...(selection?.playlists ?? []).map((id) => `p:${id}`),
        ...(selection?.albums ?? []).map((key) => `a:${key}`),
        ...(selection?.tracks ? ['kept'] : []),
      ]),
    [selection],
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
      <div
        className={css({
          display: 'flex',
          alignItems: 'baseline',
          gap: '4',
          mb: '6',
        })}
      >
        <h1 className={css({ textStyle: 'title' })}>スマホ</h1>
        {devices && (
          <span className={cx(sub, css({ textStyle: 'caption' }))}>
            {devices.length > 0 ? 'ペアリング済み' : '未接続'}
          </span>
        )}
      </div>
      {devices?.length === 0 && <Pairing />}
      {devices && devices.length > 0 && (
        <div
          className={css({
            flex: '1',
            minH: '[0]',
            display: 'flex',
            flexDirection: 'column',
            // beside the list when there is room, as in the reference; under it in a narrow window, where the page scrolls
            overflowY: 'auto',
            '@media (min-width: 1024px)': {
              flexDirection: 'row',
              alignItems: 'flex-start',
            },
            gap: '6',
          })}
        >
          <div
            className={css({
              flex: '1',
              minW: '[0]',
              // at least four rows of the list in a short, narrow window
              minH: '[24rem]',
              '@media (min-width: 1024px)': { minH: '[0]' },
              alignSelf: 'stretch',
              display: 'flex',
              flexDirection: 'column',
            })}
          >
            {opened && (
              <Contents
                library={library}
                byId={byId}
                opened={opened}
                keptCount={keptCount}
                checked={checked}
                onToggle={toggle}
              />
            )}
            <Room devices={devices} count={chosen.size} total={total} />
          </div>
          <NextSync />
        </div>
      )}
    </section>
  );
}

/** The 「次の同期」 box: where a sync starts, and the last one's progress, time, or why it stopped. */
function NextSync() {
  const [last, setLast] = useState<SyncRun | undefined>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const reload = () =>
      void window.tonic.syncLog().then((runs) => {
        setLast(runs[0]);
        setNow(Date.now());
      });
    reload();
    return window.tonic.onSyncProgress(reload);
  }, []);
  // a run that falls silent has lost the PC: look again until it counts as stopped
  const running = last !== undefined && isRunning(last, now);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [running]);

  return (
    <aside
      aria-labelledby='next-sync'
      className={css({
        flexShrink: 0,
        '@media (min-width: 1024px)': { w: '[300px]' },
        p: '5',
        borderWidth: '1px',
        borderColor: 'line',
        rounded: 'control',
      })}
    >
      <h2 id='next-sync' className={css({ textStyle: 'section', mb: '3' })}>
        次の同期
      </h2>
      <p className={cx(sub, css({ textStyle: 'caption' }))}>
        同期はスマホの「同期」タブから始めます。
      </p>
      <p
        aria-live='polite'
        className={css({
          mt: '3',
          pt: '3',
          borderTopWidth: '1px',
          borderColor: 'line',
        })}
      >
        {lastSync(last, now)}
      </p>
    </aside>
  );
}

/** The paired phones with their storage reports; null until they first arrive. */
function usePairedDevices() {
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
  return devices;
}

/** The chosen songs' count, and whether they fit each paired phone. */
function Room({
  devices,
  count,
  total,
}: {
  devices: PairedDevice[];
  count: number;
  total: number;
}) {
  return (
    <div className={css({ flexShrink: 0, mt: '4' })}>
      {devices.map(({ name, storage }) => (
        <p key={name}>
          {devices.length > 1 && `${name}：`}
          {roomText(total, storage)}
        </p>
      ))}
      {/* the exact count, to set against Explorer's properties */}
      <output title={`${total.toLocaleString()} バイト`} className={sub}>
        選んだ曲 {count} 曲・{bytes(total)}
      </output>
    </div>
  );
}

/** Playlists and albums in one list: the ones chosen when the screen opened first, so a check does not move a row. */
function Contents({
  library,
  byId,
  opened,
  keptCount,
  checked,
  onToggle,
}: {
  library: LibraryView;
  byId: ReadonlyMap<TrackId, TrackRow>;
  opened: SyncSelection;
  keptCount: number;
  checked: ReadonlySet<string>;
  onToggle: (value: string, on: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const find = useMemo(() => browser(views, library.tracks), [library.tracks]);
  const all = useMemo(() => {
    const playlists = library.playlists.map(
      ({ id, name, smart, trackIds }): Item => {
        const first =
          trackIds[0] === undefined ? undefined : byId.get(trackIds[0]);
        return {
          value: `p:${id}`,
          name,
          detail: smart ? 'スマートプレイリスト' : 'プレイリスト',
          art: first ?? { album: name, cover: null },
          smart,
        };
      },
    );
    const kept: Item[] =
      keptCount > 0
        ? [
            {
              value: 'kept',
              name: `削除したリストの ${keptCount} 曲`,
              detail: 'スマホに残している曲',
              art: null,
            },
          ]
        : [];
    // the unknown-album group ('') cannot be chosen
    const albums = find('albums', '').flatMap((group): Item[] =>
      group.key === ''
        ? []
        : [
            {
              value: `a:${group.key}`,
              plainKeys: [
                ...new Set(group.tracks.map((t) => 'a:' + plainAlbumKey(t))),
              ],
              name: group.label,
              detail: group.sub ? `アルバム・${group.sub}` : 'アルバム',
              art: group.tracks[0] ?? null,
              count: group.tracks.length,
              bytes: group.tracks.reduce((sum, t) => sum + t.size, 0),
            },
          ],
    );
    const first = new Set([
      ...opened.playlists.map((id) => `p:${id}`),
      ...opened.albums.map((key) => `a:${key}`),
      ...(opened.tracks ? ['kept'] : []),
    ]);
    for (const item of albums)
      if (item.plainKeys?.some((key) => first.has(key))) first.add(item.value);
    const items = [...playlists, ...kept, ...albums];
    return [
      ...items.filter((item) => first.has(item.value)),
      ...items.filter((item) => !first.has(item.value)),
    ];
  }, [library.playlists, byId, keptCount, find, opened]);
  const shown = useMemo(() => {
    const text = query.trim().toLowerCase();
    if (!text) return all;
    const albums = new Set(
      find('albums', query).map((group) => `a:${group.key}`),
    );
    return all.filter((item) =>
      item.value.startsWith('a:')
        ? albums.has(item.value)
        : item.name.toLowerCase().includes(text),
    );
  }, [all, find, query]);

  const row = useCallback(
    (item: Item) => (
      <li key={item.value}>
        <Pick
          value={item.value}
          checked={
            checked.has(item.value) || albumCheck(item.plainKeys, checked)
          }
          onToggle={onToggle}
          className={css({
            display: 'grid',
            gridTemplateColumns: '[auto auto minmax(0, 1fr) 4rem 5rem]',
            gap: '4',
            h: 'rowPc',
            px: '3',
            borderBottomWidth: '1px',
            borderColor: 'line',
            _hover: { bg: 'surface' },
          })}
        >
          {item.art ? (
            <Cover track={item.art} className={css({ w: 'thumbPc' })} />
          ) : (
            <span className={css({ w: 'thumbPc' })} />
          )}
          <span className={css({ minW: '[0]' })}>
            <span className={cx(ellipsis, css({ display: 'block' }))}>
              {item.smart && (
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
              {item.name}
            </span>
            <span
              className={cx(
                ellipsis,
                sub,
                css({ display: 'block', textStyle: 'caption' }),
              )}
            >
              {item.detail}
            </span>
          </span>
          <span className={data}>
            {item.count !== undefined && `${item.count} 曲`}
          </span>
          <span className={data}>
            {item.bytes !== undefined && bytes(item.bytes)}
          </span>
        </Pick>
      </li>
    ),
    [checked, onToggle],
  );

  return (
    <section
      aria-labelledby='sync-contents'
      className={css({
        flex: '1',
        display: 'flex',
        flexDirection: 'column',
        minH: '[0]',
      })}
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
        <h2 id='sync-contents' className={css({ textStyle: 'section' })}>
          同期する内容
        </h2>
        <Input.Root
          type='search'
          aria-label='プレイリストとアルバムを検索'
          placeholder='リスト・アルバム・曲名'
          value={query}
          onValueChange={setQuery}
          className={cx(input(), css({ w: '[18rem]' }))}
        />
      </div>
      {shown.length === 0 ? (
        <p className={sub}>
          {all.length === 0
            ? 'プレイリストもアルバムのある曲もまだありません'
            : '見つかりませんでした'}
        </p>
      ) : (
        <WindowedList
          as='ul'
          items={shown}
          rowHeight={sizes.rowPc}
          row={row}
          label='同期する内容'
        />
      )}
    </section>
  );
}

function albumCheck(keys: string[] | undefined, checked: ReadonlySet<string>) {
  if (!keys || !keys.some((key) => checked.has(key))) return false;
  return keys.every((key) => checked.has(key)) ? true : 'indeterminate';
}

/** One checkable line; `value` comes back with the new state. */
export function Pick({
  value,
  checked,
  onToggle,
  children,
  className,
}: {
  value: string;
  checked: boolean | 'indeterminate';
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
          alignItems: 'center',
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
          '&[aria-checked=mixed]': { bg: 'accent', borderColor: 'accent' },
        })}
      >
        <Checkbox.Indicator
          aria-hidden
          className={css({ color: 'onAccent', textStyle: 'caption' })}
        >
          {checked === 'indeterminate' ? (
            '−'
          ) : (
            <Icon name='check' size='inline' />
          )}
        </Checkbox.Indicator>
      </Checkbox.Root>
      {children}
    </label>
  );
}
