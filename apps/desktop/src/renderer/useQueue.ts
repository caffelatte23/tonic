import { useEffect, useState } from 'react';

import type { QueueView } from '../preload/bridge.ts';

const empty: QueueView = { list: [], index: -1, repeat: 'off', shuffle: false };

/** The play queue as main last sent it. */
export function useQueue() {
  const [queue, setQueue] = useState(empty);
  useEffect(() => window.tonic.onQueue(setQueue), []);
  return queue;
}
