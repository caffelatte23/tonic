import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { finder, type BrowseView } from '@/library/browse';
import { allPlaylists, allSongs } from '@/library/songs';
import { LibraryContext, type Songs } from '@/library/use-library';
import { player } from '@/player/use-player';
import { useSync } from '@/sync/use-sync';

// shows in logcat (ReactNativeJS), release builds included
const logSince = (started: number, what: string) =>
  console.log(
    `[library] ${what} ${Math.round(performance.now() - started)} ms`,
  );

async function readSongs(): Promise<Songs> {
  let started = performance.now();
  const [tracks, playlists] = await Promise.all([allSongs(), allPlaylists()]);
  const count = tracks.length;
  logSince(started, `${count} songs read`);
  player.refresh(tracks);

  started = performance.now();
  const find = finder(tracks, playlists);
  logSince(started, `index ${count} songs`);

  const sorted = new Set<BrowseView>();
  return {
    status: 'ready',
    count,
    find(view, query) {
      const from = performance.now();
      const groups = find(view, query);
      if (!sorted.has(view)) logSince(from, `${view} ${count} songs`);
      sorted.add(view);
      return groups;
    },
  };
}

/** The songs and playlists on the phone, read once and again after each sync, and the sync itself. */
export function LibraryProvider({ children }: { children: ReactNode }) {
  const [songs, setSongs] = useState<Songs>({ status: 'loading' });
  const read = useCallback(() => {
    readSongs().then(setSongs, (error: unknown) => {
      console.warn('[library] not read', error);
      setSongs((before) =>
        before.status === 'ready' ? before : { status: 'failed' },
      );
    });
  }, []);
  useEffect(read, [read]);
  const sync = useSync(read);

  const library = { songs, sync };
  return <LibraryContext value={library}>{children}</LibraryContext>;
}
