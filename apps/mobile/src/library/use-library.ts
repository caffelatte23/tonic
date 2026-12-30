import { createContext, use } from 'react';

import type { Find } from '@/library/browse';
import type { Song } from '@/library/phone-music';
import type { usePhoneMusic } from '@/library/use-phone-music';
import type { useSync } from '@/sync/use-sync';

export type Songs =
  | { status: 'loading' | 'failed' }
  | { status: 'ready'; playable: Song[]; count: number; find: Find };

export type Library = {
  read: () => void;
  drafts: import('@/library/songs').Draft[];
  playlists: import('@/library/songs').StoredPlaylist[];
  phone: ReturnType<typeof usePhoneMusic>;
  songs: Songs;
  sync: ReturnType<typeof useSync>;
};

export const LibraryContext = createContext<Library | null>(null);

export function useLibrary() {
  const value = use(LibraryContext);
  if (!value)
    throw new Error('useLibrary is only available under LibraryProvider');
  return value;
}
