"""Schedules: 5-field cron and `@every`, evaluated in UTC. Pure: no I/O, no clock."""

import re
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

from june.shared import DomainError
from june.shared.helpers import require_utc

CRON_FIELD_COUNT = 5
HORIZON = timedelta(days=5 * 366)
MIN_EVERY = timedelta(seconds=60)
MAX_EVERY = timedelta(days=366)
_VALIDATION_START = datetime(2024, 1, 1, tzinfo=UTC)
_EVERY_PATTERN = re.compile(r"@every ([0-9]{1,12})([smhd])")
_UNIT_SECONDS = {"s": 1, "m": 60, "h": 3600, "d": 86400}
_BOUNDS = ((0, 59), (0, 23), (1, 31), (1, 12), (0, 7))
_SUNDAY_AS_SEVEN = 7


class InvalidSchedule(DomainError):
    """A Schedule string is malformed or can never occur."""

    code = "invalid_schedule"


@dataclass(frozen=True)
class _Cron:
    minutes: frozenset[int]
    hours: frozenset[int]
    days_of_month: frozenset[int]
    months: frozenset[int]
    days_of_week: frozenset[int]
    day_of_month_restricted: bool
    day_of_week_restricted: bool

    def day_matches(self, day: date) -> bool:
        in_month = day.day in self.days_of_month
        in_week = (day.weekday() + 1) % 7 in self.days_of_week
        if self.day_of_month_restricted and self.day_of_week_restricted:
            return in_month or in_week
        return in_month and in_week


def _number(text: str) -> int:
    if not (text.isascii() and text.isdigit()):
        raise InvalidSchedule("schedule has a non-numeric field value")
    return int(text)


def _parse_part(part: str, low: int, high: int) -> frozenset[int]:
    range_text, has_step, step_text = part.partition("/")
    step = _number(step_text) if has_step else 1
    if step < 1:
        raise InvalidSchedule("schedule step must be at least 1")
    if range_text == "*":
        start, end = low, high
    elif "-" in range_text:
        first, _, last = range_text.partition("-")
        start, end = _number(first), _number(last)
    elif has_step:
        raise InvalidSchedule("schedule step needs * or a range")
    else:
        start = end = _number(range_text)
    if not low <= start <= end <= high:
        raise InvalidSchedule("schedule field value is out of range")
    return frozenset(range(start, end + 1, step))


def _parse_field(text: str, low: int, high: int) -> frozenset[int]:
    values: set[int] = set()
    for part in text.split(","):
        values |= _parse_part(part, low, high)
    return frozenset(values)


def _parse_cron(fields: list[str]) -> _Cron:
    minutes, hours, days, months, weekdays = (
        _parse_field(text, low, high) for text, (low, high) in zip(fields, _BOUNDS, strict=True)
    )
    return _Cron(
        minutes=minutes,
        hours=hours,
        days_of_month=days,
        months=months,
        days_of_week=frozenset(0 if d == _SUNDAY_AS_SEVEN else d for d in weekdays),
        day_of_month_restricted=not fields[2].startswith("*"),
        day_of_week_restricted=not fields[4].startswith("*"),
    )


def _parse_every(text: str) -> timedelta:
    match = _EVERY_PATTERN.fullmatch(text)
    if match is None:
        raise InvalidSchedule("schedule must be 5 cron fields or '@every <n><s|m|h|d>'")
    seconds = int(match.group(1)) * _UNIT_SECONDS[match.group(2)]
    if not MIN_EVERY.total_seconds() <= seconds <= MAX_EVERY.total_seconds():
        raise InvalidSchedule("@every interval must be between 60 seconds and 366 days")
    return timedelta(seconds=seconds)


def _next_month_start(moment: datetime) -> datetime:
    year, month = (moment.year + 1, 1) if moment.month == 12 else (moment.year, moment.month + 1)
    return datetime(year, month, 1, tzinfo=UTC)


def _next_cron(cron: _Cron, after: datetime) -> datetime:
    candidate = after.replace(second=0, microsecond=0) + timedelta(minutes=1)
    limit = after + HORIZON
    while candidate <= limit:
        if candidate.month not in cron.months:
            candidate = _next_month_start(candidate)
        elif not cron.day_matches(candidate.date()):
            candidate = candidate.replace(hour=0, minute=0) + timedelta(days=1)
        elif candidate.hour not in cron.hours:
            candidate = candidate.replace(minute=0) + timedelta(hours=1)
        elif candidate.minute not in cron.minutes:
            candidate += timedelta(minutes=1)
        else:
            return candidate
    raise InvalidSchedule("schedule has no occurrence within 5 years")


@dataclass(frozen=True)
class Schedule:
    """When a Job is due: either a cron expression or a fixed interval, in UTC."""

    text: str
    _cron: _Cron | None = None
    _every: timedelta | None = None

    @classmethod
    def parse(cls, text: str) -> "Schedule":
        """Parse `text`, raising `InvalidSchedule` if it is bad or never occurs."""
        if not isinstance(text, str):
            raise InvalidSchedule("schedule must be text")
        canonical = " ".join(text.split())
        if canonical.startswith("@"):
            return cls(canonical, _every=_parse_every(canonical))
        fields = canonical.split(" ")
        if len(fields) != CRON_FIELD_COUNT:
            raise InvalidSchedule("schedule must be 5 cron fields or '@every <n><s|m|h|d>'")
        schedule = cls(canonical, _cron=_parse_cron(fields))
        schedule.next_after(_VALIDATION_START)
        return schedule

    def next_after(self, after: datetime, *, previous: datetime | None = None) -> datetime:
        """First occurrence strictly after `after`.

        For `@every`, occurrences sit on multiples of the interval from `previous`
        (the last scheduled time; default `after`), so run duration never drifts.
        """
        require_utc(after, "time")
        if self._every is not None:
            anchor = after if previous is None else previous
            steps = max(1, (after - anchor) // self._every + 1)
            return anchor + steps * self._every
        assert self._cron is not None
        return _next_cron(self._cron, after)
