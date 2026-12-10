CREATE TABLE `last_played` (
	`trackId` integer PRIMARY KEY NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `last_played` (`trackId`, `at`)
SELECT `songs`.`id`, MAX(`plays`.`at`)
FROM `plays`
JOIN `songs` ON `songs`.`id` = `plays`.`trackId`
  AND `songs`.`pcId` IS `plays`.`pcId`
WHERE `plays`.`kind` = 'play'
GROUP BY `songs`.`id`;
