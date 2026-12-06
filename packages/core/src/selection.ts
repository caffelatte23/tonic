import { evaluate, type SmartQuery, type SmartTrack } from './smart.ts';
import { albumKey } from './tags.ts';

import type { PlaylistId, TrackId, TrackTags } from './model.ts';

/** What the user chose to send. Albums by `albumKey` (tags.ts), the key the アルバム view groups by. */
export type SyncSelection = { playlists: PlaylistId[]; albums: string[] };

export const emptySelection: SyncSelection = { playlists: [], albums: [] };

/** The part of a playlist the selection reads: a smart one (`rule` set) picks by its rule, a manual one by `trackIds`. */
export type SelectablePlaylist = {
  id: PlaylistId;
  trackIds: readonly TrackId[];
  rule: SmartQuery | null;
};

const isId = (value: unknown) =>
  Number.isSafeInteger(value) && (value as number) > 0;

/** Untrusted JSON (the file, IPC) to a selection; null when anything is off. */
export function parseSyncSelection(value: unknown): SyncSelection | null {
  const { playlists, albums } = (value ?? {}) as Record<string, unknown>;
  return Array.isArray(playlists) &&
    playlists.every(isId) &&
    Array.isArray(albums) &&
    albums.every((key) => typeof key === 'string')
    ? { playlists: playlists as PlaylistId[], albums: albums as string[] }
    : null;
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
  const chosen = new Set(selection.playlists);
  for (const playlist of library.playlists) {
    if (!chosen.has(playlist.id)) continue;
    const picked = playlist.rule
      ? evaluate(library.tracks, playlist.rule, now)
      : playlist.trackIds;
    for (const id of picked) ids.add(id);
  }
  return ids;
}

export const totalBytes = (
  ids: Iterable<TrackId>,
  sizeOf: (id: TrackId) => number,
) => {
  let sum = 0;
  for (const id of ids) sum += sizeOf(id);
  return sum;
};
