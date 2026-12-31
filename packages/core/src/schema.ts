import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import type {
  AudioFormat,
  ContentHash,
  CoverId,
  PlayEvent,
  PlaylistId,
  Seq,
  TrackId,
} from './model.ts';

/** Folders the user added. The phone's DB (PR-12) has no roots: it knows local file locations instead. */
export const roots = sqliteTable('roots', {
  id: integer().primaryKey({ autoIncrement: true }),
  path: text().notNull().unique(),
  /** Set when the user removes the folder; its songs keep their rows so adding it again brings them back. */
  removedAt: integer(),
});

export const tracks = sqliteTable(
  'tracks',
  {
    id: integer().$type<TrackId>().primaryKey({ autoIncrement: true }),
    rootId: integer()
      .notNull()
      .references(() => roots.id),
    relPath: text().notNull(),
    size: integer().notNull(),
    mtimeMs: real().notNull(),
    format: text().$type<AudioFormat>().notNull(),
    /** Null until the background hasher reaches the file; only rows with a hash are synced. */
    hash: text().$type<ContentHash>(),
    title: text().notNull(),
    artist: text(),
    albumArtist: text(),
    album: text(),
    trackNo: integer(),
    discNo: integer(),
    year: integer(),
    genre: text(),
    durationMs: integer().notNull(),
    sampleRate: integer(),
    bitDepth: integer(),
    coverId: text().$type<CoverId>(),
    coverColor: text(),
    needsMetadataRead: integer({ mode: 'boolean' }).notNull().default(false),
    /** 0 until the row first becomes syncable (its hash lands). */
    seq: integer()
      .$type<Seq>()
      .notNull()
      .default(sql`0`),
    /** Tombstone: play history can still refer to a song removed from the library. */
    removedAt: integer(),
    /** epoch ms the song came into the library; a move or a tag change keeps it. */
    addedAt: integer().notNull(),
  },
  (t) => [
    uniqueIndex('tracks_live_path')
      .on(t.rootId, t.relPath)
      .where(sql`${t.removedAt} is null`),
  ],
);

export const playEvents = sqliteTable('play_events', {
  id: text().primaryKey(),
  trackId: integer()
    .$type<TrackId>()
    .notNull()
    .references(() => tracks.id),
  kind: text().$type<PlayEvent['kind']>().notNull(),
  at: integer().notNull(),
  source: text().$type<PlayEvent['source']>().notNull(),
});

/** A playlist the user made. `seq` advances on every change to it or to its songs. */
export const playlists = sqliteTable('playlists', {
  id: integer().$type<PlaylistId>().primaryKey({ autoIncrement: true }),
  name: text().notNull(),
  createdAt: integer().notNull(),
  seq: integer().$type<Seq>().notNull(),
  /** Tombstone, as for tracks: the phone must learn about the delete. */
  removedAt: integer(),
  /** JSON of a SmartQuery for a smart playlist, which has no playlist_tracks rows; null for one the user fills. */
  rule: text(),
});

/** A playlist's songs; `position` runs 0..n-1 with no gaps, and a song appears at most once. */
export const playlistTracks = sqliteTable(
  'playlist_tracks',
  {
    playlistId: integer()
      .$type<PlaylistId>()
      .notNull()
      .references(() => playlists.id),
    position: integer().notNull(),
    trackId: integer()
      .$type<TrackId>()
      .notNull()
      .references(() => tracks.id),
  },
  (t) => [
    primaryKey({ columns: [t.playlistId, t.position] }),
    // trackId first, so it also finds a removed song's playlists
    uniqueIndex('playlist_tracks_song').on(t.trackId, t.playlistId),
  ],
);

/** One row: the library-wide counter. Advanced only inside the transaction that applies a change. */
export const syncState = sqliteTable(
  'sync_state',
  {
    id: integer().primaryKey(),
    seq: integer().$type<Seq>().notNull(),
  },
  (t) => [check('sync_state_single_row', sql`${t.id} = 1`)],
);

export const phonePlaylistLinks = sqliteTable('phone_playlist_links', {
  id: text().primaryKey(),
  draft: text({ mode: 'json' }).$type<{ name: string; trackIds: TrackId[] }>(),
  playlistId: integer().$type<PlaylistId>().notNull(),
  dropped: integer().notNull(),
});

/** The phone's playlist edits applied here. A retried one finds its receipt instead of applying again. */
export const phonePlaylistEdits = sqliteTable('phone_playlist_edits', {
  id: text().primaryKey(),
  dropped: integer().notNull(),
});
