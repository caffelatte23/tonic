import * as v from 'valibot';

import type { LookupEdit, LookupQuery, LookupResults } from '../tagLookup.ts';
import type {
  AudioFormat,
  CoverArt,
  PlaylistId,
  Repeat,
  SmartQuery,
  SyncSelection,
  TrackId,
  AlbumHints,
  TrackTags,
} from '@tonic/core';
import type { PhoneStorage, SyncProgress } from '@tonic/core/sync';
import type { ThemePreference } from '@tonic/tokens';

export type TrackRow = Pick<
  TrackTags,
  | 'title'
  | 'artist'
  | 'albumArtist'
  | 'album'
  | 'trackNo'
  | 'discNo'
  | 'year'
  | 'genre'
  | 'durationMs'
  | 'sampleRate'
  | 'bitDepth'
> &
  AlbumHints & {
    id: TrackId;
    format: AudioFormat;
    cover: CoverArt | null;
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
  lastCheckedAt: number | null;
  roots: string[];
  tracks: TrackRow[];
  playlists: PlaylistRow[];
};

export type ImportProgress = {
  folder: string;
  /** Null while discovering files, otherwise the fraction read (0–1). */
  fraction: number | null;
};

/** The longest playlist name, in characters. */
export { maxPlaylistName } from '@tonic/core/sync';

export type Cover = { mime: 'image/jpeg' | 'image/png'; data: Uint8Array };

/** music-metadata reads only the low byte of M4A track and disc numbers. */
export const maxTrackNo = 255;
export const maxDiscNo = 255;
export const maxYear = 9999;
export const maxTagTextLength = 1000;

const starts = (data: Uint8Array, magic: number[]) =>
  magic.every((byte, i) => data[i] === byte);

export const invalidCover = 'ジャケットは JPEG か PNG の画像にしてください';

/** A JPEG or PNG cover told by its bytes, whatever type it claims; throws the message the user sees otherwise. */
export function coverOf(data: Uint8Array): Cover {
  if (starts(data, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', data };
  if (starts(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return { mime: 'image/png', data };
  throw new Error(invalidCover);
}

const invalid = (what: string) => `library:edit-tags: ${what}`;
const text = (key: string) =>
  v.pipe(
    v.string(invalid(`${key} is not text`)),
    v.maxLength(
      maxTagTextLength,
      invalid(`${key} must be at most ${maxTagTextLength} characters`),
    ),
    v.trim(),
  );
const number = (key: string, label: string, max: number) =>
  v.nullable(
    v.pipe(
      v.message(
        v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
        invalid(`${key} is not a positive integer`),
      ),
      v.maxValue(max, `${label}は 1〜${max} にしてください`),
    ),
  );

/** Only the fields the user changed: an absent field keeps each song's own value. `''` and null clear. */
export const tagEdit = v.pipe(
  v.strictObject(
    {
      title: v.exactOptional(text('title')),
      artist: v.exactOptional(text('artist')),
      album: v.exactOptional(text('album')),
      albumArtist: v.exactOptional(text('albumArtist')),
      genre: v.exactOptional(text('genre')),
      trackNo: v.exactOptional(number('trackNo', '曲番号', maxTrackNo)),
      renumberTracks: v.exactOptional(v.literal(true)),
      discNo: v.exactOptional(number('discNo', 'ディスク番号', maxDiscNo)),
      year: v.exactOptional(number('year', '年', maxYear)),
      cover: v.exactOptional(
        v.nullable(
          v.pipe(
            v.message(
              v.object({ data: v.instance(Uint8Array) }),
              invalid('cover is not bytes'),
            ),
            v.transform(({ data }) => coverOf(data)),
          ),
        ),
      ),
    },
    // the one message serves both of strictObject's issues: not an object, and a key it does not know
    (issue) =>
      invalid(
        issue.expected === 'never'
          ? `unknown field ${String(issue.input)}`
          : 'wants an edit',
      ),
  ),
  v.check((edit) => Object.keys(edit).length > 0, invalid('nothing to change')),
);
export type TagEdit = v.InferOutput<typeof tagEdit>;

/** The arguments of `editTags`: distinct song ids in editor order, and the requested changes. */
export const tagEditRequest = v.pipe(
  v.tuple([
    v.message(
      v.pipe(
        v.array(
          v.pipe(
            v.number(),
            v.safeInteger(),
            v.transform((id) => id as TrackId),
          ),
        ),
        v.nonEmpty(),
        v.check((ids) => new Set(ids).size === ids.length),
      ),
      invalid('wants distinct song ids'),
    ),
    tagEdit,
  ]),
  v.check(
    ([ids, edit]) =>
      ids.length === 1 || !('title' in edit || 'trackNo' in edit),
    invalid('title and trackNo are for one song'),
  ),
  v.check(
    ([ids, edit]) =>
      !edit.renumberTracks || (ids.length > 1 && ids.length <= maxTrackNo),
    invalid(`renumbering requires 2 to ${maxTrackNo} songs`),
  ),
  v.transform(([ids, edit]) => ({ ids, edit })),
);

/** A song whose file was left as it was, and why. */
export type TagEditError = { id: TrackId; error: string };

/** What the player reports; the position about four times a second while it moves. */
export type PlayerView = {
  volume: number;
  /** The song playing or about to, or null when nothing is queued. */
  trackId: TrackId | null;
  paused: boolean;
  positionMs: number;
  durationMs: number;
  error: string | null;
};

/** Available Windows endpoints, the saved choice and the output applied to mpv. */
export type AudioOutputView = {
  selected: string;
  active: string;
  description?: string;
  devices: { name: string; description: string }[];
};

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

/** One press of 「同期」 on a phone, as last reported. `startedAt` and `at` are the PC's clock, epoch ms. */
export type SyncRun = SyncProgress & {
  device: string;
  startedAt: number;
  at: number;
};

/** A one-time pairing code: `url` is what the QR code holds, `svg` draws it. */
export type PairingQr = { url: string; svg: string; expiresAt: number };

/** What the preload exposes to the renderer as `window.tonic`. */
export type Bridge = {
  initialTheme: ThemePreference;
  setTheme(pref: ThemePreference): Promise<void>;
  library(): Promise<LibraryView>;
  /** Opens the folder picker and scans the chosen folder. Resolves with an error message, or null. */
  pickFolder(): Promise<string | null>;
  addFolder(pickedPath?: string): Promise<string | null>;
  /** Removes a folder in `LibraryView.roots` and its songs from the library; the files stay on disk. */
  removeFolder(path: string): Promise<void>;
  checkFolders(): Promise<void>;
  onImportProgress(
    listener: (progress: ImportProgress | null) => void,
  ): () => void;
  /** Writes `edit` into each song's file; resolves with the songs left as they were. The list follows through onLibraryChanged. */
  editTags(ids: TrackId[], edit: TagEdit): Promise<TagEditError[]>;
  lookupReleases(ids: TrackId[], query: LookupQuery): Promise<LookupResults>;
  previewReleaseCover(releaseId: string): Promise<Cover | null>;
  saveLookupTags(
    releaseId: string,
    edits: LookupEdit[],
  ): Promise<TagEditError[]>;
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
  setVolume(value: number): Promise<void>;
  setAudioDevice(device: string, description?: string): Promise<void>;
  onAudioOutput(listener: (output: AudioOutputView) => void): () => void;
  /** Calls `listener` with the latest view now (if any) and on every change; returns the unsubscribe. */
  onPlayer(listener: (view: PlayerView) => void): () => void;
  /** Same, for the queue. */
  onQueue(listener: (view: QueueView) => void): () => void;

  /** The paired phones. */
  pairedDevices(): Promise<PairedDevice[]>;
  /** Issues a new pairing code; the one shown before stops working. */
  pairingQr(): Promise<PairingQr>;
  /** Forgets a paired phone; it must pair again to sync. */
  unpair(name: string): Promise<void>;
  /** Calls `listener` when a phone pairs or is unpaired; returns the unsubscribe. */
  onPaired(listener: () => void): () => void;
  /** Calls `listener` when a phone reports its storage; returns the unsubscribe. */
  onStorage(listener: () => void): () => void;
  /** The last runs of 「同期」, newest first. */
  syncLog(): Promise<SyncRun[]>;
  /** Calls `listener` when a phone reports a run's progress; returns the unsubscribe. */
  onSyncProgress(listener: () => void): () => void;
  /** What the user chose to send to the phone. */
  syncSelection(): Promise<SyncSelection>;
  setSyncSelection(selection: SyncSelection): Promise<void>;
};

declare global {
  interface Window {
    tonic: Bridge;
  }
}
