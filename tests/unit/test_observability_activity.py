import pytest

from june.observability import (
    NOOP_ACTIVITY,
    ModelThinking,
    activity_context,
    current_activity,
    tool_preview,
)

pytestmark = pytest.mark.unit


class Recorder:
    def __init__(self) -> None:
        self.events: list[object] = []

    def report(self, event: object) -> None:
        self.events.append(event)


def test_default_reporter_is_the_noop():
    assert current_activity() is NOOP_ACTIVITY


def test_activity_context_binds_and_restores_the_reporter():
    recorder = Recorder()

    with activity_context(recorder):
        current_activity().report(ModelThinking(active=True))

    assert recorder.events == [ModelThinking(active=True)]
    assert current_activity() is NOOP_ACTIVITY


def test_preview_shows_key_value_pairs_on_one_line():
    assert tool_preview({"path": "README.md", "mode": "r"}) == "path=README.md mode=r"


def test_preview_keeps_only_the_first_three_arguments():
    assert tool_preview({"a": 1, "b": 2, "c": 3, "d": 4}) == "a=1 b=2 c=3"


def test_preview_collapses_whitespace_in_values():
    assert tool_preview({"text": "a\n\n  b\tc"}) == "text=a b c"


def test_preview_is_cut_at_sixty_characters():
    preview = tool_preview({"text": "x" * 200})

    assert len(preview) == 60
    assert preview.endswith("…")


def test_preview_redacts_secret_keys_and_values():
    preview = tool_preview({"api_key": "hunter2", "note": "Bearer abc.def.ghi"})

    assert "hunter2" not in preview
    assert "abc.def.ghi" not in preview
    assert "[REDACTED]" in preview


def test_preview_of_no_arguments_is_empty():
    assert tool_preview({}) == ""


@pytest.mark.parametrize(
    "arguments, leaked",
    [
        ({"url": "https://bob:hunter2@example.com/x"}, "hunter2"),
        ({"command": "mysql -h db -p hunter2 -e ok"}, "hunter2"),
        ({"command": "curl -u alice:hunter2 https://example.com"}, "hunter2"),
    ],
)
def test_preview_redacts_url_userinfo_and_password_flags(arguments, leaked):
    assert leaked not in tool_preview(arguments)
