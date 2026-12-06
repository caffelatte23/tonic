import type {
  AudioFormat,
  PlaylistId,
  SmartQuery,
  SyncSelection,
  TrackId,
  TrackTags,
} from '@tonic/core';
import type { PhoneStorage } from '@tonic/core/sync';
import type { ThemePreference } from '@tonic/tokens';

export type TrackRow = Pick<
  TrackTags,
  | 'title'
  | 'artist'
  | 'albumArtist'
  | 'album'
  | 'trackNo'
  | 'discNo'
  | 'genre'
  | 'durationMs'
> & {
  id: TrackId;
  format: AudioFormat;
  /** The music folder the file is in, as the user added it. */
  root: string;
  /** The file's folder relative to `root`, `/`-separated; `''` for the root itself. */
  folder: string;
  /** Plays recorded for the song; skips do not count. */
  playCount: number;
  /** epoch ms of the latest play, or null if never played. */
  lastPlayedAt: number | null;
  /** epoch ms the song came into the library. */
  addedAt: number;
  /** The file's size in bytes. */
  size: number;
};

export type PlaylistRow = {
  id: PlaylistId;
  name: string;
  /** In playlist order; a song appears at most once. Always empty for a smart playlist. */
  trackIds: TrackId[];
} & (
  | { smart: false; rule: null }
  /** `rule` is null when the stored one could not be read. */
  | { smart: true; rule: SmartQuery | null }
);

/** `playlists` in the order they were made. */
export type LibraryView = {
  roots: string[];
  tracks: TrackRow[];
  playlists: PlaylistRow[];
};

/** The longest playlist name, in characters. */
export const maxPlaylistName = 100;

export type Cover = { mime: 'image/jpeg' | 'image/png'; data: Uint8Array };

/** The highest track number a tag edit takes: music-metadata reads only the low byte of an M4A one. */
export const maxTrackNo = 255;

/** Only the fields the user changed: an absent field keeps each song's own value. `''` and null clear. */
export type TagEdit = {
  title?: string;
  artist?: string;
  album?: string;
  trackNo?: number | null;
  cover?: Cover | null;
};

/** A song whose file was left as it was, and why. */
export type TagEditError = { id: TrackId; error: string };

/** What the player reports; the position about four times a second while it moves. */
export type PlayerView = {
  /** The song playing or about to, or null when nothing is queued. */
  trackId: TrackId | null;
  paused: boolean;
  positionMs: number;
  durationMs: number;
  error: string | null;
};

export const repeats = ['off', 'all', 'one'] as const;
export type Repeat = (typeof repeats)[number];

/** The play queue, sent when it changes. */
export type QueueView = {
  list: readonly TrackId[];
  /** Where the current song is in `list`; -1 when nothing is queued. */
  index: number;
  repeat: Repeat;
  shuffle: boolean;
};

/** What a phone last said about its storage, and when (epoch ms) the PC heard it. */
export type StorageReport = PhoneStorage & { at: number };
/** A paired phone; `storage` is null until it first reports it. */
export type PairedDevice = { name: string; storage: StorageReport | null };

/** A one-time pairing code: `url` is what the QR code holds, `svg` draws it. */
export type PairingQr = { url: string; svg: string; expiresAt: number };

/** What the preload exposes to the renderer as `window.tonic`. */
export type Bridge = {
  initialTheme: ThemePreference;
  setTheme(pref: ThemePreference): Promise<void>;
  library(): Promise<LibraryView>;
  /** Opens the folder picker and scans the chosen folder. Resolves with an error message, or null. */
  addFolder(): Promise<string | null>;
  /** Writes `edit` into each song's file; resolves with the songs left as they were. The list follows through onLibraryChanged. */
  editTags(ids: TrackId[], edit: TagEdit): Promise<TagEditError[]>;
  /** Opens the image picker. Null when cancelled, a message when the image is not a JPEG or PNG. */
  pickCover(): Promise<Cover | string | null>;
  /** A new playlist with `trackIds` in it; `name` is trimmed and must be 1 to `maxPlaylistName` characters. */
  createPlaylist(name: string, trackIds: TrackId[]): Promise<PlaylistId>;
  /** A smart playlist; its songs are what `query` picks from the library, worked out by the reader. */
  createSmartPlaylist(name: string, query: SmartQuery): Promise<PlaylistId>;
  /** A smart playlist's new rule; a manual playlist is left alone. */
  setSmartQuery(id: PlaylistId, query: SmartQuery): Promise<void>;
  renamePlaylist(id: PlaylistId, name: string): Promise<void>;
  /** The playlist's whole new order; adding, moving and removing songs all send it. */
  setPlaylistTracks(id: PlaylistId, trackIds: TrackId[]): Promise<void>;
  /** The songs stay in the library. */
  deletePlaylist(id: PlaylistId): Promise<void>;
  /** Calls `listener` whenever songs or playlists were added, changed or removed; returns the unsubscribe. */
  onLibraryChanged(listener: () => void): () => void;
  /** Plays `ids[index]`, then the rest of `ids` in order, or shuffled when shuffle is on. */
  play(ids: TrackId[], index: number): Promise<void>;
  toggle(): Promise<void>;
  seek(ms: number): Promise<void>;
  next(): Promise<void>;
  prev(): Promise<void>;
  /** Puts the songs right after the current one; with nothing playing, plays them. */
  playNext(ids: TrackId[]): Promise<void>;
  /** Moves the queue entry at `from` to `to`. */
  moveInQueue(from: number, to: number): Promise<void>;
  /** Takes the entry at `index` out of the queue; the current song stays. */
  removeFromQueue(index: number): Promise<void>;
  setRepeat(repeat: Repeat): Promise<void>;
  setShuffle(on: boolean): Promise<void>;
  /** Calls `listener` with the latest view now (if any) and on every change; returns the unsubscribe. */
  onPlayer(listener: (view: PlayerView) => void): () => void;
  /** Same, for the queue. */
  onQueue(listener: (view: QueueView) => void): () => void;

  /** The paired phones. */
  pairedDevices(): Promise<PairedDevice[]>;
  /** Issues a new pairing code; the one shown before stops working. */
  pairingQr(): Promise<PairingQr>;
  /** Calls `listener` when a phone pairs; returns the unsubscribe. */
  onPaired(listener: () => void): () => void;
  /** Calls `listener` when a phone reports its storage; returns the unsubscribe. */
  onStorage(listener: () => void): () => void;
  /** What the user chose to send to the phone. */
  syncSelection(): Promise<SyncSelection>;
  setSyncSelection(selection: SyncSelection): Promise<void>;
};

declare global {
  interface Window {
    tonic: Bridge;
  }
}
