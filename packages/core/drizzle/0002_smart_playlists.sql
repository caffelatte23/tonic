ALTER TABLE `playlists` ADD `rule` text;--> statement-breakpoint
ALTER TABLE `tracks` ADD `addedAt` integer NOT NULL DEFAULT 0;--> statement-breakpoint
UPDATE `tracks` SET `addedAt` = CAST(`mtimeMs` AS INTEGER);
