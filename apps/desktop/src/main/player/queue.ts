import type { TrackId } from '@tonic/core';

/**
 * mpv's `playlist_entry_id`. mpv never reuses one within a process, so it works as the generation counter:
 * an event whose entry is not in the state describes a song this queue already let go of.
 */
export type EntryId = number & { __brand: 'EntryId' };

/** A song handed to mpv: its place in the list, and its entry once `loadfile` replied. */
type Slot = { index: number; entryId: EntryId | null };

type Queue = { list: readonly TrackId[]; next: Slot | null };

/**
 * What mpv holds: at most the current song and the one after it (the 2-song queue). Whenever the next one
 * starts, the finished one is removed and the one after the new current is appended.
 */
export type QueueState =
  | { kind: 'idle' }
  /** loadfile sent, the current song has not started yet: an `idle` from mpv still describes the time before */
  | (Queue & { kind: 'starting'; current: Slot })
  | (Queue & { kind: 'playing'; current: { index: number; entryId: EntryId } });

export type QueueEvent =
  | { type: 'play'; ids: readonly TrackId[]; index: number; startMs?: number }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'toggle' }
  | { type: 'seek'; ms: number }
  /** loadfile's reply. The player feeds these in command order, before any later event. */
  | { type: 'loaded'; entryId: EntryId }
  | { type: 'start-file'; entryId: EntryId }
  | { type: 'end-file'; entryId: EntryId; reason: string }
  | { type: 'idle' };

export type MpvCommand =
  | {
      type: 'load';
      trackId: TrackId;
      mode: 'replace' | 'append';
      startMs?: number;
    }
  /** playlist-remove 0: the song that just finished, while the next one plays at 1 */
  | { type: 'remove-finished' }
  | { type: 'unpause' }
  | { type: 'cycle-pause' }
  | { type: 'seek'; ms: number };

export const idle: QueueState = { kind: 'idle' };

const slot = (list: readonly TrackId[], index: number): Slot | null =>
  index < list.length ? { index, entryId: null } : null;

function play(
  list: readonly TrackId[],
  index: number,
  startMs?: number,
): [QueueState, MpvCommand[]] {
  const trackId = list[index];
  if (trackId === undefined || index < 0) return [idle, []];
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
      // a new song always plays, even when the last one was paused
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
        : [state, [{ type: 'seek', ms: 0 }]];
    case 'toggle':
      return [state, [{ type: 'cycle-pause' }]];
    case 'seek':
      return [state, [{ type: 'seek', ms: event.ms }]];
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
      // the last song ran out (or failed): nothing else will start
      return event.entryId === current.entryId &&
        !next &&
        (event.reason === 'eof' || event.reason === 'error')
        ? [idle, []]
        : [state, []];
    case 'idle':
      return state.kind === 'playing' ? [idle, []] : [state, []];
  }
}

/** The song mpv plays, or is about to. */
export const currentTrack = (state: QueueState): TrackId | null =>
  state.kind === 'idle' ? null : state.list[state.current.index]!;
