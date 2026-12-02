import { expect, test } from 'vitest';

import {
  currentTrack,
  idle,
  reduce,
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

/** Feeds events in order, like the player does; returns the end state and each event's commands. */
function run(events: QueueEvent[], from: QueueState = idle) {
  let state = from;
  const commands = events.map((event) => {
    const [next, out] = reduce(state, event);
    state = next;
    return out;
  });
  return { state, commands, track: currentTrack(state) };
}

/** play(ids, 0) with mpv's replies: entries 1 (track 11) and 2 (track 12), and 1 has started. */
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
  // the last song starts with nothing to append
  expect(commands[8]).toEqual([{ type: 'remove-finished' }]);
  expect(state).toEqual(idle);
  expect(currentTrack(state)).toBeNull();
});

// PoC 3: a doubled event ran "remove the finished song" twice and removed the playing one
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
  // and the song still takes over once it starts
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

  // on the first song, prev starts it again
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
