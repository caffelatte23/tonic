import type { PhoneSong } from '@/library/phone-music';
import type { PcId, TrackId } from '@tonic/core/sync';

export type SongId = { id: TrackId; pcId: PcId | null };

export const songKey = (song: SongId | Pick<PhoneSong, 'volume' | 'id'>) =>
  'pcId' in song
    ? `${song.pcId ?? ''}:${song.id}`
    : `phone:${song.volume}:${song.id}`;
