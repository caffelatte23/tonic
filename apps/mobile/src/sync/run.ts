import type {
  Draft,
  DeletedSong,
  PhonePlay,
  StoredPlay,
  StoredSong,
} from '@/library/songs';
import type {
  CoverId,
  Pairing,
  PcId,
  PlayReport,
  SyncPlaylist,
  SyncProgress,
  SyncTrack,
  TrackId,
  TrackList,
} from '@tonic/core/sync';

/** What a run needs from the PC, the files and the DB, passed in so it runs under vitest. */
export type SyncPorts = {
  /** The PC at the address where it answers now, or null. */
  findPc(): Promise<Pairing | null>;
  syncSnapshot(
    pc: Pairing,
    heldTrackIds: readonly TrackId[],
  ): Promise<TrackList>;
  rememberPcAddresses?(
    pc: Pairing,
    addresses: TrackList['lanAddresses'],
  ): Promise<void>;
  report(pc: Pairing, progress: SyncProgress): Promise<void>;
  reportStorage(pc: Pairing): Promise<void>;
  newRun(): string;
  checkStorage?(): void;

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
  savePlaylists(
    all: readonly SyncPlaylist[],
    pcId: PcId,
  ): Promise<void | Draft[]>;
  drafts?: {
    allDrafts: typeof import('@/library/songs').allDrafts;
    editDraft: typeof import('@/library/songs').editDraft;
    sendPlaylist: typeof import('@/sync/pc').sendPlaylist;
    notify: (message: string) => void;
  };

  playlistEdits?: {
    takePlaylistEdits: typeof import('@/library/songs').takePlaylistEdits;
    removePlaylistEdit: typeof import('@/library/songs').removePlaylistEdit;
    sendPlaylistEdit: typeof import('@/sync/pc').sendPlaylistEdit;
    notify: (message: string) => void;
  };

  /** Oldest first. */
  phonePlays?: {
    pendingPhonePlays(): Promise<PhonePlay[]>;
    phoneTrackIds(
      pc: Pairing,
      keys: string[],
    ): Promise<(TrackId | null)[] | null>;
    confirmPhonePlays(ids: string[], pcId: PcId): Promise<void>;
  };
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
      updated: number;
      playsSent: number;
    } & Counts)
  | ({ status: 'stopped'; cancelled?: true } & Counts)
  | ({ status: 'changed' } & PreparedSync)
  | { status: 'no-pc' }
  | { status: 'no-room'; needBytes: number; freeBytes: number };
export type SyncState =
  | { status: 'looking' }
  | ({ status: 'running'; title?: string } & Counts)
  | ({ status: 'finishing' } & Counts);

const playsPerRequest = 500;

const sizeOf = (tracks: SyncTrack[]) =>
  tracks.reduce((total, { size }) => total + size, 0);

export async function previewSync(
  pc: Pairing,
  ports: Pick<SyncPorts, 'allSongs' | 'syncSnapshot' | 'hasFile'>,
): Promise<SyncPlan> {
  const stored = await ports.allSongs();
  const snapshot = await ports.syncSnapshot(pc, heldTrackIds(pc, stored));
  return planSync(pc, stored, snapshot, ports.hasFile);
}

/**
 * Copies the songs chosen on the PC and updates metadata for songs the phone already holds.
 * Each run works from the current state, so a run cut off anywhere is finished by the next one.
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
    ports.checkStorage?.();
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
    const sentDrafts =
      ports.drafts && (!confirmed || confirmed.pcId === pc.pcId)
        ? await sendDrafts(ports.drafts, pc, checkCancelled)
        : 0;
    const sentEdits =
      ports.playlistEdits && (!confirmed || confirmed.pcId === pc.pcId)
        ? await sendPlaylistEdits(ports.playlistEdits, pc, checkCancelled)
        : 0;
    const stored = await ports.allSongs();
    checkCancelled();
    const snapshotStarted = performance.now();
    const snapshotPc = pc;
    const snapshot = await ports.syncSnapshot(pc, heldTrackIds(pc, stored));
    checkCancelled();
    const { tracks: wanted, metadataOnly = [], playlists } = snapshot;
    const plan = planSync(pc, stored, snapshot, ports.hasFile);
    // a playlist or an edit sent just now changes the plan, as the user asked
    if (
      confirmed &&
      (confirmed.pcId !== pc.pcId ||
        (!sentDrafts && !sentEdits && !samePreview(confirmed.plan, plan)))
    )
      return { status: 'changed', pcId: pc.pcId, plan, playsSent };

    const { transfer: songs, metadata: changed } = plan;
    if (playlists) {
      const started = performance.now();
      const arrived = await ports.savePlaylists(playlists, pc.pcId);
      if (arrived?.length)
        ports.drafts?.notify(
          arrived
            .map(
              ({ name, dropped }) =>
                'プレイリスト「' +
                name +
                '」を PC へ送りました。' +
                (dropped ? 'PC にない ' + dropped + ' 曲は外れました。' : ''),
            )
            .join('\n'),
        );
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
    if (needBytes > freeBytes) {
      // Keep every song row's file and completed downloads that a retry can reuse.
      const keep = [...stored, ...songs];
      if (needBytes <= freeBytes + ports.reclaimableBytes(keep)) {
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
          signal,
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
    const coversComplete = await syncCovers(
      ports,
      pc,
      [...wanted, ...metadataOnly],
      checkCancelled,
    );
    checkCancelled();
    if (coversComplete === undefined && !(await ports.findPc())) {
      pc = null;
      return stop();
    }

    // Save metadata with the final changes so a stopped run leaves it for the retry.
    checkCancelled();
    committing = true;
    onProgress({ status: 'finishing', ...counts });
    if (changed.length) await ports.saveMetadata(changed, snapshotPc.pcId);
    const kept = await ports.allSongs();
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
      updated: changed.length,
      playsSent,
    };
  } catch (error) {
    try {
      ports.checkStorage?.();
    } catch (storageError) {
      await end('stopped');
      throw storageError;
    }
    if (committing || !signal?.aborted) throw error;
    return stop();
  }
}

function samePreview(before: SyncPlan, after: SyncPlan) {
  return (
    sameTracks(before.add, after.add) &&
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

export const heldTrackIds = (pc: Pairing, stored: readonly StoredSong[]) =>
  stored.filter(({ pcId }) => isFrom(pc, pcId)).map(({ id }) => id);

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
  const keep = ({ id }: SyncTrack) => !ids.has(id);
  return {
    ...list,
    tracks: list.tracks.filter(keep),
    metadataOnly: list.metadataOnly?.filter(keep),
  };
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
    const phone = ports.phonePlays;
    if (phone) {
      const pending = await phone.pendingPhonePlays();
      const keys = [...new Set(pending.map((play) => play.songKey))];
      const matches = new Map<string, TrackId>();
      for (let from = 0; from < keys.length; from += playsPerRequest) {
        const batch = keys.slice(from, from + playsPerRequest);
        const ids = await phone.phoneTrackIds(pc, batch);
        if (!ids) break;
        ids.forEach((id, i) => {
          if (id !== null) matches.set(batch[i]!, id);
        });
      }
      const matched = pending.flatMap(({ songKey, id, kind, at }) => {
        const trackId = matches.get(songKey);
        return trackId === undefined ? [] : [{ trackId, id, kind, at }];
      });
      for (let from = 0; from < matched.length; from += playsPerRequest) {
        const events = matched.slice(from, from + playsPerRequest);
        // oxlint-disable-next-line react-doctor/async-await-in-loop -- confirm each batch before sending the next
        await ports.sendPlays(pc, { events });
        sent += events.length;
        await phone.confirmPhonePlays(
          events.map((event) => event.id),
          pc.pcId,
        );
      }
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
  { tracks: wanted, metadataOnly = [] }: TrackList,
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
  for (const track of metadataOnly) {
    const saved = owned.get(track.id) ?? unassigned.get(track.id);
    if (!saved || selected.has(track.id) || !isFrom(pc, saved.pcId)) continue;
    // Editing tags changes the PC file's hash. Keep the phone's audio identity and properties.
    const { hash, size, format, durationMs, sampleRate, bitDepth } = saved;
    const update = {
      ...track,
      hash,
      size,
      format,
      durationMs,
      sampleRate,
      bitDepth,
    };
    if (saved.pcId === null || metadataChanged(saved, update))
      metadata.push(update);
  }
  return { add, transfer, metadata };
}

/** The row comes last: it says that the whole, checked file is in place. */
export async function bring(
  ports: Pick<
    SyncPorts,
    | 'hasFile'
    | 'downloadPart'
    | 'hashPart'
    | 'finishPart'
    | 'checkStorage'
    | 'saveSong'
  >,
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
  ports.checkStorage?.();
  await ports.saveSong(track, pc.pcId);
}

async function sendDrafts(
  ports: NonNullable<SyncPorts['drafts']>,
  pc: Pairing,
  checkCancelled: () => void,
) {
  let sent = 0;
  for (const draft of await ports.allDrafts()) {
    checkCancelled();
    if (draft.sentTo) continue;
    try {
      const receipt = await ports.sendPlaylist(pc, draft);
      if (!receipt) break;
      await ports.editDraft(draft, { sentTo: pc.pcId, ...receipt });
      sent++;
    } catch (error) {
      console.warn('[sync] playlist upload incomplete', error);
      break;
    }
  }
  return sent;
}

/**
 * Sends the edits of PC playlists in the order they were made. The phone forgets one only after the PC confirmed it,
 * and the PC applies one that comes again once. A failure leaves the rest for the next sync.
 */
async function sendPlaylistEdits(
  ports: NonNullable<SyncPorts['playlistEdits']>,
  pc: Pairing,
  checkCancelled: () => void,
) {
  let sent = 0;
  const notices: string[] = [];
  for (const edit of await ports.takePlaylistEdits(pc.pcId)) {
    checkCancelled();
    try {
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- a later edit builds on the one before
      const receipt = await ports.sendPlaylistEdit(pc, edit);
      if (!receipt) {
        notices.push(
          'PC の Tonic を更新すると、プレイリストの変更を送れます。',
        );
        break;
      }
      await ports.removePlaylistEdit(edit.id);
      if (receipt.applied) sent++;
      if (!receipt.applied)
        notices.push(
          `プレイリスト「${edit.name}」は PC にないため、変更を反映できませんでした。`,
        );
      else if (receipt.dropped)
        notices.push(
          `プレイリスト「${edit.name}」に足した曲のうち、PC にない ${receipt.dropped} 曲は外れました。入れたいときは、先に「PC へ送る」で送ってください。`,
        );
    } catch (error) {
      console.warn('[sync] playlist edit not sent', error);
      break;
    }
  }
  if (notices.length) ports.notify([...new Set(notices)].join('\n'));
  return sent;
}
