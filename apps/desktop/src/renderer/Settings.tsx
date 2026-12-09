import { useCallback, useEffect, useState } from 'react';

import { css } from '../../styled-system/css';
import { Radio } from '../ui/radio.ts';
import { Confirm } from './Confirm.tsx';
import { ImportBanner } from './ImportBanner.tsx';
import { AddFolder } from './Library.tsx';

import type { LibraryView, PairedDevice } from '../preload/bridge.ts';
import type { ThemePreference } from '@tonic/tokens';

const themeOptions: [ThemePreference, string][] = [
  ['system', '端末に合わせる'],
  ['dark', 'ダーク'],
  ['mono', 'ライト'],
];

const heading = css({ textStyle: 'section', mb: '3' });

export function Settings({
  theme,
  onTheme,
  library,
  onAdded,
}: {
  theme: ThemePreference;
  onTheme: (pref: ThemePreference | null) => void;
  library: LibraryView;
  onAdded: () => void;
}) {
  return (
    <div className={css({ overflowY: 'auto', minH: '[0]' })}>
      <h1 className={css({ textStyle: 'title', mb: '6' })}>設定</h1>
      <ImportBanner />
      <section className={css({ mb: '8' })}>
        <h2 className={heading}>音楽フォルダ</h2>
        {library.roots.map((root) => (
          <p
            key={root}
            className={css({ textStyle: 'data', color: 'textSub', mb: '1' })}
          >
            {root}
          </p>
        ))}
        <div className={css({ mt: '3' })}>
          <AddFolder onAdded={onAdded} />
        </div>
      </section>
      <Phones />
      <section>
        <h2 id='theme-heading' className={heading}>
          テーマ
        </h2>
        <Radio.Group
          aria-labelledby='theme-heading'
          value={theme}
          onValueChange={onTheme}
          className={css({
            display: 'flex',
            flexDirection: 'column',
            gap: '3',
          })}
        >
          {themeOptions.map(([value, label]) => (
            <label
              key={value}
              className={css({
                display: 'inline-flex',
                alignItems: 'center',
                gap: '3',
                cursor: 'pointer',
              })}
            >
              <Radio.Root
                value={value}
                className={css({
                  display: 'inline-flex',
                  p: '1',
                  borderWidth: '1px',
                  borderColor: 'control',
                  rounded: 'pill',
                  cursor: 'pointer',
                  _checked: { borderColor: 'accent' },
                })}
              >
                <Radio.Indicator
                  keepMounted
                  className={css({
                    p: '1',
                    rounded: 'pill',
                    bg: 'accent',
                    '[data-unchecked] > &': { visibility: 'hidden' },
                  })}
                />
              </Radio.Root>
              {label}
            </label>
          ))}
        </Radio.Group>
      </section>
    </div>
  );
}

/** The paired phones, each with a way to unpair it; pairing itself is on 「スマホ」. */
function Phones() {
  const [devices, setDevices] = useState<PairedDevice[]>([]);
  useEffect(() => {
    const reload = () => void window.tonic.pairedDevices().then(setDevices);
    reload();
    return window.tonic.onPaired(reload);
  }, []);

  return (
    <section className={css({ mb: '8' })}>
      <h2 className={heading}>スマホ</h2>
      {devices.length === 0 && (
        <p className={css({ color: 'textSub' })}>
          ペアリングしているスマホはありません。「スマホ」の画面からペアリングできます。
        </p>
      )}
      <ul>
        {devices.map(({ name }) => (
          <li
            key={name}
            className={css({
              display: 'flex',
              alignItems: 'center',
              gap: '4',
              mb: '2',
            })}
          >
            ペアリング済み：{name}
            <Unpair name={name} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Unpair({ name }: { name: string }) {
  const unpair = useCallback(() => void window.tonic.unpair(name), [name]);
  return (
    <Confirm
      trigger='ペアリングを解除'
      title={`「${name}」とのペアリングを解除しますか？`}
      description='このスマホは、もう一度ペアリングするまで同期できません。スマホの曲と、同期する内容の選択はそのまま残ります。'
      action='解除'
      onConfirm={unpair}
    />
  );
}
