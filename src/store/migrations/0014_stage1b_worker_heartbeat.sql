CREATE TABLE `worker_heartbeat` (
	`worker_id` text PRIMARY KEY NOT NULL,
	`beat_at` integer NOT NULL
);
