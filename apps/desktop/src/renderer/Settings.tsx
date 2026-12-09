import { useCallback, useEffect, useState } from 'react';

import { css } from '../../styled-system/css';
import { button } from '../../styled-system/recipes';
import { Radio } from '../ui/radio.ts';
import { ImportBanner } from './ImportBanner.tsx';
import { AddFolder } from './Library.tsx';

import type {
  LibraryView,
  PairedDevice,
  PairingQr,
} from '../preload/bridge.ts';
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

/** Pairs a phone: shows a one-time QR code until it is used or expires, then lists the paired phone. */
function Phones() {
  const [devices, setDevices] = useState<PairedDevice[]>([]);
  const [qr, setQr] = useState<PairingQr | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const reload = () => {
      setQr(null); // the code was just used
      void window.tonic.pairedDevices().then(setDevices);
    };
    void window.tonic.pairedDevices().then(setDevices);
    return window.tonic.onPaired(reload);
  }, []);

  useEffect(() => {
    if (!qr) return;
    const timer = setTimeout(() => setQr(null), qr.expiresAt - Date.now());
    return () => clearTimeout(timer);
  }, [qr]);

  const showQr = useCallback(async () => {
    setError(false);
    try {
      setQr(await window.tonic.pairingQr());
    } catch {
      setError(true);
    }
  }, []);

  return (
    <section className={css({ mb: '8' })}>
      <h2 className={heading}>スマホ</h2>
      {devices.map(({ name }) => (
        <p key={name} className={css({ mb: '1' })}>
          ペアリング済み：{name}
        </p>
      ))}
      {qr && (
        <div className={css({ mt: '3' })}>
          <img
            src={`data:image/svg+xml,${encodeURIComponent(qr.svg)}`}
            alt='ペアリング用のQRコード'
            width={200}
            height={200}
          />
          <p className={css({ color: 'textSub', mt: '2' })}>
            スマホの Tonic
            の設定から読み取ってください。5分間、1回だけ使えます。
          </p>
        </div>
      )}
      {error && (
        <p role='alert' className={css({ color: 'danger', mt: '2' })}>
          QRコードを作れませんでした。PCがネットワークにつながっているか確かめてください。
        </p>
      )}
      <div className={css({ mt: '3' })}>
        <button type='button' onClick={showQr} className={button()}>
          {qr ? '新しいQRコードを表示' : 'QRコードを表示'}
        </button>
      </div>
    </section>
  );
}
