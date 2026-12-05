"""Why an agent loop ended."""

from enum import StrEnum


class LoopStop(StrEnum):
    """Why the loop ended."""

    ANSWERED = "answered"
    MAX_STEPS = "max_steps"
    TOKEN_BUDGET = "token_budget"
    TIME_BUDGET = "time_budget"
    LOOP_DETECTED = "loop_detected"
    TRUNCATED = "truncated"
    MODEL_ERROR = "model_error"
    SAFETY_DENIED = "safety_denied"
