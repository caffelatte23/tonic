import type { AudioFormat, TrackId, TrackTags } from '@tonic/core';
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
};

export type LibraryView = { roots: string[]; tracks: TrackRow[] };

/** What the player reports; the position about four times a second while it moves. */
export type PlayerView = {
  /** The song playing or about to, or null when nothing is queued. */
  trackId: TrackId | null;
  paused: boolean;
  positionMs: number;
  durationMs: number;
  error: string | null;
};

/** A one-time pairing code: `url` is what the QR code holds, `svg` draws it. */
export type PairingQr = { url: string; svg: string; expiresAt: number };

/** What the preload exposes to the renderer as `window.tonic`. */
export type Bridge = {
  initialTheme: ThemePreference;
  setTheme(pref: ThemePreference): Promise<void>;
  library(): Promise<LibraryView>;
  /** Opens the folder picker and scans the chosen folder. Resolves with an error message, or null. */
  addFolder(): Promise<string | null>;
  /** Calls `listener` whenever songs were added, changed or removed; returns the unsubscribe. */
  onLibraryChanged(listener: () => void): () => void;
  /** Plays `ids[index]`, then the rest of `ids` in order. */
  play(ids: TrackId[], index: number): Promise<void>;
  toggle(): Promise<void>;
  seek(ms: number): Promise<void>;
  next(): Promise<void>;
  prev(): Promise<void>;
  /** Calls `listener` with the latest view now (if any) and on every change; returns the unsubscribe. */
  onPlayer(listener: (view: PlayerView) => void): () => void;

  /** Names of the paired phones. */
  pairedDevices(): Promise<string[]>;
  /** Issues a new pairing code; the one shown before stops working. */
  pairingQr(): Promise<PairingQr>;
  /** Calls `listener` when a phone pairs; returns the unsubscribe. */
  onPaired(listener: () => void): () => void;
};

declare global {
  interface Window {
    tonic: Bridge;
  }
}
