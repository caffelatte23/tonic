CREATE TABLE `deleted_songs` (
	`trackId` integer NOT NULL,
	`pcId` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `deleted_songs_song` ON `deleted_songs` (`trackId`,`pcId`);--> statement-breakpoint
CREATE UNIQUE INDEX `deleted_songs_legacy_song` ON `deleted_songs` (`trackId`) WHERE "deleted_songs"."pcId" is null;