import type { StoredPlay, StoredSong } from '@/library/songs';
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
  report(pc: Pairing, progress: SyncProgress): Promise<void>;
  reportStorage(pc: Pairing): Promise<void>;
  newRun(): string;

  freeBytes(): number;
  hasFile(track: SyncTrack): boolean;
  /** Downloads into the song's part file, from the start; `onBytes` hears how much is there. */
  downloadPart(
    pc: Pairing,
    track: SyncTrack,
    onBytes: (bytes: number) => void,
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
  saveMetadata(changed: readonly SyncTrack[]): Promise<void>;
  removeSongs(ids: readonly TrackId[]): Promise<void>;
  /** Replaces every playlist on the phone. */
  savePlaylists(all: readonly SyncPlaylist[]): Promise<void>;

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
export type PreparedSync = { pcId: PcId; plan: SyncPlan };

export type SyncResult =
  | ({ status: 'done'; removed: number; updated: number } & Counts)
  | ({ status: 'stopped' } & Counts)
  | ({ status: 'changed' } & PreparedSync)
  | { status: 'no-pc' }
  | { status: 'no-room'; needBytes: number; freeBytes: number };
export type SyncState =
  | { status: 'looking' }
  | ({ status: 'running'; title?: string } & Counts);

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
): Promise<SyncResult> {
  onProgress({ status: 'looking' });
  let pc = await ports.findPc();
  if (!pc) return { status: 'no-pc' };

  // before the snapshot, because a smart playlist may go by them
  await reportPlays(ports, pc);
  const stored = await ports.allSongs();
  const snapshotStarted = performance.now();
  // oxlint-disable-next-line react-doctor/server-sequential-independent-await -- read the selection after the local DB is ready
  const snapshot = await ports.syncSnapshot(pc);
  const { tracks: wanted, removed = [], playlists } = snapshot;
  const plan = planSync(pc, stored, snapshot, ports.hasFile);
  if (
    confirmed &&
    (confirmed.pcId !== pc.pcId || !samePreview(confirmed.plan, plan))
  )
    return { status: 'changed', pcId: pc.pcId, plan };

  const { transfer: songs, metadata: changed, remove } = plan;
  let held = stored;
  if (removed.length) {
    const ids = new Set(remove.map(({ song }) => song.id));
    // Drop rows first so a crash can only leave unreferenced files.
    if (ids.size) await ports.removeSongs([...ids]);
    held = stored.filter(({ id }) => !ids.has(id));
    ports.keepOnly([...held, ...wanted]);
  }
  if (playlists) {
    const started = performance.now();
    await ports.savePlaylists(playlists);
    const count = playlists.reduce(
      (sum, { trackIds }) => sum + trackIds.length,
      0,
    );
    // shows in logcat (ReactNativeJS), release builds included
    console.log(
      `[sync] ${playlists.length} playlists, ${count} songs saved ${Math.round(performance.now() - started)} ms`,
    );
  }
  if (changed.length) await ports.saveMetadata(changed);
  console.log(
    `[sync] snapshot ${wanted.length} songs, ${changed.length} metadata updates, ${songs.length} audio downloads in ${Math.round(performance.now() - snapshotStarted)} ms`,
  );
  const needBytes = sizeOf(songs.filter((track) => !ports.hasFile(track)));
  const counts: Counts = {
    done: 0,
    total: songs.length,
    failed: 0,
    bytes: 0,
    totalBytes: needBytes,
  };

  const run = ports.newRun();
  const report = async (state: SyncProgress['state']) => {
    if (!pc) return;
    const { done, total, failed, bytes } = counts;
    try {
      await ports.report(pc, { run, state, done, total, failed, bytes });
    } catch {}
  };
  let reportedAt = -Infinity;
  const progress = (title?: string) => {
    onProgress({ status: 'running', title, ...counts });
    if (Date.now() - reportedAt < 1000) return;
    reportedAt = Date.now();
    void report('running');
  };
  const end = async (state: 'done' | 'stopped') => {
    await report(state);
    if (pc) await ports.reportStorage(pc);
  };

  const freeBytes = ports.freeBytes();
  if (needBytes > freeBytes) {
    await end('stopped');
    return { status: 'no-room', needBytes, freeBytes };
  }

  progress();
  for (const track of songs) {
    const before = counts.bytes;
    progress(track.title);
    try {
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- one song at a time
      await bring(ports, pc, track, (bytes) => {
        counts.bytes = before + bytes;
        progress(track.title);
      });
      counts.done++;
    } catch (error) {
      console.warn(`[sync] song ${track.id} failed`, error);
      pc = await ports.findPc();
      if (!pc) return { status: 'stopped', ...counts };
      counts.failed++;
    }
    progress();
  }

  const current =
    songs.length || changed.length ? await ports.allSongs() : held;
  if (songs.length || !removed.length) ports.keepOnly(current);
  const coversFinished = await syncCovers(
    ports,
    pc,
    wanted,
    current,
    counts.failed === 0,
  );
  if (!coversFinished && !(await ports.findPc()))
    return { status: 'stopped', ...counts };
  await end('done');
  return {
    status: 'done',
    ...counts,
    removed: remove.length,
    updated: changed.length,
  };
}

function samePreview(before: SyncPlan, after: SyncPlan) {
  if (
    before.add.length !== after.add.length ||
    before.remove.length !== after.remove.length
  )
    return false;
  const added = new Set(before.add.map(({ id }) => id));
  const removed = new Map(before.remove.map((entry) => [entry.song.id, entry]));
  return (
    after.add.every(({ id }) => added.has(id)) &&
    after.remove.every(({ song, reason }) => {
      const previous = removed.get(song.id);
      return (
        previous?.reason === reason &&
        previous.song.pcId === song.pcId &&
        sameTrack(previous.song, song)
      );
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
  current: readonly StoredSong[],
  complete: boolean,
) {
  try {
    const available = ports.coverIds();
    const requested = new Set(
      wanted.flatMap(({ cover }) => (cover ? [cover.id] : [])),
    );
    let received = 0;
    let missing = 0;
    for (const id of requested) {
      if (available.has(id)) continue;
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- one picture at a time, after the audio
      if (await ports.downloadCover(pc, id)) received++;
      else missing++;
    }
    if (requested.size)
      console.log(
        `[sync] covers ${requested.size - missing}/${requested.size} present, ${received} downloaded`,
      );
    if (complete && missing === 0) {
      const referenced = new Set(
        current.flatMap(({ cover }) => (cover ? [cover.id] : [])),
      );
      ports.keepCovers(referenced);
    }
    return true;
  } catch (error) {
    console.warn('[sync] covers incomplete', error);
    return false;
  }
}

/** Whether what the phone stored with `pcId` came from this PC; null is from before that was kept. */
const isFrom = ({ pcId: id, legacyPcId = id }: Pairing, pcId: PcId | null) =>
  (pcId ?? legacyPcId) === id;

/**
 * Sends what was played on the phone. The phone forgets it only after the PC confirmed it, and the PC counts an event
 * that comes again once. A failure leaves the rest for the next sync, and the songs come anyway.
 */
async function reportPlays(ports: SyncPorts, pc: Pairing) {
  const started = performance.now();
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
      await ports.removePlays(batch.map(({ id }) => id));
    }
    if (plays.length)
      // shows in logcat (ReactNativeJS), release builds included
      console.log(
        `[sync] ${plays.length} plays sent ${Math.round(performance.now() - started)} ms`,
      );
  } catch (error) {
    console.warn('[sync] plays not sent', error);
  }
}

/** Computes a preview without writes. A run computes it again from a fresh PC snapshot. */
export function planSync(
  pc: Pairing,
  stored: readonly StoredSong[],
  { tracks: wanted, removed = [] }: TrackList,
  hasFile: SyncPorts['hasFile'],
) {
  const byId = new Map(stored.map((song) => [song.id, song]));
  const selected = new Set<TrackId>();
  const add: SyncTrack[] = [];
  const transfer: SyncTrack[] = [];
  const metadata: SyncTrack[] = [];
  for (const track of wanted) {
    selected.add(track.id);
    const saved = byId.get(track.id);
    if (!saved) add.push(track);
    // A metadata update is safe only while the row still points to the same, complete file.
    if (
      saved?.hash !== track.hash ||
      saved.format !== track.format ||
      saved.size !== track.size ||
      !hasFile(saved)
    )
      transfer.push(track);
    else if (metadataChanged(saved, track)) metadata.push(track);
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
) {
  // finished by a run that ended before it wrote the row
  if (!ports.hasFile(track)) {
    await ports.downloadPart(pc, track, onBytes);
    const hash = await ports.hashPart(track);
    if (hash !== track.hash) throw new Error(`hash is ${hash}`);
    await ports.finishPart(track);
  }
  await ports.saveSong(track, pc.pcId);
}
