import { shuffle, type TrackId } from '@tonic/core';

import type { Repeat } from '../../preload/bridge.ts';

/**
 * mpv's `playlist_entry_id`. mpv never reuses one within a process, so it works as the generation counter:
 * an event whose entry is not in the state describes a song this queue already let go of.
 */
export type EntryId = number & { __brand: 'EntryId' };

type Slot = { index: number; entryId: EntryId | null };

/** Chosen by the listener; kept while the queue comes and goes. */
type Mode = { repeat: Repeat; shuffle: boolean };

type Queue = Mode & {
  list: readonly TrackId[];
  /** While shuffled: the list in its own order, which shuffle off goes back to. */
  unshuffled: readonly TrackId[] | null;
  /** mpv's playlist is the current song and this one, preloaded so the change is gapless. */
  next: Slot | null;
};

export type QueueState =
  | (Mode & { kind: 'idle' })
  /** loadfile sent, the current song has not started yet: an `idle` from mpv still describes the time before */
  | (Queue & { kind: 'starting'; current: Slot })
  | (Queue & { kind: 'playing'; current: { index: number; entryId: EntryId } })
  | (Queue & {
      kind: 'ended';
      current: { index: number; entryId: EntryId };
      next: null;
    })
  | (Queue & { kind: 'closed'; current: Slot; next: null; atMs: number });

type Active = Exclude<QueueState, { kind: 'idle' }>;

export type QueueEvent =
  | { type: 'play'; ids: readonly TrackId[]; index: number; startMs?: number }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'toggle' }
  | { type: 'seek'; ms: number }
  | { type: 'move'; from: number; to: number }
  | { type: 'remove'; index: number }
  | { type: 'play-next'; ids: readonly TrackId[] }
  | { type: 'repeat'; repeat: Repeat }
  | { type: 'shuffle'; on: boolean }
  | { type: 'loaded'; entryId: EntryId }
  | { type: 'start-file'; entryId: EntryId }
  | { type: 'end-file'; entryId: EntryId; reason: string }
  | { type: 'idle' }
  | { type: 'eof' }
  | { type: 'close'; atMs: number };

export type MpvCommand =
  | {
      type: 'load';
      trackId: TrackId;
      mode: 'replace' | 'append';
      startMs?: number;
    }
  | { type: 'remove-finished' }
  /** Drops a preloaded entry that is no longer the next song. */
  | { type: 'remove'; entryId: EntryId }
  | { type: 'unpause' }
  | { type: 'cycle-pause' }
  | { type: 'seek'; ms: number }
  | { type: 'stop' };

export const idle: QueueState = { kind: 'idle', repeat: 'off', shuffle: false };

const idleFrom = ({ repeat, shuffle }: Mode): QueueState => ({
  kind: 'idle',
  repeat,
  shuffle,
});

/** The song after `index` when it plays to its end. The only place that decides it. */
export function nextIndex(
  list: readonly TrackId[],
  index: number,
  repeat: Repeat,
): number | null {
  if (repeat === 'one') return index;
  if (index + 1 < list.length) return index + 1;
  return repeat === 'all' && list.length > 0 ? 0 : null;
}

const slotAfter = (queue: Queue, index: number): Slot | null => {
  const at = nextIndex(queue.list, index, queue.repeat);
  return at === null ? null : { index: at, entryId: null };
};

const append = (queue: Queue, slot: Slot | null): MpvCommand[] =>
  slot
    ? [{ type: 'load', trackId: queue.list[slot.index]!, mode: 'append' }]
    : [];

function play(
  { repeat, shuffle, list, unshuffled }: Queue,
  index: number,
  startMs?: number,
): [QueueState, MpvCommand[]] {
  const queue = { repeat, shuffle, list, unshuffled };
  const trackId = list[index];
  if (trackId === undefined) return [idleFrom(queue), []];
  const next = slotAfter({ ...queue, next: null }, index);
  return [
    { ...queue, kind: 'starting', current: { index, entryId: null }, next },
    [
      {
        type: 'load',
        trackId,
        mode: 'replace',
        ...(startMs ? { startMs } : {}),
      },
      ...append({ ...queue, next }, next),
      { type: 'unpause' },
    ],
  ];
}

/** The queue after an edit: the current song plays on, and mpv's preloaded next song is swapped if it changed. */
function edit(
  state: Active,
  changes: Partial<Omit<Queue, 'next'>>,
  index: number,
): [QueueState, MpvCommand[]] {
  const moved = {
    ...state,
    ...changes,
    current: { ...state.current, index },
  } as Active;
  // these load their next song when they play again
  if (moved.kind === 'ended' || moved.kind === 'closed') return [moved, []];
  const want = slotAfter(moved, index);
  const had = state.next;
  if (want && had && moved.list[want.index] === state.list[had.index])
    return [{ ...moved, next: { ...had, index: want.index } }, []];
  return [
    { ...moved, next: want },
    [
      ...(had?.entryId
        ? [{ type: 'remove', entryId: had.entryId } as const]
        : []),
      ...append(moved, want),
    ],
  ];
}

const inRange = (list: readonly unknown[], index: number) =>
  Number.isInteger(index) && index >= 0 && index < list.length;

/** `random` orders a shuffle; tests pass a fixed one. */
export function reduce(
  state: QueueState,
  event: QueueEvent,
  random: () => number = Math.random,
): [QueueState, MpvCommand[]] {
  if (event.type === 'play') {
    const { ids, index, startMs } = event;
    const mode = { repeat: state.repeat, shuffle: state.shuffle };
    return state.shuffle && inRange(ids, index)
      ? play(
          {
            ...mode,
            list: shuffle(ids, index, random),
            unshuffled: ids,
            next: null,
          },
          0,
          startMs,
        )
      : play(
          { ...mode, list: ids, unshuffled: null, next: null },
          index,
          startMs,
        );
  }
  if (state.kind === 'idle') {
    switch (event.type) {
      case 'repeat':
        return [{ ...state, repeat: event.repeat }, []];
      case 'shuffle':
        return [{ ...state, shuffle: event.on }, []];
      case 'play-next':
        // nothing is playing, so the songs play now
        return reduce(
          state,
          { type: 'play', ids: event.ids, index: 0 },
          random,
        );
      default:
        return [state, []];
    }
  }
  const { list, current, next } = state;

  switch (event.type) {
    case 'next': {
      // repeat one keeps a song going at its end; next still moves on
      const at = nextIndex(
        list,
        current.index,
        state.repeat === 'one' ? 'all' : state.repeat,
      );
      return at === null ? [state, []] : play(state, at);
    }
    case 'prev':
      return current.index > 0
        ? play(state, current.index - 1)
        : reduce(state, { type: 'seek', ms: 0 });
    case 'toggle':
      // unpausing at the end would stop there again: go on to a song added since, else start the last one over
      if (state.kind === 'ended')
        return play(
          state,
          nextIndex(list, current.index, state.repeat) ?? current.index,
        );
      if (state.kind === 'closed')
        return play(state, current.index, state.atMs);
      return [state, [{ type: 'cycle-pause' }]];
    case 'seek':
      if (state.kind === 'closed') return [{ ...state, atMs: event.ms }, []];
      return [
        state.kind === 'ended' ? { ...state, kind: 'playing' } : state,
        [{ type: 'seek', ms: event.ms }],
      ];
    case 'move': {
      const { from, to } = event;
      if (!inRange(list, from) || !inRange(list, to)) return [state, []];
      const order = list.map((_, i) => i);
      order.splice(to, 0, ...order.splice(from, 1));
      return edit(
        state,
        { list: order.map((i) => list[i]!) },
        order.indexOf(current.index),
      );
    }
    case 'remove': {
      // the playing song stays: next or another play moves off it
      if (!inRange(list, event.index) || event.index === current.index)
        return [state, []];
      const { unshuffled } = state;
      return edit(
        state,
        {
          list: list.toSpliced(event.index, 1),
          // the same songs as the list, so the removed one is in it
          unshuffled:
            unshuffled &&
            unshuffled.toSpliced(unshuffled.indexOf(list[event.index]!), 1),
        },
        current.index - (event.index < current.index ? 1 : 0),
      );
    }
    case 'play-next': {
      const { unshuffled } = state;
      const after = (ids: readonly TrackId[], at: number) =>
        ids.toSpliced(at + 1, 0, ...event.ids);
      return edit(
        state,
        {
          list: after(list, current.index),
          unshuffled:
            unshuffled &&
            after(unshuffled, unshuffled.indexOf(list[current.index]!)),
        },
        current.index,
      );
    }
    case 'repeat':
      return edit(state, { repeat: event.repeat }, current.index);
    case 'shuffle': {
      if (event.on === state.shuffle) return [state, []];
      if (event.on)
        return edit(
          state,
          {
            shuffle: true,
            list: shuffle(list, current.index, random),
            unshuffled: list,
          },
          0,
        );
      const back = state.unshuffled ?? list;
      return edit(
        state,
        { shuffle: false, list: back, unshuffled: null },
        back.indexOf(list[current.index]!),
      );
    }
    case 'eof':
      return state.kind === 'playing' && !next
        ? [{ ...state, kind: 'ended', next: null }, []]
        : [state, []];
    case 'close':
      return state.kind === 'closed'
        ? [state, []]
        : [
            {
              ...state,
              kind: 'closed',
              current: { index: current.index, entryId: null },
              next: null,
              atMs: state.kind === 'ended' ? 0 : event.atMs,
            },
            [{ type: 'stop' }],
          ];
    case 'loaded':
      if (state.kind === 'starting' && current.entryId === null)
        return [
          { ...state, current: { ...current, entryId: event.entryId } },
          [],
        ];
      if (next && next.entryId === null)
        return [{ ...state, next: { ...next, entryId: event.entryId } }, []];
      return [state, []];
    case 'start-file': {
      if (event.entryId === current.entryId)
        return state.kind === 'playing'
          ? [state, []]
          : [
              {
                ...state,
                kind: 'playing',
                current: { index: current.index, entryId: event.entryId },
              },
              [],
            ];
      if (!next || event.entryId !== next.entryId) return [state, []];
      const after = slotAfter(state, next.index);
      return [
        {
          ...state,
          kind: 'playing',
          current: { index: next.index, entryId: event.entryId },
          next: after,
        },
        [{ type: 'remove-finished' }, ...append(state, after)],
      ];
    }
    case 'end-file': {
      if (event.entryId !== current.entryId) return [state, []];
      if (event.reason !== 'eof' && event.reason !== 'error')
        return [state, []];
      if (!next) return [idleFrom(state), []];
      // the next song is this same file again (repeat one): it would fail the same way, forever
      if (event.reason === 'error' && list[next.index] === list[current.index])
        return [idleFrom(state), [{ type: 'stop' }]];
      return [state, []];
    }
    case 'idle':
      return state.kind === 'playing' ? [idleFrom(state), []] : [state, []];
  }
}

export const currentTrack = (state: QueueState): TrackId | null =>
  state.kind === 'idle' ? null : state.list[state.current.index]!;

/**
 * How a step changed the song being listened to: `left` when the listener moved to another one (next, prev,
 * another play), `began` when one started on its own (the next in the queue, a loop, play after the end).
 */
export function songTurn(
  before: QueueState,
  after: QueueState,
  event: QueueEvent,
): 'left' | 'began' | null {
  const started = after.kind === 'starting' && after !== before;
  switch (event.type) {
    case 'play':
    case 'next':
    case 'prev':
    case 'play-next':
      return started ? 'left' : null;
    case 'toggle':
      // play after a close resumes the same listen
      return started && before.kind === 'ended' ? 'began' : null;
    case 'start-file':
      return before.kind !== 'idle' && before.next?.entryId === event.entryId
        ? 'began'
        : null;
    default:
      return null;
  }
}
