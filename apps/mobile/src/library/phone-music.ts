import { missingSongs } from '@tonic/core/sync';

import { groupPhoneAlbums } from '@/library/phone-albums';

import type { StoredSong } from '@/library/songs';

export type PhoneSong = Omit<
  StoredSong,
  'pcId' | 'id' | 'location' | 'hash' | 'format' | 'size'
> & {
  id: string;
  volume: string;
  coverKey: string;
  missingTitle?: boolean;
  fileName?: string | null;
  uri: string;
  relativePath: string | null;
  format: string;
  size: number | null;
};
export type Song = StoredSong | PhoneSong;
export const isSynced = (song: Song): song is StoredSong => 'pcId' in song;

export function mergeSongs(synced: StoredSong[], phone: PhoneSong[]): Song[] {
  if (!phone.length) return synced;
  const missing = missingSongs(synced, phone);
  return [...synced, ...phone.filter((_, i) => missing[i])];
}

export type Scan = { stamp: string | null; songs: PhoneSong[] };
export type PhoneMusic = Scan & {
  status: 'off' | 'denied' | 'ready' | 'failed';
};
export const off: PhoneMusic = { status: 'off', stamp: null, songs: [] };

export async function readPhoneMusic(
  previous: PhoneMusic,
  allowed: () => Promise<boolean>,
  read: (stamp: string | null) => Promise<Scan | null>,
): Promise<PhoneMusic> {
  try {
    if (!(await allowed())) return { ...off, status: 'denied' };
    const scan = await read(previous.stamp);
    return scan
      ? { ...scan, songs: groupPhoneAlbums(scan.songs), status: 'ready' }
      : previous;
  } catch {
    // the songs stay, or a passing failure would take them out of the queue
    return { ...previous, stamp: null, status: 'failed' };
  }
}
