import { watch, type FSWatcher } from 'node:fs';

/**
 * Collects the parent folders of whatever changed under `root` and, 500 ms after the last change,
 * asks for them to be walked again. Folders are relative and `/`-separated; `''` is the root.
 * Returns null when the root cannot be watched (an unplugged drive); `onEnd` runs when a watch dies.
 */
export function watchRoot(
  root: string,
  onChange: (dirs: string[]) => void,
  onEnd: () => void,
): (() => void) | null {
  const dirs = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let watcher: FSWatcher;
  try {
    watcher = watch(root, { recursive: true }, (_event, name) => {
      const relPath = name?.replaceAll('\\', '/') ?? '';
      dirs.add(relPath.slice(0, Math.max(0, relPath.lastIndexOf('/'))));
      clearTimeout(timer);
      timer = setTimeout(() => {
        onChange([...dirs]);
        dirs.clear();
      }, 500);
    });
  } catch (error) {
    console.warn(`[library] cannot watch ${root}:`, error);
    return null;
  }
  const stop = () => {
    clearTimeout(timer);
    watcher.close();
  };
  watcher.on('error', (error) => {
    console.warn(`[library] stopped watching ${root}:`, error);
    stop();
    onEnd();
  });
  return stop;
}
