import { isCoverId, type CoverId, type SyncTrack } from '@tonic/core/sync';
import { Directory, File, Paths } from 'expo-file-system';

const folder = new Directory(Paths.document, 'songs');
const covers = new Directory(Paths.document, 'covers');

type Version = Pick<SyncTrack, 'id' | 'hash' | 'format' | 'size'>;
export const songFileName = ({ id, hash, format }: Version) =>
  `${id}.${hash}.${format}`;

/** Where this version of the song is. Another version has another name, so neither overwrites the other. */
export const songFile = (track: Version) =>
  new File(folder, songFileName(track));
const partFile = (track: Version) =>
  new File(folder, `${songFileName(track)}.part`);

/** Whether the finished file is there, whole. */
export function hasFile(track: Version) {
  const file = songFile(track);
  return file.exists && file.size === track.size;
}

export async function downloadPart(
  track: Version,
  { url, headers }: { url: string; headers: Record<string, string> },
  onBytes: (bytes: number) => void,
  signal?: AbortSignal,
) {
  folder.create({ intermediates: true, idempotent: true });
  await File.downloadFileAsync(url, partFile(track), {
    headers,
    idempotent: true,
    signal,
    onProgress: ({ bytesWritten }) => onBytes(bytesWritten),
  });
}

/** The downloaded part's sha256, hex. */
export const hashPart = (track: Version) => partFile(track).digest('SHA-256');

export const finishPart = (track: Version) =>
  partFile(track).move(songFile(track), { overwrite: true });

function filesOutside(tracks: readonly Version[]) {
  if (!folder.exists) return [];
  const names = new Set(tracks.map(songFileName));
  return folder
    .list()
    .filter(
      (entry): entry is File => entry instanceof File && !names.has(entry.name),
    );
}

export function reclaimableBytes(tracks: readonly Version[]) {
  return filesOutside(tracks).reduce((sum, file) => sum + file.size, 0);
}

export function deleteFile(track: Version) {
  const file = songFile(track);
  if (file.exists) file.delete();
}

/** Deletes every file that is not one of `tracks`: old versions, unfinished parts and what `deleteFile` left. */
export function keepOnly(tracks: readonly Version[]) {
  for (const file of filesOutside(tracks)) file.delete();
}

export const coverFile = (id: CoverId) => new File(covers, `${id}.jpg`);

const coverEntries = () => (covers.exists ? covers.list() : []);

export function coverIds(): Set<CoverId> {
  const ids = new Set<CoverId>();
  for (const entry of coverEntries()) {
    if (!(entry instanceof File) || !entry.name.endsWith('.jpg')) continue;
    const id = entry.name.slice(0, -4);
    if (isCoverId(id)) ids.add(id);
  }
  return ids;
}

/** Only verified downloads get a final filename. A cut-off write leaves a .part file. */
export async function saveCover(id: CoverId, bytes: Uint8Array, size: number) {
  if (size <= 0 || bytes.byteLength !== size) return false;
  covers.create({ intermediates: true, idempotent: true });
  const part = new File(covers, `${id}.part`);
  await part.write(bytes);
  if (part.size !== size) return false;
  await part.move(coverFile(id), { overwrite: true });
  return true;
}

export function keepCovers(ids: ReadonlySet<CoverId>) {
  for (const entry of coverEntries()) {
    if (!(entry instanceof File)) continue;
    const id = entry.name.split('.')[0] ?? '';
    if (
      isCoverId(id) &&
      (entry.name === `${id}.part` ||
        (entry.name === `${id}.jpg` && !ids.has(id)))
    )
      entry.delete();
  }
}
