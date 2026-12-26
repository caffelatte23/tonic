CREATE TABLE `tag_edits` (
	`uri` text PRIMARY KEY NOT NULL,
	`volume` text NOT NULL,
	`relativePath` text NOT NULL,
	`fileName` text NOT NULL,
	`oldKey` text NOT NULL,
	`oldHash` text NOT NULL,
	`newHash` text NOT NULL,
	`oldSize` integer NOT NULL,
	`newSize` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `phone_plays` ADD `sentKey` text;
--> statement-breakpoint
UPDATE phone_plays SET sentKey = songKey WHERE sentTo IS NOT NULL;
