import type { TrackId } from '@tonic/core';

/**
 * mpv's `playlist_entry_id`. mpv never reuses one within a process, so it works as the generation counter:
 * an event whose entry is not in the state describes a song this queue already let go of.
 */
export type EntryId = number & { __brand: 'EntryId' };

type Slot = { index: number; entryId: EntryId | null };

type Queue = { list: readonly TrackId[]; next: Slot | null };

export type QueueState =
  | { kind: 'idle' }
  /** loadfile sent, the current song has not started yet: an `idle` from mpv still describes the time before */
  | (Queue & { kind: 'starting'; current: Slot })
  | (Queue & { kind: 'playing'; current: { index: number; entryId: EntryId } })
  | {
      kind: 'ended';
      list: readonly TrackId[];
      current: { index: number; entryId: EntryId };
      next: null;
    }
  | {
      kind: 'closed';
      list: readonly TrackId[];
      current: Slot;
      next: null;
      atMs: number;
    };

export type QueueEvent =
  | { type: 'play'; ids: readonly TrackId[]; index: number; startMs?: number }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'toggle' }
  | { type: 'seek'; ms: number }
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
  | { type: 'unpause' }
  | { type: 'cycle-pause' }
  | { type: 'seek'; ms: number }
  | { type: 'stop' };

export const idle: QueueState = { kind: 'idle' };

const slot = (list: readonly TrackId[], index: number): Slot | null =>
  index < list.length ? { index, entryId: null } : null;

function play(
  list: readonly TrackId[],
  index: number,
  startMs?: number,
): [QueueState, MpvCommand[]] {
  const trackId = list[index];
  if (trackId === undefined) return [idle, []];
  const next = slot(list, index + 1);
  return [
    { kind: 'starting', list, current: { index, entryId: null }, next },
    [
      {
        type: 'load',
        trackId,
        mode: 'replace',
        ...(startMs ? { startMs } : {}),
      },
      ...(next
        ? [
            {
              type: 'load',
              trackId: list[next.index]!,
              mode: 'append',
            } as const,
          ]
        : []),
      { type: 'unpause' },
    ],
  ];
}

export function reduce(
  state: QueueState,
  event: QueueEvent,
): [QueueState, MpvCommand[]] {
  if (event.type === 'play') return play(event.ids, event.index, event.startMs);
  if (state.kind === 'idle') return [state, []];
  const { list, current, next } = state;

  switch (event.type) {
    case 'next':
      return current.index + 1 < list.length
        ? play(list, current.index + 1)
        : [state, []];
    case 'prev':
      return current.index > 0
        ? play(list, current.index - 1)
        : reduce(state, { type: 'seek', ms: 0 });
    case 'toggle':
      // unpausing at the end would stop there again, so the last song starts over
      if (state.kind === 'ended') return play(list, current.index);
      if (state.kind === 'closed') return play(list, current.index, state.atMs);
      return [state, [{ type: 'cycle-pause' }]];
    case 'seek':
      if (state.kind === 'closed') return [{ ...state, atMs: event.ms }, []];
      return [
        state.kind === 'ended' ? { ...state, kind: 'playing' } : state,
        [{ type: 'seek', ms: event.ms }],
      ];
    case 'eof':
      return state.kind === 'playing' && !next
        ? [{ ...state, kind: 'ended', next: null }, []]
        : [state, []];
    case 'close':
      return state.kind === 'closed'
        ? [state, []]
        : [
            {
              kind: 'closed',
              list,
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
      const after = slot(list, next.index + 1);
      return [
        {
          kind: 'playing',
          list,
          current: { index: next.index, entryId: event.entryId },
          next: after,
        },
        [
          { type: 'remove-finished' },
          ...(after
            ? [
                {
                  type: 'load',
                  trackId: list[after.index]!,
                  mode: 'append',
                } as const,
              ]
            : []),
        ],
      ];
    }
    case 'end-file':
      return event.entryId === current.entryId &&
        !next &&
        (event.reason === 'eof' || event.reason === 'error')
        ? [idle, []]
        : [state, []];
    case 'idle':
      return state.kind === 'playing' ? [idle, []] : [state, []];
  }
}

export const currentTrack = (state: QueueState): TrackId | null =>
  state.kind === 'idle' ? null : state.list[state.current.index]!;
