import { useEffect, useState } from 'react';

import { css, cx } from '../../styled-system/css';
import { button } from '../../styled-system/recipes';
import { Collapsible } from '../ui/collapsible.ts';
import { Progress } from '../ui/progress.ts';
import { dateTime } from './clock.ts';
import { isRunning, outcome, silentMs } from './sync-run.ts';

import type { SyncRun } from '../preload/bridge.ts';

const line = css({ display: 'flex', gap: '4' });
const sub = css({ color: 'textSub' });

/** 同期の記録: the newest run, its progress while it goes on, and the older ones behind a disclosure. */
export function SyncLog() {
  const [{ runs, now }, setLog] = useState<{
    runs: SyncRun[] | null;
    now: number;
  }>({ runs: null, now: 0 });
  useEffect(() => {
    const reload = () =>
      void window.tonic
        .syncLog()
        .then((runs) => setLog({ runs, now: Date.now() }));
    reload();
    return window.tonic.onSyncProgress(reload);
  }, []);
  // no report comes to say that a phone went silent
  useEffect(() => {
    const running = runs?.find((run) => isRunning(run, now));
    if (!running) return;
    const timer = setTimeout(
      () => setLog({ runs, now: Date.now() }),
      running.at + silentMs - now,
    );
    return () => clearTimeout(timer);
  }, [runs, now]);

  if (!runs) return null;
  const [latest, ...older] = runs;
  return (
    <section aria-labelledby='sync-log' className={css({ mt: '6' })}>
      <h2 id='sync-log' className={css({ textStyle: 'section', mb: '2' })}>
        同期の記録
      </h2>
      {latest ? (
        <Run run={latest} now={now} />
      ) : (
        <p className={sub}>
          まだ同期していません。スマホの Tonic
          で「同期」を押すと、選んだ曲が入ります
        </p>
      )}
      {older.length > 0 && (
        <Collapsible.Root>
          <Collapsible.Trigger
            className={cx(
              button({ kind: 'ghost' }),
              css({
                px: '[0]',
                _before: { content: '"▸"' },
                '&[aria-expanded=true]::before': { content: '"▾"' },
              }),
            )}
          >
            前の記録（{older.length} 件）
          </Collapsible.Trigger>
          <Collapsible.Panel>
            <ul className={css({ maxH: '[8rem]', overflowY: 'auto' })}>
              {older.map((run) => (
                <li key={run.run}>
                  <Run run={run} now={now} />
                </li>
              ))}
            </ul>
          </Collapsible.Panel>
        </Collapsible.Root>
      )}
    </section>
  );
}

function Run({ run, now }: { run: SyncRun; now: number }) {
  const running = isRunning(run, now);
  return (
    <>
      <p className={line}>
        <span className={sub}>
          {running ? '同期しています' : dateTime.format(run.at)}
        </span>
        <span>{run.device}</span>
        <span>{outcome(run, now)}</span>
      </p>
      {running && (
        <Progress.Root
          aria-label={`${run.device} の同期`}
          value={run.done + run.failed}
          max={Math.max(run.total, 1)}
          className={css({ mt: '2' })}
        >
          <Progress.Track
            className={css({
              h: '[8px]',
              bg: 'surface',
              borderWidth: '1px',
              borderColor: 'line',
              rounded: 'pill',
              overflow: 'hidden',
            })}
          >
            <Progress.Indicator
              className={css({ h: 'full', bg: 'accent', rounded: 'pill' })}
            />
          </Progress.Track>
        </Progress.Root>
      )}
    </>
  );
}
