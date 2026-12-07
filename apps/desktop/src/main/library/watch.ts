import { relative } from 'node:path';

import watcher from '@parcel/watcher';

/**
 * Batches changes under `root` and asks for their parent folders to be walked again.
 * Folders are relative and `/`-separated; `''` is the root.
 * Returns null when the root cannot be watched (an unplugged drive); `onEnd` runs when a watch dies.
 */
export async function watchRoot(
  root: string,
  onChange: (dirs: string[]) => void,
  onEnd: () => void,
): Promise<(() => Promise<void>) | null> {
  const dirs = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let stopping: Promise<void> | undefined;
  const subscription = watcher.subscribe(root, (error, events) => {
    if (stopping) return;
    if (
      error ||
      events.some(
        ({ path, type }) => type === 'delete' && relative(root, path) === '',
      )
    ) {
      if (error) console.warn(`[library] stopped watching ${root}:`, error);
      void stop();
      onEnd();
      return;
    }

    for (const { path } of events) {
      const relPath = relative(root, path).replaceAll('\\', '/');
      dirs.add(relPath.slice(0, Math.max(0, relPath.lastIndexOf('/'))));
    }
    clearTimeout(timer);
    // Parcel also waits 50 ms to batch closely spaced events.
    timer = setTimeout(() => {
      onChange([...dirs]);
      dirs.clear();
    }, 450);
  });

  function stop() {
    clearTimeout(timer);
    stopping ??= subscription
      .then((handle) => handle.unsubscribe())
      .catch((error: unknown) =>
        console.warn(`[library] cannot unsubscribe from ${root}:`, error),
      );
    return stopping;
  }

  try {
    await subscription;
    return stopping ? null : stop;
  } catch (error) {
    console.warn(`[library] cannot watch ${root}:`, error);
    return null;
  }
}
