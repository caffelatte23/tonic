import { isSynced, type Song } from '@/library/phone-music';
import { songKey, type SongId } from '@/library/song-id';

import type { Line } from '@/library/browse';

/** The songs selected in a list, by phone song identity. */
export type Selection = ReadonlyMap<string, SongId>;

export function toggled(selection: Selection, song: Song): Selection {
  if (!isSynced(song)) return selection;
  const { id, pcId } = song;
  const next = new Map(selection);
  const key = songKey({ id, pcId });
  if (!next.delete(key)) next.set(key, { id, pcId });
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
      const key = songKey(line.track);
      const id = selection.get(key);
      return id ? [[key, id] as const] : [];
    }),
  );
}
