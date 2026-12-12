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
  SyncRemoval,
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
      removed,
      confirmed,
      controller,
      plays = [],
    }: {
      stopAt?: number;
      how?: 'die' | 'cut' | 'cancel';
      sent?: Record<number, string | null>;
      diskBytes?: number;
      removed?: SyncRemoval[];
      confirmed?: Parameters<typeof runSync>[2];
      controller?: AbortController;
      plays?: Awaited<ReturnType<SyncPorts['allPlays']>>;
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
          return { tracks: wanted, removed };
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
      removeSongs: (ids) =>
        step(() => {
          for (const { id } of ids) {
            rows.delete(id);
            owners.delete(id);
          }
        }),
      savePlaylists: async () => {},
      allPlays: async () => plays,
      sendPlays: async () => {},
      removePlays: async () => {},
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

test('the preview matches the songs added and removed by sync', async () => {
  const xperia = phone(before);
  const [kept, deleted, deselected] = before;
  const newSongs = [...wanted.slice(2), song(5, 'five')];
  const tracks = [kept!, ...newSongs];
  const removed = [
    { id: deleted!.id, hash: deleted!.hash, reason: 'removed-on-pc' },
    { id: deselected!.id, hash: deselected!.hash, reason: 'deselected' },
  ] satisfies SyncRemoval[];
  const plan = xperia.preview({ tracks, removed });
  expect(plan.add).toEqual(newSongs);
  expect(plan.remove.map(({ song, reason }) => [song.id, reason])).toEqual([
    [deleted!.id, 'removed-on-pc'],
    [deselected!.id, 'deselected'],
  ]);
  expect(contents(xperia)).toEqual(contents(phone(before)));
  expect(
    (
      await xperia.sync(tracks, {
        removed,
        confirmed: { pcId: pairing.pcId, plan },
      })
    ).result,
  ).toMatchObject({
    status: 'done',
    done: newSongs.length,
    removed: 2,
  });
  expect(contents(xperia)).toEqual(contents(phone(tracks)));
});

test('sync shows the new removal before touching the library when the PC selection changes', async () => {
  const [first, second] = wanted;
  const xperia = phone([first!, second!]);
  const plan = xperia.preview({
    tracks: [second!],
    removed: [{ id: first!.id, hash: first!.hash, reason: 'deselected' }],
  });
  expect(plan.remove.map(({ song }) => song.id)).toEqual([first!.id]);

  const removed = [
    { id: second!.id, hash: second!.hash, reason: 'deselected' },
  ] satisfies SyncRemoval[];
  const { result } = await xperia.sync([first!], {
    removed,
    confirmed: { pcId: pairing.pcId, plan },
  });
  expect(result).toMatchObject({
    status: 'changed',
    plan: { remove: [{ song: { id: second!.id } }] },
  });
  expect(contents(xperia)).toEqual(contents(phone([first!, second!])));
  if (typeof result === 'string' || result.status !== 'changed')
    throw new Error('expected a new preview');
  expect(
    (await xperia.sync([first!], { removed, confirmed: result })).result,
  ).toMatchObject({
    status: 'done',
    done: 0,
    removed: 1,
  });
  expect(contents(xperia)).toEqual(contents(phone([first!])));
});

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
    const plan = xperia.preview({ tracks: [first] });
    expect(plan[kind]).toEqual([first]);

    const { result } = await xperia.sync([second], {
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
      (await xperia.sync([second], { confirmed: result })).result,
    ).toMatchObject({ status: 'done' });
    expect(xperia.rows.get(second.id)).toEqual(second);
  },
);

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
  const removed = stored
    .slice(-2)
    .map(({ id, hash }) => ({ id, hash, reason: 'deselected' }));
  const json = JSON.stringify({ tracks, removed });
  const files = new Set(stored.map(nameOf));
  const started = performance.now();
  const plan = await previewSync(pairing, {
    allSongs: async () => stored,
    syncSnapshot: async () => parseTrackList(JSON.parse(json))!,
    hasFile: (track) => files.has(nameOf(track)),
  });
  const elapsed = performance.now() - started;
  expect(plan.add.map(({ id }) => id)).toEqual(
    tracks.slice(0, 3).map(({ id }) => id),
  );
  expect(
    plan.remove.map(({ song, reason }) => ({
      id: song.id,
      hash: song.hash,
      reason,
    })),
  ).toEqual(removed);
  expect(plan.transfer).toHaveLength(3);
  expect(plan.metadata).toHaveLength(0);
  if (process.env.TONIC_MEASURE_PREVIEW) {
    console.log(`[preview] 5,064 songs: ${elapsed.toFixed(1)} ms`);
  }
});

test('an old PC can add songs and only explicitly remove songs, with no reason', async () => {
  const xperia = phone(before);
  const [kept, deleted, unlisted] = before;
  const newSongs = wanted.slice(2);
  const snapshot = parseTrackList({
    tracks: newSongs,
    removed: [{ id: deleted!.id, hash: deleted!.hash }],
  })!;
  expect(xperia.preview(snapshot).remove).toEqual([
    { song: { ...deleted, pcId: pairing.pcId }, reason: null },
  ]);
  expect((await xperia.sync(snapshot.tracks, snapshot)).result).toMatchObject({
    status: 'done',
    done: newSongs.length,
  });
  expect(contents(xperia)).toEqual(
    contents(phone([kept!, unlisted!, ...newSongs])),
  );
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
    removed: 0,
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
  const removed = [before[2]!];
  const tracks = [
    ...wanted.slice(0, 3),
    {
      ...wanted[3]!,
      cover: { id: 'a'.repeat(64) as CoverId, color: '#123456' },
    },
  ];
  const snapshot = { tracks, removed };
  const { finishingAt, moments } = await phone(before).sync(tracks, {
    removed,
  });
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
      removed,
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
      removed,
      confirmed: { pcId: pairing.pcId, plan },
    });
    expect(retry.result).toMatchObject({
      status: 'done',
      done: plan.transfer.length,
      removed: 1,
      failed: 0,
    });
    expect(contents(xperia)).toEqual(contents(phone(tracks)));
  }
  expect(resumedFromPart).toBe(true);
  expect(resumedWithReceivedSong).toBe(true);
});

test.each(['finishing', 'finished'] as const)(
  'a late cancel leaves the confirmed completion intact (%s)',
  async (when) => {
    const removed = [before[2]!];
    const controller = new AbortController();
    const xperia = phone(before);
    const { finishingAt } = await phone(before).sync(wanted, { removed });
    const result = await xperia.sync(wanted, {
      how: 'cancel',
      stopAt: when === 'finishing' ? finishingAt : Infinity,
      controller,
      removed,
    });
    controller.abort();
    expect(result.result).toMatchObject({
      status: 'done',
      removed: 1,
      done: 3,
    });
    expect(contents(xperia)).toEqual(contents(phone(wanted)));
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

test('removes only explicitly named songs, keeps reselected songs, and can retry', async () => {
  const xperia = phone(before);
  const removed = [song(1, 'one'), song(9, 'nine edited on the PC')];
  for (let attempt = 0; attempt < 2; attempt++) {
    expect((await xperia.sync([before[0]!], { removed })).result).toMatchObject(
      {
        status: 'done',
        total: 0,
      },
    );
    expect(contents(xperia)).toEqual(contents(phone(before.slice(0, 2))));
  }
});

test('keeps another PC’s songs and legacy songs whose hash cannot be confirmed', async () => {
  const removed = [before[0]!, song(2, 'two edited')];
  const other = phone(before, 'another-PC' as PcId);
  await other.sync([], { removed });
  expect(contents(other)).toEqual(contents(phone(before)));
  const rePaired = phone(before, null, {
    ...pairing,
    legacyPcId: 'another-PC' as PcId,
  });
  await rePaired.sync([], { removed });
  expect(contents(rePaired)).toEqual(contents(phone(before)));
  const legacy = phone(before, null);
  await legacy.sync([], { removed });
  expect(contents(legacy)).toEqual(contents(phone(before.slice(1))));
});

test('retry frees the space after the app stops following removal of the DB rows', async () => {
  const xperia = phone(before);
  const removed = [before[2]!];
  const { finishingAt } = await phone(before).sync([], { removed });
  expect(
    (await xperia.sync([], { removed, stopAt: finishingAt + 1 })).result,
  ).toBe('died');
  expect(xperia.rows.has(removed[0]!.id)).toBe(false);
  expect(xperia.files.has(nameOf(removed[0]!))).toBe(true);
  await xperia.sync([], { removed });
  expect(contents(xperia)).toEqual(contents(phone(before.slice(0, 2))));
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
  const freeBytes = needBytes - before[2]!.size - 1;
  const { result, reports } = await xperia.sync(wanted, {
    diskBytes: heldBytes + freeBytes,
    removed: [before[2]!],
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

test('a confirmed removal makes room for a replacement on a nearly full phone', async () => {
  const old = song(9, 'a'.repeat(100));
  const tracks = [song(3, 'b'.repeat(100))];
  const removed = [old];
  const xperia = phone([old]);
  const { result, states } = await xperia.sync(tracks, {
    removed,
    diskBytes: 150,
    how: 'cancel',
    stopAt: 8,
    controller: new AbortController(),
    confirmed: {
      pcId: pairing.pcId,
      plan: xperia.preview({ tracks, removed }),
    },
  });
  expect(result).toMatchObject({ status: 'done', done: 1, removed: 1 });
  const running = states.filter((state) => state.status === 'running');
  expect(running.length).toBeGreaterThan(0);
  expect(running.every(({ cancellable }) => !cancellable)).toBe(true);
  expect(contents(xperia)).toEqual(contents(phone(tracks)));
});

test('a nearly full phone reclaims files left by an interrupted removal', async () => {
  const old = song(9, 'a'.repeat(100));
  const tracks = [song(3, 'b'.repeat(100))];
  const removed = [old];
  const xperia = phone([old]);
  expect(
    (await xperia.sync(tracks, { removed, diskBytes: 150, stopAt: 7 })).result,
  ).toBe('died');
  expect(xperia.rows.has(old.id)).toBe(false);
  expect(xperia.files.has(nameOf(old))).toBe(true);
  expect(
    (await xperia.sync(tracks, { removed, diskBytes: 150 })).result,
  ).toMatchObject({ status: 'done', done: 1, removed: 0 });
  expect(contents(xperia)).toEqual(contents(phone(tracks)));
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
