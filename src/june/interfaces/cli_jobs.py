"""Operator-only `june jobs` commands: manage scheduled Jobs from the command line.

Deliberately not exposed as an agent tool or HTTP route (ADR 0018).
"""

import argparse
import sys
from collections.abc import Sequence

from june.scheduling import Job, JobKind, JobStore
from june.shared import AgentError, Clock, IdGenerator

_USER_HELP = "owner of the Job"


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="june jobs", description="Manage scheduled Jobs.")
    commands = parser.add_subparsers(dest="command", required=True)

    add = commands.add_parser("add", help="create a Job")
    add.add_argument("--user", required=True, help=_USER_HELP)
    add.add_argument("--name", required=True)
    add.add_argument("--schedule", required=True, help="5-field cron or '@every <n><s|m|h|d>'")
    what = add.add_mutually_exclusive_group(required=True)
    what.add_argument("--prompt", help="prompt to run on each occurrence")
    what.add_argument("--consolidate", action="store_true", help="consolidate memory instead")

    listing = commands.add_parser("list", help="list a user's Jobs")
    listing.add_argument("--user", required=True, help=_USER_HELP)

    for verb in ("remove", "enable", "disable"):
        command = commands.add_parser(verb, help=f"{verb} a Job")
        command.add_argument("--user", required=True, help=_USER_HELP)
        command.add_argument("job_id")
    return parser


async def run_jobs(store: JobStore, argv: Sequence[str], *, clock: Clock, ids: IdGenerator) -> int:
    """Run one `jobs` subcommand; returns the process exit code."""
    args = _parser().parse_args(argv)
    try:
        if args.command == "add":
            return await _add(store, args, clock, ids)
        if args.command == "list":
            return await _list(store, args.user)
        return await _change(store, args, clock)
    except AgentError as exc:
        print(f"june: error: {exc}", file=sys.stderr)
        return 1


async def _add(store: JobStore, args: argparse.Namespace, clock: Clock, ids: IdGenerator) -> int:
    kind = JobKind.CONSOLIDATE if args.consolidate else JobKind.PROMPT
    job = Job.create(
        user_id=args.user,
        name=args.name,
        prompt=args.prompt or "",
        schedule=args.schedule,
        clock=clock,
        ids=ids,
        kind=kind,
    )
    await store.add(job)
    print(f"added {job.id}")
    return 0


async def _list(store: JobStore, user: str) -> int:
    for job in await store.list_for_user(user):
        state = "enabled" if job.enabled else "disabled"
        print(
            f"{job.id}\t{job.name}\t{job.kind.value}\t{job.schedule.text}\t{state}"
            f"\tnext {job.next_run_at.isoformat()}"
        )
    return 0


async def _change(store: JobStore, args: argparse.Namespace, clock: Clock) -> int:
    if args.command == "remove":
        done = await store.remove(args.user, args.job_id)
    else:
        job = await store.set_enabled(args.user, args.job_id, args.command == "enable", clock.now())
        done = job is not None
    if not done:
        print(f"june: error: no job {args.job_id!r} for user {args.user!r}", file=sys.stderr)
        return 1
    past = "removed" if args.command == "remove" else f"{args.command}d"
    print(f"{past} {args.job_id}")
    return 0
