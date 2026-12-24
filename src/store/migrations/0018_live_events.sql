CREATE TABLE `live_events` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `live_events_user_seq_idx` ON `live_events` (`user_id`,`seq`);
--> statement-breakpoint
CREATE TRIGGER `live_events_approval_opened` AFTER INSERT ON `approvals` BEGIN
	INSERT INTO `live_events` (`user_id`, `type`, `payload`, `created_at`)
	VALUES (NEW.`user_id`, 'approval_changed', json_object('approvalId', NEW.`id`, 'sessionId', NEW.`session_id`, 'status', CASE NEW.`status` WHEN 'timed_out' THEN 'denied' ELSE NEW.`status` END), unixepoch() * 1000);
END;
--> statement-breakpoint
CREATE TRIGGER `live_events_approval_answered` AFTER UPDATE OF `status` ON `approvals` WHEN NEW.`status` IS NOT OLD.`status` BEGIN
	INSERT INTO `live_events` (`user_id`, `type`, `payload`, `created_at`)
	VALUES (NEW.`user_id`, 'approval_changed', json_object('approvalId', NEW.`id`, 'sessionId', NEW.`session_id`, 'status', CASE NEW.`status` WHEN 'timed_out' THEN 'denied' ELSE NEW.`status` END), unixepoch() * 1000);
END;
--> statement-breakpoint
CREATE TRIGGER `live_events_run_started` AFTER INSERT ON `runs` BEGIN
	INSERT INTO `live_events` (`user_id`, `type`, `payload`, `created_at`)
	VALUES (NEW.`user_id`, 'job_changed', json_object('scheduleId', NEW.`schedule_id`, 'runId', NEW.`id`, 'sessionId', NEW.`session_id`, 'status', NEW.`status`), unixepoch() * 1000);
END;
--> statement-breakpoint
CREATE TRIGGER `live_events_run_ended` AFTER UPDATE OF `status` ON `runs` WHEN NEW.`status` IS NOT OLD.`status` BEGIN
	INSERT INTO `live_events` (`user_id`, `type`, `payload`, `created_at`)
	VALUES (NEW.`user_id`, 'job_changed', json_object('scheduleId', NEW.`schedule_id`, 'runId', NEW.`id`, 'sessionId', NEW.`session_id`, 'status', NEW.`status`), unixepoch() * 1000);
END;
--> statement-breakpoint
CREATE TRIGGER `live_events_memory_added` AFTER INSERT ON `memories` BEGIN
	INSERT INTO `live_events` (`user_id`, `type`, `payload`, `created_at`)
	VALUES (NEW.`user_id`, 'memory_changed', '{}', unixepoch() * 1000);
END;
--> statement-breakpoint
-- Not `last_recalled_at`: every recall writes it.
CREATE TRIGGER `live_events_memory_changed` AFTER UPDATE OF `content`, `superseded_by`, `expires_at` ON `memories`
WHEN NEW.`content` IS NOT OLD.`content` OR NEW.`superseded_by` IS NOT OLD.`superseded_by` OR NEW.`expires_at` IS NOT OLD.`expires_at` BEGIN
	INSERT INTO `live_events` (`user_id`, `type`, `payload`, `created_at`)
	VALUES (NEW.`user_id`, 'memory_changed', '{}', unixepoch() * 1000);
END;
--> statement-breakpoint
CREATE TRIGGER `live_events_memory_removed` AFTER DELETE ON `memories` BEGIN
	INSERT INTO `live_events` (`user_id`, `type`, `payload`, `created_at`)
	VALUES (OLD.`user_id`, 'memory_changed', '{}', unixepoch() * 1000);
END;
--> statement-breakpoint
CREATE TRIGGER `live_events_warning_stored` AFTER INSERT ON `messages` WHEN NEW.`kind` IN ('warn', 'error') BEGIN
	INSERT INTO `live_events` (`user_id`, `type`, `payload`, `created_at`)
	VALUES (NEW.`user_id`, 'warn', json_object('sessionId', NEW.`session_id`, 'messageId', NEW.`id`, 'kind', NEW.`kind`), unixepoch() * 1000);
END;
--> statement-breakpoint
CREATE TRIGGER `live_events_message_stored` AFTER INSERT ON `messages` WHEN NEW.`kind` NOT IN ('warn', 'error') BEGIN
	INSERT INTO `live_events` (`user_id`, `type`, `payload`, `created_at`)
	VALUES (NEW.`user_id`, 'message_changed', json_object('sessionId', NEW.`session_id`), unixepoch() * 1000);
END;
--> statement-breakpoint
CREATE TRIGGER `live_events_tool_result_stored` AFTER UPDATE OF `ok`, `output` ON `tool_calls`
WHEN NEW.`ok` IS NOT OLD.`ok` OR NEW.`output` IS NOT OLD.`output` BEGIN
	INSERT INTO `live_events` (`user_id`, `type`, `payload`, `created_at`)
	VALUES (NEW.`user_id`, 'message_changed', json_object('sessionId', NEW.`session_id`), unixepoch() * 1000);
END;
