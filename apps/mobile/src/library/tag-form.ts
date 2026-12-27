import { coverOf, maxTrackNo, maxDiscNo, maxYear } from '@tonic/core/tag-write';

import type { PhoneSong } from './phone-music';

const maxCoverBytes = 24 * 1024 * 1024;
export async function readCover(file: {
  size: number;
  bytes(): Promise<Uint8Array>;
}) {
  const tooLarge = 'ジャケットは 24 MB 以下にしてください。';
  if (file.size > maxCoverBytes) throw Error(tooLarge);
  const bytes = await file.bytes();
  if (bytes.length > maxCoverBytes) throw Error(tooLarge);
  return coverOf(bytes);
}

const fields = [
  ['title', 'タイトル'],
  ['artist', 'アーティスト'],
  ['album', 'アルバム'],
  ['albumArtist', 'アルバムアーティスト'],
  ['trackNo', '曲番号', maxTrackNo],
  ['discNo', 'ディスク番号', maxDiscNo],
  ['year', '年', maxYear],
  ['genre', 'ジャンル'],
] as const;

export function currentTracks(chosen: PhoneSong[], scanned: PhoneSong[]) {
  const byUri = new Map(scanned.map((track) => [track.uri, track]));
  return chosen.flatMap((track) => byUri.get(track.uri) ?? []);
}

export function tagFields(tracks: PhoneSong[]) {
  const tags = tracks.map((track) =>
    track.fileTags ? { ...track, ...track.fileTags } : track,
  );
  return fields
    .filter(
      ([key]) => tracks.length === 1 || (key !== 'title' && key !== 'trackNo'),
    )
    .map(([key, label, max]) => {
      const first = String(tags[0]?.[key] ?? '');
      const initial = tags.every((track) => String(track[key] ?? '') === first)
        ? first
        : undefined;
      return { key, label, max, initial };
    });
}

export function tagChanges(
  form: ReturnType<typeof tagFields>,
  values: Record<string, string>,
) {
  const changes: Record<string, string | number | null> = {};
  for (const { key, label, max, initial } of form) {
    const value = values[key];
    if (value === undefined || value === initial) continue;
    if (
      max &&
      value &&
      (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max)
    )
      return label + 'は 1〜' + max + ' にしてください';
    changes[key] = max ? (value ? Number(value) : null) : value;
  }
  return changes;
}
