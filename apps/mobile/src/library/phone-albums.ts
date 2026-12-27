import { groupAlbums } from '@tonic/core/tags';

import type { PhoneSong } from '@/library/phone-music';

export function groupPhoneAlbums(songs: PhoneSong[]): PhoneSong[] {
  return groupAlbums(songs, (song) => ({
    root: song.volume,
    folder: song.relativePath,
  })).map(({ derivedAlbumArtist, derivedDiscNo, ...song }) => {
    if (!derivedAlbumArtist && !derivedDiscNo) return song;
    const { albumArtist, discNo } = song;
    return {
      ...song,
      fileTags: song.fileTags ?? { albumArtist, discNo },
      albumArtist: derivedAlbumArtist ?? albumArtist,
      discNo: discNo ?? derivedDiscNo ?? null,
    };
  });
}
