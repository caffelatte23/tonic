CREATE TABLE `playlist_edits` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`pcId` text NOT NULL,
	`playlistId` integer NOT NULL,
	`name` text NOT NULL,
	`before` text NOT NULL,
	`after` text NOT NULL,
	`taken` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `playlist_edits_id_unique` ON `playlist_edits` (`id`);