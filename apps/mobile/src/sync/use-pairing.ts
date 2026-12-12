import { parsePairingOffer } from '@tonic/core/sync';
import { useState } from 'react';

import { storageSelection } from '@/library/songs';
import { availableStorage } from '@/library/storage-volume';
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
  const [pairWith] = useState(() => pairer(setState));
  return { state, pairWith };
}

/** How long the same code waits before it is tried again, after a failure that may pass later. */
export const retryAfterMs = 2000;

/**
 * Tries each URL it is given, one at a time. The camera reports a code many times a second: a code that failed for
 * good is not tried again, and one that may pass later (no permission, PC not reached) waits `retryAfterMs`.
 */
export function pairer(set: (next: PairingState) => void) {
  let busy = false;
  let tried = { url: '', until: 0 };
  return async (url: string) => {
    if (busy || (url === tried.url && Date.now() < tried.until)) return;
    busy = true;
    let again = false;
    try {
      again = await pairWithOffer(url, set);
    } finally {
      tried = { url, until: again ? Date.now() + retryAfterMs : Infinity };
      busy = false;
    }
  };
}

/**
 * Pairs with the PC in `url`. The saved PC changes only when the new PC accepted the code (see `pair`).
 * True when the same code may pass if tried again.
 */
export async function pairWithOffer(
  url: string,
  set: (next: PairingState) => void,
): Promise<boolean> {
  const offer = parsePairingOffer(url);
  if (!offer) {
    set({
      status: 'failed',
      message:
        'このQRコードは期限が切れているか、Tonic のものではありません。PCで新しいQRコードを表示してください。',
    });
    return false;
  }
  if (!(await allowLocalNetwork())) {
    set({ status: 'no-permission' });
    return true;
  }
  set({ status: 'connecting' });
  try {
    const pairing = await pair(offer);
    if (pairing)
      void reportStorage(pairing, async () =>
        availableStorage((await storageSelection()).location),
      );
    set(
      pairing
        ? { status: 'paired', pcName: pairing.pcName }
        : {
            status: 'failed',
            message:
              'このQRコードはもう使えません。PCで新しいQRコードを表示してください。',
          },
    );
    return false;
  } catch {
    set({
      status: 'failed',
      message:
        'PCにつながりませんでした。PCと同じWi-Fiにつながっているか確かめてください。',
    });
    return true;
  }
}
