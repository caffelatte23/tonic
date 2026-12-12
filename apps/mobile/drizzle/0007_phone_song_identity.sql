CREATE TEMP TABLE IF NOT EXISTS legacy_library_owners (songPcId TEXT, playlistPcId TEXT);--> statement-breakpoint
CREATE TABLE `__new_last_played` (
	`trackId` integer NOT NULL,
	`pcId` text,
	`at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_last_played`("trackId", "pcId", "at")
SELECT last_played.trackId,
       CASE WHEN songs.id IS NOT NULL THEN
         coalesce(songs.pcId, (SELECT songPcId FROM temp.legacy_library_owners))
       END,
       last_played.at
FROM last_played LEFT JOIN songs ON songs.id = last_played.trackId;--> statement-breakpoint
DROP TABLE `last_played`;--> statement-breakpoint
ALTER TABLE `__new_last_played` RENAME TO `last_played`;--> statement-breakpoint
CREATE UNIQUE INDEX `last_played_song` ON `last_played` (`pcId`,`trackId`);--> statement-breakpoint
CREATE UNIQUE INDEX `last_played_legacy_song` ON `last_played` (`trackId`) WHERE "last_played"."pcId" is null;--> statement-breakpoint
CREATE TABLE `__new_playlists` (
	`id` integer NOT NULL,
	`pcId` text,
	`name` text NOT NULL,
	`trackIds` text NOT NULL,
	`smart` integer
);
--> statement-breakpoint
INSERT INTO `__new_playlists`("id", "pcId", "name", "trackIds", "smart")
SELECT "id", coalesce(
  (SELECT playlistPcId FROM temp.legacy_library_owners),
  (SELECT min(songs.pcId)
   FROM json_each(playlists.trackIds) JOIN songs ON songs.id = value
   HAVING count(DISTINCT songs.pcId) = 1)
), "name", "trackIds", "smart"
FROM `playlists`;--> statement-breakpoint
DROP TABLE `playlists`;--> statement-breakpoint
ALTER TABLE `__new_playlists` RENAME TO `playlists`;--> statement-breakpoint
CREATE UNIQUE INDEX `playlists_playlist` ON `playlists` (`pcId`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `playlists_legacy_playlist` ON `playlists` (`id`) WHERE "playlists"."pcId" is null;--> statement-breakpoint
CREATE TABLE `__new_songs` (
	`id` integer NOT NULL,
	`hash` text NOT NULL,
	`size` integer NOT NULL,
	`format` text NOT NULL,
	`title` text NOT NULL,
	`artist` text,
	`albumArtist` text,
	`album` text,
	`trackNo` integer,
	`discNo` integer,
	`year` integer,
	`genre` text,
	`durationMs` integer NOT NULL,
	`cover` text,
	`sampleRate` integer,
	`bitDepth` integer,
	`playCount` integer,
	`albumTrackCount` integer,
	`pcId` text
);
--> statement-breakpoint
INSERT INTO `__new_songs`("id", "hash", "size", "format", "title", "artist", "albumArtist", "album", "trackNo", "discNo", "year", "genre", "durationMs", "cover", "sampleRate", "bitDepth", "playCount", "albumTrackCount", "pcId")
SELECT "id", "hash", "size", "format", "title", "artist", "albumArtist", "album", "trackNo", "discNo", "year", "genre", "durationMs", "cover", "sampleRate", "bitDepth", "playCount", "albumTrackCount",
       coalesce("pcId", (SELECT songPcId FROM temp.legacy_library_owners))
FROM `songs`;--> statement-breakpoint
DROP TABLE `songs`;--> statement-breakpoint
ALTER TABLE `__new_songs` RENAME TO `songs`;--> statement-breakpoint
CREATE UNIQUE INDEX `songs_song` ON `songs` (`pcId`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `songs_legacy_song` ON `songs` (`id`) WHERE "songs"."pcId" is null;--> statement-breakpoint
UPDATE plays SET pcId = (SELECT songPcId FROM temp.legacy_library_owners) WHERE pcId IS NULL;--> statement-breakpoint
-- Keep both records if this PC already has a tombstone for the same track.
UPDATE OR IGNORE deleted_songs SET pcId = (SELECT songPcId FROM temp.legacy_library_owners)
WHERE pcId IS NULL;--> statement-breakpoint
DROP TABLE temp.legacy_library_owners;
