import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  type MouseEvent,
} from 'react';

import { css, cx } from '../../styled-system/css';
import { button, iconButton } from '../../styled-system/recipes';
import { Cover } from './Cover.tsx';
import {
  ArtistCover,
  CoverGrid,
  type GridItems,
  type OpenCover,
} from './CoverGrid.tsx';
import { Icon } from './icons.tsx';
import { ellipsis, focusRing } from './libraryStyles.ts';
import { SongTable, type OpenTags } from './SongTable.tsx';
import { popularTracks, type Album } from './views.ts';

import type { LibraryView, TrackRow } from '../preload/bridge.ts';
import type { TrackId } from '@tonic/core';
import type { Group } from '@tonic/core/browse';

const panel = css.raw({
  position: 'absolute',
  inset: '[0]',
  display: 'flex',
  flexDirection: 'column',
  minH: '[0]',
});

function Heading({
  group,
  album,
  backLabel,
  onBack,
  visible,
}: {
  group: Group<TrackRow>;
  album?: Album;
  backLabel: string;
  onBack: () => void;
  visible: boolean;
}) {
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (visible) back.current?.focus({ preventScroll: true });
  }, [visible]);

  const play = useCallback(
    async (shuffle: boolean) => {
      await window.tonic.setShuffle(shuffle);
      const ids = group.tracks.map((track) => track.id);
      await window.tonic.play(
        ids,
        shuffle ? Math.floor(Math.random() * ids.length) : 0,
      );
    },
    [group.tracks],
  );
  const playInOrder = useCallback(() => void play(false), [play]);
  const playShuffled = useCallback(() => void play(true), [play]);
  const metadata = album && [album.sub, album.year].filter(Boolean).join(' · ');

  return (
    <header
      className={css({
        display: 'flex',
        alignItems: 'flex-end',
        columnGap: '7',
        mb: '8',
      })}
    >
      <div
        className={cx(
          css({ maxW: '[40%]', flexShrink: 0 }),
          album ? css({ w: 'albumHeroPc' }) : css({ w: 'artistCoverPc' }),
        )}
      >
        {album ? (
          <Cover track={album.art} className={css({ rounded: 'hero' })} />
        ) : (
          <ArtistCover tracks={group.tracks} />
        )}
      </div>
      <div
        className={css({
          display: 'grid',
          flex: '1',
          gridTemplateColumns: '[minmax(0, 1fr)]',
          gap: '3',
          minW: '[0]',
          overflowWrap: 'anywhere',
        })}
      >
        <div
          className={cx(
            ellipsis,
            css({ textStyle: 'label', color: 'textSub' }),
          )}
        >
          <button
            ref={back}
            type='button'
            aria-label={`${backLabel}に戻る`}
            onClick={onBack}
            className={cx(
              focusRing,
              css({
                cursor: 'pointer',
                textDecoration: 'underline',
                _hover: { color: 'text' },
              }),
            )}
          >
            {backLabel}
          </button>
          {' / '}
          {group.label}
        </div>
        <h1
          title={group.label}
          className={css({ textStyle: 'display', lineClamp: 2 })}
        >
          {group.label}
        </h1>
        {metadata && (
          <p className={css({ textStyle: 'body', color: 'textSub' })}>
            {metadata}
          </p>
        )}
        <div className={css({ display: 'flex', gap: '3' })}>
          <button
            type='button'
            aria-label={`${group.label}を再生`}
            onClick={playInOrder}
            className={cx(
              iconButton({ size: 'touch', filled: true }),
              focusRing,
              css({ color: 'onAccent' }),
            )}
          >
            <Icon name='play' className={css({ fill: 'currentColor' })} />
          </button>
          <button
            type='button'
            aria-label='シャッフル再生'
            onClick={playShuffled}
            className={cx(
              iconButton({ size: 'touch', outlined: true }),
              focusRing,
            )}
          >
            <Icon name='shuffle' />
          </button>
        </div>
      </div>
    </header>
  );
}

export function AlbumDetail({
  album,
  playlists,
  syncedTracks,
  backLabel,
  onBack,
  onEditTags,
}: {
  album: Album;
  playlists: LibraryView['playlists'];
  syncedTracks: ReadonlySet<TrackId>;
  backLabel: string;
  onBack: () => void;
  onEditTags: OpenTags;
}) {
  const editAlbum = useCallback(
    (event: MouseEvent<HTMLButtonElement>) =>
      onEditTags(album.tracks, event.currentTarget),
    [album.tracks, onEditTags],
  );
  return (
    <section className={css(panel)}>
      <Heading
        group={album}
        album={album}
        backLabel={backLabel}
        onBack={onBack}
        visible
      />
      <button
        type='button'
        onClick={editAlbum}
        className={cx(button(), css({ alignSelf: 'flex-start', mb: '3' }))}
      >
        アルバムのタグ編集
      </button>
      <SongTable
        tracks={album.tracks}
        kind='album'
        label={album.label}
        playlists={playlists}
        syncedTracks={syncedTracks}
        onEditTags={onEditTags}
      />
    </section>
  );
}

export function ArtistDetail({
  artist,
  albums,
  playlists,
  syncedTracks,
  onOpen,
  onBack,
  onEditTags,
  visible,
}: {
  artist: Group<TrackRow>;
  albums: Album[];
  playlists: LibraryView['playlists'];
  syncedTracks: ReadonlySet<TrackId>;
  onOpen: OpenCover;
  onBack: () => void;
  onEditTags: OpenTags;
  visible: boolean;
}) {
  const popular = useMemo(() => popularTracks(artist.tracks), [artist.tracks]);
  const items = useMemo(
    (): GridItems => ({ kind: 'albums', albums, showYear: true }),
    [albums],
  );
  return (
    <section
      className={cx(
        css(panel, {
          display: 'block',
          overflowY: 'auto',
          scrollbarGutter: 'stable',
        }),
        !visible && css({ visibility: 'hidden' }),
      )}
      inert={!visible}
    >
      <Heading
        group={artist}
        backLabel='アーティスト'
        onBack={onBack}
        visible={visible}
      />
      <h2 className={css({ textStyle: 'section', mb: '4' })}>アルバム</h2>
      <CoverGrid items={items} label='アルバム' onOpen={onOpen} inline />
      {popular.length > 0 && (
        <section>
          <h2 className={css({ textStyle: 'section', mb: '2' })}>よく聴く曲</h2>
          <SongTable
            tracks={popular}
            kind='popular'
            syncedTracks={syncedTracks}
            onEditTags={onEditTags}
            label='よく聴く曲'
            playlists={playlists}
          />
        </section>
      )}
    </section>
  );
}
