import { parsePairingOffer } from '@tonic/core/sync';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import {
  allowLocalNetwork,
  hello,
  loadPairing,
  pair,
  reportStorage,
} from '@/sync/pc';

export type PcLink =
  | { status: 'loading' }
  | { status: 'unpaired' }
  | { status: 'connecting' }
  | { status: 'paired'; pcName: string }
  /** Paired, but the PC did not answer at its address, or another PC did. */
  | { status: 'lost'; pcName: string }
  | { status: 'no-permission' }
  | { status: 'failed'; message: string };

/** The link to the paired PC, checked each time the screen comes into view. */
export function usePcLink() {
  const [link, setLink] = useState<PcLink>({ status: 'loading' });
  // only the newest run may set the state, and a check never starts during a pairing,
  // so a check of the old pairing cannot overwrite what a new pairing found
  const latest = useRef(0);
  const pairingNow = useRef(false);
  const begin = () => {
    const run = ++latest.current;
    return (next: PcLink) => {
      if (run === latest.current) setLink(next);
    };
  };

  const check = useCallback(async () => {
    if (pairingNow.current) return;
    const set = begin();
    const pairing = await loadPairing();
    if (!pairing) return set({ status: 'unpaired' });
    if (!(await allowLocalNetwork())) return set({ status: 'no-permission' });
    const { pcName } = pairing;
    const found = await hello(pairing);
    set({ status: found ? 'paired' : 'lost', pcName });
    if (found) void reportStorage(pairing);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void check();
    }, [check]),
  );

  /** Pairs with the PC in a `tonic://pair?…` URL, from the camera or a link. */
  const pairWith = useCallback(async (url: string) => {
    pairingNow.current = true;
    try {
      await pairWithOffer(url, begin());
    } finally {
      pairingNow.current = false;
    }
  }, []);

  return { link, check, pairWith };
}

async function pairWithOffer(url: string, set: (next: PcLink) => void) {
  const offer = parsePairingOffer(url);
  if (!offer) {
    return set({
      status: 'failed',
      message:
        'このQRコードは期限が切れているか、Tonic のものではありません。PCで新しいQRコードを表示してください。',
    });
  }
  if (!(await allowLocalNetwork())) return set({ status: 'no-permission' });
  set({ status: 'connecting' });
  try {
    const pairing = await pair(offer);
    if (pairing) void reportStorage(pairing);
    set(
      pairing
        ? { status: 'paired', pcName: pairing.pcName }
        : {
            status: 'failed',
            message:
              'このQRコードはもう使えません。PCで新しいQRコードを表示してください。',
          },
    );
  } catch {
    set({
      status: 'failed',
      message:
        'PCにつながりませんでした。PCと同じWi-Fiにつながっているか確かめてください。',
    });
  }
}
