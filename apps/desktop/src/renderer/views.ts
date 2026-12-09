import { compareBy, views, type Group } from '@tonic/core/browse';
import { sizes, space } from '@tonic/tokens';

import type { TrackRow } from '../preload/bridge.ts';
import type { TrackId } from '@tonic/core';

export { views };
export type BrowseView = keyof typeof views;

export const albumOrders = [
  { value: 'recent', label: '最近追加した順' },
  { value: 'name', label: '名前順' },
  { value: 'artist', label: 'アーティスト順' },
] as const;
export type AlbumOrder = (typeof albumOrders)[number]['value'];

export type Album = Group<TrackRow> & {
  art: TrackRow;
  year: number | null;
  addedAt: number;
  synced: boolean;
};

export function albumsOf(
  groups: Group<TrackRow>[],
  chosen: ReadonlySet<TrackId>,
): Album[] {
  return groups.flatMap((group) => {
    const first = group.tracks[0];
    if (!first) return [];
    return [
      {
        ...group,
        art: group.tracks.find((track) => track.cover) ?? first,
        year: group.tracks.find((track) => track.year !== null)?.year ?? null,
        addedAt: group.tracks.reduce(
          (latest, track) => Math.max(latest, track.addedAt),
          first.addedAt,
        ),
        synced: group.tracks.every((track) => chosen.has(track.id)),
      },
    ];
  });
}

const albumName = (a: Album) => (a.key === '' ? null : a.label);
const albumArtist = (a: Album) => a.sub ?? null;
const albumCompare = {
  recent: compareBy<Album>((a) => -a.addedAt, albumName, albumArtist),
  name: compareBy(albumName, albumArtist),
  artist: compareBy(albumArtist, albumName),
} satisfies Record<AlbumOrder, (a: Album, b: Album) => number>;

export const sortAlbums = (albums: Album[], order: AlbumOrder) =>
  albums.toSorted(albumCompare[order]);

export function coverColumns(width: number) {
  const gap = space[6];
  const columns = Math.max(
    1,
    Math.floor((width + gap) / (sizes.albumCoverPc + gap)),
  );
  return {
    columns,
    tileWidth: Math.max(0, (width - (columns - 1) * gap) / columns),
  };
}

export function artistCovers(tracks: TrackRow[]) {
  const albums = new Map<string | null, TrackRow>();
  for (const track of tracks) {
    const known = albums.get(track.album);
    if (!known || (!known.cover && track.cover)) albums.set(track.album, track);
  }
  if (albums.size > 1) albums.delete(null);
  return [...albums.values()].slice(0, 4);
}

export const popularTracks = (tracks: TrackRow[]) =>
  tracks
    .filter((track) => track.playCount > 0)
    .sort((a, b) => b.playCount - a.playCount)
    .slice(0, 5);
