import {
  clearQueue,
  moveSong,
  nextIndex,
  playNext,
  removeSong,
  setShuffled,
  skipIndex,
  startOrder,
  type Order,
  type Repeat,
} from '@tonic/core/queue';

import { isSynced, type Song } from '@/library/phone-music';
import { songKey, type SongId } from '@/library/song-id';
import { countPlays } from '@/player/plays';

import type { StoredPlay } from '@/library/songs';
import type { CoverId } from '@tonic/core/sync';

/** What the lock screen and the notification say about a song. */
export type SongInfo = {
  title: string;
  artist?: string;
  albumTitle?: string;
  coverId?: CoverId;
  coverKey?: string;
};

/** What a native playlist is doing at the moment it is asked. */
export type NativeStatus = {
  /** The current song's place in the native playlist. */
  index: number;
  positionMs: number;
  /** Says what was asked for only when `loaded`: it is also false while a song opens, and after an error. */
  playing: boolean;
  loaded: boolean;
};

/**
 * Something changed in a native playlist; also sent about once a second while it plays. It arrives some time after it
 * happened, and the songs may have been edited since, so it does not say where the playlist is: ask for the status.
 */
export type NativeEvent = {
  /** The last song of the native playlist has ended. */
  finished: boolean;
  /** A song cannot be played. The native playlist does nothing from here on. */
  error: string | null;
};

/**
 * One expo-audio playlist. It starts paused, at its first song. Only these calls change which songs it has, and they
 * are done when they return, so its songs are always known here.
 */
export type NativePlaylist = {
  status(): NativeStatus;
  play(): void;
  pause(): void;
  next(): void;
  previous(): void;
  seek(ms: number): void;
  insert(track: Song, index: number): void;
  remove(index: number): void;
  /** The current song starts over at its end; next and previous, here and on the lock screen, still move on. */
  repeatOne(on: boolean): void;
  /** Takes over the lock screen, the notification and the headset buttons, some time after the call. */
  takeControls(song: SongInfo): void;
  describe(song: SongInfo): void;
  /** Frees it. If it has the controls, they go away with it. */
  close(): void;
};

/** What the player needs from expo-audio, passed in so it runs under vitest. */
export type PlayerPorts = {
  /** Called before every play; the sound settings are made once. */
  prepare(): Promise<void>;
  sdMissing?(track: Song): boolean;
  showMissingSd?(): void;
  open(
    tracks: readonly Song[],
    onEvent: (event: NativeEvent) => void,
  ): NativePlaylist;
};

/** Chosen by the listener; kept while the queue comes and goes. */
type Mode = { repeat: Repeat; shuffle: boolean };
type Active = Mode & {
  status: 'active';
  order: Order<Song>;
  playing: boolean;
  /** The title of a song that was skipped because it cannot be played, until another song or play comes. */
  failed: string | null;
  /** The queue before it was cleared, which undo brings back, until the queue changes again. */
  cleared: Order<Song> | null;
};
export type PlayerState = (Mode & { status: 'idle' }) | Active;

export const currentSong = ({ order }: Active) => order.list[order.index]!;

/** How far into the song, from 0 to 1. A song without a known length shows none. */
export const progressOf = (positionMs: number, durationMs: number) =>
  durationMs > 0 ? Math.min(Math.max(positionMs / durationMs, 0), 1) : 0;
const goTo = (active: Active, index: number): Active => ({
  ...active,
  order: { ...active.order, index },
});

/**
 * How many songs the native playlist has on either side of the current one. It never gets the whole queue: expo-audio
 * adds songs one by one, and each one makes Media3 copy the whole list to the media session, on the main thread.
 */
const reach = 20;

/** An error this close to a song's end is about the next one: ExoPlayer opens it early, while this one still sounds. */
const readAheadMs = 5000;

/** A song that got this far was heard. */
const heardMs = 1000;

/** Nothing tells when a playlist has the controls; until then the one before must not be closed, or they vanish. */
const takeOverMs = 2000;

/** A song in the native playlist: the version of it that the playlist got, and its place in the queue. */
type Given = { track: Song; place: number };

type Opened = {
  list: NativePlaylist;
  /** What the native playlist has, song by song. */
  songs: Given[];
  /** The one of `songs` it was at when last asked. */
  current: Given;
  /** How many songs broke in a row, up to now, without one being heard. */
  broken: number;
  /** When it was told to take the controls. */
  controlsAt: number | null;
};

const sameFile = (a: Song, b: Song) =>
  !isSynced(a) || !isSynced(b)
    ? songKey(a) === songKey(b)
    : a.id === b.id &&
      a.pcId === b.pcId &&
      a.hash === b.hash &&
      a.format === b.format &&
      a.location === b.location;

/** The places of the songs to come. Under repeat one too, because next still moves on. */
function placesAfter({ order: { list, index }, repeat }: Active): number[] {
  const places: number[] = [];
  let at = skipIndex(list, index, repeat);
  while (at !== null && places.length < reach) {
    places.push(at);
    at = skipIndex(list, at, repeat);
  }
  return places;
}

/** The places of the songs before, which never wrap: previous at the first song goes to its start. */
function placesBefore({ order: { index } }: Active): number[] {
  const first = Math.max(0, index - reach);
  return Array.from({ length: index - first }, (_, nth) => first + nth);
}

const infoOf = (song: Song): SongInfo => ({
  title: song.title,
  artist: song.artist ?? song.albumArtist ?? undefined,
  albumTitle: song.album ?? undefined,
  ...(song.cover && { coverId: song.cover.id }),
  ...(!isSynced(song) && { coverKey: song.coverKey }),
});

function signal() {
  const listeners = new Set<() => void>();
  return {
    send() {
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/**
 * Plays a list of songs, and has each play and skip recorded. It lives outside React, because the music goes on with
 * no screen there.
 */
export function createPlayer(
  ports: PlayerPorts,
  record: (track: Song, kind: StoredPlay['kind']) => void,
) {
  let state: PlayerState = { status: 'idle', repeat: 'off', shuffle: false };
  let positionMs = 0;
  const stateChanged = signal();
  const moved = signal();

  const plays = countPlays(record, () => performance.now());
  let stopCount = 0;
  let opened: Opened | null = null;
  /** Replaced playlists that may still have the controls. */
  let replaced: NativePlaylist[] = [];
  const closeReplaced = () => {
    for (const list of replaced) list.close();
    replaced = [];
  };

  const setState = (next: PlayerState) => {
    state = next;
    stateChanged.send();
  };
  const setPosition = (ms: number) => {
    positionMs = ms;
    moved.send();
  };

  function open(next: Active, startMs = 0, broken = 0) {
    const started = performance.now();
    const { order, repeat, playing } = next;
    const songs = [order.index, ...placesAfter(next)].map((place) => ({
      track: order.list[place]!,
      place,
    }));
    const list = ports.open(
      songs.map(({ track }) => track),
      (event) => {
        if (opened?.list === list) hear(opened, event);
      },
    );
    const before = opened;
    opened = { list, songs, current: songs[0]!, broken, controlsAt: null };
    if (repeat === 'one') list.repeatOne(true);
    if (startMs > 0) list.seek(startMs);
    // before the old one stops, so that the app never lets go of the sound in between
    if (playing) list.play();
    plays.open(startMs, playing);
    if (before) {
      before.list.pause();
      if (before.controlsAt === null) before.list.close();
      else replaced.push(before.list);
    }
    setPosition(startMs);
    setState(next);
    fill(opened, next);
    // shows in logcat (ReactNativeJS), release builds included
    console.log(
      `[player] ${order.list.length} songs loaded ${Math.round(performance.now() - started)} ms`,
    );
  }

  /** Brings the native playlist to the songs around the current one, which plays on. Songs already in place stay. */
  function fill({ list: native, songs, current }: Opened, active: Active) {
    const { list, index } = active.order;
    /** Makes the songs from `start` up to `end` the ones at `places`. */
    const align = (start: number, end: number, places: number[]) => {
      const drop = (at: number) => {
        native.remove(at);
        songs.splice(at, 1);
        end--;
      };
      for (const [nth, place] of places.entries()) {
        const at = start + nth;
        const track = list[place]!;
        const stillToCome = ({ track: had }: Given) =>
          places.slice(nth).some((later) => sameFile(had, list[later]!));
        while (at < end && !stillToCome(songs[at]!)) drop(at);
        if (at < end && sameFile(songs[at]!.track, track))
          songs[at]!.place = place;
        else {
          native.insert(track, at);
          songs.splice(at, 0, { track, place });
          end++;
        }
      }
      while (end > start + places.length) drop(end - 1);
    };
    const at = songs.indexOf(current);
    current.place = index;
    align(at + 1, songs.length, placesAfter(active));
    align(0, at, placesBefore(active));
  }

  /** Where the native playlist is now. */
  function look(from: Opened) {
    const status = from.list.status();
    const song = from.songs[status.index]!;
    const changed = song !== from.current;
    from.current = song;
    // moving on by itself also means that the song before played
    if (changed || status.positionMs >= heardMs) from.broken = 0;
    const playing = status.loaded
      ? status.playing
      : state.status === 'active' && state.playing;
    plays.see({
      ...status,
      playing,
      track: song.track,
      changed,
      repeatsOne: state.repeat === 'one',
    });
    return { ...status, playing, song, changed };
  }

  function hear(from: Opened, event: NativeEvent) {
    if (state.status === 'idle') return;
    if (event.error === null && !event.finished) return follow(from);
    const { song, positionMs: atMs } = look(from);
    const at = goTo(state, song.place);
    if (event.error === null) return goOn({ ...at, playing: true });
    if (isSynced(song.track))
      console.warn(`[player] song ${song.track.id}: ${event.error}`);
    else console.warn('[player] phone song unavailable');
    recover(from, at, atMs);
  }

  /** Brings the state to where the native playlist is now. */
  function follow(from: Opened) {
    if (state.status === 'idle') return;
    const { song, changed, loaded, playing, positionMs: atMs } = look(from);
    setPosition(atMs);
    const now: Active = {
      ...goTo(state, song.place),
      playing,
      failed: changed ? null : state.failed,
    };
    if (changed || playing !== state.playing) setState(now);

    const info = infoOf(currentSong(now));
    if (from.controlsAt === null) {
      // only once its song can be heard: a row of broken songs must not pass the controls along
      if (loaded) {
        from.controlsAt = Date.now();
        from.list.takeControls(info);
      }
    } else {
      if (changed) from.list.describe(info);
      // not a timer: those stand still while the app is in the background
      if (Date.now() - from.controlsAt >= takeOverMs) closeReplaced();
    }
    if (changed) fill(from, now);
  }

  /** To the song after this one; after the last one, back to the first, paused. */
  function goOn(ended: Active) {
    plays.end();
    const { list, index } = ended.order;
    const next = nextIndex(list, index, ended.repeat);
    open({
      ...goTo(ended, next ?? 0),
      playing: next !== null && ended.playing,
      failed: null,
    });
  }

  /** expo-audio cannot start a playlist again after an error, so a new one takes over, at the next song that plays. */
  function recover(from: Opened, at: Active, atMs: number) {
    const track = currentSong(at);
    // a sync has replaced the file since the playlist got it
    if (!sameFile(from.current.track, track)) return open(at, atMs);
    if (from.broken === 0 && ports.sdMissing?.(track)) ports.showMissingSd?.();
    if (atMs >= heardMs && atMs > track.durationMs - readAheadMs)
      return goOn(at);
    plays.drop();
    const failed = track.title;
    const { list, index } = at.order;
    const next = skipIndex(list, index, at.repeat);
    const broken = from.broken + 1;
    // with repeat on there is always a next song, so it stops once every one broke
    if (next !== null && broken < list.length)
      return open({ ...goTo(at, next), failed }, 0, broken);
    opened = null;
    from.list.close();
    closeReplaced();
    setState({ ...at, playing: false, failed });
  }

  /** Changes the order or the modes while the current song plays on. */
  function edit(
    change: (order: Order<Song>) => Order<Song>,
    mode: Partial<Mode> = {},
  ) {
    // the song may have changed and the event not have arrived yet
    if (opened) follow(opened);
    if (state.status === 'idle') return setState({ ...state, ...mode });
    const order = change(state.order);
    const cleared = order === state.order ? state.cleared : null;
    const next = { ...state, ...mode, order, cleared };
    setState(next);
    if (opened) fill(opened, next);
  }

  /** The listener goes to another song with a new native playlist. */
  function leave() {
    if (opened) look(opened);
    plays.leave();
  }

  /** `shuffle` turns shuffle on or off with it; left out, it stays as it is. */
  async function play(
    queue: readonly Song[],
    index: number,
    shuffle = state.shuffle,
  ) {
    const track = queue[index];
    if (track && ports.sdMissing?.(track)) return ports.showMissingSd?.();
    const before = stopCount;
    await ports.prepare();
    if (before !== stopCount) return;
    if (track && ports.sdMissing?.(track)) return ports.showMissingSd?.();
    leave();
    const { repeat } = state;
    open({
      status: 'active',
      repeat,
      shuffle,
      order: startOrder(queue, index, shuffle),
      playing: true,
      failed: null,
      cleared: null,
    });
  }

  function seek(ms: number) {
    if (!opened) return;
    // what played since the last position counts, and the song may have changed
    follow(opened);
    plays.seek(ms);
    setPosition(ms);
    opened.list.seek(ms);
  }

  /** `endPass` says what becomes of the song that plays. */
  function close(endPass: () => void) {
    stopCount++;
    if (opened) {
      look(opened);
      opened.list.close();
    }
    opened = null;
    endPass();
    closeReplaced();
    const { repeat, shuffle } = state;
    setPosition(0);
    setState({ status: 'idle', repeat, shuffle });
  }

  /**
   * Takes songs that are being deleted out of the queue, and ends undo, which would bring them back. If the current
   * one is among them, the next one left takes over; after the last one, the first, as at the end of the queue.
   */
  function retain(stays: (track: Song) => boolean) {
    if (opened) follow(opened);
    if (state.status === 'idle') return;
    const { list, index, unshuffled } = state.order;
    const left = list.filter(stays);
    if (left.length === 0) return close(plays.leave);
    const place = list.slice(0, index).filter(stays).length;
    const atEnd = place === left.length;
    const next: Active = {
      ...state,
      order: {
        list: left,
        index: atEnd ? 0 : place,
        unshuffled: unshuffled && unshuffled.filter(stays),
      },
      cleared: null,
    };
    if (stays(currentSong(state))) {
      setState(next);
      if (opened) fill(opened, next);
      return;
    }
    plays.leave();
    const playing = next.playing && !(atEnd && next.repeat === 'off');
    open({ ...next, playing, failed: null });
  }

  return {
    state: () => state,
    positionMs: () => positionMs,
    onState: stateChanged.subscribe,
    onPosition: moved.subscribe,

    play,

    /** Puts a song right after the current one. With no queue there is no such place, so it plays, and this is false. */
    playNext(track: Song): boolean {
      const queued = state.status === 'active';
      if (queued) edit((order) => playNext(order, [track]));
      else void play([track], 0);
      return queued;
    },

    /** Plays the song at this place of the queue, which stays as it is. */
    jump(place: number) {
      if (state.status === 'idle') return;
      const target = state.order.list[place];
      if (target && ports.sdMissing?.(target)) return ports.showMissingSd?.();
      leave();
      open({ ...goTo(state, place), playing: true, failed: null });
    },

    toggle() {
      if (state.status === 'idle') return;
      if (!state.playing && ports.sdMissing?.(currentSong(state)))
        return ports.showMissingSd?.();
      if (opened)
        return state.playing ? opened.list.pause() : opened.list.play();
      // it stopped at a song that cannot be played
      const { order, repeat } = state;
      const next = skipIndex(order.list, order.index, repeat) ?? 0;
      open({ ...goTo(state, next), playing: true, failed: null });
    },

    next() {
      opened?.list.next();
    },

    previous() {
      if (state.status === 'active' && state.order.index > 0)
        opened?.list.previous();
      else seek(0);
    },

    seek,

    /** Moves a song within what is still to come. By the time a finger lets go of it, more of the queue may be over. */
    move(from: number, to: number) {
      edit((order) =>
        from > order.index
          ? moveSong(order, from, Math.max(to, order.index + 1))
          : order,
      );
    },

    remove(place: number) {
      edit((order) => removeSong(order, place));
    },

    /** Leaves only the current song, and keeps the queue as it was for undo. */
    clear() {
      if (opened) follow(opened);
      if (state.status === 'idle') return;
      const before = state.order;
      edit(clearQueue);
      if (state.status === 'active' && state.order !== before)
        setState({ ...state, cleared: before });
    },

    /** Brings back the queue from before clear, in its order and its own order under shuffle, at the same song. */
    undo() {
      if (state.status === 'idle' || state.cleared === null) return;
      const { cleared } = state;
      edit(() => cleared);
    },

    setShuffle(on: boolean) {
      edit((order) => setShuffled(order, on), { shuffle: on });
    },

    setRepeat(repeat: Repeat) {
      edit((order) => order, { repeat });
      opened?.list.repeatOne(repeat === 'one');
    },

    suspend(uri: string) {
      if (
        state.status !== 'active' ||
        !state.order.list.some((song) => !isSynced(song) && song.uri === uri)
      )
        return;
      if (opened) {
        follow(opened);
        opened.list.close();
        opened = null;
      }
      closeReplaced();
      setState({ ...state, playing: false });
      return () => {
        if (state.status === 'active' && !opened) open(state, positionMs);
      };
    },
    stop: () => close(plays.drop),

    removeDeleted(ids: readonly SongId[]) {
      const gone = new Set(ids.map(songKey));
      retain((track) => !gone.has(songKey(track)));
    },
    /** After a sync: the queue's songs as they are now. What is playing plays on, and its new file comes if the old one breaks off. */
    refresh(tracks: readonly Song[]) {
      const current = new Map(tracks.map((track) => [songKey(track), track]));
      const missing = (track: Song) =>
        !isSynced(track) && !current.has(songKey(track));
      if (
        state.status === 'active' &&
        (state.order.list.some(missing) || state.cleared?.list.some(missing))
      )
        retain((track) => !missing(track));
      const renew = (list: readonly Song[]) =>
        list.map((track) => current.get(songKey(track)) ?? track);
      edit(({ list, index, unshuffled }) => ({
        list: renew(list),
        index,
        unshuffled: unshuffled && renew(unshuffled),
      }));
      if (state.status === 'active') plays.refresh(currentSong(state));
      if (state.status === 'active' && opened && opened.controlsAt !== null)
        opened.list.describe(infoOf(currentSong(state)));
    },
  };
}
