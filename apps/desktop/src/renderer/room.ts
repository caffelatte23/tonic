import { bytes } from '@tonic/core';

import type { PairedDevice } from '../preload/bridge.ts';

/** Whether the chosen songs fit the phone, in words; a number only for what is missing. */
export function roomText(total: number, storage: PairedDevice['storage']) {
  if (!storage)
    return 'スマホの空き容量はまだ届いていません。スマホの Tonic で設定を開くと届きます。';
  // the phone's Tonic songs make room again when they are replaced
  const room = storage.freeBytes + storage.songBytes;
  return total <= room
    ? '選んだ内容は、スマホの空きに収まります。'
    : `選んだ内容には、スマホの空きが ${bytes(total - room)} 足りません。`;
}
