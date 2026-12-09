import {
  emptySelection,
  selectedTracks,
  type SyncSelection,
} from '@tonic/core';
import { browser } from '@tonic/core/browse';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { css, cx } from '../../styled-system/css';
import { button, iconButton, input } from '../../styled-system/recipes';
import { Input } from '../ui/input.ts';
import { Select } from '../ui/select.ts';
import { CoverGrid, type GridItems, type OpenCover } from './CoverGrid.tsx';
import { Icon } from './icons.tsx';
import { ImportBanner } from './ImportBanner.tsx';
import { AlbumDetail, ArtistDetail } from './LibraryDetail.tsx';
import { focusRing } from './libraryStyles.ts';
import { menuContent, menuItem } from './popup.ts';
import { SongTable, type OpenTags } from './SongTable.tsx';
import {
  albumOrders,
  albumsOf,
  sortAlbums,
  views,
  type AlbumOrder,
  type BrowseView,
} from './views.ts';

import type { LibraryView, TrackRow } from '../preload/bridge.ts';
import type { Group } from '@tonic/core/browse';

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

type ArtistPage = { kind: 'artist'; key: string; restoreFocus: () => void };
type Detail =
  | ArtistPage
  | {
      kind: 'album';
      key: string;
      restoreFocus: () => void;
      artist: ArtistPage | null;
    };

const noTracks: TrackRow[] = [];
const column = css({
  flex: '1',
  minH: '[0]',
  display: 'flex',
  flexDirection: 'column',
});

export function Browse({
  view,
  library,
  onAdded,
  onEditTags,
}: {
  view: BrowseView;
  library: LibraryView;
  onAdded: () => void;
  onEditTags: OpenTags;
}) {
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState<AlbumOrder>('recent');
  const [detail, setDetail] = useState<Detail | null>(null);
  const closeDetail = useCallback(() => setDetail(null), []);
  const searchControls = useSearch(query, setQuery, closeDetail);

  const { chosen, groups, allAlbums, allArtists, items } = useBrowseResults(
    view,
    library,
    query,
    order,
  );

  const artistPage = detail?.kind === 'album' ? detail.artist : detail;
  const artist =
    artistPage && allArtists.find((group) => group.key === artistPage.key);
  const artistAlbums = useMemo(
    () =>
      artist
        ? albumsOf(browser(views, artist.tracks)('albums', ''), chosen)
        : [],
    [artist, chosen],
  );
  const album =
    detail?.kind === 'album' &&
    (artistPage ? artistAlbums : allAlbums).find(
      (item) => item.key === detail.key,
    );

  const openCover: OpenCover = useCallback(
    (key, restoreFocus) => {
      setDetail(
        view === 'artists'
          ? { kind: 'artist', key, restoreFocus }
          : { kind: 'album', key, restoreFocus, artist: null },
      );
    },
    [view],
  );
  const openArtistAlbum: OpenCover = useCallback(
    (key, restoreFocus) => {
      setDetail({ kind: 'album', key, restoreFocus, artist: artistPage });
    },
    [artistPage],
  );
  const goBack = useCallback(() => {
    if (!detail) return;
    setDetail(detail.kind === 'album' ? detail.artist : null);
    requestAnimationFrame(detail.restoreFocus);
  }, [detail]);
  const changeOrder = useCallback((value: string | null) => {
    const next = albumOrders.find((item) => item.value === value);
    if (next) setOrder(next.value);
  }, []);

  const sort = useMemo(
    () => (view === 'albums' ? { order, changeOrder } : null),
    [view, order, changeOrder],
  );
  const { label } = views[view];
  if (library.tracks.length === 0) {
    return (
      <section>
        <h1 className={css({ textStyle: 'title', mb: '6' })}>{label}</h1>
        <ImportBanner />
        <p className={css({ color: 'textSub', mb: '4' })}>まだ曲がありません</p>
        <AddFolder onAdded={onAdded} />
      </section>
    );
  }
  return (
    <div className={cx(column, css({ position: 'relative' }))}>
      <section
        className={cx(
          column,
          (album || artist) && css({ visibility: 'hidden' }),
        )}
        inert={Boolean(album || artist)}
      >
        <BrowseHeader label={label} sort={sort} search={searchControls} />
        <ImportBanner />
        <BrowseResults
          view={view}
          groups={groups}
          items={items}
          playlists={library.playlists}
          syncedTracks={chosen}
          onOpen={openCover}
          onEditTags={onEditTags}
          resetKey={`${query}\u0000${order}`}
        />
      </section>
      {artist && (
        <ArtistDetail
          artist={artist}
          albums={artistAlbums}
          syncedTracks={chosen}
          playlists={library.playlists}
          onOpen={openArtistAlbum}
          onEditTags={onEditTags}
          onBack={goBack}
          visible={!album}
        />
      )}
      {album && (
        <AlbumDetail
          key={album.key}
          album={album}
          playlists={library.playlists}
          syncedTracks={chosen}
          backLabel={artist?.label ?? label}
          onEditTags={onEditTags}
          onBack={goBack}
        />
      )}
    </div>
  );
}

function BrowseResults({
  view,
  groups,
  items,
  playlists,
  syncedTracks,
  onOpen,
  resetKey,
  onEditTags,
}: {
  view: BrowseView;
  groups: Group<TrackRow>[];
  items: GridItems;
  playlists: LibraryView['playlists'];
  syncedTracks: ReturnType<typeof selectedTracks>;
  onOpen: OpenCover;
  resetKey: string;
  onEditTags: OpenTags;
}) {
  const { label } = views[view];
  const songs = view === 'songs';
  return (
    <>
      {(!songs || groups.length === 0) && (
        <output
          className={
            songs
              ? css({ color: 'textSub', textStyle: 'label', mb: '4' })
              : css({ srOnly: true })
          }
        >
          {!songs && (
            <span>
              {groups.length} {label}
            </span>
          )}
          <span>
            {groups.reduce((sum, group) => sum + group.tracks.length, 0)} 曲
          </span>
        </output>
      )}
      {groups.length === 0 ? (
        <p className={css({ color: 'textSub' })}>見つかりませんでした</p>
      ) : songs ? (
        <SongTable
          tracks={groups[0]?.tracks ?? noTracks}
          kind='songs'
          label={label}
          playlists={playlists}
          syncedTracks={syncedTracks}
          onEditTags={onEditTags}
        />
      ) : (
        <CoverGrid
          items={items}
          label={label}
          onOpen={onOpen}
          resetKey={resetKey}
        />
      )}
    </>
  );
}

function useSearch(
  query: string,
  setQuery: (query: string) => void,
  closeDetail: () => void,
) {
  const [searchOpen, setSearchOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const openSearch = useCallback(() => {
    closeDetail();
    setSearchOpen(true);
    requestAnimationFrame(() => search.current?.focus());
  }, [closeDetail]);
  const closeSearch = useCallback(() => {
    setQuery('');
    setSearchOpen(false);
    searchButton.current?.focus();
  }, [setQuery]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        openSearch();
      } else if (event.key === 'Escape' && event.target === search.current) {
        event.preventDefault();
        closeSearch();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openSearch, closeSearch]);
  return {
    query,
    setQuery,
    searchOpen,
    search,
    searchButton,
    openSearch,
    closeSearch,
  };
}

const sortItems = [...albumOrders];

function BrowseHeader({
  label,
  sort,
  search: controls,
}: {
  label: string;
  sort: {
    order: AlbumOrder;
    changeOrder: (value: string | null) => void;
  } | null;
  search: ReturnType<typeof useSearch>;
}) {
  const {
    query,
    setQuery,
    searchOpen,
    search,
    searchButton,
    openSearch,
    closeSearch,
  } = controls;
  return (
    <header
      className={css({
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        columnGap: '4',
        rowGap: '2',
        mb: '6',
      })}
    >
      <h1 className={css({ textStyle: 'title' })}>{label}</h1>
      <div
        className={css({
          display: 'flex',
          gap: '3',
          minW: '[0]',
          flexWrap: 'wrap',
        })}
      >
        {searchOpen && (
          <Input.Group
            className={css({
              position: 'relative',
              w: '[18rem]',
              maxW: 'full',
              '& input::-webkit-search-cancel-button': { display: 'none' },
            })}
          >
            <Input.Root
              ref={search}
              type='search'
              aria-label='ライブラリを検索'
              placeholder='曲名・アーティスト・アルバム'
              value={query}
              onValueChange={setQuery}
              className={cx(input(), css({ pr: '9' }))}
            />
            <Input.Clear
              aria-label='検索を消す'
              className={cx(
                iconButton(),
                css({ position: 'absolute', top: '[0]', right: '[0]' }),
              )}
            >
              <Icon name='close' size='inline' />
            </Input.Clear>
          </Input.Group>
        )}
        <button
          ref={searchButton}
          type='button'
          aria-label={searchOpen ? '検索を閉じる' : '検索'}
          aria-expanded={searchOpen}
          onClick={searchOpen ? closeSearch : openSearch}
          className={cx(iconButton({ outlined: true }), focusRing)}
        >
          <Icon name={searchOpen ? 'close' : 'search'} size='inline' />
        </button>
        {sort && (
          <Select.Root
            items={sortItems}
            value={sort.order}
            onValueChange={sort.changeOrder}
          >
            <Select.Trigger
              aria-label='アルバムの並び順'
              className={cx(button(), focusRing)}
            >
              <Select.Value />
              <Icon name='down' size='inline' />
            </Select.Trigger>
            <Select.Content className={menuContent}>
              {albumOrders.map((item) => (
                <Select.Item
                  key={item.value}
                  value={item.value}
                  className={menuItem}
                >
                  {item.label}
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
        )}
      </div>
    </header>
  );
}

function useBrowseResults(
  view: BrowseView,
  library: LibraryView,
  query: string,
  order: AlbumOrder,
) {
  const [selection, setSelection] = useState<SyncSelection>(emptySelection);
  useEffect(() => {
    let current = true;
    void window.tonic.syncSelection().then((saved) => {
      if (current) setSelection(saved);
    });
    return () => {
      current = false;
    };
  }, [library]);
  const chosen = useMemo(
    // oxlint-disable-next-line react/purity -- evaluate smart playlists at this library reload
    () => selectedTracks(selection, library, Date.now()),
    [selection, library],
  );

  const find = useMemo(() => browser(views, library.tracks), [library.tracks]);
  const groups = useMemo(() => find(view, query), [find, view, query]);
  const allAlbums = useMemo(
    () =>
      view === 'albums'
        ? sortAlbums(albumsOf(find('albums', ''), chosen), order)
        : [],
    [find, view, chosen, order],
  );
  const albums = useMemo(() => {
    if (!query.trim()) return allAlbums;
    const matching = new Set(groups.map((group) => group.key));
    return allAlbums.filter((album) => matching.has(album.key));
  }, [allAlbums, groups, query]);
  const allArtists = useMemo(
    () => (view === 'artists' ? find('artists', '') : []),
    [find, view],
  );
  const artists = useMemo(() => {
    if (!query.trim()) return allArtists;
    const matching = new Set(groups.map((group) => group.key));
    return allArtists.filter((artist) => matching.has(artist.key));
  }, [allArtists, groups, query]);

  const items = useMemo(
    (): GridItems =>
      view === 'albums'
        ? { kind: 'albums', albums }
        : { kind: 'artists', artists },
    [view, albums, artists],
  );

  return { chosen, groups, allAlbums, allArtists, items };
}
