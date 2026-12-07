CREATE TABLE `songs` (
	`id` integer PRIMARY KEY NOT NULL,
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
	`durationMs` integer NOT NULL
);
