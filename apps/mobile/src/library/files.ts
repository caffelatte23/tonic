import { isCoverId, type CoverId, type SyncTrack } from '@tonic/core/sync';
import { Directory, File } from 'expo-file-system';

import {
  publishFile,
  SdMissing,
  sdVolume,
  storageRoot,
  type StorageLocation,
} from '@/library/storage-volume';

export type Version = Pick<SyncTrack, 'id' | 'hash' | 'format' | 'size'> & {
  location?: StorageLocation;
};

type Folder = 'songs' | 'covers';
const mountedLocations = () => {
  const sd = sdVolume();
  return sd ? (['internal', sd.location] as const) : (['internal'] as const);
};

function folderFor(folder: Folder, location: StorageLocation) {
  const root = storageRoot(location);
  return root ? new Directory(root, folder) : null;
}

function preparePart(folder: Folder, name: string, location: StorageLocation) {
  const root = storageRoot(location);
  if (!root) throw new SdMissing();
  const directory = new Directory(root, folder);
  const part = new File(directory, `${name}.part`);
  if (location === 'internal') {
    directory.create({ intermediates: true, idempotent: true });
  } else {
    // Expo's file:// permission check requires SD paths to exist before writing.
    if (!directory.exists) root.createDirectory(folder);
    if (!part.exists) directory.createFile(part.name, null);
  }
  return part;
}

function fileIn(folder: Folder, name: string, location: StorageLocation) {
  const dir = folderFor(folder, location);
  return dir ? new File(dir, name) : null;
}

export const songFileName = ({ id, hash, format }: Version) =>
  `${id}.${hash}.${format}`;

export const songFileKey = (track: Version) =>
  `${track.location ?? 'internal'}/${songFileName(track)}`;

/** Where this version of the song is. Another version has another name, so neither overwrites the other. */
export const songFile = (
  track: Version,
  location = track.location ?? 'internal',
) => fileIn('songs', songFileName(track), location);

const movedLocations = new Map<string, StorageLocation>();

export function noteSongMoved(
  track: Version,
  source: StorageLocation,
  location: StorageLocation,
) {
  movedLocations.delete(songFileKey({ ...track, location }));
  movedLocations.set(songFileKey({ ...track, location: source }), location);
}

/** A library screen may still have the row it read before the move. */
export function playbackFile(track: Version) {
  const file = songFile(track);
  const moved = movedLocations.get(songFileKey(track));
  return moved && !file?.exists ? songFile(track, moved) : file;
}

const requiredFile = (file: File | null) => {
  if (!file) throw new SdMissing();
  return file;
};

/** Whether the finished file is there, whole. */
export function hasFile(track: Version) {
  const file = songFile(track);
  return !!file?.exists && file.size === track.size;
}

export async function downloadPart(
  track: Version,
  { url, headers }: { url: string; headers: Record<string, string> },
  onBytes: (bytes: number) => void,
  signal?: AbortSignal,
  location: StorageLocation = 'internal',
) {
  const part = preparePart('songs', songFileName(track), location);
  await File.downloadFileAsync(url, part, {
    headers,
    idempotent: true,
    signal,
    onProgress: ({ bytesWritten }) => onBytes(bytesWritten),
  });
}

/** The downloaded part's sha256, hex. */
export const hashPart = (
  track: Version,
  location: StorageLocation = 'internal',
) =>
  requiredFile(fileIn('songs', `${songFileName(track)}.part`, location)).digest(
    'SHA-256',
  );

export async function finishPart(
  track: Version,
  location: StorageLocation = 'internal',
) {
  const part = requiredFile(
    fileIn('songs', `${songFileName(track)}.part`, location),
  );
  const file = requiredFile(songFile(track, location));
  if (location === 'internal') await part.move(file, { overwrite: true });
  else await publishFile(part.uri, file.uri);
}

function filesOutside(tracks: readonly Version[], location: StorageLocation) {
  const folder = folderFor('songs', location);
  if (!folder?.exists) return [];
  const names = new Set(
    tracks
      .filter((track) => (track.location ?? 'internal') === location)
      .map(songFileName),
  );
  return folder
    .list()
    .filter(
      (entry): entry is File => entry instanceof File && !names.has(entry.name),
    );
}

export function reclaimableBytes(
  tracks: readonly Version[],
  location: StorageLocation = 'internal',
) {
  return filesOutside(tracks, location).reduce(
    (sum, file) => sum + file.size,
    0,
  );
}

export function deleteFile(track: Version) {
  const file = songFile(track);
  if (file?.exists) file.delete();
}

/** Deletes every file that is not one of `tracks`: old versions, unfinished parts and what `deleteFile` left. */
export function keepOnly(tracks: readonly Version[]) {
  for (const location of mountedLocations())
    for (const file of filesOutside(tracks, location)) file.delete();
}

export const coverFile = (
  id: CoverId,
  location: StorageLocation = 'internal',
) => fileIn('covers', `${id}.jpg`, location);

export function artworkFile(
  id: CoverId,
  preferred: StorageLocation = 'internal',
) {
  const file = coverFile(id, preferred);
  if (file?.exists) return file;
  for (const location of mountedLocations()) {
    if (location === preferred) continue;
    const alternative = coverFile(id, location);
    if (alternative?.exists) return alternative;
  }
  return null;
}

function coverEntries(location: StorageLocation) {
  const dir = folderFor('covers', location);
  return dir?.exists ? dir.list() : [];
}

export function coverIds(location: StorageLocation = 'internal'): Set<CoverId> {
  const ids = new Set<CoverId>();
  for (const entry of coverEntries(location)) {
    if (!(entry instanceof File) || !entry.name.endsWith('.jpg')) continue;
    const id = entry.name.slice(0, -4);
    if (isCoverId(id)) ids.add(id);
  }
  return ids;
}

/** Only verified downloads get a final filename. A cut-off write leaves a .part file. */
export async function saveCover(
  id: CoverId,
  bytes: Uint8Array,
  size: number,
  location: StorageLocation = 'internal',
) {
  if (size <= 0 || bytes.byteLength !== size) return false;
  const part = preparePart('covers', `${id}.jpg`, location);
  await part.write(bytes);
  if (part.size !== size) return false;
  const file = requiredFile(coverFile(id, location));
  if (location === 'internal') await part.move(file, { overwrite: true });
  else await publishFile(part.uri, file.uri);
  return true;
}

export function keepCovers(
  ids: ReadonlySet<CoverId>,
  locations: readonly StorageLocation[] = mountedLocations(),
) {
  for (const location of locations)
    for (const entry of coverEntries(location)) {
      if (!(entry instanceof File)) continue;
      const id = entry.name.split('.')[0] ?? '';
      if (
        isCoverId(id) &&
        (entry.name === `${id}.part` ||
          entry.name === `${id}.jpg.part` ||
          (entry.name === `${id}.jpg` && !ids.has(id)))
      )
        entry.delete();
    }
}

export async function copyVerified(
  folder: Folder,
  name: string,
  source: File | null,
  destination: StorageLocation,
  size: number,
  hash: string,
) {
  const file = requiredFile(fileIn(folder, name, destination));
  const verified = (candidate: File) =>
    candidate.exists &&
    candidate.size === size &&
    candidate.digest('SHA-256').then((actual) => actual === hash);
  if (await verified(file)) {
    await publishFile(file.uri, file.uri);
    return true;
  }
  if (!source) return false;
  const part = preparePart(folder, name, destination);
  await source.copy(part, { overwrite: true });
  if (!(await verified(part)))
    throw new Error('Copied file did not match its size and hash');
  await publishFile(part.uri, file.uri);
  return true;
}
