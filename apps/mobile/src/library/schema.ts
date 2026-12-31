import { sql } from 'drizzle-orm';
import {
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import type { StorageLocation } from '@/library/storage-volume';
import type {
  PhonePlaylist,
  ContentHash,
  PcId,
  PlaylistId,
  PlayReport,
  SyncTrack,
  TrackId,
} from '@tonic/core/sync';

/** The songs on this phone, as the PC listed them; `id` is the PC's. Each row's file is at `songFile(row)`. */
export const songs = sqliteTable(
  'songs',
  {
    id: integer().$type<TrackId>().notNull(),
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
    cover: text({ mode: 'json' }).$type<NonNullable<SyncTrack['cover']>>(),
    sampleRate: integer(),
    bitDepth: integer(),
    playCount: integer(),
    albumTrackCount: integer(),
    /** The PC the song came from; null on songs saved before this was kept. */
    pcId: text().$type<PcId>(),
    location: text().$type<StorageLocation>().notNull().default('internal'),
  },
  ({ id, pcId }) => [
    uniqueIndex('songs_song').on(pcId, id),
    uniqueIndex('songs_legacy_song')
      .on(id)
      .where(sql`${pcId} is null`),
  ],
);

export const songStorage = sqliteTable('song_storage', {
  id: integer().primaryKey(),
  location: text().$type<StorageLocation>().notNull(),
  source: text().$type<StorageLocation>(),
});

/** A song in a PC playlist: the PC's id, or the `phoneSongKey` of a song that came with the phone, until a sync. */
export type PlaylistSong = TrackId | string;

/** The PC's chosen playlists as of the last sync; `id` is the PC's. */
export const playlists = sqliteTable(
  'playlists',
  {
    id: integer().$type<PlaylistId>().notNull(),
    pcId: text().$type<PcId>(),
    name: text().notNull(),
    /** In order, with songs that are not on the phone (yet). */
    trackIds: text({ mode: 'json' }).$type<PlaylistSong[]>().notNull(),
    smart: integer({ mode: 'boolean' }),
  },
  ({ id, pcId }) => [
    uniqueIndex('playlists_playlist').on(pcId, id),
    uniqueIndex('playlists_legacy_playlist')
      .on(id)
      .where(sql`${pcId} is null`),
  ],
);

/** Every play and skip on this phone that no PC has confirmed yet. */
export const plays = sqliteTable('plays', {
  id: text().primaryKey(),
  trackId: integer().$type<TrackId>().notNull(),
  kind: text().$type<PlayReport['events'][number]['kind']>().notNull(),
  at: integer().notNull(),
  /** The song's, so `trackId` is an id of that PC. */
  pcId: text().$type<PcId>(),
});

export const phonePlays = sqliteTable('phone_plays', {
  id: text().primaryKey(),
  songKey: text().notNull(),
  sentKey: text(),
  kind: text().$type<PlayReport['events'][number]['kind']>().notNull(),
  at: integer().notNull(),
  sentTo: text().$type<PcId>(),
});

/** The latest counted play of each song on this phone. */
export const lastPlayed = sqliteTable(
  'last_played',
  {
    trackId: integer().$type<TrackId>().notNull(),
    pcId: text().$type<PcId>(),
    at: integer().notNull(),
  },
  ({ trackId, pcId }) => [
    uniqueIndex('last_played_song').on(pcId, trackId),
    uniqueIndex('last_played_legacy_song')
      .on(trackId)
      .where(sql`${pcId} is null`),
  ],
);

/** The songs deleted on this phone, which it does not take from their PC again. */
export const deletedSongs = sqliteTable(
  'deleted_songs',
  {
    trackId: integer().$type<TrackId>().notNull(),
    /** The song's, so `trackId` is an id of that PC. */
    pcId: text().$type<PcId>(),
  },
  ({ trackId, pcId }) => [
    uniqueIndex('deleted_songs_song').on(trackId, pcId),
    // nulls are all different to the index above
    uniqueIndex('deleted_songs_legacy_song')
      .on(trackId)
      .where(sql`${pcId} is null`),
  ],
);

export const drafts = sqliteTable('drafts', {
  id: text().primaryKey(),
  name: text().notNull(),
  songs: text({ mode: 'json' }).$type<PhonePlaylist['songs']>().notNull(),
  sentTo: text().$type<PcId>(),
  playlistId: integer().$type<PlaylistId>(),
  dropped: integer(),
});

/** Edits of PC playlists that their PC has not confirmed, oldest first. Each is one PlaylistEdit. */
export const playlistEdits = sqliteTable('playlist_edits', {
  seq: integer().primaryKey({ autoIncrement: true }),
  id: text().notNull().unique(),
  pcId: text().$type<PcId>().notNull(),
  playlistId: integer().$type<PlaylistId>().notNull(),
  /** The playlist's, for the messages about this edit. */
  name: text().notNull(),
  before: text({ mode: 'json' }).$type<PlaylistSong[]>().notNull(),
  after: text({ mode: 'json' }).$type<PlaylistSong[]>().notNull(),
  /** A sync took it, so the PC may have applied it: it must not change any more. */
  taken: integer({ mode: 'boolean' }).notNull().default(false),
});

export const tagEdits = sqliteTable('tag_edits', {
  uri: text().primaryKey(),
  volume: text().notNull(),
  relativePath: text().notNull(),
  fileName: text().notNull(),
  oldKey: text().notNull(),
  oldHash: text().notNull(),
  newHash: text().notNull(),
  oldSize: integer().notNull(),
  newSize: integer().notNull(),
});
