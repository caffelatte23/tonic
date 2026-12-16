type Listener = (uri: string) => void;

export function createPhoneCovers(
  read: (key: string) => Promise<string | null>,
) {
  const missing = new Set<string>();
  const requests = new Map<string, Set<Listener>>();
  const queue: string[] = [];
  let busy = false;

  async function drain() {
    if (busy) return;
    busy = true;
    try {
      while (queue.length) {
        const key = queue.shift()!;
        const listeners = requests.get(key);
        if (!listeners?.size) {
          requests.delete(key);
          continue;
        }
        const uri = await read(key).catch(() => undefined);
        if (requests.get(key) !== listeners) continue;
        requests.delete(key);
        if (uri === null) missing.add(key);
        if (uri) for (const listener of listeners) listener(uri);
      }
    } finally {
      busy = false;
    }
  }

  function subscribe(key: string, listener: Listener) {
    if (missing.has(key)) return;
    let listeners = requests.get(key);
    if (!listeners) {
      listeners = new Set();
      requests.set(key, listeners);
      queue.push(key);
    }
    listeners.add(listener);
    void drain();
    return () => {
      listeners.delete(listener);
    };
  }

  return {
    subscribe,
    scanned: () => missing.clear(),
    reset() {
      missing.clear();
      requests.clear();
      queue.length = 0;
    },
  };
}

export function lockScreenCover(
  subscribe: ReturnType<typeof createPhoneCovers>['subscribe'],
) {
  let cancel: (() => void) | undefined;
  return (key?: string, update?: Listener) => {
    cancel?.();
    cancel = key && update ? subscribe(key, update) : undefined;
  };
}
