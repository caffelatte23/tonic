import { bytes } from '@tonic/core';

import { dateTime } from './clock.ts';

import type { SyncRun } from '../preload/bridge.ts';

/** A phone reports at least once a second while it syncs; one this long silent has stopped. */
export const silentMs = 30_000;

export const isRunning = (run: SyncRun, now: number) =>
  run.state === 'running' && now - run.at < silentMs;

/** The last sync in words: how far it has got, when it ended, and why it stopped if it did. */
export function lastSync(run: SyncRun | undefined, now: number) {
  if (!run) return 'まだ同期していません。';
  const { done, total, failed } = run;
  if (isRunning(run, now))
    return `同期しています。${done} / ${total} 曲・${bytes(run.bytes)}`;
  const when = dateTime.format(run.at);
  const missed = failed > 0 ? `${failed} 曲は送れませんでした。` : '';
  if (run.state === 'done') return `前回は${when}に同期しました。${missed}`;
  // the phone reports 'stopped' only when the songs do not fit (apps/mobile/src/sync/run.ts); a silent run lost the PC
  const reason =
    run.state === 'stopped'
      ? 'スマホの空きが足りなかったためです。'
      : 'スマホとの接続が切れたためです。';
  return `前回の同期は${when}に ${done} / ${total} 曲で止まりました。${reason}${missed}`;
}
