CREATE TABLE `song_storage` (
	`id` integer PRIMARY KEY NOT NULL,
	`location` text NOT NULL,
	`source` text
);
--> statement-breakpoint
ALTER TABLE `songs` ADD `location` text DEFAULT 'internal' NOT NULL;
