import type { SyncTrack } from '@tonic/core/sync';

/** What the lock screen and the notification say about a song. */
export type SongInfo = { title: string; artist?: string; albumTitle?: string };

/** What a native playlist reports: at every change, and about once a second while it plays. */
export type NativeStatus = {
  /** The current song's place in the native playlist, which had `count` songs at that moment. */
  index: number;
  count: number;
  positionMs: number;
  /** Says what was asked for only when `loaded`: it is also false while a song opens, and just before an `error`. */
  playing: boolean;
  loaded: boolean;
  /** The last song of the native playlist has just ended. */
  finished: boolean;
  /** A song cannot be played. The native playlist does nothing from here on. */
  error: string | null;
};

/** One expo-audio playlist. It starts paused, at its first song. */
export type NativePlaylist = {
  play(): void;
  pause(): void;
  next(): void;
  previous(): void;
  seek(ms: number): void;
  add(track: SyncTrack, end: 'front' | 'back'): void;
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
  open(
    tracks: readonly SyncTrack[],
    onStatus: (status: NativeStatus) => void,
  ): NativePlaylist;
};

type Active = {
  status: 'active';
  queue: readonly SyncTrack[];
  index: number;
  playing: boolean;
  /** The title of a song that was skipped because it cannot be played, until another song or play comes. */
  failed: string | null;
};
export type PlayerState = { status: 'idle' } | Active;

/**
 * How many songs the native playlist has on either side of the current one. It never gets the whole queue: expo-audio
 * adds songs one by one, and each one makes Media3 copy the whole list to the media session, on the main thread.
 */
const reach = 20;

/** An error this close to a song's end is about the next one: ExoPlayer opens it early, while this one still sounds. */
const readAheadMs = 5000;

/** Nothing tells when a playlist has the controls; until then the one before must not be closed, or they vanish. */
const takeOverMs = 2000;

type Opened = {
  list: NativePlaylist;
  /** The place in the queue of its first song. */
  first: number;
  /** `first` as it was when the playlist had this many songs, because a status can be older than the last `add`. */
  firstAt: Map<number, number>;
  /** The version of each song it got, by place in the queue. */
  given: Map<number, SyncTrack>;
  /** When it was told to take the controls. */
  controlsAt: number | null;
};

const infoOf = ({
  title,
  artist,
  albumArtist,
  album,
}: SyncTrack): SongInfo => ({
  title,
  artist: artist ?? albumArtist ?? undefined,
  albumTitle: album ?? undefined,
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

/** Plays a list of songs. It lives outside React, because the music goes on with no screen there. */
export function createPlayer(ports: PlayerPorts) {
  let state: PlayerState = { status: 'idle' };
  let positionMs = 0;
  const stateChanged = signal();
  const moved = signal();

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

  function open(next: Active, startMs = 0) {
    const started = performance.now();
    const { queue, index, playing } = next;
    const tracks = queue.slice(index, index + reach + 1);
    const list = ports.open(tracks, (status) => {
      if (opened?.list === list) hear(opened, status);
    });
    const before = opened;
    opened = {
      list,
      first: index,
      firstAt: new Map([[tracks.length, index]]),
      given: new Map(tracks.map((track, at) => [index + at, track])),
      controlsAt: null,
    };
    if (startMs > 0) list.seek(startMs);
    // before the old one stops, so that the app never lets go of the sound in between
    if (playing) list.play();
    if (before) {
      before.list.pause();
      if (before.controlsAt === null) before.list.close();
      else replaced.push(before.list);
    }
    setPosition(startMs);
    setState(next);
    widen(opened, next);
    // shows in logcat (ReactNativeJS), release builds included
    console.log(
      `[player] ${queue.length} songs loaded ${Math.round(performance.now() - started)} ms`,
    );
  }

  function widen(to: Opened, { queue, index }: Active) {
    const add = (at: number, end: 'front' | 'back') => {
      const track = queue[at]!;
      to.list.add(track, end);
      to.given.set(at, track);
      to.first = Math.min(to.first, at);
      to.firstAt.set(to.given.size, to.first);
    };
    const after = () => to.first + to.given.size;
    while (after() < queue.length && after() <= index + reach)
      add(after(), 'back');
    while (to.first > 0 && to.first > index - reach) add(to.first - 1, 'front');
  }

  function hear(from: Opened, status: NativeStatus) {
    if (state.status === 'idle') return;
    const index = from.firstAt.get(status.count)! + status.index;
    if (status.error !== null) {
      console.warn(`[player] song ${state.queue[index]?.id}: ${status.error}`);
      return recover(from, { ...state, index }, status.positionMs);
    }
    if (status.finished) return goOn({ ...state, index, playing: true });

    setPosition(status.positionMs);
    const playing = status.loaded ? status.playing : state.playing;
    const changed = index !== state.index;
    const now: Active = {
      ...state,
      index,
      playing,
      failed: changed ? null : state.failed,
    };
    if (changed || playing !== state.playing) setState(now);

    const song = infoOf(now.queue[index]!);
    if (from.controlsAt === null) {
      // only once its song can be heard: a row of broken songs must not pass the controls along
      if (status.loaded) {
        from.controlsAt = Date.now();
        from.list.takeControls(song);
      }
    } else {
      if (changed) from.list.describe(song);
      // not a timer: those stand still while the app is in the background
      if (Date.now() - from.controlsAt >= takeOverMs) closeReplaced();
    }
    if (changed) widen(from, now);
  }

  /** To the song after this one; after the last one, back to the first, paused. */
  function goOn(ended: Active) {
    const next = { ...ended, failed: null };
    if (ended.index + 1 < ended.queue.length)
      open({ ...next, index: ended.index + 1 });
    else open({ ...next, index: 0, playing: false });
  }

  /** expo-audio cannot start a playlist again after an error, so a new one takes over. It only goes forward, so it ends. */
  function recover(from: Opened, at: Active, atMs: number) {
    const track = at.queue[at.index]!;
    // a sync has replaced the file since the playlist got it
    if (from.given.get(at.index)!.hash !== track.hash) return open(at, atMs);
    if (atMs > 0 && atMs > track.durationMs - readAheadMs) return goOn(at);
    const failed = track.title;
    if (at.index + 1 < at.queue.length)
      return open({ ...at, index: at.index + 1, failed });
    opened = null;
    from.list.close();
    closeReplaced();
    setState({ ...at, playing: false, failed });
  }

  function seek(ms: number) {
    if (!opened) return;
    setPosition(ms);
    opened.list.seek(ms);
  }

  return {
    state: () => state,
    positionMs: () => positionMs,
    onState: stateChanged.subscribe,
    onPosition: moved.subscribe,

    async play(queue: readonly SyncTrack[], index: number) {
      await ports.prepare();
      open({ status: 'active', queue, index, playing: true, failed: null });
    },

    toggle() {
      if (state.status === 'idle') return;
      // it stopped at a song that cannot be played, with none after it
      if (!opened) open({ ...state, index: 0, playing: true, failed: null });
      else if (state.playing) opened.list.pause();
      else opened.list.play();
    },

    next() {
      opened?.list.next();
    },

    previous() {
      if (state.status === 'active' && state.index > 0) opened?.list.previous();
      else seek(0);
    },

    seek,

    /** After a sync: the queue's songs as they are now. What is playing plays on; `recover` gets to a replaced file. */
    refresh(tracks: readonly SyncTrack[]) {
      if (state.status === 'idle') return;
      const current = new Map(tracks.map((track) => [track.id, track]));
      const queue = state.queue.map((track) => current.get(track.id) ?? track);
      setState({ ...state, queue });
      if (opened && opened.controlsAt !== null)
        opened.list.describe(infoOf(queue[state.index]!));
    },
  };
}
