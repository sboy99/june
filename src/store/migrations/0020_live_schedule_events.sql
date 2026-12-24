CREATE TRIGGER `live_events_schedule_created` AFTER INSERT ON `schedules` BEGIN
	INSERT INTO `live_events` (`user_id`, `type`, `payload`, `created_at`)
	VALUES (NEW.`user_id`, 'schedule_changed', '{}', unixepoch() * 1000);
END;
--> statement-breakpoint
CREATE TRIGGER `live_events_schedule_changed` AFTER UPDATE ON `schedules`
WHEN NEW.`name` IS NOT OLD.`name` OR NEW.`cron` IS NOT OLD.`cron` OR NEW.`timezone` IS NOT OLD.`timezone` OR NEW.`prompt` IS NOT OLD.`prompt` OR NEW.`origin_session_id` IS NOT OLD.`origin_session_id` OR NEW.`status` IS NOT OLD.`status` OR NEW.`next_run_at` IS NOT OLD.`next_run_at` BEGIN
	INSERT INTO `live_events` (`user_id`, `type`, `payload`, `created_at`)
	VALUES (NEW.`user_id`, 'schedule_changed', '{}', unixepoch() * 1000);
END;
--> statement-breakpoint
CREATE TRIGGER `live_events_schedule_removed` AFTER DELETE ON `schedules` BEGIN
	INSERT INTO `live_events` (`user_id`, `type`, `payload`, `created_at`)
	VALUES (OLD.`user_id`, 'schedule_changed', '{}', unixepoch() * 1000);
END;
