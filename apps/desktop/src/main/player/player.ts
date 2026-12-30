import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import {
  listen,
  startListen,
  type Listen,
  type ListenEvent,
  type PlayEvent,
  type Repeat,
  type TrackId,
} from '@tonic/core';

import { audioOutputFor } from './audio-output.ts';
import {
  currentTrack,
  idle,
  reduce,
  songTurn,
  type EntryId,
  type QueueEvent,
  type QueueState,
} from './queue.ts';

import type {
  AudioOutputView,
  PlayerView,
  QueueView,
} from '../../preload/bridge.ts';

const mpvArgs = [
  '--idle=yes',
  '--no-config',
  '--load-scripts=no',
  '--prefetch-playlist=yes',
  '--gapless-audio=yes',
  // the last song stays loaded, paused at its end, so the sound device stays open for the next play
  '--keep-open=yes',
];

/**
 * How long a paused or finished song keeps the sound device open. Opening it again costs about 300 ms in
 * WASAPI's IAudioClient::Initialize, so a play within this time starts at once; after it, mpv lets go of
 * the device so the PC can sleep.
 */
const closeDelayMs = () =>
  Number(process.env.TONIC_CLOSE_DELAY_MS) || 5 * 60_000;

const viewIntervalMs = 250;

const unopenablePath = '';

type MpvMessage = {
  event?: string;
  request_id?: number;
  error?: string;
  data?: unknown;
  name?: string;
  playlist_entry_id?: number;
  reason?: string;
  file_error?: string;
};

type Mpv = {
  proc: ChildProcess;
  socket: Socket;
  command(...args: unknown[]): Promise<unknown>;
};

let pipes = 0;

/** mpv opens its pipe a moment after it starts, longer on the first run while antivirus scans the exe. */
async function connectPipe(pipe: string, proc: ChildProcess) {
  for (
    const started = performance.now();
    performance.now() - started < 30_000;
  ) {
    if (proc.exitCode !== null) break;
    try {
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- retrying one connection
      return await new Promise<Socket>((resolve, reject) => {
        const socket = connect(pipe, () => resolve(socket)).once(
          'error',
          reject,
        );
      });
    } catch {
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- the retry interval
      await sleep(10);
    }
  }
  throw new Error('mpv did not open its IPC pipe');
}

/**
 * Starts mpv and speaks its JSON IPC: one JSON object per line each way. node-mpv is not used: it hides
 * start-file and end-file with their playlist_entry_id, and parses each pipe read as whole lines, so a
 * message split across two reads throws in the main process.
 */
async function startMpv(
  binary: string,
  args: string[],
  onMessage: (message: MpvMessage) => void,
  onGone: () => void,
) {
  const pipe = `\\\\.\\pipe\\tonic-mpv-${process.pid}-${++pipes}`;
  const proc = spawn(
    binary,
    [
      ...mpvArgs,
      ...args,
      `--script=${join(dirname(binary), 'watch-parent.lua')}`,
      `--script-opts=tonic_parent-pid=${process.pid}`,
      `--input-ipc-server=${pipe}`,
    ],
    { stdio: 'ignore' },
  );
  proc.once('exit', onGone);
  const socket = await connectPipe(pipe, proc).catch((error: unknown) => {
    proc.kill();
    throw error;
  });

  const pending = new Map<
    number,
    { resolve(data: unknown): void; reject(error: Error): void }
  >();
  let requests = 0;
  let buffered = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    const lines = (buffered + chunk).split('\n');
    buffered = lines.pop() ?? '';
    for (const line of lines) {
      if (!line) continue;
      const message = JSON.parse(line) as MpvMessage;
      const request = message.request_id
        ? pending.get(message.request_id)
        : undefined;
      if (!request) {
        onMessage(message);
        continue;
      }
      pending.delete(message.request_id!);
      if (message.error === 'success') request.resolve(message.data);
      else request.reject(new Error(`mpv: ${message.error}`));
    }
  });
  socket.once('close', () => {
    for (const request of pending.values())
      request.reject(new Error('mpv closed its pipe'));
    pending.clear();
    onGone();
  });
  socket.on('error', () => {}); // 'close' follows and does the cleanup

  const mpv: Mpv = {
    proc,
    socket,
    command: (...command) =>
      new Promise((resolve, reject) => {
        pending.set(++requests, { resolve, reject });
        socket.write(`${JSON.stringify({ command, request_id: requests })}\n`);
      }),
  };
  await Promise.all(
    ['pause', 'duration', 'time-pos', 'eof-reached'].map((name, i) =>
      mpv.command('observe_property', i + 1, name),
    ),
  );
  return mpv;
}

type Options = {
  binary: string;
  volume: number;
  audioDevice?: string;
  onAudioOutput?(view: AudioOutputView): void;
  pathOf(id: TrackId): string | undefined;
  /** From the tags, so the PC and the phone count a play at the same point. */
  durationOf(id: TrackId): number;
  onView(view: PlayerView): void;
  onQueue(view: QueueView): void;
  onPlayEvent(event: PlayEvent): void;
  args: string[];
};

const noTracks: readonly TrackId[] = [];

export function createPlayer({
  binary,
  volume,
  audioDevice = 'auto',
  onAudioOutput,
  pathOf,
  durationOf,
  onView,
  onQueue,
  onPlayEvent,
  args,
}: Options) {
  let state: QueueState = idle;
  /** The song being listened to, for the play and skip rule. */
  let heard: Listen | null = null;
  const hear = (event: ListenEvent) => {
    if (!heard) return;
    const [next, kind] = listen(heard, event);
    heard = next;
    if (kind)
      onPlayEvent({
        id: randomUUID(),
        trackId: next.trackId,
        kind,
        at: Date.now(),
        source: 'pc',
      });
  };

  let queue: QueueView | undefined;
  const pushQueue = () => {
    const next: QueueView =
      state.kind === 'idle'
        ? {
            list: noTracks,
            index: -1,
            repeat: state.repeat,
            shuffle: state.shuffle,
          }
        : {
            list: state.list,
            index: state.current.index,
            repeat: state.repeat,
            shuffle: state.shuffle,
          };
    if (
      queue &&
      (Object.keys(next) as (keyof QueueView)[]).every(
        (key) => next[key] === queue![key],
      )
    )
      return;
    queue = next;
    onQueue(queue);
  };
  let mpv: Mpv | null = null;
  let starting: Promise<Mpv | null> | null = null;
  let quitting = false;
  const forcedOutput = args.some((arg) => arg.startsWith('--ao='));
  let audioOutput = audioOutputFor(audioDevice, []);

  async function updateAudioOutput(m: Mpv) {
    const devices = await m.command('get_property', 'audio-device-list');
    const output = audioOutputFor(audioDevice, devices);
    if (output.active !== audioOutput.active)
      await m.command('set_property', 'audio-device', output.active);
    audioOutput = output;
    onAudioOutput?.(output);
  }

  const view: Omit<PlayerView, 'trackId'> = {
    volume,
    paused: false,
    positionMs: 0,
    durationMs: 0,
    error: null,
  };

  let lastPush = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const push = () => {
    clearTimeout(timer);
    timer = undefined;
    lastPush = performance.now();
    onView({
      ...view,
      ...(state.kind === 'closed'
        ? { paused: true, positionMs: state.atMs }
        : {}),
      trackId: currentTrack(state),
    });
  };
  const pushSoon = () => {
    timer ??= setTimeout(
      push,
      Math.max(0, viewIntervalMs - (performance.now() - lastPush)),
    );
  };

  let playAt: number | undefined;
  let warming: Mpv | null = null;

  function onMessage(from: Mpv, message: MpvMessage) {
    if (from !== mpv) return;
    // The silent clip is outside the queue. Replacing it ends it before the first song starts.
    if (from === warming && message.name !== 'audio-device-list') {
      if (message.event === 'end-file') warming = null;
      return;
    }
    const entryId = message.playlist_entry_id as EntryId;
    switch (message.event) {
      case 'start-file':
        return void dispatch({ type: 'start-file', entryId });
      case 'end-file':
        if (message.reason === 'error') {
          view.error = `再生できませんでした（${message.file_error ?? 'unknown error'}）`;
          push();
        }
        return void dispatch({
          type: 'end-file',
          entryId,
          reason: message.reason ?? '',
        });
      case 'idle':
        return void dispatch({ type: 'idle' });
      case 'seek':
        return hear({ type: 'seek' });
      case 'playback-restart':
        if (playAt !== undefined) {
          console.log(
            `[player] playback started ${Math.round(performance.now() - playAt)} ms after play, at ${(performance.timeOrigin + performance.now()).toFixed(1)}`,
          );
          playAt = undefined;
        }
        if (view.error) {
          view.error = null;
          push();
        }
        return;
      case 'property-change':
        if (message.name === 'audio-device-list') {
          void enqueue(updateAudioOutput);
          return;
        }
        // unavailable while nothing is loaded: the bar keeps the last song's times
        if (message.data === undefined || message.data === null) return;
        if (message.name === 'eof-reached')
          return void (message.data === true && dispatch({ type: 'eof' }));
        if (message.name === 'time-pos') {
          hear({ type: 'position', ms: Number(message.data) * 1000 });
          view.positionMs = Math.round(Number(message.data) * 1000);
          return pushSoon();
        }
        if (message.name === 'pause') {
          view.paused = message.data === true;
          armClose();
        }
        if (message.name === 'duration')
          view.durationMs = Math.round(Number(message.data) * 1000);
        return push();
    }
  }

  function gone(which: Mpv) {
    if (mpv !== which) return;
    clearTimeout(closeTimer);
    warming = null;
    mpv = null;
    audioOutput = audioOutputFor(audioDevice, []);
    which.proc.kill();
    which.socket.destroy();
    if (quitting) return;
    view.error = 'mpv が止まりました';
    push();
  }

  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  /** Paused, or stopped at the end (which mpv shows as paused): let mpv close the sound device after the delay. */
  function armClose() {
    if (warming && state.kind === 'idle') return;
    clearTimeout(closeTimer);
    if (view.paused && (state.kind === 'playing' || state.kind === 'ended'))
      closeTimer = setTimeout(
        () => void dispatch({ type: 'close', atMs: view.positionMs }),
        closeDelayMs(),
      );
  }

  function runningMpv() {
    if (mpv) return Promise.resolve(mpv);
    starting ??= (async () => {
      if (!existsSync(binary)) {
        view.error = `mpv.exe が見つかりません（pnpm --filter @tonic/desktop fetch-mpv で入れる）: ${binary}`;
        push();
        return null;
      }
      try {
        let started: Mpv | undefined;
        started = await startMpv(
          binary,
          [
            ...args,
            `--volume=${view.volume}`,
            // Keep the audio track alive if WASAPI reloads before the hotplug event arrives.
            ...(!forcedOutput && onAudioOutput
              ? ['--audio-fallback-to-null=yes']
              : []),
          ],
          (message) => started && onMessage(started, message),
          () => started && gone(started),
        );
        if (!forcedOutput && onAudioOutput)
          await updateAudioOutput(started).catch((error: unknown) =>
            console.error('[player] audio output', error),
          );
        mpv = started;
        if (!forcedOutput && onAudioOutput)
          await started
            .command('observe_property', 5, 'audio-device-list')
            .catch((error: unknown) =>
              console.error('[player] audio output', error),
            );
        [state] = reduce(state, { type: 'close', atMs: view.positionMs });
        view.error = null;
        push();
        return mpv;
      } catch (error) {
        view.error = `mpv を起動できませんでした: ${String(error)}`;
        push();
        return null;
      } finally {
        starting = null;
      }
    })();
    return starting;
  }

  async function step(m: Mpv, event: QueueEvent): Promise<void> {
    const before = state;
    if (state.kind === 'closed') view.positionMs = state.atMs;
    const [next, commands] = reduce(state, event);
    state = next;
    const turn = songTurn(before, state, event);
    if (turn === 'left') hear({ type: 'leave' });
    const trackId = currentTrack(state);
    if (turn && trackId !== null)
      heard = startListen(trackId, durationOf(trackId));
    // a stop records nothing
    if (trackId === null) heard = null;
    pushQueue();
    if (trackId !== currentTrack(before)) {
      view.positionMs = event.type === 'play' ? (event.startMs ?? 0) : 0;
      push();
    } else if (state.kind === 'closed') push();
    /* oxlint-disable react-doctor/async-await-in-loop -- mpv must get the commands in order */
    for (const command of commands) {
      switch (command.type) {
        case 'load': {
          const options = command.startMs
            ? [-1, `start=${command.startMs / 1000}`]
            : [];
          const reply = (await m.command(
            'loadfile',
            pathOf(command.trackId) ?? unopenablePath,
            command.mode,
            ...options,
          )) as {
            playlist_entry_id: EntryId;
          };
          await step(m, { type: 'loaded', entryId: reply.playlist_entry_id });
          break;
        }
        case 'remove-finished':
          await m.command('playlist-remove', 0);
          break;
        case 'remove': {
          const playlist = (await m.command('get_property', 'playlist')) as {
            id: number;
            current?: boolean;
          }[];
          // shortcut: if mpv moved on to the entry an instant ago, it stays and plays once; the queue
          // catches up at the next song change. A real fix needs mpv to remove by entry id atomically.
          const at = playlist.findIndex(
            (entry) => entry.id === command.entryId && !entry.current,
          );
          if (at >= 0) await m.command('playlist-remove', at);
          break;
        }
        case 'unpause':
          await m.command('set_property', 'pause', false);
          break;
        case 'cycle-pause':
          await m.command('cycle', 'pause');
          break;
        case 'seek':
          await m.command('seek', command.ms / 1000, 'absolute');
          break;
        case 'stop':
          await m.command('stop');
          break;
      }
    }
    /* oxlint-enable react-doctor/async-await-in-loop */
    armClose();
  }

  let chain = Promise.resolve();
  function enqueue(task: (m: Mpv) => Promise<void>) {
    chain = chain
      .then(async () => {
        const m = await runningMpv();
        if (m) await task(m);
      })
      .catch((error: unknown) => console.error('[player]', error));
    return chain;
  }
  function dispatch(event: QueueEvent) {
    return enqueue((m) => step(m, event));
  }

  void enqueue(async (m) => {
    // The gap check records PCM output, including any silence.
    if (args.includes('--ao=pcm')) return;
    warming = m;
    try {
      await m.command('loadfile', 'av://lavfi:anullsrc=d=0.05');
    } catch (error) {
      warming = null;
      throw error;
    }
    closeTimer = setTimeout(() => {
      void enqueue(async (current) => {
        if (current === warming && state.kind === 'idle')
          await current.command('stop');
      });
    }, closeDelayMs());
  });

  return {
    play(ids: readonly TrackId[], index: number) {
      playAt = performance.now();
      return dispatch({ type: 'play', ids, index });
    },
    toggle: () => dispatch({ type: 'toggle' }),
    seek: (ms: number) => dispatch({ type: 'seek', ms }),
    next: () => dispatch({ type: 'next' }),
    prev: () => dispatch({ type: 'prev' }),
    playNext: (ids: readonly TrackId[]) => dispatch({ type: 'play-next', ids }),
    move: (from: number, to: number) => dispatch({ type: 'move', from, to }),
    remove: (index: number) => dispatch({ type: 'remove', index }),
    setRepeat: (repeat: Repeat) => dispatch({ type: 'repeat', repeat }),
    setShuffle: (on: boolean) => dispatch({ type: 'shuffle', on }),
    setVolume(value: number) {
      view.volume = value;
      push();
      return enqueue(async (m) => {
        await m.command('set_property', 'volume', view.volume);
      });
    },
    setAudioDevice(device: string) {
      audioDevice = device;
      if (forcedOutput) {
        audioOutput = audioOutputFor(device, []);
        onAudioOutput?.(audioOutput);
        return;
      }
      return enqueue(updateAudioOutput);
    },
    resendView() {
      push();
      if (queue) onQueue(queue);
      onAudioOutput?.(audioOutput);
    },

    /**
     * Has mpv let go of any of `ids` it keeps open while paused or stopped at the end, so the files can be
     * replaced; the bar keeps the song and its place, and play reloads it there. A song that is playing stays open.
     */
    release: (ids: readonly TrackId[]) =>
      enqueue(async (m) => {
        // view.paused follows mpv's pause event, which comes after the toggle ahead of this in the queue
        if (
          state.kind !== 'ended' &&
          !(
            state.kind === 'playing' &&
            (view.paused || (await m.command('get_property', 'pause')))
          )
        )
          return;
        const { list, current, next } = state;
        if (
          [current, next].some(
            (slot) => slot && ids.includes(list[slot.index]!),
          )
        )
          await step(m, { type: 'close', atMs: view.positionMs });
      }),

    async recover() {
      if (mpv || quitting) return;
      const playing =
        (state.kind === 'starting' || state.kind === 'playing') && !view.paused;
      await runningMpv();
      if (playing) await dispatch({ type: 'toggle' });
    },

    /** Stops mpv with the app. Synchronous, so it runs to the end inside `will-quit`. */
    quit() {
      quitting = true;
      clearTimeout(timer);
      clearTimeout(closeTimer);
      mpv?.proc.kill();
    },
  };
}
