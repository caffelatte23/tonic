import {
  phoneSongKey,
  type PhonePlaylist,
  type SongTags,
} from '@tonic/core/sync';

import { songKey, type SongId } from '@/library/song-id';

import type { StoredPlaylist } from '@/library/songs';

/** The PC picks a smart playlist's songs, and an edit needs to know its PC. */
export const canEdit = (playlist: StoredPlaylist) =>
  playlist.smart === false && playlist.pcId !== null;
/** Of these songs, the ones that this playlist's PC has. */
export const onPcOf = (
  { pcId }: StoredPlaylist,
  songs: readonly (SongId | SongTags)[],
) =>
  songs.flatMap((song) =>
    'pcId' in song && song.pcId === pcId ? [song.id] : [],
  );
type Entry = PhonePlaylist['songs'][number];
export const entryKey = (song: Entry) =>
  'id' in song ? songKey(song) : phoneSongKey(song);
export const unique = (songs: Entry[]) => [
  ...new Map(songs.map((song) => [entryKey(song), song])).values(),
];
export function entry(song: SongId | SongTags): Entry {
  if ('pcId' in song) return { id: song.id, pcId: song.pcId };
  const {
    title,
    artist,
    album,
    albumArtist,
    trackNo,
    discNo,
    durationMs,
    missingTitle,
  } = song;
  return {
    title,
    artist,
    album,
    albumArtist,
    trackNo,
    discNo,
    durationMs,
    missingTitle,
  };
}
