import { songKey, type SongId } from '@/library/song-id';

import type { DeletedSong, StoredPlay, StoredSong } from '@/library/songs';
import type {
  CoverId,
  Pairing,
  PcId,
  PlayReport,
  SyncPlaylist,
  SyncProgress,
  SyncRemovalReason,
  SyncTrack,
  TrackId,
  TrackList,
} from '@tonic/core/sync';

/** What a run needs from the PC, the files and the DB, passed in so it runs under vitest. */
export type SyncPorts = {
  /** The PC at the address where it answers now, or null. */
  findPc(): Promise<Pairing | null>;
  syncSnapshot(pc: Pairing): Promise<TrackList>;
  rememberPcAddresses?(
    pc: Pairing,
    addresses: TrackList['lanAddresses'],
  ): Promise<void>;
  report(pc: Pairing, progress: SyncProgress): Promise<void>;
  reportStorage(pc: Pairing): Promise<void>;
  newRun(): string;

  freeBytes(): number;
  reclaimableBytes(tracks: readonly SyncTrack[]): number;
  hasFile(track: SyncTrack): boolean;
  /** Downloads into the song's part file, from the start; `onBytes` hears how much is there. */
  downloadPart(
    pc: Pairing,
    track: SyncTrack,
    onBytes: (bytes: number) => void,
    signal?: AbortSignal,
  ): Promise<void>;
  hashPart(track: SyncTrack): Promise<string>;
  /** Renames the part file to the finished one. */
  finishPart(track: SyncTrack): Promise<void>;
  /** Deletes every file that is not one of these songs'. */
  keepOnly(tracks: readonly SyncTrack[]): void;
  coverIds(): Set<CoverId>;
  downloadCover(pc: Pairing, id: CoverId): Promise<boolean>;
  keepCovers(ids: ReadonlySet<CoverId>): void;

  allSongs(): Promise<StoredSong[]>;
  saveSong(track: SyncTrack, pcId: PcId): Promise<void>;
  saveMetadata(changed: readonly SyncTrack[], pcId: PcId): Promise<void>;
  removeSongs(ids: readonly SongId[]): Promise<void>;
  savePlaylists(all: readonly SyncPlaylist[], pcId: PcId): Promise<void>;

  /** Oldest first. */
  allPlays(): Promise<StoredPlay[]>;
  /** Throws unless the PC confirmed that it stored them. */
  sendPlays(pc: Pairing, report: PlayReport): Promise<void>;
  removePlays(ids: readonly string[]): Promise<void>;
};

type Counts = {
  /** Songs, as in SyncProgress. */
  done: number;
  total: number;
  failed: number;
  /** Transferred so far, the song on its way included. */
  bytes: number;
  totalBytes: number;
};

export type SyncPlan = ReturnType<typeof planSync>;
export type PreparedSync = { pcId: PcId; plan: SyncPlan; playsSent?: number };

export type SyncResult =
  | ({
      status: 'done';
      removed: number;
      updated: number;
      playsSent: number;
    } & Counts)
  | ({ status: 'stopped'; cancelled?: true } & Counts)
  | ({ status: 'changed' } & PreparedSync)
  | { status: 'no-pc' }
  | { status: 'no-room'; needBytes: number; freeBytes: number };
export type SyncState =
  | { status: 'looking' }
  | ({ status: 'running'; cancellable: boolean; title?: string } & Counts)
  | ({ status: 'finishing' } & Counts);

const playsPerRequest = 500;

const sizeOf = (tracks: SyncTrack[]) =>
  tracks.reduce((total, { size }) => total + size, 0);

export async function previewSync(
  pc: Pairing,
  ports: Pick<SyncPorts, 'allSongs' | 'syncSnapshot' | 'hasFile'>,
): Promise<SyncPlan> {
  const [stored, snapshot] = await Promise.all([
    ports.allSongs(),
    ports.syncSnapshot(pc),
  ]);
  return planSync(pc, stored, snapshot, ports.hasFile);
}

/**
 * Brings the phone to what is chosen on the PC. It works only from what the PC lists and what is on the phone now,
 * so a run cut off anywhere is finished by the next one. Only explicit removals delete songs.
 * Throws when the list cannot be read or the DB fails.
 */
export async function runSync(
  ports: SyncPorts,
  onProgress: (state: SyncState) => void,
  confirmed?: PreparedSync,
  signal?: AbortSignal,
): Promise<SyncResult> {
  let pc: Pairing | null = null;
  let run: string | undefined;
  let committing = false;
  const checkCancelled = () => {
    if (!committing && signal?.aborted) throw new Error('sync cancelled');
  };
  const counts: Counts = {
    done: 0,
    total: 0,
    failed: 0,
    bytes: 0,
    totalBytes: 0,
  };

  const report = async (state: SyncProgress['state']) => {
    if (!pc || run === undefined) return;
    const { done, total, failed, bytes } = counts;
    try {
      await ports.report(pc, { run, state, done, total, failed, bytes });
    } catch {}
  };
  let reportedAt = -Infinity;
  const progress = (title?: string) => {
    if (!committing && signal?.aborted) return;
    onProgress({
      status: 'running',
      cancellable: !committing,
      title,
      ...counts,
    });
    if (Date.now() - reportedAt < 1000) return;
    reportedAt = Date.now();
    void report('running');
  };
  const end = async (state: Exclude<SyncProgress['state'], 'running'>) => {
    await report(state);
    if (pc) await ports.reportStorage(pc);
  };
  const stop = async (): Promise<SyncResult> => {
    const cancelled = !committing && signal?.aborted;
    await end(cancelled ? 'cancelled' : 'stopped');
    return cancelled
      ? { status: 'stopped', cancelled: true, ...counts }
      : { status: 'stopped', ...counts };
  };

  try {
    onProgress({ status: 'looking' });
    checkCancelled();
    pc = await ports.findPc();
    checkCancelled();
    if (!pc) return { status: 'no-pc' };

    // before the snapshot, because a smart playlist may go by them
    const playsSent =
      (confirmed?.playsSent ?? 0) + (await reportPlays(ports, pc));
    checkCancelled();
    const stored = await ports.allSongs();
    checkCancelled();
    const snapshotStarted = performance.now();
    const snapshotPc = pc;
    // oxlint-disable-next-line react-doctor/server-sequential-independent-await -- read the selection after the local DB is ready
    const snapshot = await ports.syncSnapshot(pc);
    checkCancelled();
    const { tracks: wanted, playlists } = snapshot;
    const plan = planSync(pc, stored, snapshot, ports.hasFile);
    if (
      confirmed &&
      (confirmed.pcId !== pc.pcId || !samePreview(confirmed.plan, plan))
    )
      return { status: 'changed', pcId: pc.pcId, plan, playsSent };

    const { transfer: songs, metadata: changed, remove } = plan;
    if (playlists) {
      const started = performance.now();
      await ports.savePlaylists(playlists, pc.pcId);
      checkCancelled();
      const count = playlists.reduce(
        (sum, { trackIds }) => sum + trackIds.length,
        0,
      );
      console.log(
        `[sync] ${playlists.length} playlists, ${count} songs saved ${Math.round(performance.now() - started)} ms`,
      );
    }
    console.log(
      `[sync] snapshot ${wanted.length} songs, ${changed.length} metadata updates, ${songs.length} audio downloads in ${Math.round(performance.now() - snapshotStarted)} ms`,
    );
    const needBytes = sizeOf(songs.filter((track) => !ports.hasFile(track)));
    counts.total = songs.length;
    counts.totalBytes = needBytes;
    run = ports.newRun();
    let freeBytes = ports.freeBytes();
    checkCancelled();
    const removed = remove.map(({ song }) => song);
    const removedKeys = new Set(removed.map(songKey));
    const stays = (song: SongId) => !removedKeys.has(songKey(song));
    if (needBytes > freeBytes) {
      // Keep reachable files and completed downloads that the retry can reuse.
      const keep = [...stored.filter(stays), ...wanted];
      if (needBytes <= freeBytes + ports.reclaimableBytes(keep)) {
        checkCancelled();
        committing = true;
        progress();
        // Drop rows first so a crash can only leave unreferenced files.
        if (removed.length) await ports.removeSongs(removed);
        ports.keepOnly(keep);
        freeBytes = ports.freeBytes();
      }
    }
    if (needBytes > freeBytes) {
      await end('stopped');
      return { status: 'no-room', needBytes, freeBytes };
    }

    progress();
    for (const track of songs) {
      const before = counts.bytes;
      progress(track.title);
      try {
        checkCancelled();
        // oxlint-disable-next-line react-doctor/async-await-in-loop -- one song at a time
        await bring(
          ports,
          pc,
          track,
          (bytes) => {
            counts.bytes = before + bytes;
            progress(track.title);
          },
          checkCancelled,
          committing ? undefined : signal,
        );
        counts.done++;
      } catch (error) {
        checkCancelled();
        console.warn(`[sync] song ${track.id} failed`, error);
        pc = await ports.findPc();
        if (!pc) return stop();
        counts.failed++;
      }
      checkCancelled();
      progress();
    }

    checkCancelled();
    const coversComplete = await syncCovers(ports, pc, wanted, checkCancelled);
    checkCancelled();
    if (coversComplete === undefined && !(await ports.findPc())) {
      pc = null;
      return stop();
    }

    // Save metadata with the final changes so a stopped run leaves it for the retry.
    checkCancelled();
    const removedEarly = committing;
    committing = true;
    onProgress({ status: 'finishing', ...counts });
    if (changed.length) await ports.saveMetadata(changed, snapshotPc.pcId);
    const current =
      songs.length || changed.length ? await ports.allSongs() : stored;
    // Drop rows first so a crash can only leave unreferenced files.
    if (!removedEarly && removed.length) await ports.removeSongs(removed);
    const kept = current.filter(stays);
    ports.keepOnly(kept);
    if (counts.failed === 0 && coversComplete)
      ports.keepCovers(
        new Set(kept.flatMap(({ cover }) => (cover ? [cover.id] : []))),
      );
    await end('done');
    if (counts.failed === 0)
      await ports.rememberPcAddresses?.(snapshotPc, snapshot.lanAddresses);
    return {
      status: 'done',
      ...counts,
      removed: remove.length,
      updated: changed.length,
      playsSent,
    };
  } catch (error) {
    if (committing || !signal?.aborted) throw error;
    return stop();
  }
}

function samePreview(before: SyncPlan, after: SyncPlan) {
  if (
    before.add.length !== after.add.length ||
    before.remove.length !== after.remove.length
  )
    return false;
  const added = new Set(before.add.map(({ id }) => id));
  const removed = new Map(
    before.remove.map((entry) => [songKey(entry.song), entry]),
  );
  return (
    after.add.every(({ id }) => added.has(id)) &&
    after.remove.every(({ song, reason }) => {
      const previous = removed.get(songKey(song));
      return previous?.reason === reason && sameTrack(previous.song, song);
    }) &&
    sameTracks(before.transfer, after.transfer) &&
    sameTracks(before.metadata, after.metadata)
  );
}

function sameTracks(before: SyncTrack[], after: SyncTrack[]) {
  if (before.length !== after.length) return false;
  const byId = new Map(before.map((track) => [track.id, track]));
  return after.every((track) => {
    const previous = byId.get(track.id);
    return previous !== undefined && sameTrack(previous, track);
  });
}

function sameTrack(before: SyncTrack, after: SyncTrack) {
  return (
    (before.cover === undefined) === (after.cover === undefined) &&
    !metadataChanged(before, after) &&
    !metadataChanged(after, before)
  );
}

function metadataChanged(saved: SyncTrack, { cover, ...track }: SyncTrack) {
  return (
    (cover !== undefined &&
      (saved.cover?.id !== cover?.id || saved.cover?.color !== cover?.color)) ||
    (Object.keys(track) as (keyof typeof track)[]).some(
      (key) => track[key] !== undefined && track[key] !== saved[key],
    )
  );
}

async function syncCovers(
  ports: SyncPorts,
  pc: Pairing,
  wanted: readonly SyncTrack[],
  checkCancelled: () => void,
) {
  try {
    const available = ports.coverIds();
    const requested = new Set(
      wanted.flatMap(({ cover }) => (cover ? [cover.id] : [])),
    );
    let received = 0;
    let missing = 0;
    for (const id of requested) {
      checkCancelled();
      if (available.has(id)) continue;
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- one picture at a time, after the audio
      if (await ports.downloadCover(pc, id)) received++;
      else missing++;
    }
    if (requested.size)
      console.log(
        `[sync] covers ${requested.size - missing}/${requested.size} present, ${received} downloaded`,
      );
    return missing === 0;
  } catch (error) {
    checkCancelled();
    console.warn('[sync] covers incomplete', error);
    return undefined;
  }
}

/** Whether what the phone stored with `pcId` came from this PC; null is from before that was kept. */
const isFrom = ({ pcId: id, legacyPcId = id }: Pairing, pcId: PcId | null) =>
  (pcId ?? legacyPcId) === id;

/** What the PC lists, without the songs deleted on the phone. Playlists still name them. */
export function withoutDeleted(
  pc: Pairing,
  list: TrackList,
  deleted: readonly DeletedSong[],
): TrackList {
  const ids = new Set(
    deleted
      .filter(({ pcId }) => isFrom(pc, pcId))
      .map(({ trackId }) => trackId),
  );
  return { ...list, tracks: list.tracks.filter(({ id }) => !ids.has(id)) };
}

/**
 * Sends what was played on the phone. The phone forgets it only after the PC confirmed it, and the PC counts an event
 * that comes again once. A failure leaves the rest for the next sync, and the songs come anyway.
 */
async function reportPlays(ports: SyncPorts, pc: Pairing) {
  const started = performance.now();
  let sent = 0;
  try {
    const plays = (await ports.allPlays()).filter(({ pcId }) =>
      isFrom(pc, pcId),
    );
    for (let from = 0; from < plays.length; from += playsPerRequest) {
      const batch = plays.slice(from, from + playsPerRequest);
      const events = batch.map(({ id, trackId, kind, at }) => ({
        id,
        trackId,
        kind,
        at,
      }));
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- oldest first, each forgotten once it arrived
      await ports.sendPlays(pc, { events });
      sent += events.length;
      await ports.removePlays(batch.map(({ id }) => id));
    }
  } catch (error) {
    console.warn('[sync] play reporting incomplete', error);
  }
  if (sent)
    console.log(
      `[sync] ${sent} plays sent ${Math.round(performance.now() - started)} ms`,
    );
  return sent;
}

/** Computes a preview without writes. A run computes it again from a fresh PC snapshot. */
export function planSync(
  pc: Pairing,
  stored: readonly StoredSong[],
  { tracks: wanted, removed = [] }: TrackList,
  hasFile: SyncPorts['hasFile'],
) {
  const owned = new Map(
    stored
      .filter(({ pcId }) => pcId === pc.pcId)
      .map((song) => [song.id, song]),
  );
  const unassigned = new Map(
    stored.filter(({ pcId }) => pcId === null).map((song) => [song.id, song]),
  );
  const selected = new Set<TrackId>();
  const add: SyncTrack[] = [];
  const transfer: SyncTrack[] = [];
  const metadata: SyncTrack[] = [];
  for (const track of wanted) {
    selected.add(track.id);
    const saved = owned.get(track.id) ?? unassigned.get(track.id);
    if (!saved) add.push(track);
    // A metadata update is safe only while the row still points to the same, complete file.
    if (
      saved?.hash !== track.hash ||
      saved.format !== track.format ||
      saved.size !== track.size ||
      !hasFile(saved)
    )
      transfer.push(track);
    else if (saved.pcId === null || metadataChanged(saved, track))
      metadata.push(track);
  }
  const removals = new Map(removed.map((entry) => [entry.id, entry]));
  const remove: { song: StoredSong; reason: SyncRemovalReason | null }[] = [];
  for (const song of stored) {
    const entry = removals.get(song.id);
    if (!entry || selected.has(song.id) || !isFrom(pc, song.pcId)) continue;
    if (song.pcId === null && entry.hash !== song.hash) continue;
    remove.push({ song, reason: entry.reason ?? null });
  }
  return { add, remove, transfer, metadata };
}

/** The row comes last: it says that the whole, checked file is in place. */
async function bring(
  ports: SyncPorts,
  pc: Pairing,
  track: SyncTrack,
  onBytes: (bytes: number) => void,
  checkCancelled: () => void,
  signal?: AbortSignal,
) {
  // finished by a run that ended before it wrote the row
  if (!ports.hasFile(track)) {
    await ports.downloadPart(pc, track, onBytes, signal);
    checkCancelled();
    const hash = await ports.hashPart(track);
    checkCancelled();
    if (hash !== track.hash) throw new Error(`hash is ${hash}`);
    await ports.finishPart(track);
  }
  await ports.saveSong(track, pc.pcId);
}
