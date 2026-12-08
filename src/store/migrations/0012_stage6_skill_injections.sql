CREATE TABLE `skill_injections` (
	`user_id` text NOT NULL,
	`turn_id` text NOT NULL,
	`trace_id` text NOT NULL,
	`skill_name` text NOT NULL,
	`version` integer NOT NULL,
	`similarity` real NOT NULL,
	`injected_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `skill_injections_turn_idx` ON `skill_injections` (`user_id`,`turn_id`);--> statement-breakpoint
CREATE INDEX `skill_injections_skill_idx` ON `skill_injections` (`user_id`,`skill_name`,`injected_at`);