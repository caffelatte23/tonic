import {
  phoneSongKey,
  type PhonePlaylist,
  type SongTags,
} from '@tonic/core/sync';

import { songKey, type SongId } from '@/library/song-id';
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
