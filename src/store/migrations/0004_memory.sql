CREATE TABLE `kv` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `memories` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`content` text NOT NULL,
	`importance` real NOT NULL,
	`confidence` real NOT NULL,
	`provenance` text NOT NULL,
	`superseded_by` text,
	`expires_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `memories_user_kind_created_idx` ON `memories` (`user_id`,`kind`,`created_at`);--> statement-breakpoint
CREATE TABLE `memory_ops` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`memory_id` text,
	`op` text NOT NULL,
	`verdict` text NOT NULL,
	`reason` text,
	`source` text NOT NULL,
	`content_hash` text,
	`trace_id` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `memory_ops_user_trace_idx` ON `memory_ops` (`user_id`,`trace_id`);--> statement-breakpoint
CREATE TRIGGER memory_ops_no_update BEFORE UPDATE ON memory_ops
BEGIN
	SELECT RAISE(ABORT, 'memory_ops is append-only');
END;
--> statement-breakpoint
CREATE TRIGGER memory_ops_no_delete BEFORE DELETE ON memory_ops
BEGIN
	SELECT RAISE(ABORT, 'memory_ops is append-only');
END;
--> statement-breakpoint
-- Keyword index over memories.content, keyed by the memories rowid. Not in schema.ts (Drizzle has no FTS5).
CREATE VIRTUAL TABLE `memory_fts` USING fts5(`content`);