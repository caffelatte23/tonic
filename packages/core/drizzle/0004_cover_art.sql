ALTER TABLE `tracks` ADD `sampleRate` integer;--> statement-breakpoint
ALTER TABLE `tracks` ADD `bitDepth` integer;--> statement-breakpoint
ALTER TABLE `tracks` ADD `coverId` text;--> statement-breakpoint
ALTER TABLE `tracks` ADD `coverColor` text;--> statement-breakpoint
ALTER TABLE `tracks` ADD `needsMetadataRead` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- Keep the original mtime and hash so existing tracks stay syncable during the reread.
UPDATE `tracks` SET `needsMetadataRead` = true WHERE `removedAt` IS NULL;
