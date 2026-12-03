"""Schedule parsing and next-occurrence behaviour (SHIP-345)."""

from datetime import UTC, datetime, timedelta

import pytest

from june.scheduling import InvalidSchedule, Schedule
from june.shared import DomainError


def utc(*args: int) -> datetime:
    return datetime(*args, tzinfo=UTC)


@pytest.mark.parametrize(
    ("text", "after", "expected"),
    [
        ("* * * * *", utc(2026, 1, 1, 0, 0), utc(2026, 1, 1, 0, 1)),
        ("* * * * *", utc(2026, 1, 1, 0, 0, 59), utc(2026, 1, 1, 0, 1)),
        ("30 9 * * *", utc(2026, 1, 1, 9, 30), utc(2026, 1, 2, 9, 30)),
        ("30 9 * * *", utc(2026, 1, 1, 9, 29), utc(2026, 1, 1, 9, 30)),
        ("*/15 * * * *", utc(2026, 1, 1, 0, 14), utc(2026, 1, 1, 0, 15)),
        ("*/15 * * * *", utc(2026, 1, 1, 0, 45), utc(2026, 1, 1, 1, 0)),
        ("0,30 8-9 * * *", utc(2026, 1, 1, 8, 30), utc(2026, 1, 1, 9, 0)),
        ("0 8-18/5 * * *", utc(2026, 1, 1, 8, 0), utc(2026, 1, 1, 13, 0)),
        ("0 0 1 * *", utc(2026, 1, 1, 0, 0), utc(2026, 2, 1, 0, 0)),
        ("0 0 1 3 *", utc(2026, 3, 1, 0, 0), utc(2027, 3, 1, 0, 0)),
        ("0 0 * * 1", utc(2026, 1, 1), utc(2026, 1, 5)),  # Thursday -> Monday
        ("0 0 * * 0", utc(2026, 1, 1), utc(2026, 1, 4)),  # Sunday as 0
        ("0 0 * * 7", utc(2026, 1, 1), utc(2026, 1, 4)),  # Sunday as 7
        ("0 0 29 2 *", utc(2026, 1, 1), utc(2028, 2, 29)),  # leap day
        ("59 23 31 12 *", utc(2026, 12, 31, 23, 59), utc(2027, 12, 31, 23, 59)),
    ],
)
def test_cron_next_occurrence_is_strictly_after_the_given_time(text, after, expected):
    assert Schedule.parse(text).next_after(after) == expected


def test_day_of_month_and_day_of_week_combine_with_or_when_both_restricted():
    schedule = Schedule.parse("0 0 15 * 1")  # the 15th OR any Monday

    first = schedule.next_after(utc(2026, 1, 1))  # Mon 5th comes before the 15th
    second = schedule.next_after(utc(2026, 1, 11))  # Sun 11th -> Mon 12th
    third = schedule.next_after(utc(2026, 1, 12))  # Mon 12th -> Thu 15th

    assert (first, second, third) == (utc(2026, 1, 5), utc(2026, 1, 12), utc(2026, 1, 15))


def test_a_star_step_day_field_does_not_count_as_restricted():
    schedule = Schedule.parse("0 0 */2 * 1")  # Mondays only that fall on odd days

    assert schedule.next_after(utc(2026, 1, 1)) == utc(2026, 1, 5)
    assert schedule.next_after(utc(2026, 1, 5)) == utc(2026, 1, 19)  # 12th is even


@pytest.mark.parametrize(
    ("text", "seconds"),
    [("@every 60s", 60), ("@every 90m", 5400), ("@every 2h", 7200), ("@every 366d", 366 * 86400)],
)
def test_every_adds_the_interval_when_there_is_no_previous_time(text, seconds):
    after = utc(2026, 1, 1, 0, 0, 30)

    assert Schedule.parse(text).next_after(after) == after + timedelta(seconds=seconds)


def test_every_counts_from_the_previous_scheduled_time_so_it_does_not_drift():
    schedule = Schedule.parse("@every 10m")
    previous = utc(2026, 1, 1, 0, 0)

    result = schedule.next_after(utc(2026, 1, 1, 0, 25, 7), previous=previous)

    assert result == utc(2026, 1, 1, 0, 30)


def test_every_with_a_previous_time_equal_to_now_moves_one_interval():
    schedule = Schedule.parse("@every 10m")
    now = utc(2026, 1, 1, 0, 0)

    assert schedule.next_after(now, previous=now) == utc(2026, 1, 1, 0, 10)


@pytest.mark.parametrize(
    "text",
    [
        "",
        "   ",
        "* * * *",
        "* * * * * *",
        "60 * * * *",
        "* 24 * * *",
        "* * 0 * *",
        "* * 32 * *",
        "* * * 13 *",
        "* * * 0 *",
        "* * * * 8",
        "5-1 * * * *",
        "*/0 * * * *",
        "*/x * * * *",
        "1/5 * * * *",
        "1-2-3 * * * *",
        "a * * * *",
        "-1 * * * *",
        ", * * * *",
        "* * * jan *",
        "@daily",
        "@every",
        "@every 59s",
        "@every 367d",
        "@every 5w",
        "@every 5",
        "@every m",
        "@every 1.5h",
        "@every -5m",
        "@every 99999999999999999999d",
        "0 0 31 2 *",  # no occurrence in 5 years
        "0 0 30 2 *",
    ],
)
def test_bad_or_impossible_schedules_are_rejected(text):
    with pytest.raises(InvalidSchedule):
        Schedule.parse(text)


def test_invalid_schedule_is_a_domain_error():
    assert issubclass(InvalidSchedule, DomainError)


def test_non_text_input_is_rejected():
    with pytest.raises(InvalidSchedule):
        Schedule.parse(None)  # type: ignore[arg-type]


def test_schedules_with_the_same_meaning_are_equal_and_keep_a_canonical_text():
    assert Schedule.parse("  0   9 * * * ") == Schedule.parse("0 9 * * *")
    assert Schedule.parse("0 9 * * *").text == "0 9 * * *"


def test_next_after_requires_a_utc_time():
    with pytest.raises(DomainError):
        Schedule.parse("* * * * *").next_after(datetime(2026, 1, 1))
