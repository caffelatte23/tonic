import type { Line } from '@/library/browse';
import type { StoredSong } from '@/library/songs';
import type { TrackId } from '@tonic/core/sync';

/** The songs selected in a list, by id. Each with its PC, as a sync with another PC can give the id to another song. */
export type Selection = ReadonlyMap<TrackId, StoredSong['pcId']>;

export function toggled(
  selection: Selection,
  { id, pcId }: StoredSong,
): Selection {
  const next = new Map(selection);
  if (!next.delete(id)) next.set(id, pcId);
  return next;
}

/** The selected songs that the list still has. */
export function stillListed(
  selection: Selection,
  lines: readonly Line[],
): Selection {
  return new Map(
    lines.flatMap((line) => {
      if (line.type !== 'song') return [];
      const { id, pcId } = line.track;
      return selection.get(id) === pcId ? [[id, pcId] as const] : [];
    }),
  );
}
