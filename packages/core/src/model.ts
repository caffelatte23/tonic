/** Assigned by the PC's DB (AUTOINCREMENT, never reused). */
export type TrackId = number & { __brand: 'TrackId' };
/** Assigned by the PC's DB (AUTOINCREMENT, never reused). */
export type PlaylistId = number & { __brand: 'PlaylistId' };
/** One counter for the whole library; a row takes the next value each time it reaches a new syncable state. */
export type Seq = number & { __brand: 'Seq' };
/** sha256 of the whole file, hex. Only used to detect changes and moves, and to verify downloads. */
export type ContentHash = string & { __brand: 'ContentHash' };

export const audioFormats = ['flac', 'mp3', 'm4a', 'opus'] as const;
export type AudioFormat = (typeof audioFormats)[number];

/** The extension decides the format; anything else is not a song. An .mp4 is an .m4a that may also hold video. */
export function formatOf(path: string): AudioFormat | null {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'mp4') return 'm4a';
  return (audioFormats as readonly string[]).includes(ext)
    ? (ext as AudioFormat)
    : null;
}

/** What a song shows, taken from its tags. The phone receives this same shape. */
export type TrackTags = {
  /** The file name without its extension when the tag is missing. */
  title: string;
  artist: string | null;
  albumArtist: string | null;
  album: string | null;
  trackNo: number | null;
  discNo: number | null;
  year: number | null;
  genre: string | null;
  durationMs: number;
};

/** One file found by walking a root: stat only, the contents are not read. `relPath` uses `/`. */
export type ScannedFile = { relPath: string; size: number; mtimeMs: number };

/**
 * A file whose tags were read. `hash` is null except for files hashed on the spot to detect a move;
 * every other hash is filled in later, one file at a time, in the background.
 */
export type ReadFile = ScannedFile & {
  format: AudioFormat;
  tags: TrackTags;
  hash: ContentHash | null;
};

/** A live track as the DB knows it, which a scan compares against. */
export type IndexedTrack = ScannedFile & {
  id: TrackId;
  hash: ContentHash | null;
};

export type LibraryOp =
  /** seq advances only when the hash is known; otherwise when it lands. */
  | { type: 'add'; file: ReadFile }
  /** size or mtime changed: new tags now, hash cleared, seq advances when the new hash lands. */
  | { type: 'update'; id: TrackId; file: ReadFile }
  /** a vanished track and a new file share a hash: keep the id, seq advances. */
  | { type: 'move'; id: TrackId; file: ScannedFile }
  /** tombstone: the row stays with `removedAt` set, seq advances. */
  | { type: 'remove'; id: TrackId };

export type PlayEvent = {
  /** UUID set by the sender, so the PC counts a resent event once. */
  id: string;
  trackId: TrackId;
  kind: 'play' | 'skip';
  /** epoch ms */
  at: number;
  source: 'pc' | 'phone';
};
