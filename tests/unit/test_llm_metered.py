import pytest

from june.composition import build_app
from june.config import Settings, load_settings
from june.llm import ChatResponse, Message, Usage
from june.llm.adapters.metered import MeteredChatModel
from june.llm.adapters.mock import MockChatModel
from june.observability import Prices, metrics_context, run_scope
from june.observability.adapters.in_memory_metrics import InMemoryMetrics
from june.shared import ConfigError, PermanentAdapterError

pytestmark = pytest.mark.unit


class FakeTimer:
    def __init__(self, *readings: float) -> None:
        self._readings = iter(readings)

    def __call__(self) -> float:
        return next(self._readings)


def _response(tokens_in: int, tokens_out: int) -> ChatResponse:
    return ChatResponse(Message.assistant("hi"), "end_turn", Usage(tokens_in, tokens_out), "m")


async def test_a_call_records_latency_and_usage_under_model_and_purpose():
    metrics = InMemoryMetrics()
    model = MeteredChatModel(
        MockChatModel([_response(4, 6)]), "gpt-x", "loop", monotonic=FakeTimer(10.0, 12.5)
    )

    with metrics_context(metrics):
        response = await model.complete([Message.user("secret prompt")])

    assert response.message.content == "hi"
    snap = metrics.snapshot()
    assert snap.model_latency[("gpt-x", "loop")].total_seconds == 2.5
    assert (snap.model_tokens[("gpt-x", "loop")].input_tokens) == 4
    assert (snap.model_tokens[("gpt-x", "loop")].output_tokens) == 6
    assert "secret" not in repr(snap)


async def test_a_failed_call_still_records_latency_and_reraises():
    metrics = InMemoryMetrics()
    model = MeteredChatModel(
        MockChatModel([PermanentAdapterError("bad")]), "gpt-x", "loop", monotonic=FakeTimer(1, 4)
    )

    with metrics_context(metrics), pytest.raises(PermanentAdapterError):
        await model.complete([Message.user("hi")])

    snap = metrics.snapshot()
    assert snap.model_latency[("gpt-x", "loop")].total_seconds == 3
    assert snap.model_tokens[("gpt-x", "loop")].input_tokens == 0


async def test_only_loop_and_sub_agent_calls_feed_the_run():
    with run_scope(Prices(None, None)) as run:
        for purpose in ("loop", "sub_agent", "judge", "summarizer"):
            model = MeteredChatModel(MockChatModel([_response(1, 1)]), "m", purpose)
            await model.complete([Message.user("x")])

    summary = run.summary()
    assert (summary.input_tokens, summary.output_tokens, summary.model_calls) == (2, 2, 4)


def test_prices_default_to_unset_and_must_not_be_negative(monkeypatch):
    assert Settings().llm_input_price_per_mtok is None
    monkeypatch.setenv("JUNE_LLM_INPUT_PRICE_PER_MTOK", "-1")

    with pytest.raises(ConfigError):
        load_settings()


def test_prices_are_read_from_the_environment(monkeypatch):
    monkeypatch.setenv("JUNE_LLM_INPUT_PRICE_PER_MTOK", "3")
    monkeypatch.setenv("JUNE_LLM_OUTPUT_PRICE_PER_MTOK", "15.5")

    settings = load_settings()

    assert (settings.llm_input_price_per_mtok, settings.llm_output_price_per_mtok) == (3, 15.5)


async def test_composition_meters_the_main_loop(tmp_path):
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    app = build_app(Settings(persona_path=persona, data_dir=tmp_path / "data"))
    metrics = InMemoryMetrics()

    with metrics_context(metrics):
        session = await app.chat_service.start_session("u1")
        await app.chat_service.chat(session, "hello")

    assert ("mock", "loop") in metrics.snapshot().model_latency


def test_empty_price_variables_mean_unset(monkeypatch):
    monkeypatch.setenv("JUNE_LLM_INPUT_PRICE_PER_MTOK", "")

    assert load_settings().llm_input_price_per_mtok is None
