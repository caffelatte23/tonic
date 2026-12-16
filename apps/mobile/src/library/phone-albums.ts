import type { PhoneSong } from '@/library/phone-music';

export const normalize = (tag: string | null) =>
  tag?.normalize('NFKC').trim().toLowerCase();

export function groupPhoneAlbums(songs: PhoneSong[]): PhoneSong[] {
  const result = songs.slice();
  const groups = new Map<string, number[]>();
  for (const [i, song] of songs.entries()) {
    const album = normalize(song.album);
    if (!album || song.relativePath === null) continue;
    const path = song.relativePath.replace(/\/$/, '');
    const start = path.lastIndexOf('/') + 1;
    const disc = /^(?:disc|cd)\s*(\d+)$/i.exec(path.slice(start));
    const folder = disc ? path.slice(0, start) : path + '/';
    if (disc && song.discNo === null && Number(disc[1]) > 0)
      result[i] = { ...song, discNo: Number(disc[1]) };
    const key = JSON.stringify([song.volume, folder, album]);
    const group = groups.get(key);
    if (group) group.push(i);
    else groups.set(key, [i]);
  }

  for (const indices of groups.values()) {
    const artists = new Set<string>();
    const tracks = new Set<string>();
    let tagged = false;
    for (const i of indices) {
      const song = result[i]!;
      const albumArtist = normalize(song.albumArtist);
      if (albumArtist) tagged = true;
      const artist = albumArtist || normalize(song.artist);
      if (artist) artists.add(artist);
      if (song.trackNo !== null)
        tracks.add(`${song.discNo ?? 1}:${song.trackNo}`);
    }
    if (artists.size < 2 || (tagged && tracks.size !== indices.length))
      continue;
    for (const i of indices)
      result[i] = { ...result[i]!, albumArtist: '複数のアーティスト' };
  }
  return result;
}
