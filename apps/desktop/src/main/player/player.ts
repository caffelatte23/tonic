import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

import {
  currentTrack,
  idle,
  reduce,
  type EntryId,
  type QueueEvent,
  type QueueState,
} from './queue.ts';

import type { PlayerView } from '../../preload/bridge.ts';
import type { TrackId } from '@tonic/core';

/** Feishin's defaults plus gapless audio, as tested in PoC 3. */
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
 * the device so the PC can sleep. TONIC_CLOSE_DELAY_MS is for tests.
 */
const closeDelayMs = () =>
  Number(process.env.TONIC_CLOSE_DELAY_MS) || 5 * 60_000;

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
  // shortcut: if the main process crashes, mpv outlives it (Node cannot put it in a Windows job object);
  // will-quit covers every normal exit. Upgrade with a job object from a native helper if orphans show up.
  const proc = spawn(
    binary,
    [...mpvArgs, ...args, `--input-ipc-server=${pipe}`],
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
  /** mpv.exe */
  binary: string;
  /** The file of a song; undefined for an id the library never had. */
  pathOf(id: TrackId): string | undefined;
  onView(view: PlayerView): void;
  /** Extra mpv options, for tests: `--ao=pcm` and the like. */
  args?: string[];
};

/**
 * The adapter between the queue reducer and a running mpv: feeds mpv's events and the user's commands
 * through `reduce` one at a time, carries out the commands it returns, and reports a `PlayerView`.
 */
export function createPlayer({ binary, pathOf, onView, args = [] }: Options) {
  let state: QueueState = idle;
  let mpv: Mpv | null = null;
  let starting: Promise<Mpv | null> | null = null;
  let quitting = false;
  const view = {
    paused: false,
    positionMs: 0,
    durationMs: 0,
    error: null as string | null,
  };

  let lastPush = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const push = () => {
    clearTimeout(timer);
    timer = undefined;
    lastPush = performance.now();
    onView({
      ...view,
      // mpv holds nothing then: the bar shows the song paused where play will load it
      ...(state.kind === 'closed'
        ? { paused: true, positionMs: state.atMs }
        : {}),
      trackId: currentTrack(state),
    });
  };
  // the position changes with every audio buffer; the bar needs about four a second
  const pushSoon = () => {
    timer ??= setTimeout(
      push,
      Math.max(0, 250 - (performance.now() - lastPush)),
    );
  };

  let playAt: number | undefined;

  function onMessage(from: Mpv, message: MpvMessage) {
    if (from !== mpv) return;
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
        // unavailable while nothing is loaded: the bar keeps the last song's times
        if (message.data === undefined || message.data === null) return;
        if (message.name === 'eof-reached')
          return void (message.data === true && dispatch({ type: 'eof' }));
        if (message.name === 'time-pos') {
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
    mpv = null;
    which.proc.kill();
    which.socket.destroy();
    if (quitting) return;
    view.error = 'mpv が止まりました';
    push();
  }

  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  /** Paused, or stopped at the end (which mpv shows as paused): let mpv close the sound device after the delay. */
  function armClose() {
    clearTimeout(closeTimer);
    if (view.paused && (state.kind === 'playing' || state.kind === 'ended'))
      closeTimer = setTimeout(
        () => void dispatch({ type: 'close', atMs: view.positionMs }),
        closeDelayMs(),
      );
  }

  /** The running mpv, started on first use and again after it stopped; a new mpv starts from an empty queue. */
  function ensure() {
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
          args,
          (message) => started && onMessage(started, message),
          () => started && gone(started),
        );
        mpv = started;
        // a new mpv holds nothing: the song waits where it was, for play to load it again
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
    const before = currentTrack(state);
    // the song plays on from where the bar showed it
    if (state.kind === 'closed') view.positionMs = state.atMs;
    const [next, commands] = reduce(state, event);
    state = next;
    if (currentTrack(state) !== before) {
      view.positionMs = event.type === 'play' ? (event.startMs ?? 0) : 0;
      push();
    } else if (state.kind === 'closed') push();
    for (const command of commands) {
      switch (command.type) {
        case 'load': {
          // an unknown song gets an empty path: mpv reports it as failed and goes on to the next one, as for a broken file
          const options = command.startMs
            ? [-1, `start=${command.startMs / 1000}`]
            : [];
          // oxlint-disable-next-line react-doctor/async-await-in-loop -- mpv must get the commands in order
          const reply = (await m.command(
            'loadfile',
            pathOf(command.trackId) ?? '',
            command.mode,
            ...options,
          )) as {
            playlist_entry_id: EntryId;
          };
          // oxlint-disable-next-line react-doctor/async-await-in-loop -- the reply is part of this step
          await step(m, { type: 'loaded', entryId: reply.playlist_entry_id });
          break;
        }
        case 'remove-finished':
          // oxlint-disable-next-line react-doctor/async-await-in-loop -- in order, as above
          await m.command('playlist-remove', 0);
          break;
        case 'unpause':
          // oxlint-disable-next-line react-doctor/async-await-in-loop -- in order, as above
          await m.command('set_property', 'pause', false);
          break;
        case 'cycle-pause':
          // oxlint-disable-next-line react-doctor/async-await-in-loop -- in order, as above
          await m.command('cycle', 'pause');
          break;
        case 'seek':
          // oxlint-disable-next-line react-doctor/async-await-in-loop -- in order, as above
          await m.command('seek', command.ms / 1000, 'absolute');
          break;
        case 'stop':
          // oxlint-disable-next-line react-doctor/async-await-in-loop -- in order, as above
          await m.command('stop');
          break;
      }
    }
    // any play, seek or song change starts the wait again, or ends it
    armClose();
  }

  // one event at a time, its commands and their replies included, so a reply is never reduced after a later event
  let chain = Promise.resolve();
  function dispatch(event: QueueEvent) {
    chain = chain
      .then(async () => {
        const m = await ensure();
        if (m) await step(m, event);
      })
      .catch((error: unknown) => console.error('[player]', error));
    return chain;
  }

  // start mpv now, so the first double-click does not wait for it
  void ensure();

  return {
    play(ids: readonly TrackId[], index: number) {
      playAt = performance.now();
      return dispatch({ type: 'play', ids, index });
    },
    toggle: () => dispatch({ type: 'toggle' }),
    seek: (ms: number) => dispatch({ type: 'seek', ms }),
    next: () => dispatch({ type: 'next' }),
    prev: () => dispatch({ type: 'prev' }),
    /** Sends the current view again, to a window that just loaded. */
    push,

    /** After sleep: if mpv or its pipe is gone, starts a new one, and plays the song on from where it was if it was playing. */
    async recover() {
      if (mpv || quitting) return;
      const playing =
        (state.kind === 'starting' || state.kind === 'playing') && !view.paused;
      await ensure();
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

export type Player = ReturnType<typeof createPlayer>;
