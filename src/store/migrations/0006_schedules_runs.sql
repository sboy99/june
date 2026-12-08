CREATE TABLE `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`schedule_id` text NOT NULL,
	`session_id` text NOT NULL,
	`fire_time` text NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`started_at` text NOT NULL,
	`finished_at` text,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `runs_user_started_idx` ON `runs` (`user_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `runs_schedule_idx` ON `runs` (`schedule_id`);--> statement-breakpoint
CREATE TABLE `schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`cron` text NOT NULL,
	`timezone` text NOT NULL,
	`prompt` text NOT NULL,
	`origin_session_id` text NOT NULL,
	`status` text NOT NULL,
	`next_run_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`origin_session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `schedules_user_idx` ON `schedules` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `schedules_due_idx` ON `schedules` (`status`,`next_run_at`);--> statement-breakpoint
ALTER TABLE `tool_calls` ADD `parent_tool_call_id` text;