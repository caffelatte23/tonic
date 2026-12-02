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
};

export type LibraryView = { roots: string[]; tracks: TrackRow[] };

/** What the preload exposes to the renderer as `window.tonic`. */
export type Bridge = {
  initialTheme: ThemePreference;
  setTheme(pref: ThemePreference): Promise<void>;
  library(): Promise<LibraryView>;
  /** Opens the folder picker and scans the chosen folder. Resolves with an error message, or null. */
  addFolder(): Promise<string | null>;
  /** Calls `listener` whenever songs were added, changed or removed; returns the unsubscribe. */
  onLibraryChanged(listener: () => void): () => void;
};

declare global {
  interface Window {
    tonic: Bridge;
  }
}
