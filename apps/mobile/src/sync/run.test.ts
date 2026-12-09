import { createHash } from 'node:crypto';

import { parseTrackList } from '@tonic/core/sync';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  planSync,
  runSync,
  type SyncPorts,
  type SyncResult,
  type SyncState,
} from '@/sync/run';

import type {
  ContentHash,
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
      freeBytes = 1e9,
      removed,
    }: {
      stopAt?: number;
      how?: 'die' | 'cut';
      sent?: Record<number, string | null>;
      freeBytes?: number;
      removed?: SyncRemoval[];
    } = {},
  ) {
    let moment = 0;
    let cut = false;
    let die = () => {};
    const died = new Promise<'died'>((resolve) => {
      die = () => resolve('died');
    });
    const reports: SyncProgress[] = [];
    const states: SyncState[] = [];
    const reached = async () => {
      if (moment++ !== stopAt) return;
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
      freeBytes: () => freeBytes,
      hasFile: (track) => files.get(nameOf(track))?.length === track.size,
      async downloadPart(_, track, onBytes) {
        await reached();
        online();
        const text = track.id in sent ? sent[track.id] : track.title;
        if (text == null) throw new Error('response has status: 404');
        const part = `${nameOf(track)}.part`;
        const half = text.length >> 1;
        files.set(part, text.slice(0, half));
        onBytes(half);
        await reached();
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
        const names = new Set(tracks.map(nameOf));
        for (const name of files.keys())
          if (!names.has(name)) files.delete(name);
      },
      coverIds: () => new Set(),
      downloadCover: async () => true,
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
          for (const id of ids) {
            rows.delete(id);
            owners.delete(id);
          }
        }),
      savePlaylists: async () => {},
      allPlays: async () => [],
      sendPlays: async () => {},
      removePlays: async () => {},
    };

    const result: SyncResult | 'died' | 'failed' = await Promise.race([
      runSync(ports, (state) => states.push(state)).catch(
        () => 'failed' as const,
      ),
      died,
    ]);
    return { result, reports, states, moments: moment };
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
  const newSongs = wanted.slice(2);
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
  expect((await xperia.sync(tracks, { removed })).result).toMatchObject({
    status: 'done',
    done: newSongs.length,
  });
  expect(contents(xperia)).toEqual(contents(phone(tracks)));
});

test('sync recomputes what to remove when the PC selection changes after preview', async () => {
  const [first, second] = wanted;
  const xperia = phone([first!, second!]);
  const plan = xperia.preview({
    tracks: [second!],
    removed: [{ id: first!.id, hash: first!.hash, reason: 'deselected' }],
  });
  expect(plan.remove.map(({ song }) => song.id)).toEqual([first!.id]);

  await xperia.sync([first!], {
    removed: [{ id: second!.id, hash: second!.hash, reason: 'deselected' }],
  });
  expect(contents(xperia)).toEqual(contents(phone([first!])));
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
  });
  expect(contents(xperia)).toEqual(after);
  expect(states[0]).toEqual({ status: 'looking' });
  expect(states.at(-1)).toMatchObject({ status: 'running', done: 3, bytes });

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
  expect((await xperia.sync([], { removed, stopAt: 7 })).result).toBe('died');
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
  const { result, reports } = await xperia.sync(wanted, {
    freeBytes: needBytes - 1,
  });
  expect(result).toEqual({
    status: 'no-room',
    needBytes,
    freeBytes: needBytes - 1,
  });
  expect(contents(xperia)).toEqual(contents(phone(before)));
  expect(reports).toMatchObject([{ state: 'stopped', done: 0, total: 3 }]);
  const fits = await xperia.sync(wanted, { freeBytes: needBytes });
  expect(fits.result).toMatchObject({ status: 'done', done: 3 });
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
