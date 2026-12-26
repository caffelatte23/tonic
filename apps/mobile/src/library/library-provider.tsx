import {
  useCallback,
  useEffect,
  useEffectEvent,
  useState,
  useMemo,
  type ReactNode,
} from 'react';
import { Alert, Platform } from 'react-native';

import { finder, type BrowseView } from '@/library/browse';
import { mergeSongs, type PhoneSong } from '@/library/phone-music';
import { allDrafts, allPlaylists, allSongs } from '@/library/songs';
import { LibraryContext, type Songs } from '@/library/use-library';
import { usePhoneMusic } from '@/library/use-phone-music';
import { player } from '@/player/use-player';
import { useSync } from '@/sync/use-sync';

import { editTags } from './tag-edit';

// shows in logcat (ReactNativeJS), release builds included
const logSince = (started: number, what: string) =>
  console.log(
    `[library] ${what} ${Math.round(performance.now() - started)} ms`,
  );

type Synced = {
  drafts: Awaited<ReturnType<typeof allDrafts>>;
  tracks: Awaited<ReturnType<typeof allSongs>>;
  playlists: Awaited<ReturnType<typeof allPlaylists>>;
};
function librarySongs(
  synced: Synced | 'loading' | 'failed',
  phone: PhoneSong[],
): Songs {
  if (typeof synced === 'string') return { status: synced };
  const started = performance.now();
  const tracks = mergeSongs(synced.tracks, phone);
  const playlists = synced.playlists;
  const count = tracks.length;
  const find = finder(tracks, playlists, synced.drafts);
  logSince(started, `index ${count} songs`);

  const sorted = new Set<BrowseView>();
  return {
    status: 'ready',
    // unmerged, so a queued phone song plays on when a sync brings the same song
    playable: [...synced.tracks, ...phone],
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
  const [synced, setSynced] = useState<Synced | 'loading' | 'failed'>(
    'loading',
  );
  const phone = usePhoneMusic();
  const songs = useMemo(
    () => librarySongs(synced, phone.songs),
    [synced, phone.songs],
  );
  const read = useCallback(() => {
    const started = performance.now();
    Promise.all([allSongs(), allPlaylists(), allDrafts()]).then(
      ([tracks, playlists, drafts]) => {
        logSince(started, `${tracks.length} songs read`);
        setSynced({ tracks, playlists, drafts });
      },
      (error: unknown) => {
        console.warn('[library] not read', error);
        setSynced((before) => (typeof before === 'string' ? 'failed' : before));
      },
    );
  }, []);
  useEffect(read, [read]);
  const sync = useSync(read, phone.songs);

  useEffect(() => {
    if (songs.status === 'ready') player.refresh(songs.playable);
  }, [songs]);
  const library = {
    songs,
    sync,
    phone,
    read,
    drafts: typeof synced === 'string' ? [] : synced.drafts,
  };
  const recover = useEffectEvent(() => editTags({ phone, sync }));
  useEffect(() => {
    if (
      phone.status === 'ready' &&
      Platform.OS === 'android' &&
      Number(Platform.Version) >= 30
    )
      void recover().then(
        (result) => {
          if (result) Alert.alert(result);
        },
        () => Alert.alert('書き換えを確認できませんでした。'),
      );
  }, [phone.status]);
  return <LibraryContext value={library}>{children}</LibraryContext>;
}
