CREATE TABLE `playlist_tracks` (
	`playlistId` integer NOT NULL,
	`position` integer NOT NULL,
	`trackId` integer NOT NULL,
	PRIMARY KEY(`playlistId`, `position`),
	FOREIGN KEY (`playlistId`) REFERENCES `playlists`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`trackId`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `playlist_tracks_track` ON `playlist_tracks` (`trackId`);--> statement-breakpoint
CREATE TABLE `playlists` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`createdAt` integer NOT NULL,
	`seq` integer NOT NULL,
	`removedAt` integer
);
