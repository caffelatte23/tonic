import { beforeEach, expect, test, vi } from 'vitest';

import {
  createPlayer,
  currentSong,
  type NativeEvent,
  type NativePlaylist,
  type SongInfo,
} from '@/player/player';

import type { ContentHash, SyncTrack, TrackId } from '@tonic/core/sync';

const song = (id: number, tags: Partial<SyncTrack> = {}): SyncTrack => ({
  id: id as TrackId,
  hash: `file ${id}` as ContentHash,
  size: 1,
  format: 'flac',
  title: `Song ${id}`,
  artist: 'Aoi',
  albumArtist: null,
  album: 'Best',
  trackNo: id,
  discNo: null,
  year: null,
  genre: null,
  durationMs: 180_000,
  ...tags,
});
const songs = (count: number) =>
  Array.from({ length: count }, (_, at) => song(at + 1));

/** The phone's files, its one pair of ears, and its lock screen. */
function phone() {
  /** Versions of a song that cannot be played. */
  const broken = new Set<string>();
  const lists = new Set<ReturnType<typeof playlist>>();
  let lockScreen: { list: object; song: SongInfo } | null = null;
  const lockScreenLog: (string | null)[] = [];
  const setLockScreen = (next: typeof lockScreen) => {
    lockScreen = next;
    lockScreenLog.push(next?.song.title ?? null);
  };

  /**
   * As ExoPlayer under expo-audio: it opens the current file after the call, and an error ends it for good. What it
   * reports waits until `run`, so the app can be late to hear of it.
   */
  function playlist(
    tracks: SyncTrack[],
    onEvent: (event: NativeEvent) => void,
  ) {
    let index = 0;
    let positionMs = 0;
    let wanted = false;
    let repeatsOne = false;
    let atNextEdit: (() => void) | null = null;
    let phase: 'opening' | 'ready' | 'dead' = 'opening';
    const events: NativeEvent[] = [];
    const report = (more: Partial<NativeEvent> = {}) => {
      events.push({ finished: false, error: null, ...more });
    };
    const beforeEdit = () => {
      const happens = atNextEdit;
      atNextEdit = null;
      happens?.();
    };
    const move = (to: number) => {
      if (!tracks[to]) return;
      index = to;
      positionMs = 0;
      if (phase === 'ready') phase = 'opening';
      report();
    };
    const self = {
      tracks,
      sounds: () => phase === 'ready' && wanted,
      now: () => tracks[index]!,
      positionMs: () => positionMs,
      /** The file opens or does not, and the app hears what happened since. */
      run() {
        if (phase === 'opening') {
          const bad = broken.has(tracks[index]!.hash);
          phase = bad ? 'dead' : 'ready';
          report(bad ? { error: 'no such file' } : {});
        }
        for (const event of events.splice(0)) onEvent(event);
      },
      tick(ms: number) {
        positionMs += ms;
        report();
      },
      /** The song plays to its end, and the next one opens but breaks off at once: both are told after it is over. */
      endOntoCutOff() {
        phase = 'dead';
        move(index + 1);
        report({ error: 'Source error' });
      },
      /** The file opened, but no more than its start can be read. */
      breakOff() {
        phase = 'dead';
        report({ error: 'Source error' });
      },
      /** The song plays to its end. The next one is opened while the last seconds still sound. */
      end() {
        const to = repeatsOne ? index : index + 1;
        const next = tracks[to];
        positionMs = tracks[index]!.durationMs;
        if (next && broken.has(next.hash)) {
          positionMs -= 300;
          phase = 'dead';
          return report({ error: 'no such file' });
        }
        if (next) return move(to);
        phase = 'dead';
        report({ finished: true });
      },
      /** Something that happens while the app is in the middle of changing the songs. */
      atNextEdit(happens: () => void) {
        atNextEdit = happens;
      },
      status: () => ({
        index,
        positionMs,
        playing: phase === 'ready' && wanted,
        loaded: phase === 'ready',
      }),
      play() {
        wanted = true;
        report();
      },
      pause() {
        wanted = false;
        report();
      },
      next: () => move(index + 1),
      previous: () => move(index - 1),
      seek(ms: number) {
        positionMs = ms;
        report();
      },
      insert(track: SyncTrack, at: number) {
        beforeEdit();
        expect(at).toBeLessThanOrEqual(tracks.length);
        tracks.splice(at, 0, track);
        if (at <= index) index++;
        report();
      },
      remove(at: number) {
        beforeEdit();
        expect(at).toBeLessThan(tracks.length);
        tracks.splice(at, 1);
        if (at < index) index--;
        // the current song is gone: on to the one that took its place
        else if (at === index) move(index);
        report();
      },
      repeatOne(on: boolean) {
        repeatsOne = on;
        report();
      },
      takeControls: (info: SongInfo) =>
        setLockScreen({ list: self, song: info }),
      describe(info: SongInfo) {
        if (lockScreen?.list === self)
          setLockScreen({ list: self, song: info });
      },
      close() {
        lists.delete(self);
        if (lockScreen?.list === self) setLockScreen(null);
      },
    } satisfies NativePlaylist & Record<string, unknown>;
    lists.add(self);
    return self;
  }

  const sounding = () => [...lists].filter((list) => list.sounds());
  return {
    broken,
    lists,
    lockScreen: () => lockScreen?.song ?? null,
    lockScreenLog,
    ports: {
      prepare: () => Promise.resolve(),
      open: (
        tracks: readonly SyncTrack[],
        onEvent: (event: NativeEvent) => void,
      ) => playlist([...tracks], onEvent),
    },
    /** What can be heard; more than one song at once is a failure. */
    heard() {
      expect(sounding().length).toBeLessThanOrEqual(1);
      return sounding()[0]?.now().title ?? null;
    },
    /** The playlist the app opened last. */
    list: () => [...lists].at(-1)!,
    /** Until nothing more happens by itself. */
    settle() {
      for (let turn = 0; turn < 100; turn++)
        for (const list of lists) list.run();
    },
  };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['Date'] });
  return () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  };
});

async function playing(
  queue: SyncTrack[],
  index: number,
  broken: number[] = [],
  before?: (player: ReturnType<typeof createPlayer>) => void,
) {
  const on = phone();
  for (const id of broken) on.broken.add(`file ${id}`);
  const player = createPlayer(on.ports);
  before?.(player);
  await player.play(queue, index);
  on.settle();
  const now = () => {
    const state = player.state();
    if (state.status === 'idle') throw new Error('idle');
    return {
      title: currentSong(state).title,
      playing: state.playing,
      failed: state.failed,
    };
  };
  /** The next `count` songs heard as each one plays to its end. */
  const heardNext = (count: number) =>
    Array.from({ length: count }, () => {
      on.list().end();
      on.settle();
      expect(now().title).toBe(on.heard() ?? now().title);
      return on.heard();
    });
  /** The queue by song number, as the listener sees it. */
  const queued = () => {
    const state = player.state();
    return state.status === 'idle' ? [] : state.order.list.map(({ id }) => +id);
  };
  return { ...on, player, now, heardNext, queued };
}
const titles = (...ids: number[]) => ids.map((id) => `Song ${id}`);

test('a song plays from its list, and the lock screen has its title, artist and album', async () => {
  const queue = [song(1), song(2, { artist: null, albumArtist: 'Ken' })];
  const { heard, now, lockScreen, list, settle } = await playing(queue, 0);
  expect(heard()).toBe('Song 1');
  expect(now()).toEqual({ title: 'Song 1', playing: true, failed: null });
  expect(lockScreen()).toEqual({
    title: 'Song 1',
    artist: 'Aoi',
    albumTitle: 'Best',
  });

  list().end();
  settle();
  expect(heard()).toBe('Song 2');
  expect(now()).toEqual({ title: 'Song 2', playing: true, failed: null });
  expect(lockScreen()).toEqual({
    title: 'Song 2',
    artist: 'Ken',
    albumTitle: 'Best',
  });
});

test('next and previous move by one song; on the first song previous goes back to its start', async () => {
  const { player, heard, now, list, settle } = await playing(songs(3), 1);
  player.next();
  settle();
  expect(heard()).toBe('Song 3');
  player.next();
  settle();
  expect(now().title).toBe('Song 3');
  player.previous();
  player.previous();
  settle();
  expect(heard()).toBe('Song 1');

  list().tick(30_000);
  settle();
  expect(player.positionMs()).toBe(30_000);
  player.previous();
  settle();
  expect(heard()).toBe('Song 1');
  expect(player.positionMs()).toBe(0);
  expect(list().positionMs()).toBe(0);
});

test('a long list plays through and back, with only the songs nearby in the native playlist', async () => {
  const { player, heard, now, list, lists, settle } = await playing(
    songs(5050),
    2000,
  );
  expect(heard()).toBe('Song 2001');
  expect(list().tracks.length).toBeLessThan(50);
  for (let press = 0; press < 60; press++) {
    player.next();
    settle();
  }
  expect([heard(), now().title]).toEqual(['Song 2061', 'Song 2061']);
  expect(list().tracks.length).toBeLessThan(50);
  for (let press = 0; press < 120; press++) {
    // as from the lock screen: the app only hears about it
    list().previous();
    settle();
  }
  expect([heard(), now().title]).toEqual(['Song 1941', 'Song 1941']);
  expect(lists.size).toBe(1);
});

test('a status from before songs were added in front still names the right song', async () => {
  const on = phone();
  const player = createPlayer(on.ports);
  // the songs before this one are added at once, the statuses come later and one by one
  await player.play(songs(50), 30);
  const seen = new Set<number>();
  player.onState(() => {
    const state = player.state();
    if (state.status === 'active') seen.add(state.order.index);
  });
  on.settle();
  player.toggle();
  on.settle();
  expect([...seen]).toEqual([30]);
});

test('a song that cannot be played is skipped and named, until the next song', async () => {
  const { player, heard, now, settle } = await playing(songs(5), 1, [2, 3]);
  expect(heard()).toBe('Song 4');
  expect(now()).toEqual({ title: 'Song 4', playing: true, failed: 'Song 3' });
  player.next();
  settle();
  expect(now()).toEqual({ title: 'Song 5', playing: true, failed: null });
});

test('a file that fails to open early is not blamed on the song still playing', async () => {
  const on = await playing(songs(4), 0, [2]);
  const failed = new Set<string | null>();
  on.player.onState(() => failed.add(on.now().failed));
  on.list().end();
  on.settle();
  expect(on.heard()).toBe('Song 3');
  expect([...failed]).toEqual([null, 'Song 2']);

  // its new version is fine, so there is nothing to say
  on.broken.add('file 4');
  on.player.refresh([song(4, { hash: 'new 4' as ContentHash })]);
  on.list().end();
  on.settle();
  expect(on.heard()).toBe('Song 4');
  expect(on.now().failed).toBe(null);
});

test('when no song can be played it stops, says so, and frees everything; play tries again', async () => {
  const all = songs(12).map(({ id }) => id);
  const on = await playing(songs(12), 0, all);
  expect(on.heard()).toBe(null);
  expect(on.now()).toEqual({
    title: 'Song 12',
    playing: false,
    failed: 'Song 12',
  });
  expect(on.lists.size).toBe(0);
  expect(on.lockScreen()).toBe(null);

  on.broken.clear();
  on.player.toggle();
  on.settle();
  expect(on.heard()).toBe('Song 1');
  expect(on.now()).toEqual({ title: 'Song 1', playing: true, failed: null });
});

test('a next song that breaks off as it starts is skipped, and the music goes on', async () => {
  const { heard, now, list, settle } = await playing(songs(3), 0);
  list().endOntoCutOff();
  settle();
  expect(heard()).toBe('Song 3');
  expect(now()).toEqual({ title: 'Song 3', playing: true, failed: 'Song 2' });
});

test('skipping onto a broken song while paused stays paused', async () => {
  const { player, heard, now, settle } = await playing(songs(3), 0, [2]);
  player.toggle();
  settle();
  expect(now().playing).toBe(false);
  player.next();
  settle();
  expect(heard()).toBe(null);
  expect(now()).toEqual({ title: 'Song 3', playing: false, failed: 'Song 2' });
  player.toggle();
  settle();
  expect(heard()).toBe('Song 3');
});

test('a song whose file a sync replaced plays from the new file', async () => {
  const on = await playing(songs(3), 0);
  const { player, heard, now, list, settle } = on;
  const file = (id: number) => `new ${id}` as ContentHash;
  player.refresh([
    song(1, { hash: file(1), title: 'Song 1, renamed' }),
    song(2, { hash: file(2) }),
  ]);
  for (const id of [1, 2]) on.broken.add(`file ${id}`);
  settle();
  // what is playing plays on
  expect(heard()).toBe('Song 1');
  expect(now().title).toBe('Song 1, renamed');
  expect(on.lockScreen()?.title).toBe('Song 1, renamed');

  player.next();
  settle();
  expect(heard()).toBe('Song 2');
  expect(list().now().hash).toBe('new 2');
  expect(now()).toEqual({ title: 'Song 2', playing: true, failed: null });

  // a new file that is no good is not tried forever
  player.refresh([song(3, { hash: file(3) })]);
  for (const hash of ['file 3', 'new 3']) on.broken.add(hash);
  player.next();
  settle();
  expect(now()).toEqual({ title: 'Song 3', playing: false, failed: 'Song 3' });
});

test('after the last song it waits at the first, and play starts the list again', async () => {
  const { player, heard, now, lockScreen, list, settle } = await playing(
    songs(30),
    29,
  );
  list().end();
  settle();
  expect(heard()).toBe(null);
  expect(now()).toEqual({ title: 'Song 1', playing: false, failed: null });
  expect(lockScreen()?.title).toBe('Song 1');
  player.toggle();
  settle();
  expect(heard()).toBe('Song 1');
});

test('another play or a broken song never takes the controls off the lock screen in between', async () => {
  const on = await playing(songs(5), 0, [3]);
  await on.player.play(songs(5), 2);
  on.settle();
  expect(on.heard()).toBe('Song 4');
  // the old one is kept until the new one surely has the controls
  expect(on.lists.size).toBe(2);
  vi.setSystemTime(Date.now() + 5000);
  on.list().tick(1000);
  on.settle();
  expect(on.lists.size).toBe(1);
  expect(on.lockScreenLog).toEqual(['Song 1', 'Song 4']);
});

test('a seek shows at once, and a position does not count as a change of the song', async () => {
  const { player, list, settle } = await playing(songs(2), 0);
  let states = 0;
  let positions = 0;
  player.onState(() => states++);
  player.onPosition(() => positions++);
  player.seek(60_000);
  expect(player.positionMs()).toBe(60_000);
  list().tick(1000);
  settle();
  expect(player.positionMs()).toBe(61_000);
  expect(positions).toBeGreaterThan(0);
  expect(states).toBe(0);
});

test('a moved song is heard where it was put, and a removed one is not heard', async () => {
  const { player, heardNext, queued } = await playing(songs(6), 0);
  player.move(4, 1);
  player.move(1, 2);
  player.remove(3);
  expect(queued()).toEqual([1, 2, 5, 4, 6]);
  expect(heardNext(4)).toEqual(titles(2, 5, 4, 6));
});

test('a song from far down a long queue can be brought to the front, and the rest follows', async () => {
  const { player, heardNext, list } = await playing(songs(500), 100);
  player.move(450, 101);
  expect(heardNext(3)).toEqual(titles(451, 102, 103));
  expect(list().tracks.length).toBeLessThan(50);
});

test('play next puts a song after the current one; with no queue it plays', async () => {
  const { player, heardNext } = await playing(songs(3), 0);
  expect(player.playNext(song(9))).toBe(true);
  expect(player.playNext(song(3))).toBe(true);
  expect(heardNext(4)).toEqual(titles(3, 9, 2, 3));

  const on = phone();
  const idle = createPlayer(on.ports);
  expect(idle.playNext(song(9))).toBe(false);
  await Promise.resolve();
  on.settle();
  expect(on.heard()).toBe('Song 9');
});

test('a tap on a song of the queue plays it and leaves the order alone', async () => {
  const { player, heard, queued, heardNext, settle } = await playing(
    songs(30),
    4,
    [],
    (before) => before.setShuffle(true),
  );
  const order = queued();
  player.jump(25);
  settle();
  expect(heard()).toBe(`Song ${order[25]}`);
  expect(queued()).toEqual(order);
  expect(heardNext(2)).toEqual(titles(order[26]!, order[27]!));
});

test('an edit never interrupts the song that plays', async () => {
  const { player, heard, now, list, lists, settle } = await playing(
    songs(50),
    25,
  );
  list().tick(30_000);
  settle();
  const edits = [
    () => player.move(26, 40),
    () => player.remove(26),
    () => player.remove(3),
    () => player.playNext(song(99)),
    () => player.setShuffle(true),
    () => player.setRepeat('all'),
    () => player.setRepeat('one'),
    () => player.setShuffle(false),
    () => player.setRepeat('off'),
    () => player.refresh(songs(50).map((each) => ({ ...each, title: 'New' }))),
  ];
  for (const edit of edits) {
    edit();
    expect(list().now().id).toBe(26);
    settle();
    expect([heard(), now().playing]).toEqual(['Song 26', true]);
    player.toggle();
    settle();
    player.toggle();
    settle();
    const state = player.state();
    expect(state.status === 'active' && currentSong(state).id).toBe(26);
    expect([list().positionMs(), player.positionMs()]).toEqual([
      30_000, 30_000,
    ]);
  }
  expect(lists.size).toBe(1);
});

test('shuffled songs are each heard once, then the same order waits at its start', async () => {
  const { player, heard, now, heardNext, queued, list, settle } = await playing(
    songs(10),
    3,
    [],
    (before) => before.setShuffle(true),
  );
  expect(heard()).toBe('Song 4');
  const all = ['Song 4', ...heardNext(9)];
  expect(new Set(all).size).toBe(10);
  const order = queued();
  list().end();
  settle();
  expect(now()).toEqual({ title: 'Song 4', playing: false, failed: null });
  expect(queued()).toEqual(order);

  player.toggle();
  settle();
  expect(heardNext(1)).toEqual([all[1]]);
  player.setShuffle(false);
  expect(queued()).toEqual(songs(10).map(({ id }) => +id));
  expect(now().title).toBe(all[1]);
});

test('repeat all goes on from the last song to the first; previous there goes to its start', async () => {
  for (const count of [1, 3, 50]) {
    const { player, heardNext, heard, list, settle } = await playing(
      songs(count),
      count - 1,
      [],
      (before) => before.setRepeat('all'),
    );
    expect(heardNext(1)).toEqual(titles(1));
    list().tick(20_000);
    player.previous();
    // as from the lock screen
    list().previous();
    settle();
    expect([heard(), list().positionMs()]).toEqual(['Song 1', 0]);
    const round = titles(...songs(count).map(({ id }) => (id % count) + 1));
    expect(heardNext(count)).toEqual(round);
    expect(heardNext(count)).toEqual(round);
  }
});

test('repeat one plays the song again; next still moves on, also past the last song', async () => {
  const { player, heardNext, heard, settle } = await playing(songs(3), 1);
  player.setRepeat('one');
  expect(heardNext(2)).toEqual(titles(2, 2));
  player.next();
  settle();
  expect(heard()).toBe('Song 3');
  expect(heardNext(1)).toEqual(titles(3));
  player.next();
  settle();
  expect(heard()).toBe('Song 1');
  player.jump(1);
  settle();
  expect(heardNext(1)).toEqual(titles(2));
  player.setRepeat('off');
  expect(heardNext(1)).toEqual(titles(3));
});

test('with repeat on, a broken song is skipped, and a queue with nothing to play stops', async () => {
  for (const repeat of ['all', 'one'] as const) {
    const turnOn = (before: ReturnType<typeof createPlayer>) =>
      before.setRepeat(repeat);
    const some = await playing(songs(3), 1, [2, 3], turnOn);
    expect(some.now()).toEqual({
      title: 'Song 1',
      playing: true,
      failed: 'Song 3',
    });
    // round and round: the one good song keeps playing
    expect(some.heardNext(5)).toEqual(titles(1, 1, 1, 1, 1));

    // a song heard in between counts, also when the broken one is only told after it
    const half = await playing(songs(2), 0, [1], turnOn);
    half.player.next();
    half.settle();
    expect(half.heard()).toBe('Song 2');

    const none = await playing(songs(3), 1, [1, 2, 3], turnOn);
    expect(none.now()).toEqual({
      title: 'Song 1',
      playing: false,
      failed: 'Song 1',
    });
    expect(none.lists.size).toBe(0);
    none.broken.clear();
    none.player.toggle();
    none.settle();
    expect(none.heard()).toBe('Song 2');
  }
});

test('when songs start but break off at once, repeat all stops after one round', async () => {
  const on = await playing(songs(3), 0, [], (before) =>
    before.setRepeat('all'),
  );
  let tries = 0;
  while (on.lists.size > 0 && tries < 20) {
    tries++;
    on.list().breakOff();
    on.settle();
  }
  expect(tries).toBe(3);
  expect(on.now().playing).toBe(false);
});

test('an edit made before the app heard of a song change works on the song that plays now', async () => {
  const { player, heard, now, queued, heardNext, list, settle } = await playing(
    songs(6),
    0,
  );
  const seen = new Set<string>();
  player.onState(() => seen.add(now().title));

  // it plays already, so it stays
  list().end();
  player.remove(1);
  settle();
  expect([heard(), now().title]).toEqual(['Song 2', 'Song 2']);
  expect(queued()).toEqual([1, 2, 3, 4, 5, 6]);

  // let go of as the song after the one that has just ended: it comes after the one that plays now
  list().end();
  player.move(5, 2);
  settle();
  expect(queued()).toEqual([1, 2, 3, 6, 4, 5]);
  expect(heardNext(2)).toEqual(titles(6, 4));
  expect([...seen]).toEqual(titles(2, 3, 6, 4));
});

test('events from before an edit do not change the song shown', async () => {
  const { player, now, list, settle } = await playing(songs(50), 30);
  const seen = new Set<string>();
  player.onState(() => seen.add(now().title));
  list().tick(5000);
  // each of these moves the song to another place in the native playlist
  player.remove(2);
  player.setShuffle(true);
  player.setShuffle(false);
  settle();
  expect([...seen]).toEqual(titles(31));
});

test('when a song ends in the middle of an edit, the song shown is still the one heard', async () => {
  const { player, heard, now, heardNext, list, settle } = await playing(
    songs(30),
    10,
  );
  list().atNextEdit(() => list().end());
  // takes out the very song that starts meanwhile
  player.remove(11);
  settle();
  expect(heard()).toBe('Song 13');
  expect(now().title).toBe('Song 13');
  expect(heardNext(2)).toEqual(titles(14, 15));
});
