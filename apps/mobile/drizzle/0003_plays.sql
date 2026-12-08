CREATE TABLE `plays` (
	`id` text PRIMARY KEY NOT NULL,
	`trackId` integer NOT NULL,
	`kind` text NOT NULL,
	`at` integer NOT NULL,
	`pcId` text
);
