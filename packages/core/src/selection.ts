import * as v from 'valibot';

import { evaluate, type SmartQuery, type SmartTrack } from './smart.ts';
import { albumKey } from './tags.ts';
import { parseOrNull, rowId } from './valid.ts';

import type { PlaylistId, TrackId, TrackTags } from './model.ts';
import type { SyncPlaylist } from './sync/index.ts';

/** What the user chose to send. Albums by `albumKey` (tags.ts), the key the アルバム view groups by. */
export const syncSelection = v.object({
  playlists: v.array(rowId<PlaylistId>()),
  albums: v.array(v.string()),
});
export type SyncSelection = v.InferOutput<typeof syncSelection>;

export const emptySelection: SyncSelection = { playlists: [], albums: [] };

/** The part of a playlist the selection reads: a smart one (`rule` set) picks by its rule, a manual one by `trackIds`. */
export type SelectablePlaylist = {
  id: PlaylistId;
  name: string;
  trackIds: readonly TrackId[];
  rule: SmartQuery | null;
};

/** Untrusted JSON (the file, IPC) to a selection; null when anything is off. */
export const parseSyncSelection = (value: unknown) =>
  parseOrNull(syncSelection, value);

/** The chosen playlists that still exist, in the library's order, with the songs a smart one picks at `now`. */
export function selectedPlaylists(
  selection: SyncSelection,
  library: {
    tracks: readonly SmartTrack[];
    playlists: readonly SelectablePlaylist[];
  },
  now: number,
): SyncPlaylist[] {
  const chosen = new Set(selection.playlists);
  return library.playlists
    .filter(({ id }) => chosen.has(id))
    .map(({ id, name, rule, trackIds }) => ({
      id,
      name,
      trackIds: rule ? evaluate(library.tracks, rule, now) : [...trackIds],
    }));
}

/**
 * The chosen songs, each once. Smart playlists are evaluated at `now`. A playlist that no longer exists,
 * or an album no song has any more, adds nothing.
 */
export function selectedTracks(
  selection: SyncSelection,
  library: {
    tracks: readonly (SmartTrack &
      Pick<TrackTags, 'album' | 'albumArtist' | 'artist'>)[];
    playlists: readonly SelectablePlaylist[];
  },
  now: number,
): Set<TrackId> {
  const ids = new Set<TrackId>();
  const albums = new Set(selection.albums);
  if (albums.size > 0) {
    for (const track of library.tracks) {
      const key = albumKey(track);
      if (key !== null && albums.has(key)) ids.add(track.id);
    }
  }
  for (const { trackIds } of selectedPlaylists(selection, library, now))
    for (const id of trackIds) ids.add(id);
  return ids;
}

/**
 * The selection once `edit` is in the tags of `tracks`: a song of a chosen album stays chosen under the album's new
 * name. The old name stays too, for the songs that were not edited.
 */
export function followAlbums(
  selection: SyncSelection,
  tracks: readonly Pick<TrackTags, 'album' | 'albumArtist' | 'artist'>[],
  edit: { album?: string; artist?: string },
): SyncSelection {
  const chosen = new Set(selection.albums);
  const albums = new Set(chosen);
  const edited = (text: string | undefined, before: string | null) =>
    text === undefined ? before : text.trim() || null;
  for (const track of tracks) {
    const before = albumKey(track);
    if (before === null || !chosen.has(before)) continue;
    const after = albumKey({
      albumArtist: track.albumArtist,
      album: edited(edit.album, track.album),
      artist: edited(edit.artist, track.artist),
    });
    if (after !== null) albums.add(after);
  }
  return { ...selection, albums: [...albums] };
}

export const totalBytes = (
  ids: Iterable<TrackId>,
  sizeOf: (id: TrackId) => number,
) => {
  let sum = 0;
  for (const id of ids) sum += sizeOf(id);
  return sum;
};
