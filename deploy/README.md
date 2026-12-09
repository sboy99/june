# Deploying june

`deploy/sandbox/` holds the Sandbox images (see the root README). This file covers what the app does not do for you: keeping logs, and what a user delete can and cannot reach.

## User delete and what it cannot reach

`june delete --yes` (`DELETE /user` with `X-Confirm-Delete: <user id>`) removes everything june holds about the user in `june.db` in one transaction: messages, sessions, Memories with their vectors and keyword entries, Affect, Feedback, Reflection runs, Schedules and Runs, Tool calls and Approvals, jobs, Skills, API tokens and Idempotency keys. It also removes the user's Skill directory (`<JUNE_HOME>/skills/<user>`) and Sandbox workspaces (`<JUNE_WORKSPACE_ROOT>/<user>`). Audit rows are not removed: their `user_id` becomes a Tombstone and one `user.deleted` row is added (ADR-0010).

Delete cannot reach these, so they need their own retention:

- **Log lines.** The app writes JSON lines to stdout and never rotates or deletes them. Each line carries `user_id`, `session_id` and `trace_id`. Secrets and PII are redacted, prompts and tool output are never logged, but the ids are. The system that captures stdout (journald, Docker, a log shipper) owns retention, and the rule is **14 days**. A deleted user's ids can sit in logs for up to 14 days after the delete.
- **Trace and metrics files.** `JUNE_TRACE_FILE`, `JUNE_WORKER_TRACE_FILE`, `JUNE_METRICS_FILE` and `JUNE_WORKER_METRICS_FILE` (default `.june/data/*.jsonl`) are append-only files and traces can carry prompt text. Rotate them with the same 14-day rule, for example a `logrotate` entry with `daily`, `rotate 14`, `copytruncate`.
- **Migration snapshots.** `.june/data/snapshots/` holds up to 3 full copies of `june.db` taken before migrations. They contain the user's data as of that moment. Delete them after a user delete if the user must be gone at once (`rm .june/data/snapshots/*.db`), or let them age out; any backup or Litestream copy you run has the same property.
- **Skill git history.** Delete removes the Skill working directory but does not rewrite the skills git repo's history, so old Skill versions stay in `<JUNE_HOME>/skills/.git` until you rewrite or discard that repo.

## Log retention: 14 days

### systemd and journald

Run the API and the worker as systemd units; both log to stdout, which journald captures. In `/etc/systemd/journald.conf` (or a drop-in under `/etc/systemd/journald.conf.d/`):

```ini
[Journal]
Storage=persistent
MaxRetentionSec=14day
```

Apply with `systemctl restart systemd-journald`. To trim an existing journal once: `journalctl --vacuum-time=14d`. Check with `journalctl --disk-usage` and `journalctl -u june-api --since "15 days ago"` (it should print nothing).

### Docker

Docker's `json-file` driver rotates by size and file count, not by age, so the 14-day rule needs either the `journald` driver (and the journald settings above) or a size budget sized to about 14 days of traffic:

```yaml
# docker-compose.yml, per service
services:
  api:
    logging:
      driver: journald        # retention then follows MaxRetentionSec=14day
```

or, with the default driver:

```yaml
services:
  api:
    logging:
      driver: json-file
      options:
        max-size: "50m"
        max-file: "14"        # about one file per day at 50m a day; check your volume
```

With `json-file`, retention is a bound on size, not on time. If june's log volume can exceed `max-size` per day, files rotate out in under 14 days, which is safe for privacy; if it is much lower, old lines stay longer than 14 days, so prefer the journald driver or a log shipper that enforces age.

Set the same limits for any shipper (Loki, CloudWatch and the like) that copies the stream: its retention is a setting there, not in june.
