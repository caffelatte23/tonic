import type { AudioFormat, TrackTags } from './model.ts';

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
}: Pick<TrackTags, 'bitDepth' | 'sampleRate'> & { format: AudioFormat }) {
  const name = format.toUpperCase();
  if (sampleRate === null) return name;
  const kHz = sampleRate / 1000;
  return bitDepth === null ? `${name} ${kHz}` : `${name} ${bitDepth}/${kHz}`;
}

/**
 * Albums and artists are not tables: they are derived from the tags, so a tag edit can never leave them stale.
 * Same album name under a different album artist is a different album. Null when the song has no album.
 */
export function albumKey(
  tags: Pick<TrackTags, 'album' | 'albumArtist' | 'artist'>,
): string | null {
  if (!tags.album) return null;
  return `${tags.albumArtist ?? tags.artist ?? ''}\u0000${tags.album}`;
}
