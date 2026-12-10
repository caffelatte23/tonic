import { parsePairingOffer } from '@tonic/core/sync';
import { useCallback, useRef, useState } from 'react';

import { allowLocalNetwork, pair, reportStorage } from '@/sync/pc';

export type PairingState =
  | { status: 'scanning' }
  | { status: 'connecting' }
  | { status: 'paired'; pcName: string }
  | { status: 'no-permission' }
  | { status: 'failed'; message: string };

/** The pairing screen's state: scanning until a `tonic://pair?…` URL arrives, from the camera or a link. */
export function usePairing() {
  const [state, setState] = useState<PairingState>({ status: 'scanning' });
  const pairingNow = useRef(false);
  const tried = useRef('');

  const pairWith = useCallback(async (url: string) => {
    // the camera reports the code many times a second; a code is tried once, so a failed one does not ask again
    if (pairingNow.current || url === tried.current) return;
    pairingNow.current = true;
    tried.current = url;
    try {
      await pairWithOffer(url, setState);
    } finally {
      pairingNow.current = false;
    }
  }, []);

  return { state, pairWith };
}

/** Pairs with the PC in `url`. The saved PC changes only when the new PC accepted the code (see `pair`). */
export async function pairWithOffer(
  url: string,
  set: (next: PairingState) => void,
) {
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
