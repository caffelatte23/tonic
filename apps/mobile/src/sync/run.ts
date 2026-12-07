import {
  toDownload,
  type Pairing,
  type SyncProgress,
  type SyncTrack,
} from '@tonic/core/sync';

/** What a run needs from the PC, the files and the DB, passed in so it runs under vitest. */
export type SyncPorts = {
  /** The PC at the address where it answers now, or null. */
  findPc(): Promise<Pairing | null>;
  /** Every song chosen on the PC. */
  wantedSongs(pc: Pairing): Promise<SyncTrack[]>;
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

  allSongs(): Promise<SyncTrack[]>;
  saveSong(track: SyncTrack): Promise<void>;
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

const sizeOf = (tracks: SyncTrack[]) =>
  tracks.reduce((total, { size }) => total + size, 0);

/**
 * Brings the phone to what is chosen on the PC. It works only from what the PC lists and what is on the phone now,
 * so a run cut off anywhere is finished by the next one. A song that is not listed is left alone.
 * Throws when the list cannot be read or the DB fails.
 */
export async function runSync(
  ports: SyncPorts,
  onProgress: (state: SyncState) => void,
): Promise<SyncResult> {
  onProgress({ status: 'looking' });
  let pc = await ports.findPc();
  if (!pc) return { status: 'no-pc' };

  const wanted = await ports.wantedSongs(pc);
  // a row whose file is missing or cut short does not count, so the song comes again
  const held = (await ports.allSongs()).filter(ports.hasFile);
  const songs = toDownload(
    wanted,
    new Map(held.map(({ id, hash }) => [id, hash])),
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

  ports.keepOnly(await ports.allSongs());
  await end('done');
  return { status: 'done', ...counts };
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
  await ports.saveSong(track);
}
