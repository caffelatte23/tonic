import { useEffect, useState } from 'react';

import { css, cx } from '../../styled-system/css';
import { Progress } from '../ui/progress.ts';
import { Icon } from './icons.tsx';
import { ellipsis } from './libraryStyles.ts';

import type { ImportProgress } from '../preload/bridge.ts';

export function ImportBanner({
  showPlaybackNote = true,
}: {
  showPlaybackNote?: boolean;
}) {
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  useEffect(() => window.tonic.onImportProgress(setProgress), []);
  if (!progress) return null;

  return (
    <aside className={css({ p: '4', mb: '6', bg: 'surface', rounded: 'hero' })}>
      <div
        className={css({
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          columnGap: '2',
        })}
      >
        <Icon
          name='refresh'
          size='inline'
          className={css({ flexShrink: 0, color: 'mark' })}
        />
        <output className={css({ textStyle: 'body', fontWeight: 'semibold' })}>
          新しい曲を取り込んでいます
        </output>
        <span
          title={progress.folder}
          className={cx(
            ellipsis,
            css({
              textStyle: 'data',
              color: 'textSub',
              flex: '1',
              minW: '[0]',
            }),
          )}
        >
          {progress.folder}
        </span>
        {showPlaybackNote && (
          <span className={css({ textStyle: 'caption', color: 'textSub' })}>
            取り込み中も再生できます
          </span>
        )}
      </div>
      <Progress.Root
        aria-label='曲の取り込み'
        value={progress.fraction === null ? null : progress.fraction * 100}
        className={css({ mt: '2' })}
      >
        <Progress.Track
          className={css({
            h: 'importRailPc',
            bg: 'line',
            rounded: 'pill',
            overflow: 'hidden',
          })}
        >
          <Progress.Indicator
            className={css({ h: 'full', bg: 'accent', rounded: 'pill' })}
          />
        </Progress.Track>
      </Progress.Root>
    </aside>
  );
}
