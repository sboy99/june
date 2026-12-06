"""Builds the tone policy parts for `build_agent` (ADR 0033)."""

from dataclasses import dataclass

from june.config import Settings
from june.llm import ChatModel, Message
from june.llm.adapters.mock import MockChatModel
from june.runtime.adapters.model_reply_rewriter import ModelReplyRewriter
from june.safety import EndLoopGate, LengthClassifier, ModelToneJudge, ToneClassifier
from june.safety.adapters.tone_judge import Complete

MAX_JUDGE_TOKENS = 20


@dataclass(frozen=True)
class ToneParts:
    """The Gate 4 instance and the rewriter the chat service uses."""

    gate: EndLoopGate
    rewriter: ModelReplyRewriter


def _completer(model: ChatModel) -> Complete:
    async def complete(prompt: str) -> str:
        response = await model.complete([Message.user(prompt)], max_tokens=MAX_JUDGE_TOKENS)
        return response.message.content

    return complete


def build_tone_parts(settings: Settings, chat_model: ChatModel) -> ToneParts:
    """Gate 4 with the tone rules and judge, and the model rewriter.

    The offline mock provider gets rules only and its own mock for rewrites, so the
    scripted main model is never consumed by tone calls.
    """
    cap = settings.effective_tone_cap
    offline = settings.llm_provider == "mock"
    judge = None if offline else ModelToneJudge(_completer(chat_model), cap)
    rewrite_model = MockChatModel(model=settings.llm_model) if offline else chat_model
    gate = EndLoopGate(LengthClassifier(), tone_classifier=ToneClassifier(), tone_judge=judge)
    return ToneParts(gate, ModelReplyRewriter(rewrite_model, cap.value))
