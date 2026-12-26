// When a song counts as played or skipped, the same on the PC and the phone. The phone imports this as
// @tonic/core/listen, so it must not import the DB schema.
import type { PlayEvent, TrackId } from './model.ts';

/** A song counts as played once half of it, or four minutes if that comes first, has actually played. */
export const playThresholdMs = (durationMs: number) =>
  Math.min(durationMs / 2, 240_000);

/** mpv reports the position many times a second; a longer step forward is a jump, not listening. */
const defaultMaxStepMs = 1000;

/** One pass through one song, from its start until it ends or the listener leaves it. */
export type Listen<Id = TrackId> = {
  trackId: Id;
  thresholdMs: number;
  /** Time actually played: steps between position reports, seeks left out. */
  heardMs: number;
  /** The last position reported, or null right after a seek. */
  atMs: number | null;
  played: boolean;
};

export type ListenEvent =
  /** `maxStepMs` is for a player that reports less often: the longest step from its last report that can be listening. */
  | { type: 'position'; ms: number; maxStepMs?: number }
  /** The next position does not follow on from the last one. */
  | { type: 'seek' }
  /** The listener moved to another song by next, prev or playing another; a stop is not a leave. */
  | { type: 'leave' };

export const startListen = <Id>(
  trackId: Id,
  durationMs: number,
): Listen<Id> => ({
  trackId,
  thresholdMs: playThresholdMs(durationMs),
  heardMs: 0,
  atMs: null,
  played: false,
});

/** The rule the PC and the phone share. Returns what to record: 'play' once, at the threshold; 'skip' on leaving before it. */
export function listen<Id>(
  state: Listen<Id>,
  event: ListenEvent,
): [Listen<Id>, PlayEvent['kind'] | null] {
  switch (event.type) {
    case 'seek':
      return [{ ...state, atMs: null }, null];
    case 'leave':
      return [state, state.played ? null : 'skip'];
    case 'position': {
      const { ms, maxStepMs = defaultMaxStepMs } = event;
      const step = state.atMs === null ? 0 : ms - state.atMs;
      const heardMs =
        state.heardMs + (step > 0 && step <= maxStepMs ? step : 0);
      const reached =
        !state.played && heardMs > 0 && heardMs >= state.thresholdMs;
      return [
        { ...state, heardMs, atMs: ms, played: state.played || reached },
        reached ? 'play' : null,
      ];
    }
  }
}

/** `items` in random order, the one at `current` first and the rest by Fisher–Yates. */
export function shuffle<T>(
  items: readonly T[],
  current: number,
  random: () => number = Math.random,
): T[] {
  const rest = items.filter((_, i) => i !== current);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [rest[i], rest[j]] = [rest[j]!, rest[i]!];
  }
  return current >= 0 && current < items.length
    ? [items[current]!, ...rest]
    : rest;
}
