CREATE TABLE `drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`songs` text NOT NULL,
	`sentTo` text,
	`playlistId` integer,
	`dropped` integer
);
