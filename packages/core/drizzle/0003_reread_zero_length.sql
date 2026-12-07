-- Long Opus songs were listed as 0:00. A changed mtime makes the next scan read these files again, once.
UPDATE `tracks` SET `mtimeMs` = 0 WHERE `durationMs` = 0 AND `removedAt` IS NULL;
