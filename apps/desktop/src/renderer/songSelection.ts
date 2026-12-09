import type { TrackId } from '@tonic/core';

export type SongSelection = { ids: ReadonlySet<TrackId>; anchor: number };

export function selectSongs(
  tracks: readonly { id: TrackId }[],
  previous: SongSelection,
  mode: 'single' | 'toggle' | 'range' | 'all',
  index: number,
): SongSelection {
  if (mode === 'all') {
    return {
      ids: new Set(tracks.map(({ id }) => id)),
      anchor: previous.anchor,
    };
  }
  if (mode === 'range') {
    const from = Math.min(previous.anchor, index);
    const to = Math.max(previous.anchor, index);
    return {
      ids: new Set(tracks.slice(from, to + 1).map(({ id }) => id)),
      anchor: previous.anchor,
    };
  }
  const { id } = tracks[index]!;
  if (mode === 'single') return { ids: new Set([id]), anchor: index };
  const ids = new Set(previous.ids);
  if (!ids.delete(id)) ids.add(id);
  return { ids, anchor: index };
}
