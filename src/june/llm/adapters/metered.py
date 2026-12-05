"""Decorator that times every `ChatModel` call and records its Usage as metrics."""

import time
from collections.abc import Callable, Sequence

from june.llm.ports import ChatModel, ChatResponse, Message, ToolSpec
from june.observability import ModelCallRecord, ModelPurpose, record_model_call


class MeteredChatModel:
    """Wraps a `ChatModel`; records latency, and tokens when the call succeeds.

    `model` and `purpose` are the labels (`loop` or `sub_agent`). Messages
    and replies are never recorded. A failed call records its latency and is re-raised.
    """

    def __init__(
        self,
        inner: ChatModel,
        model: str,
        purpose: ModelPurpose,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        self._inner = inner
        self._model = model
        self._purpose = purpose
        self._monotonic = monotonic

    async def complete(
        self,
        messages: Sequence[Message],
        *,
        tools: Sequence[ToolSpec] = (),
        max_tokens: int | None = None,
    ) -> ChatResponse:
        started = self._monotonic()
        try:
            response = await self._inner.complete(messages, tools=tools, max_tokens=max_tokens)
        except BaseException:
            self._record(started, 0, 0, ok=False)
            raise
        self._record(started, response.usage.input_tokens, response.usage.output_tokens, ok=True)
        return response

    def _record(self, started: float, tokens_in: int, tokens_out: int, *, ok: bool) -> None:
        record_model_call(
            ModelCallRecord(
                self._model, self._purpose, self._monotonic() - started, tokens_in, tokens_out, ok
            )
        )
