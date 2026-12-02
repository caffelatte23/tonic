import { expect, test } from 'vitest';

import {
  currentTrack,
  idle,
  nextIndex,
  reduce,
  songTurn,
  type EntryId,
  type MpvCommand,
  type QueueEvent,
  type QueueState,
} from './queue.ts';

import type { TrackId } from '@tonic/core';

const ids = [11, 12, 13] as TrackId[];
const entry = (n: number) => n as EntryId;
const load = (trackId: number, mode: 'replace' | 'append'): MpvCommand => ({
  type: 'load',
  trackId: trackId as TrackId,
  mode,
});

// a fixed shuffle: Fisher-Yates with random() = 0 puts the second song last
const random = () => 0;

function run(events: QueueEvent[], from: QueueState = idle) {
  let state = from;
  const commands = events.map((event) => {
    const [next, out] = reduce(state, event, random);
    state = next;
    return out;
  });
  return { state, commands, track: currentTrack(state) };
}

const started: QueueEvent[] = [
  { type: 'play', ids, index: 0 },
  { type: 'loaded', entryId: entry(1) },
  { type: 'loaded', entryId: entry(2) },
  { type: 'start-file', entryId: entry(1) },
];

test('play loads the clicked song and the one after it, and unpauses', () => {
  const { commands, track } = run([{ type: 'play', ids, index: 1 }]);
  expect(track).toBe(12);
  expect(commands[0]).toEqual([
    load(12, 'replace'),
    load(13, 'append'),
    { type: 'unpause' },
  ]);
});

test('play on the last song loads only that song', () => {
  const { commands } = run([{ type: 'play', ids, index: 2 }]);
  expect(commands[0]).toEqual([load(13, 'replace'), { type: 'unpause' }]);
});

test('when the next song starts, the finished one goes and the one after it is appended', () => {
  const { commands, track } = run([
    ...started,
    { type: 'start-file', entryId: entry(2) },
  ]);
  expect(track).toBe(12);
  expect(commands.at(-1)).toEqual([
    { type: 'remove-finished' },
    load(13, 'append'),
  ]);
});

test('the whole list plays through, then the queue is idle', () => {
  const { state, commands } = run([
    ...started,
    { type: 'end-file', entryId: entry(1), reason: 'eof' },
    { type: 'start-file', entryId: entry(2) },
    { type: 'loaded', entryId: entry(3) },
    { type: 'end-file', entryId: entry(2), reason: 'eof' },
    { type: 'start-file', entryId: entry(3) },
    { type: 'end-file', entryId: entry(3), reason: 'eof' },
    { type: 'idle' },
  ]);
  expect(commands[8]).toEqual([{ type: 'remove-finished' }]);
  expect(state).toEqual(idle);
  expect(currentTrack(state)).toBeNull();
});

test('the same start-file twice does not drop the playing song', () => {
  const once = run([...started, { type: 'start-file', entryId: entry(2) }]);
  const twice = run([{ type: 'start-file', entryId: entry(2) }], once.state);
  expect(twice.commands).toEqual([[]]);
  expect(twice.state).toEqual(once.state);
  expect(twice.track).toBe(12);

  const firstTwice = run([
    ...started,
    { type: 'start-file', entryId: entry(1) },
  ]);
  expect(firstTwice.commands.at(-1)).toEqual([]);
  expect(firstTwice.track).toBe(11);
});

test('events for entries a new play replaced are ignored', () => {
  const replaced = run([
    ...started,
    { type: 'play', ids, index: 2 },
    { type: 'loaded', entryId: entry(3) },
  ]);
  const stale = run(
    [
      { type: 'end-file', entryId: entry(1), reason: 'stop' },
      { type: 'start-file', entryId: entry(2) },
      { type: 'end-file', entryId: entry(2), reason: 'eof' },
    ],
    replaced.state,
  );
  expect(stale.commands).toEqual([[], [], []]);
  expect(stale.state).toEqual(replaced.state);
  expect(
    run([{ type: 'start-file', entryId: entry(3) }], stale.state).track,
  ).toBe(13);
});

test("mpv's idle before the song starts is not the end of playback", () => {
  expect(run([{ type: 'idle' }]).state).toEqual(idle);
  const early = run([
    { type: 'play', ids, index: 0 },
    { type: 'loaded', entryId: entry(1) },
    { type: 'idle' },
  ]);
  expect(early.track).toBe(11);
  expect(
    run(
      [
        { type: 'loaded', entryId: entry(2) },
        { type: 'start-file', entryId: entry(1) },
      ],
      early.state,
    ).state.kind,
  ).toBe('playing');
});

test('idle while playing ends the queue', () => {
  expect(run([...started, { type: 'idle' }]).state).toEqual(idle);
});

test('next and prev move through the list and stop at its ends', () => {
  const next = run([...started, { type: 'next' }]);
  expect(next.track).toBe(12);
  expect(next.commands.at(-1)).toEqual([
    load(12, 'replace'),
    load(13, 'append'),
    { type: 'unpause' },
  ]);

  const last = run([{ type: 'play', ids, index: 2 }, { type: 'next' }]);
  expect(last.track).toBe(13);
  expect(last.commands.at(-1)).toEqual([]);

  const prev = run([{ type: 'play', ids, index: 2 }, { type: 'prev' }]);
  expect(prev.track).toBe(12);
  expect(prev.commands.at(-1)).toEqual([
    load(12, 'replace'),
    load(13, 'append'),
    { type: 'unpause' },
  ]);

  const first = run([...started, { type: 'prev' }]);
  expect(first.track).toBe(11);
  expect(first.commands.at(-1)).toEqual([{ type: 'seek', ms: 0 }]);
});

test('with nothing playing, controls send nothing to mpv', () => {
  const { commands } = run([
    { type: 'toggle' },
    { type: 'seek', ms: 1000 },
    { type: 'next' },
    { type: 'prev' },
  ]);
  expect(commands).toEqual([[], [], [], []]);
  expect(run([{ type: 'play', ids, index: 5 }]).commands).toEqual([[]]);
  expect(run([{ type: 'play', ids: [], index: 0 }]).state).toEqual(idle);
});

test('play can resume a song part way through', () => {
  const { commands } = run([{ type: 'play', ids, index: 2, startMs: 61_500 }]);
  expect(commands[0]?.[0]).toEqual({ ...load(13, 'replace'), startMs: 61_500 });
});

const lastStarted: QueueEvent[] = [
  { type: 'play', ids, index: 2 },
  { type: 'loaded', entryId: entry(1) },
  { type: 'start-file', entryId: entry(1) },
];

test('the last song stops at its end and stays the current song', () => {
  const { state, commands, track } = run([...lastStarted, { type: 'eof' }]);
  expect(state.kind).toBe('ended');
  expect(track).toBe(13);
  expect(commands.at(-1)).toEqual([]);
  expect(run([{ type: 'idle' }], state).state).toEqual(state);
});

test('eof is not the end while a next song is queued or the song has not started', () => {
  expect(run([...started, { type: 'eof' }]).state.kind).toBe('playing');
  const early = run([
    { type: 'play', ids, index: 2 },
    { type: 'loaded', entryId: entry(1) },
    { type: 'eof' },
  ]);
  expect(early.state.kind).toBe('starting');
});

test('play after the end starts the last song over; a seek goes back into it paused', () => {
  const ended = run([...lastStarted, { type: 'eof' }]).state;
  expect(run([{ type: 'toggle' }], ended).commands).toEqual([
    [load(13, 'replace'), { type: 'unpause' }],
  ]);
  const back = run([{ type: 'seek', ms: 1000 }], ended);
  expect(back.state.kind).toBe('playing');
  expect(back.commands).toEqual([[{ type: 'seek', ms: 1000 }]]);
});

test('close lets mpv go of the song, and play loads it again where it was', () => {
  const closed = run([...started, { type: 'close', atMs: 42_000 }]);
  expect(closed.commands.at(-1)).toEqual([{ type: 'stop' }]);
  expect(closed.state).toMatchObject({ kind: 'closed', atMs: 42_000 });
  expect(closed.track).toBe(11);

  const after = run(
    [
      { type: 'end-file', entryId: entry(1), reason: 'stop' },
      { type: 'idle' },
      { type: 'close', atMs: 0 },
    ],
    closed.state,
  );
  expect(after.state).toEqual(closed.state);
  expect(after.commands).toEqual([[], [], []]);

  expect(run([{ type: 'toggle' }], closed.state).commands).toEqual([
    [
      { ...load(11, 'replace'), startMs: 42_000 },
      load(12, 'append'),
      { type: 'unpause' },
    ],
  ]);
  const moved = run(
    [{ type: 'seek', ms: 5000 }, { type: 'toggle' }],
    closed.state,
  );
  expect(moved.commands[0]).toEqual([]);
  expect(moved.commands[1]?.[0]).toEqual({
    ...load(11, 'replace'),
    startMs: 5000,
  });
});

test('a finished song closed by the delay plays again from the start', () => {
  const closed = run([
    ...lastStarted,
    { type: 'eof' },
    { type: 'close', atMs: 3000 },
  ]).state;
  expect(closed).toMatchObject({ kind: 'closed', atMs: 0 });
  expect(run([{ type: 'toggle' }], closed).commands).toEqual([
    [load(13, 'replace'), { type: 'unpause' }],
  ]);
});

test('a song mpv cannot open is skipped to the one after it, and ends the queue when it is the last', () => {
  const skipped = run([
    ...started,
    { type: 'end-file', entryId: entry(1), reason: 'eof' },
    { type: 'start-file', entryId: entry(2) },
    { type: 'loaded', entryId: entry(3) },
    { type: 'end-file', entryId: entry(2), reason: 'error' },
    { type: 'start-file', entryId: entry(3) },
  ]);
  expect(skipped.state.kind).toBe('playing');
  expect(skipped.track).toBe(13);
  expect(
    run(
      [{ type: 'end-file', entryId: entry(3), reason: 'error' }],
      skipped.state,
    ).state,
  ).toEqual(idle);
});

const five = [11, 12, 13, 14, 15] as TrackId[];
const startedFive: QueueEvent[] = [
  { type: 'play', ids: five, index: 0 },
  { type: 'loaded', entryId: entry(1) },
  { type: 'loaded', entryId: entry(2) },
  { type: 'start-file', entryId: entry(1) },
];
const list = (state: QueueState) => (state.kind === 'idle' ? [] : state.list);
const nextTrack = (state: QueueState) =>
  state.kind === 'idle' || !state.next ? null : state.list[state.next.index];

test('the next song: in order, then nothing, the first again, or the same one', () => {
  expect(nextIndex(five, 1, 'off')).toBe(2);
  expect(nextIndex(five, 4, 'off')).toBeNull();
  expect(nextIndex(five, 4, 'all')).toBe(0);
  expect(nextIndex(five, 2, 'one')).toBe(2);
  expect(nextIndex([], 0, 'all')).toBeNull();
});

test('repeat all preloads the first song after the last; repeat one preloads the same song', () => {
  const all = run([
    { type: 'repeat', repeat: 'all' },
    { type: 'play', ids, index: 2 },
  ]);
  expect(all.commands[1]).toEqual([
    load(13, 'replace'),
    load(11, 'append'),
    { type: 'unpause' },
  ]);

  const one = run([{ type: 'repeat', repeat: 'one' }, ...started]);
  expect(nextTrack(one.state)).toBe(11);
  // a loop: the same song starts again and is preloaded once more
  const looped = run([{ type: 'start-file', entryId: entry(2) }], one.state);
  expect(looped.track).toBe(11);
  expect(looped.commands[0]).toEqual([
    { type: 'remove-finished' },
    load(11, 'append'),
  ]);
  // next still moves on under repeat one
  expect(run([{ type: 'next' }], one.state).track).toBe(12);
});

test('the repeat mode outlives the queue', () => {
  const ended = run([
    { type: 'repeat', repeat: 'one' },
    ...started,
    { type: 'idle' },
  ]);
  expect(ended.state).toEqual({ ...idle, repeat: 'one' });
});

test('turning repeat on for the last song preloads what comes after it', () => {
  const last = run([...lastStarted, { type: 'repeat', repeat: 'all' }]);
  expect(last.commands.at(-1)).toEqual([load(11, 'append')]);
  expect(nextTrack(last.state)).toBe(11);
});

test('moving a song to right after the current one swaps the preloaded entry, and it plays next', () => {
  const moved = run([...startedFive, { type: 'move', from: 3, to: 1 }]);
  expect(list(moved.state)).toEqual([11, 14, 12, 13, 15]);
  expect(moved.commands.at(-1)).toEqual([
    { type: 'remove', entryId: entry(2) },
    load(14, 'append'),
  ]);
  const plays = run(
    [
      { type: 'loaded', entryId: entry(3) },
      { type: 'start-file', entryId: entry(3) },
    ],
    moved.state,
  );
  expect(plays.track).toBe(14);
  expect(plays.commands[1]).toEqual([
    { type: 'remove-finished' },
    load(12, 'append'),
  ]);
});

test('a move that leaves the next song alone sends nothing to mpv; the current song follows its move', () => {
  const later = run([...startedFive, { type: 'move', from: 4, to: 2 }]);
  expect(list(later.state)).toEqual([11, 12, 15, 13, 14]);
  expect(later.commands.at(-1)).toEqual([]);
  expect(nextTrack(later.state)).toBe(12);

  const current = run([...startedFive, { type: 'move', from: 0, to: 3 }]);
  expect(list(current.state)).toEqual([12, 13, 14, 11, 15]);
  expect(current.track).toBe(11);
  expect(current.commands.at(-1)).toEqual([
    { type: 'remove', entryId: entry(2) },
    load(15, 'append'),
  ]);
});

test('removing a song: the next one is replaced, the current one cannot be removed', () => {
  const next = run([...startedFive, { type: 'remove', index: 1 }]);
  expect(list(next.state)).toEqual([11, 13, 14, 15]);
  expect(next.commands.at(-1)).toEqual([
    { type: 'remove', entryId: entry(2) },
    load(13, 'append'),
  ]);

  const current = run([...startedFive, { type: 'remove', index: 0 }]);
  expect(list(current.state)).toEqual(five);
  expect(current.commands.at(-1)).toEqual([]);

  const earlier = run(
    [{ type: 'remove', index: 0 }],
    run([...startedFive, { type: 'next' }]).state,
  );
  expect(list(earlier.state)).toEqual([12, 13, 14, 15]);
  expect(earlier.track).toBe(12);
  expect(earlier.commands).toEqual([[]]);
});

test('play next puts the songs right after the current one and preloads the first of them', () => {
  const queued = run([
    ...startedFive,
    { type: 'play-next', ids: [15, 99] as TrackId[] },
  ]);
  expect(list(queued.state)).toEqual([11, 15, 99, 12, 13, 14, 15]);
  expect(queued.track).toBe(11);
  expect(queued.commands.at(-1)).toEqual([
    { type: 'remove', entryId: entry(2) },
    load(15, 'append'),
  ]);
  // with nothing playing, the songs play now
  expect(
    run([{ type: 'play-next', ids: [14] as TrackId[] }]).commands[0],
  ).toEqual([load(14, 'replace'), { type: 'unpause' }]);
});

test('shuffle keeps the current song, then off goes back to the order it was played in', () => {
  const on = run([...startedFive, { type: 'shuffle', on: true }]);
  expect(list(on.state)).toEqual([11, 13, 14, 15, 12]);
  expect(on.track).toBe(11);
  expect(on.commands.at(-1)).toEqual([
    { type: 'remove', entryId: entry(2) },
    load(13, 'append'),
  ]);

  const off = run(
    [
      { type: 'loaded', entryId: entry(3) },
      { type: 'start-file', entryId: entry(3) },
      { type: 'shuffle', on: false },
    ],
    on.state,
  );
  expect(list(off.state)).toEqual(five);
  expect(off.track).toBe(13);
  expect(nextTrack(off.state)).toBe(14);

  // edits made while shuffled stay after shuffle off
  const edited = run(
    [
      { type: 'remove', index: 4 },
      { type: 'play-next', ids: [99] as TrackId[] },
      { type: 'shuffle', on: false },
    ],
    on.state,
  );
  expect(list(edited.state)).toEqual([11, 99, 13, 14, 15]);
});

test('with shuffle on, a play starts the clicked song and shuffles the rest', () => {
  const played = run([
    { type: 'shuffle', on: true },
    { type: 'play', ids: five, index: 2 },
  ]);
  expect(played.track).toBe(13);
  expect(list(played.state)).toEqual([13, 12, 14, 15, 11]);
});

test('a song mpv cannot open under repeat one stops the queue instead of retrying forever', () => {
  const broken = run([
    { type: 'repeat', repeat: 'one' },
    ...started,
    { type: 'end-file', entryId: entry(1), reason: 'error' },
  ]);
  expect(broken.state).toEqual({ ...idle, repeat: 'one' });
  expect(broken.commands.at(-1)).toEqual([{ type: 'stop' }]);
});

test('songTurn: leaving by next, prev or a play; beginning on its own; a resume is the same listen', () => {
  const turn = (events: QueueEvent[], event: QueueEvent) => {
    const before = run(events).state;
    return songTurn(before, reduce(before, event, random)[0], event);
  };
  expect(turn(started, { type: 'next' })).toBe('left');
  expect(turn([{ type: 'play', ids, index: 1 }], { type: 'prev' })).toBe(
    'left',
  );
  expect(turn(started, { type: 'play', ids, index: 2 })).toBe('left');
  expect(turn(started, { type: 'start-file', entryId: entry(2) })).toBe(
    'began',
  );
  // prev on the first song only seeks; next at the end goes nowhere
  expect(turn(started, { type: 'prev' })).toBeNull();
  expect(turn(lastStarted, { type: 'next' })).toBeNull();
  expect(turn(started, { type: 'loaded', entryId: entry(9) })).toBeNull();
  expect(turn([...lastStarted, { type: 'eof' }], { type: 'toggle' })).toBe(
    'began',
  );
  expect(
    turn([...started, { type: 'close', atMs: 1000 }], { type: 'toggle' }),
  ).toBeNull();
  expect(turn(started, { type: 'move', from: 2, to: 1 })).toBeNull();
});

test('play after the end goes on to a song queued since, instead of starting the last one over', () => {
  const ended = run([...lastStarted, { type: 'eof' }]).state;
  const queued = run(
    [{ type: 'play-next', ids: [99] as TrackId[] }, { type: 'toggle' }],
    ended,
  );
  expect(queued.commands).toEqual([
    [],
    [load(99, 'replace'), { type: 'unpause' }],
  ]);
  expect(queued.track).toBe(99);
});
