import type { PcId, TrackId } from '@tonic/core/sync';

export type SongId = { id: TrackId; pcId: PcId | null };

export const songKey = ({ id, pcId }: SongId) => `${pcId ?? ''}:${id}`;
