CREATE TABLE `session_summaries` (
	`session_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`through_turn_id` text NOT NULL,
	`content` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action
);
