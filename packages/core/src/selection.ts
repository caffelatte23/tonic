import * as v from 'valibot';

import { evaluate, type SmartQuery, type SmartTrack } from './smart.ts';
import { albumKey, plainAlbumKey, type AlbumTags } from './tags.ts';
import { parseOrNull, rowId } from './valid.ts';

import type { PlaylistId, TrackId } from './model.ts';
import type { SyncPlaylist } from './sync/index.ts';

/** What the user chose to send. Albums by `albumKey` (tags.ts), the key the アルバム view groups by. */
export const syncSelection = v.object({
  playlists: v.array(rowId<PlaylistId>()),
  albums: v.array(v.string()),
  /** Songs of deleted playlists, which stay on the phone (`keepSongsOf`). */
  tracks: v.optional(v.array(rowId<TrackId>())),
});
export type SyncSelection = v.InferOutput<typeof syncSelection>;

export const emptySelection: SyncSelection = { playlists: [], albums: [] };

/** `selection` with the playlist `id` chosen or not; everything else as it was. */
export const withPlaylist = (
  selection: SyncSelection,
  id: PlaylistId,
  on: boolean,
): SyncSelection => {
  const rest = selection.playlists.filter((p) => p !== id);
  return { ...selection, playlists: on ? [...rest, id] : rest };
};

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
  order: 'playlist' | 'membership' = 'playlist',
): SyncPlaylist[] {
  const chosen = new Set(selection.playlists);
  return library.playlists
    .filter(({ id }) => chosen.has(id))
    .map(({ id, name, rule, trackIds }) => ({
      id,
      name,
      trackIds: rule
        ? evaluate(library.tracks, rule, now, order)
        : [...trackIds],
    }));
}

function albumSelected(albums: ReadonlySet<string>, track: AlbumTags) {
  const key = albumKey(track);
  return (
    key !== null &&
    (albums.has(key) ||
      (track.derivedAlbumArtist !== undefined &&
        albums.has(plainAlbumKey(track)!)))
  );
}

/**
 * The chosen songs, each once. Smart playlists are evaluated at `now`. A playlist or a song that no longer exists,
 * or an album no song has any more, adds nothing.
 */
export function selectedTracks(
  selection: SyncSelection,
  library: {
    tracks: readonly (SmartTrack & AlbumTags)[];
    playlists: readonly SelectablePlaylist[];
  },
  now: number,
): Set<TrackId> {
  const ids = new Set<TrackId>();
  const albums = new Set(selection.albums);
  if (albums.size > 0) {
    for (const track of library.tracks) {
      if (albumSelected(albums, track)) ids.add(track.id);
    }
  }
  const own = new Set(selection.tracks);
  if (own.size > 0)
    for (const { id } of library.tracks) if (own.has(id)) ids.add(id);
  for (const { trackIds } of selectedPlaylists(
    selection,
    library,
    now,
    'membership',
  ))
    for (const id of trackIds) ids.add(id);
  return ids;
}

/**
 * The selection once the playlist is deleted: the songs that only it had chosen stay chosen, a smart one's as its rule
 * picks them at `now`.
 */
export function keepSongsOf(
  id: PlaylistId,
  selection: SyncSelection,
  library: Parameters<typeof selectedTracks>[1],
  now: number,
): SyncSelection {
  if (!selection.playlists.includes(id)) return selection;
  const rest = {
    ...selection,
    playlists: selection.playlists.filter((other) => other !== id),
  };
  const still = selectedTracks(rest, library, now);
  const only = [...selectedTracks(selection, library, now)].filter(
    (track) => !still.has(track),
  );
  return only.length === 0
    ? rest
    : { ...rest, tracks: [...(rest.tracks ?? []), ...only] };
}

/**
 * A song of a chosen album stays chosen under its new album key.
 * Keep the old key for songs that were not edited.
 */
export function followAlbums(
  selection: SyncSelection,
  tracks: readonly AlbumTags[],
  edit: { album?: string; albumArtist?: string; artist?: string },
): SyncSelection {
  const chosen = new Set(selection.albums);
  const albums = new Set(chosen);
  const edited = (text: string | undefined, before: string | null) =>
    text === undefined ? before : text.trim() || null;
  for (const track of tracks) {
    if (!albumSelected(chosen, track)) continue;
    const after = albumKey({
      albumArtist: edited(edit.albumArtist, track.albumArtist),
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
