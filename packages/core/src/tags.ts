import type { TrackTags } from './model.ts';

/** The part of music-metadata's result this reads; its `IAudioMetadata` fits as is. */
export type ParsedMetadata = {
  common: {
    title?: string;
    artist?: string;
    albumArtist?: string;
    album?: string;
    trackNumber?: number;
    discNumber?: number;
    year?: number;
    genres?: string[];
  };
  format: {
    duration?: number;
    sampleRate?: number;
    bitsPerSample?: number;
    lossless?: boolean;
  };
};

// some MP4 taggers end each text with a NUL, which trim() keeps
const text = (value: string | undefined) =>
  value?.replaceAll('\0', ' ').trim() || null;
const positive = (value: number | undefined) =>
  value && Number.isFinite(value) && value > 0 ? value : null;

export function toTrackTags(
  { common, format }: ParsedMetadata,
  relPath: string,
): TrackTags {
  const name = relPath.slice(relPath.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return {
    title: text(common.title) ?? (dot > 0 ? name.slice(0, dot) : name),
    artist: text(common.artist),
    albumArtist: text(common.albumArtist),
    album: text(common.album),
    trackNo: positive(common.trackNumber),
    discNo: positive(common.discNumber),
    year: positive(common.year),
    genre: text(common.genres?.[0]),
    durationMs: Math.round((format.duration ?? 0) * 1000),
    sampleRate: positive(format.sampleRate),
    bitDepth: format.lossless === true ? positive(format.bitsPerSample) : null,
  };
}

export function audioFormatLabel({
  format,
  bitDepth,
  sampleRate,
}: Pick<TrackTags, 'bitDepth' | 'sampleRate'> & { format: string }) {
  const name = format.toUpperCase();
  if (sampleRate === null) return name;
  const kHz = sampleRate / 1000;
  return bitDepth === null ? `${name} ${kHz}` : `${name} ${bitDepth}/${kHz}`;
}

/**
 * Albums and artists are not tables: they are derived from the tags, so a tag edit can never leave them stale.
 * Same album name under a different album artist is a different album. Null when the song has no album.
 */
export function albumKey(tags: AlbumTags): string | null {
  if (!tags.album) return null;
  return `${tags.derivedAlbumArtist ?? tags.albumArtist ?? tags.artist ?? ''}\u0000${tags.album}`;
}

export type AlbumTags = Pick<TrackTags, 'album' | 'albumArtist' | 'artist'> &
  AlbumHints;
export const plainAlbumKey = ({ album, albumArtist, artist }: AlbumTags) =>
  albumKey({ album, albumArtist, artist });
export const normalizeAlbumTag = (tag: string | null) =>
  tag?.normalize('NFKC').trim().toLowerCase();

export type AlbumHints = {
  derivedAlbumArtist?: string;
  derivedDiscNo?: number;
};
export function groupAlbums<
  T extends Pick<
    TrackTags,
    'album' | 'artist' | 'albumArtist' | 'trackNo' | 'discNo'
  >,
>(
  songs: readonly T[],
  location: (song: T) => { root: string; folder: string | null },
): (T & AlbumHints)[] {
  const result: (T & AlbumHints)[] = songs.slice();
  const groups = new Map<string, number[]>();
  for (const [i, song] of songs.entries()) {
    const album = normalizeAlbumTag(song.album);
    const { root, folder: relativePath } = location(song);
    if (!album || relativePath === null) continue;
    const path = relativePath.replace(/\/$/, '');
    const start = path.lastIndexOf('/') + 1;
    const disc = /^(?:disc|cd)\s*(\d+)$/i.exec(path.slice(start));
    const folder = disc ? path.slice(0, start) : path + '/';
    if (disc && song.discNo === null && Number(disc[1]) > 0)
      result[i] = { ...song, derivedDiscNo: Number(disc[1]) };
    const key = JSON.stringify([root, folder, album]);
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
      const albumArtist = normalizeAlbumTag(song.albumArtist);
      if (albumArtist) tagged = true;
      const artist = albumArtist || normalizeAlbumTag(song.artist);
      if (artist) artists.add(artist);
      if (song.trackNo !== null)
        tracks.add(`${song.discNo ?? song.derivedDiscNo ?? 1}:${song.trackNo}`);
    }
    if (artists.size < 2 || (tagged && tracks.size !== indices.length))
      continue;
    for (const i of indices)
      result[i] = { ...result[i]!, derivedAlbumArtist: '複数のアーティスト' };
  }
  return result;
}
