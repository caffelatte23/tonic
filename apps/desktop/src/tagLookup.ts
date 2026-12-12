import {
  maxDiscNo,
  maxTrackNo,
  maxYear,
  type TagEdit,
  type TrackRow,
} from './preload/bridge.ts';

import type { TrackId } from '@tonic/core';

export type LookupQuery = { album: string; artist: string };
export type LookupField = keyof Omit<TagEdit, 'cover' | 'renumberTracks'>;
export type LookupKey = LookupField | 'cover';
export type LookupValues = Partial<Record<LookupField, string | number>>;

export const tagFields = [
  ['title', 'タイトル'],
  ['artist', 'アーティスト'],
  ['albumArtist', 'アルバムアーティスト'],
  ['album', 'アルバム'],
  ['year', '年', maxYear],
  ['genre', 'ジャンル'],
  ['discNo', 'ディスク番号', maxDiscNo],
  ['trackNo', '曲番号', maxTrackNo],
] as const satisfies readonly (readonly [LookupField, string, number?])[];

export type LookupTrack = Pick<TrackRow, LookupField | 'id' | 'durationMs'> & {
  taggedTitle: string | null;
  hasCover: boolean;
  readable: boolean;
};

export type LookupChange = {
  field: LookupKey;
  current: string | number | null;
  proposed: string | number;
};

export type LookupSong = {
  id: TrackId;
  title: string;
  changes: LookupChange[] | null;
  hasCover: boolean;
};

export type LookupCandidate = {
  id: string;
  title: string;
  artist: string;
  date: string;
  country: string;
  disambiguation: string;
  media: { count: number; format: string }[];
  songs: LookupSong[];
};

export type LookupResults = {
  candidates: LookupCandidate[];
  unavailable: number;
};

export type LookupEdit = { id: TrackId; edit: LookupValues; cover?: true };
export type LookupChoice = ReadonlyMap<TrackId, ReadonlySet<LookupKey>>;

export function initialLookupChoice(songs: LookupSong[]): LookupChoice {
  return new Map(
    songs.map(({ id, changes }) => [
      id,
      new Set(
        changes
          ?.filter(({ current }) => current === null)
          .map(({ field }) => field),
      ),
    ]),
  );
}

export function pickedLookupEdits(
  songs: LookupSong[],
  choice: LookupChoice,
  coverAvailable: boolean,
): LookupEdit[] {
  return songs.flatMap(({ id, changes }) => {
    const picked = choice.get(id);
    if (!picked || !changes) return [];
    const edit = Object.fromEntries(
      changes
        .filter(({ field }) => picked.has(field))
        .map(({ field, proposed }) => [field, proposed]),
    );
    if (coverAvailable && picked.has('cover'))
      return [{ id, edit, cover: true as const }];
    return Object.keys(edit).length ? [{ id, edit }] : [];
  });
}
