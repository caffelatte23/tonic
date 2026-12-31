import {
  phoneSongKey,
  type PhonePlaylist,
  type SongTags,
} from '@tonic/core/sync';

import { songKey, type SongId } from '@/library/song-id';

import type { PlaylistSong } from '@/library/schema';
import type { StoredPlaylist } from '@/library/songs';

/** The PC picks a smart playlist's songs, and an edit needs to know its PC. */
export const canEdit = (playlist: StoredPlaylist) =>
  playlist.smart === false && playlist.pcId !== null;
/** Of these songs, the ones to save in this playlist. Those that came with the phone go by tags; the PC looks them up. */
export const playlistSongs = (
  { pcId }: StoredPlaylist,
  songs: readonly (SongId | SongTags)[],
): PlaylistSong[] =>
  songs.flatMap((song): PlaylistSong[] => {
    if (!('pcId' in song)) return [phoneSongKey(song)];
    return song.pcId === pcId ? [song.id] : [];
  });
/** The songs of a playlist from a PC, as the sheet edits them. */
export const playlistEntries = ({ trackIds, pcId }: StoredPlaylist): Entry[] =>
  trackIds.map((song) =>
    typeof song === 'string'
      ? entry(JSON.parse(song) as SongTags)
      : { id: song, pcId },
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
