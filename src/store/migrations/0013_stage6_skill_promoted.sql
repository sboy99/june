ALTER TABLE `skill_versions` ADD `promoted_at` text;
--> statement-breakpoint
UPDATE `skill_versions` SET `promoted_at` = (SELECT `updated_at` FROM `skills` WHERE `skills`.`user_id` = `skill_versions`.`user_id` AND `skills`.`name` = `skill_versions`.`skill_name` AND `skills`.`active_version` = `skill_versions`.`version`) WHERE EXISTS (SELECT 1 FROM `skills` WHERE `skills`.`user_id` = `skill_versions`.`user_id` AND `skills`.`name` = `skill_versions`.`skill_name` AND `skills`.`active_version` = `skill_versions`.`version`);
