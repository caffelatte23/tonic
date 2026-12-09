// The order songs play in and how the listener changes it, the same on the PC and the phone. The phone imports this
// as @tonic/core/queue, so it must not import the DB schema or use the newer copying array methods: Hermes has no toSorted.
import { shuffle } from './listen.ts';

export const repeats = ['off', 'all', 'one'] as const;
export type Repeat = (typeof repeats)[number];

/** What the repeat button changes to. */
export const nextRepeat: Record<Repeat, Repeat> = {
  off: 'all',
  all: 'one',
  one: 'off',
};
export const repeatLabel: Record<Repeat, string> = {
  off: 'リピート：オフ',
  all: 'リピート：すべて',
  one: 'リピート：1曲',
};

/** The songs in the order they play. The same song may be in it twice. */
export type Order<T> = {
  list: readonly T[];
  /** The current song's place in `list`. */
  index: number;
  /** While shuffled: the list in its own order, which shuffle off goes back to. It has the same songs. */
  unshuffled: readonly T[] | null;
};

const inRange = (list: readonly unknown[], index: number) =>
  Number.isInteger(index) && index >= 0 && index < list.length;

const without = <T>(list: readonly T[], index: number) =>
  list.filter((_, at) => at !== index);

const addedAfter = <T>(
  list: readonly T[],
  index: number,
  songs: readonly T[],
) => [...list.slice(0, index + 1), ...songs, ...list.slice(index + 1)];

/** The list from the song at `index`. Shuffled, that song comes first. `random` orders a shuffle; tests pass a fixed one. */
export const startOrder = <T>(
  list: readonly T[],
  index: number,
  shuffled: boolean,
  random?: () => number,
): Order<T> =>
  shuffled && inRange(list, index)
    ? { list: shuffle(list, index, random), index: 0, unshuffled: list }
    : { list, index, unshuffled: null };

/** The song after `index` when it plays to its end. The only place that decides it. */
export function nextIndex(
  list: readonly unknown[],
  index: number,
  repeat: Repeat,
): number | null {
  if (repeat === 'one') return index;
  if (index + 1 < list.length) return index + 1;
  return repeat === 'all' && list.length > 0 ? 0 : null;
}

/** The song after `index` when the listener skips it: repeat one keeps a song going at its end, next still moves on. */
export const skipIndex = (
  list: readonly unknown[],
  index: number,
  repeat: Repeat,
) => nextIndex(list, index, repeat === 'one' ? 'all' : repeat);

/** The song at `from` ends up at `to`. The current song stays current, wherever it is then. The same object if nothing moves. */
export function moveSong<T>(
  order: Order<T>,
  from: number,
  to: number,
): Order<T> {
  const { list, index, unshuffled } = order;
  if (from === to || !inRange(list, from) || !inRange(list, to)) return order;
  const places = list.map((_, at) => at);
  places.splice(to, 0, ...places.splice(from, 1));
  return {
    list: places.map((at) => list[at]!),
    index: places.indexOf(index),
    unshuffled,
  };
}

/** The current song stays: next or another play moves off it. The same object if nothing goes. */
export function removeSong<T>(order: Order<T>, at: number): Order<T> {
  const { list, index, unshuffled } = order;
  if (!inRange(list, at) || at === index) return order;
  return {
    list: without(list, at),
    index: at < index ? index - 1 : index,
    unshuffled:
      unshuffled && without(unshuffled, unshuffled.indexOf(list[at]!)),
  };
}

/** Puts the songs right after the current one, and they stay there when shuffle goes off. */
export const playNext = <T>(
  { list, index, unshuffled }: Order<T>,
  songs: readonly T[],
): Order<T> => ({
  list: addedAfter(list, index, songs),
  index,
  unshuffled:
    unshuffled &&
    addedAfter(unshuffled, unshuffled.indexOf(list[index]!), songs),
});

/** On: the current song, then the others in random order. Off: back to the list's own order, at the same song. */
export function setShuffled<T>(
  order: Order<T>,
  on: boolean,
  random?: () => number,
): Order<T> {
  const { list, index, unshuffled } = order;
  if (on === (unshuffled !== null)) return order;
  return unshuffled
    ? {
        list: unshuffled,
        index: unshuffled.indexOf(list[index]!),
        unshuffled: null,
      }
    : startOrder(list, index, true, random);
}

/** Only the current song is left, also in the list's own order. The same object if nothing would go. */
export function clearQueue<T>(order: Order<T>): Order<T> {
  const { list, index, unshuffled } = order;
  if (list.length <= 1) return order;
  const current = list[index]!;
  return {
    list: [current],
    index: 0,
    unshuffled: unshuffled && [current],
  };
}
