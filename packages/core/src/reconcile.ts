import type {
  ContentHash,
  IndexedTrack,
  LibraryOp,
  ReadFile,
  ScannedFile,
  TrackId,
} from './model.ts';

export type ScanPlan = {
  /** New paths, and known paths whose size or mtime changed: their tags must be read. */
  toRead: ScannedFile[];
  /** New paths whose size matches a vanished hashed track: hash them now, they may be that track moved. */
  toHash: Set<string>;
  /** Known tracks whose path is gone. */
  missing: IndexedTrack[];
};

/**
 * Compares what the DB holds for the walked folders with what the walk found.
 * A file with the same path, size and mtime is not read again.
 */
export function planScan(
  indexed: IndexedTrack[],
  scanned: ScannedFile[],
): ScanPlan {
  const byPath = new Map(indexed.map((track) => [track.relPath, track]));
  const found = new Set(scanned.map((file) => file.relPath));
  const toRead = scanned.filter((file) => {
    const known = byPath.get(file.relPath);
    return !known || known.size !== file.size || known.mtimeMs !== file.mtimeMs;
  });
  const missing = indexed.filter((track) => !found.has(track.relPath));
  const movableSizes = new Set(
    missing.filter((track) => track.hash).map((track) => track.size),
  );
  const toHash = new Set(
    toRead
      .filter(
        (file) => !byPath.has(file.relPath) && movableSizes.has(file.size),
      )
      .map((file) => file.relPath),
  );
  return { toRead, toHash, missing };
}

/** Turns what was read into operations. A new file with the hash of a vanished track is that track, moved. */
export function resolveScan(
  indexed: IndexedTrack[],
  read: ReadFile[],
  missing: IndexedTrack[],
): LibraryOp[] {
  const idByPath = new Map(indexed.map((track) => [track.relPath, track.id]));
  // duplicate files share a hash, so each hash keeps a queue and every new copy claims one id
  const vanished = new Map<ContentHash, TrackId[]>();
  for (const track of missing) {
    if (track.hash)
      vanished.set(track.hash, [...(vanished.get(track.hash) ?? []), track.id]);
  }
  const changes: LibraryOp[] = [];
  for (const file of read) {
    const id = idByPath.get(file.relPath);
    if (id !== undefined) {
      changes.push({ type: 'update', id, file });
      continue;
    }
    const movedId = file.hash ? vanished.get(file.hash)?.shift() : undefined;
    if (movedId === undefined) {
      changes.push({ type: 'add', file });
      continue;
    }
    const { relPath, size, mtimeMs } = file;
    changes.push({
      type: 'move',
      id: movedId,
      file: { relPath, size, mtimeMs },
    });
  }
  const moved = new Set(
    changes.flatMap((op) => (op.type === 'move' ? [op.id] : [])),
  );
  const removals: LibraryOp[] = missing
    .filter((track) => !moved.has(track.id))
    .map((track) => ({ type: 'remove', id: track.id }));
  return [...removals, ...changes];
}
