CREATE TABLE `affect` (
	`user_id` text PRIMARY KEY NOT NULL,
	`rapport` real NOT NULL,
	`trust` real NOT NULL,
	`mood` real NOT NULL,
	`mood_at` text NOT NULL,
	`cause_turn_ids` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`turn_id` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `feedback_user_turn_idx` ON `feedback` (`user_id`,`turn_id`);--> statement-breakpoint
CREATE INDEX `feedback_user_created_idx` ON `feedback` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `reflection_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`key` text NOT NULL,
	`status` text NOT NULL,
	`diff` text,
	`error` text,
	`started_at` text NOT NULL,
	`finished_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reflection_runs_user_key_idx` ON `reflection_runs` (`user_id`,`key`);--> statement-breakpoint
CREATE INDEX `reflection_runs_user_started_idx` ON `reflection_runs` (`user_id`,`started_at`);--> statement-breakpoint
ALTER TABLE `memories` ADD `last_recalled_at` text;