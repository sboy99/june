CREATE TABLE `skill_versions` (
	`user_id` text NOT NULL,
	`skill_name` text NOT NULL,
	`version` integer NOT NULL,
	`git_sha` text NOT NULL,
	`tool_ceiling` text NOT NULL,
	`eval_score` real,
	`created_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `skill_name`, `version`)
);
--> statement-breakpoint
CREATE TABLE `skills` (
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`status` text NOT NULL,
	`active_version` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `name`)
);
