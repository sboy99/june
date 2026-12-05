"""The agent loop: ask the model, run requested tools, feed results back, stop.

Every ending has a named `LoopStop`. Errors are caught here and either retried
(retryable model failures), returned to the model as an error tool result
(tool failures), or ended with a stop reason (everything else).
"""

import json
import time
from collections import Counter
from collections.abc import Callable, Sequence

from june.llm import ChatModel, ChatResponse, Message, ToolCall, ToolResult, ToolSpec, Usage
from june.observability import (
    ActivityEvent,
    ModelThinking,
    ToolFinished,
    ToolOutcome,
    ToolStarted,
    content_digest,
    current_activity,
    get_logger,
    span,
    tool_preview,
)
from june.observability.redaction import redact_text
from june.runtime.application.compaction import Compactor
from june.runtime.domain import (
    Budget,
    LoopResult,
    LoopStop,
)
from june.runtime.ports import ToolRunner
from june.shared import AgentError, DomainError

DEFAULT_MAX_MODEL_RETRIES = 2
UNEXPECTED_TOOL_FAILURE = "tool failed unexpectedly"
UNKNOWN_TOOL_CODE = "unknown_tool"
UNEXPECTED_TOOL_CODE = "unexpected_error"

_log = get_logger(__name__)


def _error_result(call: ToolCall, text: str) -> ToolResult:
    return ToolResult(call.id, redact_text(text), is_error=True)


def _call_key(call: ToolCall) -> str:
    return f"{call.name}:{json.dumps(dict(call.arguments), sort_keys=True, default=str)}"


def _sum_usage(total: Usage, extra: Usage) -> Usage:
    return Usage(total.input_tokens + extra.input_tokens, total.output_tokens + extra.output_tokens)


class AgentLoop:
    """Drives a model and a tool runner until an answer or a budget limit."""

    def __init__(
        self,
        model: ChatModel,
        tools: ToolRunner | None = None,
        budget: Budget | None = None,
        max_model_retries: int = DEFAULT_MAX_MODEL_RETRIES,
        compactor: Compactor | None = None,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        if max_model_retries < 0:
            raise DomainError("max_model_retries must not be negative")
        self._model = model
        self._tools = tools
        self._budget = budget or Budget()
        self._max_model_retries = max_model_retries
        self._compactor = compactor
        self._monotonic = monotonic
        self._reporter_failed = False

    async def run(self, messages: Sequence[Message]) -> LoopResult:
        if not messages:
            raise DomainError("messages must not be empty")
        conversation = list(messages)
        added: list[Message] = []
        usage = Usage(0, 0)
        started = self._monotonic()
        seen: Counter[str] = Counter()
        for step in range(1, self._budget.max_steps + 1):
            limit = self._budget.max_total_tokens
            if limit is not None and usage.total_tokens >= limit:
                return self._result(LoopStop.TOKEN_BUDGET, added, step - 1, usage)
            seconds = self._budget.max_seconds
            if seconds is not None and self._monotonic() - started >= seconds:
                return self._result(LoopStop.TIME_BUDGET, added, step - 1, usage)
            try:
                response = await self._complete(self._prompt(conversation))
            except AgentError as exc:
                _log.warning("model call failed: %s", exc.code)
                return self._result(LoopStop.MODEL_ERROR, added, step, usage, exc.code)
            usage = _sum_usage(usage, response.usage)
            conversation.append(response.message)
            added.append(response.message)
            if response.stop_reason != "tool_use":
                stop = (
                    LoopStop.ANSWERED if response.stop_reason == "end_turn" else LoopStop.TRUNCATED
                )
                return self._result(stop, added, step, usage, reply=response.message.content)
            looping = self._is_looping(response.message.tool_calls, seen)
            tool_messages = (
                self._refuse_repeats(response.message.tool_calls)
                if looping
                else await self._run_tools(response.message.tool_calls)
            )
            conversation.extend(tool_messages)
            added.extend(tool_messages)
            if looping:
                return self._result(LoopStop.LOOP_DETECTED, added, step, usage)
        return self._result(LoopStop.MAX_STEPS, added, self._budget.max_steps, usage)

    def _result(
        self,
        stop: LoopStop,
        added: Sequence[Message],
        steps: int,
        usage: Usage,
        error_code: str | None = None,
        reply: str = "",
    ) -> LoopResult:
        return LoopResult(stop, reply, tuple(added), steps, usage, error_code)

    def _prompt(self, conversation: Sequence[Message]) -> Sequence[Message]:
        return self._compactor.compact(conversation) if self._compactor else conversation

    def _is_looping(self, calls: Sequence[ToolCall], seen: Counter[str]) -> bool:
        """Count each call; true once any identical call reaches the repeat limit."""
        for call in calls:
            seen[_call_key(call)] += 1
        return any(count >= self._budget.max_repeated_calls for count in seen.values())

    def _refuse_repeats(self, calls: Sequence[ToolCall]) -> list[Message]:
        _log.warning("repeated identical tool call; ending the run")
        return [
            Message.tool(_error_result(call, "stopped: repeated identical tool call"))
            for call in calls
        ]

    async def _complete(self, conversation: Sequence[Message]) -> ChatResponse:
        specs = tuple(self._tools.specs) if self._tools else ()
        attempt = 0
        while True:
            try:
                return await self._traced_call(conversation, specs, attempt)
            except AgentError as exc:
                if not exc.retryable or attempt >= self._max_model_retries:
                    raise
                attempt += 1
                _log.warning("retrying model call (%d): %s", attempt, exc.code)

    async def _traced_call(
        self, conversation: Sequence[Message], specs: Sequence[ToolSpec], attempt: int
    ) -> ChatResponse:
        prompt = "\n".join(message.content for message in conversation)
        self._report(ModelThinking(active=True))
        try:
            with span("model.call", attempt=attempt, **content_digest("prompt", prompt)):
                return await self._model.complete(conversation, tools=tuple(specs))
        finally:
            self._report(ModelThinking(active=False))

    async def _run_tools(self, calls: Sequence[ToolCall]) -> list[Message]:
        return [Message.tool(await self._run_tool(call)) for call in calls]

    async def _traced_run(self, tools: ToolRunner, call: ToolCall) -> ToolResult:
        arguments = json.dumps(dict(call.arguments), sort_keys=True, default=str)
        with span("tool.call", tool=call.name, **content_digest("arguments", arguments)) as active:
            result = await tools.run(call)
            active.set(**content_digest("result", result.content))
            return result

    async def _run_tool(self, call: ToolCall) -> ToolResult:
        self._report(ToolStarted(call.name, tool_preview(call.arguments)))
        started = self._monotonic()
        result, error_code = await self._attempt_tool(call)
        outcome: ToolOutcome = "error" if result.is_error else "ok"
        seconds = self._monotonic() - started
        self._report(ToolFinished(call.name, outcome, seconds, error_code))
        return result

    def _report(self, event: ActivityEvent) -> None:
        """Hand `event` to the active reporter; a failing reporter never breaks the loop."""
        try:
            current_activity().report(event)
        except Exception:
            if not self._reporter_failed:
                self._reporter_failed = True
                _log.warning("activity reporter raised; further failures are not logged")
                _log.debug("activity reporter failure", exc_info=True)

    async def _attempt_tool(self, call: ToolCall) -> tuple[ToolResult, str | None]:
        """Run one tool call; the second item is the error code when it failed with one."""
        known = {spec.name for spec in self._tools.specs} if self._tools else set()
        if self._tools is None or call.name not in known:
            return _error_result(call, f"unknown tool: {call.name}"), UNKNOWN_TOOL_CODE
        try:
            result = await self._traced_run(self._tools, call)
        except AgentError as exc:
            _log.warning("tool %s failed: %s", call.name, exc.code)
            return _error_result(call, f"{exc.code}: {exc}"), exc.code
        except Exception:
            _log.exception("tool %s raised an unexpected exception", call.name)
            return _error_result(call, UNEXPECTED_TOOL_FAILURE), UNEXPECTED_TOOL_CODE
        return result, None
