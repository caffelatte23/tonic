import { groupPhoneAlbums, normalize } from '@/library/phone-albums';
import { selectedSongs, type PhoneChoice } from '@/library/phone-folders';

import type { StoredSong } from '@/library/songs';

export type PhoneSong = Omit<
  StoredSong,
  'pcId' | 'id' | 'location' | 'hash' | 'format' | 'size'
> & {
  id: string;
  volume: string;
  coverKey: string;
  missingTitle?: boolean;
  uri: string;
  relativePath: string | null;
  format: string;
  size: number | null;
};
export type Song = StoredSong | PhoneSong;
export const isSynced = (song: Song): song is StoredSong => 'pcId' in song;

function tags(song: Song) {
  const fields = [song.title, song.artist, song.album].map(normalize);
  return fields.every(Boolean) ? JSON.stringify(fields) : null;
}

// Index a number under itself and a wildcard. Missing phone numbers query the wildcard.
const indexKeys = (n: number | null) => [n, '*'];
const lookupKeys = (n: number | null) => (n === null ? ['*'] : [n, null]);
const tolerance = 2000;

export function mergeSongs(synced: StoredSong[], phone: PhoneSong[]): Song[] {
  if (!phone.length) return synced;
  const index = new Map<string, { min: number; max: number }>();
  for (const song of synced) {
    const key = tags(song);
    if (!key) continue;
    const ms = song.durationMs;
    for (const track of indexKeys(song.trackNo)) {
      for (const disc of indexKeys(song.discNo)) {
        const id = `${key}:${track}:${disc}:${Math.floor(ms / tolerance)}`;
        const range = index.get(id);
        if (!range) index.set(id, { min: ms, max: ms });
        else {
          range.min = Math.min(range.min, ms);
          range.max = Math.max(range.max, ms);
        }
      }
    }
  }
  return [
    ...synced,
    ...phone.filter((song) => {
      if (song.missingTitle) return true;
      const key = tags(song);
      if (!key) return true;
      const ms = song.durationMs;
      // Every duration in the same bucket matches. Only the nearest edge matters on either side.
      const bucket = Math.floor(ms / tolerance);
      for (const track of lookupKeys(song.trackNo)) {
        for (const disc of lookupKeys(song.discNo)) {
          const prefix = `${key}:${track}:${disc}:`;
          for (let i = bucket - 1; i <= bucket + 1; i++) {
            const range = index.get(prefix + i);
            if (
              range &&
              range.max >= ms - tolerance &&
              range.min <= ms + tolerance
            )
              return false;
          }
        }
      }
      return true;
    }),
  ];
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
