import { useCallback, useEffect, useState } from 'react';

import type { LibraryView } from '../preload/bridge.ts';

/** The library view, kept current; the second value reloads it now. */
export function useLibrary() {
  const [view, setView] = useState<LibraryView>({ roots: [], tracks: [] });
  const reload = useCallback(() => window.tonic.library().then(setView), []);
  useEffect(() => {
    void reload();
    return window.tonic.onLibraryChanged(() => void reload());
  }, [reload]);
  return [view, reload] as const;
}
