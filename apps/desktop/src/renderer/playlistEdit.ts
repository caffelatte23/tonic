import type { TrackId } from '@tonic/core';

/** `list` with the entry at `from` moved to `to`. */
export const moved = (list: readonly TrackId[], from: number, to: number) => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/** `list` without the entry at `index`. */
export const removed = (list: readonly TrackId[], index: number) =>
  list.toSpliced(index, 1);

/** `list` with `id` at the end, unless it is already in: a playlist holds each song once. */
export const added = (list: readonly TrackId[], id: TrackId) =>
  list.includes(id) ? [...list] : [...list, id];
