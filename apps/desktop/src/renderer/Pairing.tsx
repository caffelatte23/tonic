import { useCallback, useEffect, useState } from 'react';

import { css } from '../../styled-system/css';
import { button } from '../../styled-system/recipes';

import type { PairingQr } from '../preload/bridge.ts';

/**
 * 「スマホ」 while no phone is paired: the steps and a one-time QR code, which renews itself when it expires.
 * There is no address-and-code entry: the phone pairs only by the QR code.
 */
export function Pairing() {
  const [qr, setQr] = useState<PairingQr | null>(null);
  const [error, setError] = useState(false);
  // each attempt issues a fresh code: on opening, when the shown one expires, and on 「もう一度作る」
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    window.tonic.pairingQr().then(
      (next) => {
        if (!live) return;
        setQr(next);
        setError(false);
      },
      () => {
        if (!live) return;
        setQr(null);
        setError(true);
      },
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  useEffect(() => {
    if (!qr) return;
    const timer = setTimeout(retry, qr.expiresAt - Date.now());
    return () => clearTimeout(timer);
  }, [qr, retry]);

  return (
    <section
      aria-labelledby='pair-heading'
      className={css({
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        gap: '6',
        maxW: '[52rem]',
        p: '6',
        borderWidth: '1px',
        borderColor: 'line',
        rounded: 'control',
      })}
    >
      <div className={css({ flex: '1', minW: '[16rem]' })}>
        <h2
          id='pair-heading'
          className={css({ textStyle: 'section', mb: '4' })}
        >
          スマホをつなぐ
        </h2>
        <ol
          className={css({
            listStyle: 'decimal',
            pl: '5',
            display: 'flex',
            flexDirection: 'column',
            gap: '3',
          })}
        >
          <li>スマホとPCを同じWi-Fiにつなぎます。</li>
          <li>
            スマホの Tonic で「設定」を開き、「PCとペアリング」を選びます。
          </li>
          <li>
            QRコードを読み取ります。スマホに許可を求められたら、許可してください。
          </li>
        </ol>
        {error ? (
          <div role='alert' className={css({ mt: '6' })}>
            <p className={css({ color: 'danger', mb: '3' })}>
              QRコードを作れませんでした。PCがネットワークにつながっているか確かめてください。
            </p>
            <button type='button' onClick={retry} className={button()}>
              もう一度作る
            </button>
          </div>
        ) : (
          <p className={css({ color: 'textSub', mt: '6' })}>
            スマホからの接続を待っています。
          </p>
        )}
      </div>
      {qr && (
        <figure className={css({ textAlign: 'center' })}>
          <img
            src={`data:image/svg+xml,${encodeURIComponent(qr.svg)}`}
            alt='ペアリング用のQRコード'
            width={220}
            height={220}
            className={css({ rounded: 'control' })}
          />
          <figcaption
            className={css({ color: 'textSub', textStyle: 'caption', mt: '2' })}
          >
            5分間有効
          </figcaption>
        </figure>
      )}
    </section>
  );
}
