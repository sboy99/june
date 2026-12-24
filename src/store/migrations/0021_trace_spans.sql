CREATE TABLE `trace_spans` (
	`span_id` text PRIMARY KEY NOT NULL,
	`trace_id` text NOT NULL,
	`parent_span_id` text,
	`name` text NOT NULL,
	`start_ms` integer NOT NULL,
	`end_ms` integer NOT NULL,
	`attributes` text NOT NULL,
	`error` text
);
--> statement-breakpoint
CREATE INDEX `trace_spans_trace_idx` ON `trace_spans` (`trace_id`);--> statement-breakpoint
CREATE INDEX `trace_spans_end_idx` ON `trace_spans` (`end_ms`);