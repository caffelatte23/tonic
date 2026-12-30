import { createHash } from 'node:crypto';

import { parseTrackList } from '@tonic/core/sync';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  planSync,
  previewSync,
  runSync,
  type SyncPorts,
  type SyncResult,
  type SyncState,
} from '@/sync/run';

import type {
  ContentHash,
  CoverId,
  DeviceToken,
  Pairing,
  PcId,
  SyncProgress,
  SyncTrack,
  TrackId,
  TrackList,
} from '@tonic/core/sync';

const pairing: Pairing = {
  pcId: '0b7e2c4a-1f3d-4e5f-8a9b-0c1d2e3f4a5b' as PcId,
  host: '192.168.150.102',
  port: 41234,
  token: 'phone-token' as DeviceToken,
  pcName: 'DESK',
};

/** A song's file is its text; another text is another version. */
const song = (id: number, text: string): SyncTrack => ({
  id: id as TrackId,
  hash: createHash('sha256').update(text).digest('hex') as ContentHash,
  size: text.length,
  format: 'flac',
  title: text,
  artist: null,
  albumArtist: null,
  album: null,
  trackNo: null,
  discNo: null,
  year: null,
  genre: null,
  durationMs: 1000,
});
const nameOf = ({ id, hash, format }: SyncTrack) => `${id}.${hash}.${format}`;

/** The app killed at that moment: nothing after it happens. */
const never = () => new Promise<never>(() => {});

function phone(
  holds: SyncTrack[],
  owner: PcId | null = pairing.pcId,
  pc = pairing,
) {
  const files = new Map(holds.map((track) => [nameOf(track), track.title]));
  const rows = new Map(holds.map((track) => [track.id, track]));
  const owners = new Map(holds.map(({ id }) => [id, owner]));
  const filesOutside = (tracks: readonly SyncTrack[]) => {
    const names = new Set(tracks.map(nameOf));
    return [...files].filter(([name]) => !names.has(name));
  };

  /**
   * One run against a PC that lists `wanted`. `stopAt` counts the moments before, after and (for a download) halfway
   * through each step; there the app dies, or the PC goes away for good. `sent` overrides what the PC sends.
   */
  async function sync(
    wanted: SyncTrack[],
    {
      stopAt = Infinity,
      how = 'die',
      sent = {},
      diskBytes = 1e9,
      metadataOnly,
      confirmed,
      controller,
      plays = [],
      drafts,
      playlistEdits,
    }: {
      stopAt?: number;
      how?: 'die' | 'cut' | 'cancel';
      sent?: Record<number, string | null>;
      diskBytes?: number;
      metadataOnly?: SyncTrack[];
      confirmed?: Parameters<typeof runSync>[2];
      controller?: AbortController;
      plays?: Awaited<ReturnType<SyncPorts['allPlays']>>;
      drafts?: SyncPorts['drafts'];
      playlistEdits?: SyncPorts['playlistEdits'];
    } = {},
  ) {
    let moment = 0;
    let finishingAt = Infinity;
    let cut = false;
    let die = () => {};
    const died = new Promise<'died'>((resolve) => {
      die = () => resolve('died');
    });
    const reports: SyncProgress[] = [];
    const states: SyncState[] = [];
    const reached = async () => {
      if (moment++ !== stopAt) return;
      if (how === 'cancel') {
        controller!.abort();
        controller!.abort();
        return;
      }
      if (how === 'cut') {
        cut = true;
        return;
      }
      die();
      await never();
    };
    const step = async <T>(effect: () => T) => {
      await reached();
      const result = effect();
      await reached();
      return result;
    };
    const online = () => {
      if (cut) throw new TypeError('Network request failed');
    };

    const occupied = () =>
      [...files.values()].reduce((sum, text) => sum + text.length, 0);
    const ports: SyncPorts = {
      findPc: () => step(() => (cut ? null : pc)),
      syncSnapshot: () =>
        step(() => {
          online();
          return { tracks: wanted, metadataOnly };
        }),
      report: async (_, progress) => {
        online();
        reports.push(progress);
      },
      reportStorage: async () => {},
      newRun: () => crypto.randomUUID(),
      freeBytes: () => diskBytes - occupied(),
      reclaimableBytes: (tracks) =>
        filesOutside(tracks).reduce((sum, [, text]) => sum + text.length, 0),
      hasFile: (track) => files.get(nameOf(track))?.length === track.size,
      async downloadPart(_, track, onBytes, signal) {
        await reached();
        online();
        const text = track.id in sent ? sent[track.id] : track.title;
        if (text == null) throw new Error('response has status: 404');
        const part = `${nameOf(track)}.part`;
        if (
          occupied() - (files.get(part)?.length ?? 0) + text.length >
          diskBytes
        )
          throw new Error('disk full');
        const half = text.length >> 1;
        files.set(part, text.slice(0, half));
        onBytes(half);
        await reached();
        signal?.throwIfAborted();
        online();
        files.set(part, text);
        onBytes(text.length);
        await reached();
      },
      hashPart: (track) =>
        step(() =>
          createHash('sha256')
            .update(files.get(`${nameOf(track)}.part`)!)
            .digest('hex'),
        ),
      finishPart: (track) =>
        step(() => {
          const part = `${nameOf(track)}.part`;
          files.set(nameOf(track), files.get(part)!);
          files.delete(part);
        }),
      keepOnly(tracks) {
        for (const [name] of filesOutside(tracks)) files.delete(name);
      },
      coverIds: () => new Set(),
      downloadCover: () => step(() => true),
      keepCovers: () => {},
      allSongs: () =>
        step(() =>
          [...rows.values()].map((track) => ({
            ...track,
            pcId: owners.get(track.id) ?? null,
          })),
        ),
      saveSong: (track, pcId) =>
        step(() => {
          rows.set(track.id, track);
          owners.set(track.id, pcId);
        }),
      saveMetadata: async (changed) => {
        for (const track of changed)
          rows.set(track.id, { ...rows.get(track.id), ...track });
      },
      savePlaylists: async () => {},
      allPlays: async () => plays,
      sendPlays: async () => {},
      removePlays: async () => {},
      drafts,
      playlistEdits,
    };

    const result: SyncResult | 'died' | 'failed' = await Promise.race([
      runSync(
        ports,
        (state) => {
          states.push(state);
          if (state.status === 'finishing') finishingAt = moment;
        },
        confirmed,
        controller?.signal,
      ).catch(() => 'failed' as const),
      died,
    ]);
    return { result, reports, states, moments: moment, finishingAt };
  }

  const preview = (snapshot: TrackList) =>
    planSync(
      pc,
      [...rows.values()].map((track) => ({
        ...track,
        pcId: owners.get(track.id) ?? null,
      })),
      snapshot,
      (track) => files.get(nameOf(track))?.length === track.size,
    );
  return { files, rows, sync, preview };
}

const contents = ({ files, rows }: ReturnType<typeof phone>) => ({
  files: Object.fromEntries(files),
  rows: Object.fromEntries(rows),
});

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// song 1 is current, song 2 was edited on the PC, 3 and 4 are new, and 9 is no longer chosen
const before = [song(1, 'one'), song(2, 'two'), song(9, 'nine')];
const wanted = [
  song(1, 'one'),
  song(2, 'two edited'),
  song(3, 'three'),
  song(4, 'four'),
];
const after = contents(phone([...wanted, song(9, 'nine')]));

test.each([
  { owner: pairing.pcId, legacyPcId: undefined },
  { owner: null, legacyPcId: undefined },
  { owner: null, legacyPcId: pairing.pcId },
  { owner: null, legacyPcId: 'other-pc' as PcId },
])(
  'copies the previewed song and retains deselected and PC-removed rows ($owner, $legacyPcId)',
  async ({ owner, legacyPcId }) => {
    const xperia = phone(before, owner, { ...pairing, legacyPcId });
    const tracks = wanted.slice(2);
    const metadataOnly = [before[2]!];
    const plan = xperia.preview({ tracks, metadataOnly });
    expect(plan.add).toEqual(tracks);
    expect(contents(xperia)).toEqual(contents(phone(before)));
    const { result } = await xperia.sync(tracks, {
      metadataOnly,
      confirmed: { pcId: pairing.pcId, plan },
    });
    expect(result).toMatchObject({ status: 'done', done: tracks.length });
    expect(contents(xperia)).toEqual(contents(phone([...before, ...tracks])));
  },
);

test('sync goes on when a playlist it sent adds songs to the plan', async () => {
  const xperia = phone([before[0]!]);
  const plan = xperia.preview({ tracks: [before[0]!] });
  const added = song(2, 'from the new playlist');
  const edits: unknown[] = [];
  const { result } = await xperia.sync([before[0]!, added], {
    confirmed: { pcId: pairing.pcId, plan },
    drafts: {
      allDrafts: async () => [{ id: 'draft', name: 'New', songs: [] }] as never,
      editDraft: async (_, edit) => void edits.push(edit),
      sendPlaylist: async () => ({ playlistId: 1 }) as never,
      notify: () => {},
    },
  });
  expect(edits).toHaveLength(1);
  expect(result).toMatchObject({ status: 'done' });
  expect(xperia.rows.get(added.id)).toEqual(added);
});

test.each([
  [true, 'done'],
  [false, 'changed'],
])(
  'after an edit the PC applied (%s) a new plan ends in %s',
  async (applied, status) => {
    const xperia = phone([before[0]!]);
    const plan = xperia.preview({ tracks: [before[0]!] });
    const added = song(2, 'from the edit');
    const removed: string[] = [];
    const { result } = await xperia.sync([before[0]!, added], {
      confirmed: { pcId: pairing.pcId, plan },
      playlistEdits: {
        takePlaylistEdits: async () => [{ id: 'edit' }] as never,
        sendPlaylistEdit: async () => ({ applied, dropped: 0 }),
        removePlaylistEdit: async (id) => void removed.push(id),
        notify: () => {},
      },
    });
    expect(removed).toEqual(['edit']);
    expect(result).toMatchObject({ status });
    expect(xperia.rows.has(added.id)).toBe(applied);
  },
);

test.each([
  ['transfer', song(1, 'first remaster'), song(1, 'second remaster')],
  [
    'metadata',
    { ...before[0]!, artist: 'First artist' },
    { ...before[0]!, artist: 'Second artist' },
  ],
] as const)(
  'sync asks again when an already planned %s changes',
  async (kind, first, second) => {
    const xperia = phone([before[0]!]);
    const list = (track: SyncTrack) =>
      kind === 'metadata'
        ? { tracks: [], metadataOnly: [track] }
        : { tracks: [track] };
    const plan = xperia.preview(list(first));
    expect(plan[kind]).toEqual([first]);

    const next = list(second);
    const { result } = await xperia.sync(next.tracks, {
      metadataOnly: next.metadataOnly,
      confirmed: { pcId: pairing.pcId, plan },
    });
    expect(result).toMatchObject({
      status: 'changed',
      plan: { [kind]: [second] },
    });
    expect(contents(xperia)).toEqual(contents(phone([before[0]!])));
    if (typeof result === 'string' || result.status !== 'changed')
      throw new Error('expected a new preview');
    expect(
      (
        await xperia.sync(next.tracks, {
          metadataOnly: next.metadataOnly,
          confirmed: result,
        })
      ).result,
    ).toMatchObject({ status: 'done' });
    expect(xperia.rows.get(second.id)).toEqual(second);
  },
);

test('album grouping updates a held song without downloading it', async () => {
  const saved = song(1, 'saved');
  const edited = { ...saved, albumArtist: '複数のアーティスト', discNo: 2 };
  const xperia = phone([saved]);
  expect(xperia.preview({ tracks: [edited] })).toMatchObject({
    transfer: [],
    metadata: [edited],
  });
  await xperia.sync([edited]);
  expect(xperia.rows.get(saved.id)).toEqual(edited);
});

test('a sync that needs more room leaves song info for the successful retry', async () => {
  const saved = song(1, 'saved');
  const edited = { ...saved, artist: 'Edited artist' };
  const wanted = [edited, song(2, 'missing')];
  const xperia = phone([saved]);

  expect(
    (await xperia.sync(wanted, { diskBytes: saved.size })).result,
  ).toMatchObject({
    status: 'no-room',
  });
  expect(xperia.preview({ tracks: wanted }).metadata).toEqual([edited]);
  expect((await xperia.sync(wanted)).result).toMatchObject({
    status: 'done',
    updated: 1,
  });
  expect(xperia.rows.get(edited.id)).toEqual(edited);
});

test('done counts plays sent before the phone asked to confirm the new preview', async () => {
  const saved = song(1, 'saved');
  const edited = { ...saved, artist: 'Edited artist' };
  const xperia = phone([saved]);
  const { result } = await xperia.sync([edited], {
    confirmed: {
      pcId: pairing.pcId,
      plan: xperia.preview({ tracks: [saved] }),
    },
    plays: [
      {
        id: crypto.randomUUID(),
        trackId: saved.id,
        kind: 'play',
        at: 1,
        pcId: pairing.pcId,
      },
    ],
  });
  if (typeof result === 'string' || result.status !== 'changed')
    throw new Error('expected a new preview');

  expect(
    (await xperia.sync([edited], { confirmed: result })).result,
  ).toMatchObject({
    status: 'done',
    updated: 1,
    playsSent: 1,
  });
});

test('prepares a 5,064-song PC snapshot', async () => {
  const tracks = Array.from({ length: 5064 }, (_, index) =>
    song(index + 1, `Song ${index + 1}`),
  );
  const stored = [
    ...tracks.slice(3),
    ...before
      .slice(1)
      .map((track, index) => ({ ...track, id: (5065 + index) as TrackId })),
  ].map((track) => ({ ...track, pcId: pairing.pcId }));
  const json = JSON.stringify({ tracks, metadataOnly: stored.slice(-2) });
  const files = new Set(stored.map(nameOf));
  const started = performance.now();
  const plan = await previewSync(pairing, {
    allSongs: async () => stored,
    syncSnapshot: async (_, ids) => {
      expect(ids).toEqual(stored.map(({ id }) => id));
      return parseTrackList(JSON.parse(json))!;
    },
    hasFile: (track) => files.has(nameOf(track)),
  });
  const elapsed = performance.now() - started;
  expect(plan.add.map(({ id }) => id)).toEqual(
    tracks.slice(0, 3).map(({ id }) => id),
  );
  expect(plan.transfer).toHaveLength(3);
  expect(plan.metadata).toHaveLength(0);
  if (process.env.TONIC_MEASURE_PREVIEW) {
    console.log(`[preview] 5,064 songs: ${elapsed.toFixed(1)} ms`);
  }
});

test('brings the new and changed songs only, and drops the old version', async () => {
  const xperia = phone(before);
  const { result, states } = await xperia.sync(wanted);
  const bytes = 'two edited'.length + 'three'.length + 'four'.length;
  expect(result).toEqual({
    status: 'done',
    done: 3,
    total: 3,
    failed: 0,
    bytes,
    totalBytes: bytes,
    updated: 0,
    playsSent: 0,
  });
  expect(contents(xperia)).toEqual(after);
  expect(states[0]).toEqual({ status: 'looking' });
  expect(states.at(-1)).toMatchObject({ status: 'finishing', done: 3, bytes });

  const again = await xperia.sync(wanted);
  expect(again.result).toMatchObject({ status: 'done', total: 0, bytes: 0 });
  expect(contents(xperia)).toEqual(after);
});

describe.each(['die', 'cut'] as const)(
  'a sync stopped anywhere is finished by the next one (%s)',
  (how) => {
    test('at every moment', async () => {
      const { moments } = await phone(before).sync(wanted);
      // 3 songs: three moments of the download, two each of hash, rename and row; and the rest of the run
      expect(moments).toBeGreaterThanOrEqual(27);
      const results = new Set<string>();
      for (let stopAt = 0; stopAt < moments; stopAt++) {
        const xperia = phone(before);
        const { result } = await xperia.sync(wanted, { stopAt, how });
        results.add(typeof result === 'string' ? result : result.status);
        // whatever the moment, each row's file is there, whole
        for (const track of xperia.rows.values())
          expect(xperia.files.get(nameOf(track))).toBe(track.title);
        expect((await xperia.sync(wanted)).result).toMatchObject({
          status: 'done',
          failed: 0,
        });
        expect(contents(xperia), `stopped at ${stopAt}`).toEqual(after);
      }
      expect(results).toContain(how === 'die' ? 'died' : 'stopped');
    });
  },
);

test('cancelling twice at every cancellable step preserves songs and retry matches the new preview', async () => {
  const tracks = [
    ...wanted.slice(0, 3),
    {
      ...wanted[3]!,
      cover: { id: 'a'.repeat(64) as CoverId, color: '#123456' },
    },
  ];
  const snapshot = { tracks };
  const { finishingAt, moments } = await phone(before).sync(tracks);
  expect(finishingAt).toBeGreaterThanOrEqual(27);
  expect(finishingAt).toBeLessThan(moments);
  let resumedFromPart = false;
  let resumedWithReceivedSong = false;
  for (let stopAt = 0; stopAt < finishingAt; stopAt++) {
    const xperia = phone(before);
    const existingPart = `${nameOf(song(5, 'another transfer'))}.part`;
    xperia.files.set(existingPart, 'another');
    const controller = new AbortController();
    const { result } = await xperia.sync(tracks, {
      stopAt,
      how: 'cancel',
      controller,
    });

    expect(result, `cancelled at step ${stopAt}`).toMatchObject({
      status: 'stopped',
      cancelled: true,
    });
    for (const track of before) {
      expect(xperia.rows.has(track.id)).toBe(true);
      expect(xperia.files.get(nameOf(track))).toBe(track.title);
    }
    expect(xperia.files.get(existingPart)).toBe('another');
    for (const track of xperia.rows.values())
      expect(xperia.files.get(nameOf(track))).toBe(track.title);
    if (xperia.files.get(`${nameOf(tracks[2]!)}.part`) === 'th') {
      resumedFromPart = true;
    }

    const plan = xperia.preview(snapshot);
    const alreadyReceived = xperia.rows.has(tracks[2]!.id);
    resumedWithReceivedSong ||= alreadyReceived;
    expect(plan.transfer.some(({ id }) => id === tracks[2]!.id)).toBe(
      !alreadyReceived,
    );
    const retry = await xperia.sync(tracks, {
      confirmed: { pcId: pairing.pcId, plan },
    });
    expect(retry.result).toMatchObject({
      status: 'done',
      done: plan.transfer.length,
      failed: 0,
    });
    expect(contents(xperia)).toEqual(contents(phone([...tracks, before[2]!])));
  }
  expect(resumedFromPart).toBe(true);
  expect(resumedWithReceivedSong).toBe(true);
});

test.each(['finishing', 'finished'] as const)(
  'a late cancel leaves the confirmed completion intact (%s)',
  async (when) => {
    const controller = new AbortController();
    const xperia = phone(before);
    const { finishingAt } = await phone(before).sync(wanted);
    const result = await xperia.sync(wanted, {
      how: 'cancel',
      stopAt: when === 'finishing' ? finishingAt : Infinity,
      controller,
    });
    controller.abort();
    expect(result.result).toMatchObject({
      status: 'done',
      done: 3,
    });
    expect(contents(xperia)).toEqual(after);
  },
);

test('a corrupted download is never renamed or recorded, and the next sync brings the song', async () => {
  const xperia = phone(before);
  const { result } = await xperia.sync(wanted, { sent: { 2: 'two edi??d' } });
  expect(result).toMatchObject({ status: 'done', done: 2, failed: 1 });
  expect(xperia.rows.get(2 as TrackId)).toEqual(song(2, 'two'));
  expect([...xperia.files.values()].toSorted()).toEqual(
    ['one', 'two', 'three', 'four', 'nine'].toSorted(),
  );
  await xperia.sync(wanted);
  expect(contents(xperia)).toEqual(after);
});

test('a format change keeps the old row and file until the new filename exists', async () => {
  const track = song(1, 'one');
  const renamed = { ...track, format: 'm4a' as const };
  const xperia = phone([track]);
  await xperia.sync([renamed], { sent: { 1: null } });
  expect(contents(xperia)).toEqual(contents(phone([track])));
  expect((await xperia.sync([renamed])).result).toMatchObject({ done: 1 });
  expect(contents(xperia)).toEqual(contents(phone([renamed])));
});

test('a song the PC cannot send does not stop the others', async () => {
  const xperia = phone([]);
  const { result, reports } = await xperia.sync(wanted, { sent: { 1: null } });
  expect(result).toMatchObject({
    status: 'done',
    done: 3,
    total: 4,
    failed: 1,
  });
  expect([...xperia.rows.keys()]).toEqual([2, 3, 4]);
  expect(reports.at(-1)).toMatchObject({ state: 'done', done: 3, failed: 1 });
});

test('a PC that lists nothing deletes nothing', async () => {
  const xperia = phone(before);
  const { result } = await xperia.sync([]);
  expect(result).toMatchObject({ status: 'done', total: 0 });
  expect(contents(xperia)).toEqual(contents(phone(before)));
});

test('preview requests all selected songs from a new PC even when track IDs overlap', async () => {
  const oldPcId = 'another-PC' as PcId;
  const stored = [1, 2, 3].map((id) => ({
    ...song(id, `old ${id}`),
    pcId: oldPcId,
  }));
  const own = { ...song(5, 'held from this PC'), pcId: pairing.pcId };
  const tracks = [1, 2, 3, 4].map((id) => song(id, `new ${id}`));
  const syncSnapshot = vi.fn<SyncPorts['syncSnapshot']>(async () => ({
    tracks,
    metadataOnly: [{ ...stored[0]!, title: 'foreign metadata' }],
  }));
  const plan = await previewSync(pairing, {
    allSongs: async () => [...stored, own],
    hasFile: () => true,
    syncSnapshot,
  });
  expect(syncSnapshot).toHaveBeenCalledWith(pairing, [own.id]);
  expect(plan).toEqual({ add: tracks, transfer: tracks, metadata: [] });
});

test('a song whose file was lost or cut short comes again', async () => {
  const xperia = phone([...wanted, song(9, 'nine')]);
  xperia.files.delete(nameOf(song(1, 'one')));
  xperia.files.set(nameOf(song(3, 'three')), 'thr');
  const { result } = await xperia.sync(wanted);
  expect(result).toMatchObject({ status: 'done', done: 2, total: 2 });
  expect(contents(xperia)).toEqual(after);
});

test('downloads nothing when the songs do not fit', async () => {
  const xperia = phone(before);
  const needBytes = 'two editedthreefour'.length;
  const heldBytes = before.reduce((sum, track) => sum + track.size, 0);
  const freeBytes = needBytes - before[2]!.size;
  const { result, reports } = await xperia.sync(wanted, {
    diskBytes: heldBytes + freeBytes,
  });
  expect(result).toEqual({
    status: 'no-room',
    needBytes,
    freeBytes,
  });
  expect(contents(xperia)).toEqual(contents(phone(before)));
  expect(reports).toMatchObject([{ state: 'stopped', done: 0, total: 3 }]);
  const fits = await xperia.sync(wanted, { diskBytes: heldBytes + needBytes });
  expect(fits.result).toMatchObject({ status: 'done', done: 3 });
});

test('a nearly full phone reclaims an unfinished download on retry', async () => {
  const old = song(9, 'a'.repeat(100));
  const tracks = [song(3, 'b'.repeat(100))];
  const xperia = phone([old]);
  expect(
    (await xperia.sync(tracks, { diskBytes: 200, stopAt: 7 })).result,
  ).toBe('died');
  expect(xperia.files.has(`${nameOf(tracks[0]!)}.part`)).toBe(true);
  expect((await xperia.sync(tracks, { diskBytes: 200 })).result).toMatchObject({
    status: 'done',
    done: 1,
  });
  expect(contents(xperia)).toEqual(contents(phone([old, ...tracks])));
});

test('a phone cancel reports a distinct end state to the PC', async () => {
  const { reports } = await phone([]).sync(wanted, {
    how: 'cancel',
    stopAt: 8,
    controller: new AbortController(),
  });
  expect(reports.map(({ state }) => state)).toEqual(['running', 'cancelled']);
});

test('a PC that does not answer starts nothing', async () => {
  const xperia = phone(before);
  const { result } = await xperia.sync(wanted, { stopAt: 0, how: 'cut' });
  expect(result).toEqual({ status: 'no-pc' });
  expect(contents(xperia)).toEqual(contents(phone(before)));
});

test('reports the start and the end, and at most once a second in between', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { reports } = await phone(before).sync(wanted);
  expect(reports.map(({ state, done }) => [state, done])).toEqual([
    ['running', 0],
    ['done', 3],
  ]);
  expect(new Set(reports.map(({ run }) => run)).size).toBe(1);
});
