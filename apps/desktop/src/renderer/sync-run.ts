import { bytes } from '@tonic/core';

import type { SyncRun } from '../preload/bridge.ts';

/** A phone reports at least once a second while it syncs; one this long silent has stopped. */
export const silentMs = 30_000;

export const isRunning = (run: SyncRun, now: number) =>
  run.state === 'running' && now - run.at < silentMs;

/** How a run is going, or how it went. */
export function outcome(run: SyncRun, now: number) {
  const { done, total, failed } = run;
  const parts = isRunning(run, now)
    ? [`${done} / ${total} 曲`, bytes(run.bytes)]
    : run.state !== 'done'
      ? ['途中で止まりました', `${done} / ${total} 曲`]
      : total === 0
        ? ['完了', '変更なし']
        : ['完了', `${done} 曲`, bytes(run.bytes)];
  if (failed > 0) parts.push(`失敗 ${failed} 曲`);
  return parts.join('・');
}
