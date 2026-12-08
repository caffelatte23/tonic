import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import type {
  ContentHash,
  PcId,
  PlaylistId,
  SyncTrack,
  TrackId,
} from '@tonic/core/sync';

/** The songs on this phone, as the PC listed them; `id` is the PC's. Each row's file is at `songFile(row)`. */
export const songs = sqliteTable('songs', {
  id: integer().$type<TrackId>().primaryKey(),
  hash: text().$type<ContentHash>().notNull(),
  size: integer().notNull(),
  format: text().$type<SyncTrack['format']>().notNull(),
  title: text().notNull(),
  artist: text(),
  albumArtist: text(),
  album: text(),
  trackNo: integer(),
  discNo: integer(),
  year: integer(),
  genre: text(),
  durationMs: integer().notNull(),
  /** The PC the song came from; null on songs saved before this was kept. */
  pcId: text().$type<PcId>(),
});

/** The PC's chosen playlists as of the last sync; `id` is the PC's. */
export const playlists = sqliteTable('playlists', {
  id: integer().$type<PlaylistId>().primaryKey(),
  name: text().notNull(),
  /** In order, with songs that are not on the phone (yet). */
  trackIds: text({ mode: 'json' }).$type<TrackId[]>().notNull(),
});
