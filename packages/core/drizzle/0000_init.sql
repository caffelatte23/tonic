CREATE TABLE `play_events` (
	`id` text PRIMARY KEY NOT NULL,
	`trackId` integer NOT NULL,
	`kind` text NOT NULL,
	`at` integer NOT NULL,
	`source` text NOT NULL,
	FOREIGN KEY (`trackId`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `roots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`path` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `roots_path_unique` ON `roots` (`path`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`seq` integer NOT NULL,
	CONSTRAINT "sync_state_single_row" CHECK("sync_state"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE `tracks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`rootId` integer NOT NULL,
	`relPath` text NOT NULL,
	`size` integer NOT NULL,
	`mtimeMs` real NOT NULL,
	`format` text NOT NULL,
	`hash` text,
	`title` text NOT NULL,
	`artist` text,
	`albumArtist` text,
	`album` text,
	`trackNo` integer,
	`discNo` integer,
	`year` integer,
	`genre` text,
	`durationMs` integer NOT NULL,
	`seq` integer DEFAULT 0 NOT NULL,
	`removedAt` integer,
	FOREIGN KEY (`rootId`) REFERENCES `roots`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tracks_live_path` ON `tracks` (`rootId`,`relPath`) WHERE "tracks"."removedAt" is null;--> statement-breakpoint
-- hand-added: the counter row exists from the first migration on
INSERT INTO `sync_state` (`id`, `seq`) VALUES (1, 0);
