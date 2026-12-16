import { groupAlbums } from '@tonic/core/tags';

import type { PhoneSong } from '@/library/phone-music';
export { normalizeAlbumTag as normalize } from '@tonic/core/tags';
export function groupPhoneAlbums(songs: PhoneSong[]): PhoneSong[] {
  return groupAlbums(songs, (song) => ({
    root: song.volume,
    folder: song.relativePath,
  })).map(({ derivedAlbumArtist, derivedDiscNo, ...song }) => ({
    ...song,
    albumArtist: derivedAlbumArtist ?? song.albumArtist,
    discNo: song.discNo ?? derivedDiscNo ?? null,
  }));
}
