import { isSynced, type PhoneSong, type Song } from '@/library/phone-music';
import { songKey, type SongId } from '@/library/song-id';

import type { Line } from '@/library/browse';

/** The songs selected in a list, by phone song identity. */
export type Selection = ReadonlyMap<string, SongId | PhoneSong>;

export function toggled(selection: Selection, song: Song): Selection {
  const first = selection.values().next().value;
  if (first && 'pcId' in first !== isSynced(song)) return selection;
  const next = new Map(selection);
  const key = songKey(song);
  if (!next.delete(key))
    next.set(key, isSynced(song) ? { id: song.id, pcId: song.pcId } : song);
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

export function selectedBySource(selection: Selection | null) {
  const selected = [...(selection?.values() ?? [])];
  return {
    synced: selected.filter((song) => 'pcId' in song),
    phone: selected.filter((song) => 'uri' in song),
  };
}
