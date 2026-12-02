import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import type {
  AudioFormat,
  ContentHash,
  PlayEvent,
  Seq,
  TrackId,
} from './model.ts';

/** Folders the user added. The phone's DB (PR-12) has no roots: it knows local file locations instead. */
export const roots = sqliteTable('roots', {
  id: integer().primaryKey({ autoIncrement: true }),
  path: text().notNull().unique(),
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
    /** 0 until the row first becomes syncable (its hash lands). */
    seq: integer()
      .$type<Seq>()
      .notNull()
      .default(sql`0`),
    /** Tombstone: removed rows stay so the phone learns about the removal. */
    removedAt: integer(),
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

/** One row: the library-wide counter. Advanced only inside the transaction that applies a change. */
export const syncState = sqliteTable(
  'sync_state',
  {
    id: integer().primaryKey(),
    seq: integer().$type<Seq>().notNull(),
  },
  (t) => [check('sync_state_single_row', sql`${t.id} = 1`)],
);
