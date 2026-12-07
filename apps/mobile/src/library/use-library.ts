import { createContext, use } from 'react';

import type { Find } from '@/library/browse';
import type { useSync } from '@/sync/use-sync';

export type Songs =
  | { status: 'loading' | 'failed' }
  | { status: 'ready'; count: number; find: Find };

export type Library = { songs: Songs; sync: ReturnType<typeof useSync> };

export const LibraryContext = createContext<Library | null>(null);

export function useLibrary() {
  const value = use(LibraryContext);
  if (!value)
    throw new Error('useLibrary is only available under LibraryProvider');
  return value;
}
