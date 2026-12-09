-- ADR-0010: the audit log stays append-only except for one narrow path. An update may only replace
-- user_id with a tombstone (never change a tombstone, never touch any other column).
DROP TRIGGER IF EXISTS audit_log_no_update;
--> statement-breakpoint
DROP TRIGGER IF EXISTS audit_log_tombstone_only;
--> statement-breakpoint
CREATE TRIGGER audit_log_tombstone_only BEFORE UPDATE ON audit_log
WHEN NEW.id IS NOT OLD.id
	OR NEW.session_id IS NOT OLD.session_id
	OR NEW.trace_id IS NOT OLD.trace_id
	OR NEW.principal IS NOT OLD.principal
	OR NEW.action IS NOT OLD.action
	OR NEW.payload_hash IS NOT OLD.payload_hash
	OR NEW.occurred_at IS NOT OLD.occurred_at
	OR OLD.user_id LIKE 'tombstone:%'
	OR NEW.user_id NOT LIKE 'tombstone:%'
BEGIN
	SELECT RAISE(ABORT, 'audit_log is append-only: only a user tombstone may change a row');
END;
--> statement-breakpoint
-- memory_ops stays append-only, but a user delete may remove that user's rows: the delete first
-- writes the user id to this kv key, and the trigger lets exactly those rows go.
DROP TRIGGER IF EXISTS memory_ops_no_delete;
--> statement-breakpoint
CREATE TRIGGER memory_ops_no_delete BEFORE DELETE ON memory_ops
WHEN NOT EXISTS (SELECT 1 FROM kv WHERE key = 'user_delete.memory_ops' AND value = OLD.user_id)
BEGIN
	SELECT RAISE(ABORT, 'memory_ops is append-only');
END;
