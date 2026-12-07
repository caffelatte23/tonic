import { Directory, File, Paths } from 'expo-file-system';

import type { SyncTrack } from '@tonic/core/sync';

const folder = new Directory(Paths.document, 'songs');

type Version = Pick<SyncTrack, 'id' | 'hash' | 'format' | 'size'>;
const nameOf = ({ id, hash, format }: Version) => `${id}.${hash}.${format}`;

/** Where this version of the song is. Another version has another name, so neither overwrites the other. */
export const songFile = (track: Version) => new File(folder, nameOf(track));
const partFile = (track: Version) => new File(folder, `${nameOf(track)}.part`);

/** Whether the finished file is there, whole. */
export function hasFile(track: Version) {
  const file = songFile(track);
  return file.exists && file.size === track.size;
}

export async function downloadPart(
  track: Version,
  { url, headers }: { url: string; headers: Record<string, string> },
  onBytes: (bytes: number) => void,
) {
  folder.create({ intermediates: true, idempotent: true });
  await File.downloadFileAsync(url, partFile(track), {
    headers,
    idempotent: true,
    onProgress: ({ bytesWritten }) => onBytes(bytesWritten),
  });
}

/** The downloaded part's sha256, hex. */
export const hashPart = (track: Version) => partFile(track).digest('SHA-256');

export const finishPart = (track: Version) =>
  partFile(track).move(songFile(track), { overwrite: true });

/** Deletes every file that is not one of `tracks`: old versions and unfinished parts. Nothing else deletes songs. */
export function keepOnly(tracks: readonly Version[]) {
  if (!folder.exists) return;
  const names = new Set(tracks.map(nameOf));
  for (const entry of folder.list())
    if (entry instanceof File && !names.has(entry.name)) entry.delete();
}
