# Runbook

How to operate and troubleshoot a deployed June. Build, configuration, volumes and the sandbox trade-off are in [DEPLOY](DEPLOY.md); this page does not repeat them. Commands use Docker compose from the repo root; without Docker, drop `docker compose run --rm` and use `uv run june ...` (data is then under `.june/data`).

## Start and stop

```
docker compose up -d scheduler          # start (restarts unless stopped)
docker compose ps                       # state
docker compose stop scheduler           # SIGTERM: graceful shutdown, exit 0
```

On SIGTERM the Scheduler stops claiming Jobs and gives in-flight runs `JUNE_SCHEDULER_SHUTDOWN_GRACE_SECONDS` (default 30) to finish; a run still going after that is cancelled and recorded as `interrupted`. On the next start, any run left `running` by a crash is also marked `interrupted`. A Job is not retried after an interrupted or failed run; its next occurrence runs as normal. See [ADR 0017](adr/0017-scheduling-semantics.md) and [ADR 0018](adr/0018-scheduled-runs-through-the-runtime.md).

Compose sends SIGKILL after 10 seconds by default, which is shorter than the 30 second grace period. To let runs finish, stop with a longer timeout, for example `docker compose stop -t 40 scheduler`; otherwise a long run is killed and stays `running` until the next start marks it `interrupted`.

## Read the logs

June writes one JSON object per line to stderr, which compose collects:

```
docker compose logs -f scheduler
docker compose logs scheduler | grep -F '"run_metrics"'
```

`JUNE_LOG_LEVEL` sets the level (default `INFO`). Every line carries `trace_id`, `session_id` and `user_id` (null outside a request). Prompts, tool arguments and tool results are never logged, only their size and a short hash.

| Message | Level | When | Useful fields |
|---------|-------|------|---------------|
| `run_metrics` | INFO | one per agent-loop run (an `ask` request, a `chat` turn, a scheduled `prompt` Job), also on error or cancel | `input_tokens`, `output_tokens`, `cost_usd` (null unless prices are set), `model_calls`, `tool_calls`, `model_latency`, `tool_latency`, `gate_decisions` |
| `span` | INFO | one per model call, tool call and Gate decision | `span_name` (`model.call`, `tool.call`, `gate.decision`), `span_id`, `parent_span_id`, `duration_ms`, `status` (`ok` or `error`), `error_type` |
| `<gate> gate decision` | INFO | each Gate decision | `gate`, `decision`, `risk`, `reason`, `subject_digest` |
| `job run finished` | INFO if answered or consolidated, else WARNING | end of each scheduled run | `job_id`, `kind`, `occurrence`, `outcome`, `error_code`, `duration_seconds` |

Follow one request by its `trace_id`: take it from the `run_metrics` line and filter on it.

```
docker compose logs scheduler | grep -F '<trace_id>'
```

Cost appears only when `JUNE_LLM_INPUT_PRICE_PER_MTOK` and `JUNE_LLM_OUTPUT_PRICE_PER_MTOK` are set; there is no built-in price table ([ADR 0023](adr/0023-metrics-via-context-variables.md)). The Session closer and `consolidate` Jobs emit no `run_metrics` line.

## Triage by exit code

`june ask`, `chat`, `jobs` and `scheduler` end with one exit code, and a failure prints one stderr line `june: error: <message> [<code>]` ([ADR 0019](adr/0019-cli-contract-exit-codes-and-streams.md)). For a compose one-shot, `docker compose run --rm june ...` returns the same code.

| Code | Meaning | First thing to check |
|------|---------|----------------------|
| 0 | success | none |
| 1 | runtime failure: adapter, tool or domain error, `model_error`, `truncated` | the `[code]` in the error line; `model call failed` or `tool ... failed` warnings in the logs; provider outage or bad key |
| 2 | usage error | the command line; `june <command> --help` |
| 3 | configuration or persona (`config_error`, `persona_not_found`) | the `.env` values named in the message, such as a missing `JUNE_LLM_API_KEY` or `JUNE_LLM_MODEL` for a real provider, a bad `JUNE_LOG_LEVEL`, or an unreadable persona file |
| 4 | safety denied | see below |
| 5 | budget exceeded | see below |
| 70 | unexpected internal error | the error line holds only the exception type; rerun with `JUNE_LOG_LEVEL=DEBUG` to log the traceback |
| 130 | interrupted by Ctrl-C | none |
| 143 | terminated by SIGTERM | none (the scheduler itself exits 0 on SIGTERM) |

### Safety denied (4)

A Gate refused the request: the Input gate (the user message), the Tool gate (a tool call), the Memory-write gate, or the End-loop gate ([ADR 0011](adr/0011-gates-fail-closed.md)). The stderr line reads `turn stopped: safety_denied`, or `<gate> gate denied: <reason>` (the Tool gate writes `tool gate denied <name>: <reason>`) for an error. In the logs, find the `gate decision` line with `"decision": "deny"` for the same `trace_id`; `reason` says which rule matched. Gates fail closed: if a Gate's checker errors, the Input, Tool and Memory-write gates deny (the End-loop gate allows). A Tool gate `ask` (a high-risk tool such as `run_command` or an MCP tool) is also denied, because no approver is wired. Nothing in the deploy configuration relaxes a Gate; change the request or the tool.

### Budget exceeded (5)

The agent loop hit a limit: `max_steps`, `token_budget`, `time_budget` or `loop_detected` (the same tool call repeated), or a `budget_exceeded` error. In the logs, `run_metrics` shows how many model and tool calls the run made, and a `repeated identical tool call; ending the run` warning marks a loop. For scheduled `prompt` Jobs the limits are `JUNE_SCHEDULED_MAX_STEPS`, `JUNE_SCHEDULED_MAX_TOTAL_TOKENS` and `JUNE_SCHEDULED_TIMEOUT_SECONDS`; raise them in `.env` and recreate the service (see Rotate a key). Interactive `ask` and `chat` turns use the default Budget, which has no setting. Sub-agents have their own `JUNE_SUB_AGENT_*` limits.

## Stuck or failing Jobs

List a user's Jobs (id, name, kind, schedule, enabled, next run):

```
docker compose run --rm june jobs list --user default
```

A Job whose `next` time is in the past while the Scheduler runs, or one that never fires, usually means the Scheduler is not running (`docker compose ps`) or the Job is `disabled`.

```
docker compose run --rm june jobs disable --user default <job_id>   # stop it firing
docker compose run --rm june jobs enable  --user default <job_id>
docker compose run --rm june jobs remove  --user default <job_id>
```

An unknown id exits 1 with `no job '<id>' for user '<user>'`. A schedule must be 5-field cron or `@every <n><s|m|h|d>` of at least 60 seconds, in UTC; anything else is rejected at `jobs add` with `[invalid_schedule]`.

There is no command to list runs. A run's outcome is in the `job run finished` log line (`outcome` and `error_code`, WARNING when the run did not succeed) and in the `job_runs` table of `jobs.db`. The last 50 runs per Job are kept. Read them with the Python in the image (it has no `sqlite3` binary):

```
docker compose run --rm --entrypoint python june -c "
import sqlite3
rows = sqlite3.connect('/data/jobs.db').execute(
    'select job_id, occurrence, outcome, error_code from job_runs order by started_at desc limit 20')
for row in rows: print(row)"
```

Outcomes: `answered` and `consolidated` succeeded; `failed` carries an `error_code` (`run_timeout`, `internal_error`, or an agent error code); `interrupted` is a shutdown or crash; any other loop stop (`safety_denied`, `max_steps`, `token_budget`, `time_budget`, `loop_detected`, `model_error`, `truncated`) is recorded as is. Triage the code as in the previous section.

## Back up and restore

Stop the Scheduler first so the SQLite files are consistent. The backup command is in [DEPLOY](DEPLOY.md#volumes-and-backup). Compose names the volume `<project>_june-data`, where the project is the directory name by default; check with `docker volume ls`.

```
docker compose stop scheduler
docker run --rm -v <project>_june-data:/data -v "$PWD":/backup alpine tar czf /backup/june-data.tgz -C /data .
```

The archive holds `jobs.db`, `memory.db` and `sessions.db` (and `skills/` once a Skill is saved). Restore into an empty volume, then start:

```
docker compose down
docker volume rm <project>_june-data
docker volume create <project>_june-data
docker run --rm -v <project>_june-data:/data -v "$PWD":/backup alpine tar xzf /backup/june-data.tgz -C /data
docker compose up -d scheduler
```

`june-workspace` (files tools may write) is a separate volume; back it up the same way if you need it. Check a restore with `docker compose run --rm june jobs list --user default`.

## Rotate a key

Edit `.env` on the host (`JUNE_LLM_API_KEY`, and `JUNE_EMBEDDER_API_KEY` or `JUNE_SUMMARIZER_API_KEY` if set), then recreate the service. A plain `restart` does not re-read `.env`; `up -d` recreates the container when the environment changed:

```
docker compose up -d scheduler
```

Revoke the old key with the provider afterwards. Treat a key as exposed to anyone who can steer the agent into `run_command` with the local sandbox ([DEPLOY](DEPLOY.md#sandbox-trade-off)); rotate it if that may have happened. One-shot `docker compose run` commands read `.env` on each run.

## Upgrade and roll back

Upgrade:

```
docker compose stop scheduler
# back up the data volume (previous section)
git pull
docker build -t june:local .
docker compose up -d scheduler
docker compose logs scheduler       # check it started cleanly
```

Roll back: stop the Scheduler, check out the previous revision, rebuild and start. The store schemas are created and extended in place at startup (the Jobs store adds missing columns), and a newer version may have changed a file in a way an older one cannot read, so if the older version fails to open the data, restore the backup taken before the upgrade.

```
docker compose stop scheduler
git checkout <previous revision>
docker build -t june:local .
docker compose up -d scheduler
```
