import {
  copyVerified,
  coverFile,
  deleteFile,
  keepCovers,
  keepOnly,
  noteSongMoved,
  songFile,
  songFileName,
} from '@/library/files';
import {
  allSongs,
  relocateSongRows,
  setStorageSelection,
  type StorageSelection,
  type StoredSong,
} from '@/library/songs';
import {
  availableStorage,
  SdMissing,
  type StorageLocation,
} from '@/library/storage-volume';

import type { CoverId } from '@tonic/core/sync';

export class MoveNoRoom extends Error {
  constructor(
    readonly needBytes: number,
    readonly freeBytes: number,
  ) {
    super('Not enough space to move the downloaded songs');
  }
}

export async function moveDownloads(
  selection: StorageSelection,
  destination: StorageLocation,
  progress: (done: number, total: number) => void,
  moved: (rows: readonly StoredSong[]) => void,
) {
  const { location, source } = selection;
  if (source === null && location === destination) return;
  if (source && location !== destination)
    throw new Error('A storage move is already pending');
  const from = source ?? location;
  availableStorage(from);
  const { freeBytes } = availableStorage(destination);
  const rows = await allSongs();
  const pending = new Map<string, StoredSong[]>();
  const covers = new Set<CoverId>();
  for (const row of rows) {
    if ((row.location ?? 'internal') !== from) continue;
    const name = songFileName(row);
    const matching = pending.get(name);
    if (matching) matching.push(row);
    else pending.set(name, [row]);
    if (row.cover) covers.add(row.cover.id);
  }

  if (source === null) {
    let needBytes = 0;
    for (const [track] of pending.values()) needBytes += track!.size;
    for (const id of covers) needBytes += coverFile(id, from)?.size ?? 0;
    if (needBytes > freeBytes) throw new MoveNoRoom(needBytes, freeBytes);
    await setStorageSelection({ location: destination, source: from });
  }

  let done =
    rows.length -
    [...pending.values()].reduce((count, group) => count + group.length, 0);
  progress(done, rows.length);
  const copiedCovers = new Set<CoverId>();
  for (const [name, group] of pending) {
    const track = group[0]!;
    availableStorage(from);
    availableStorage(destination);
    const audio = songFile(track, from);
    if (!audio) throw new SdMissing();
    for (const { cover } of group) {
      if (!cover || copiedCovers.has(cover.id)) continue;
      const file = coverFile(cover.id, from);
      if (file?.exists) {
        // oxlint-disable-next-line react-doctor/async-await-in-loop -- finish the shared cover before changing any referencing row
        await copyVerified(
          'covers',
          `${cover.id}.jpg`,
          file,
          destination,
          file.size,
          cover.id,
        );
      }
      copiedCovers.add(cover.id);
    }
    // oxlint-disable-next-line react-doctor/async-await-in-loop -- one copy, commit and deletion at a time
    await copyVerified(
      'songs',
      name,
      audio,
      destination,
      track.size,
      track.hash,
    );
    availableStorage(destination);
    const updated = await relocateSongRows(track, from, destination);
    noteSongMoved(track, from, destination);
    moved(updated);
    deleteFile({ ...track, location: from });
    done += group.length;
    progress(done, rows.length);
  }

  availableStorage(from);
  availableStorage(destination);
  keepOnly(await allSongs());
  keepCovers(new Set(), [from]);
  availableStorage(from);
  availableStorage(destination);
  await setStorageSelection({ location: destination, source: null });
}
