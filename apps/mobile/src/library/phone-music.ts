import { missingSongs } from '@tonic/core/sync';

import { groupPhoneAlbums } from '@/library/phone-albums';
import { selectedSongs, type PhoneChoice } from '@/library/phone-folders';

import type { StoredSong } from '@/library/songs';

export type PhoneSong = Omit<
  StoredSong,
  'pcId' | 'id' | 'location' | 'hash' | 'format' | 'size'
> & {
  id: string;
  volume: string;
  fileTags?: Pick<StoredSong, 'albumArtist' | 'discNo'>;
  coverKey: string;
  dateModified?: number;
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

export type Mp4 = Pick<PhoneSong, 'volume' | 'relativePath' | 'uri'>;
export function mp4Scope(choice: PhoneChoice) {
  if (choice.mode === 'all') return null;
  return choice.mode === 'off' ? [] : choice.folders;
}
export function mp4RenameResult(total: number, renamed: number) {
  return `${renamed} 曲の名前を変えました。${total - renamed} 曲はスキップしました。`;
}

export function mp4Notice(files: Mp4[], choice: PhoneChoice) {
  const matches = selectedSongs(files, choice);
  return matches.length
    ? {
        matches,
        text:
          '拡張子が .mp4 の曲が ' +
          matches.length +
          ' 曲あります。.m4a に変えると取り込めます',
      }
    : null;
}
