import {
  toDownload,
  type Pairing,
  type PcId,
  type PlayReport,
  type SyncPlaylist,
  type SyncProgress,
  type SyncTrack,
  type TrackId,
  type TrackList,
} from '@tonic/core/sync';

import type { StoredPlay, StoredSong } from '@/library/songs';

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

  allSongs(): Promise<StoredSong[]>;
  saveSong(track: SyncTrack, pcId: PcId): Promise<void>;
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

export type SyncResult =
  | ({ status: 'done' | 'stopped' } & Counts)
  | { status: 'no-pc' }
  | { status: 'no-room'; needBytes: number; freeBytes: number };
export type SyncState =
  | { status: 'looking' }
  | ({ status: 'running' } & Counts)
  | SyncResult;

const playsPerRequest = 500;

const sizeOf = (tracks: SyncTrack[]) =>
  tracks.reduce((total, { size }) => total + size, 0);

/**
 * Brings the phone to what is chosen on the PC. It works only from what the PC lists and what is on the phone now,
 * so a run cut off anywhere is finished by the next one. Only explicit removals delete songs.
 * Throws when the list cannot be read or the DB fails.
 */
export async function runSync(
  ports: SyncPorts,
  onProgress: (state: SyncState) => void,
): Promise<SyncResult> {
  onProgress({ status: 'looking' });
  let pc = await ports.findPc();
  if (!pc) return { status: 'no-pc' };

  // before the snapshot, because a smart playlist may go by them
  await reportPlays(ports, pc);
  const stored = await ports.allSongs();
  // oxlint-disable-next-line react-doctor/server-sequential-independent-await -- read the selection after the local DB is ready
  const {
    tracks: wanted,
    removed = [],
    playlists,
  } = await ports.syncSnapshot(pc);
  const held = removed.length
    ? await applyRemovals(ports, pc, stored, wanted, removed)
    : stored;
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
  // a row whose file is missing or cut short does not count, so the song comes again
  const songs = toDownload(
    wanted,
    new Map(held.filter(ports.hasFile).map(({ id, hash }) => [id, hash])),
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
  const progress = () => {
    onProgress({ status: 'running', ...counts });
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
    try {
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- one song at a time
      await bring(ports, pc, track, (bytes) => {
        counts.bytes = before + bytes;
        progress();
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

  if (songs.length || !removed.length) ports.keepOnly(await ports.allSongs());
  await end('done');
  return { status: 'done', ...counts };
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

async function applyRemovals(
  ports: SyncPorts,
  pc: Pairing,
  stored: StoredSong[],
  wanted: SyncTrack[],
  removed: NonNullable<TrackList['removed']>,
) {
  const selected = new Set(wanted.map(({ id }) => id));
  const removals = new Map(removed.map(({ id, hash }) => [id, hash]));
  const ids = new Set<TrackId>();
  for (const song of stored) {
    if (selected.has(song.id) || !removals.has(song.id)) continue;
    if (
      isFrom(pc, song.pcId) &&
      (song.pcId !== null || removals.get(song.id) === song.hash)
    )
      ids.add(song.id);
  }
  // Drop rows first so a crash can only leave unreferenced files.
  if (ids.size) await ports.removeSongs([...ids]);
  const remaining = stored.filter(({ id }) => !ids.has(id));
  ports.keepOnly([...remaining, ...wanted]);
  return remaining;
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
