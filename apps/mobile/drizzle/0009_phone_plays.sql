CREATE TABLE `phone_plays` (
	`id` text PRIMARY KEY NOT NULL,
	`songKey` text NOT NULL,
	`kind` text NOT NULL,
	`at` integer NOT NULL,
	`sentTo` text
);
