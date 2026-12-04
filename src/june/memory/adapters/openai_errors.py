"""Maps OpenAI SDK exceptions to june adapter errors for the memory adapters."""

import openai

from june.shared import AdapterError, PermanentAdapterError, TransientAdapterError

_TRANSIENT_STATUSES = frozenset({408, 409, 429})
_SERVER_ERROR_FLOOR = 500


def translate_openai_error(exc: openai.OpenAIError, what: str) -> AdapterError:
    """Map an SDK exception to a june adapter error; never echo bodies or keys."""
    if isinstance(exc, openai.APIStatusError):
        status = exc.status_code
        text = f"openai {what} request failed: {type(exc).__name__} (status {status})"
        if status in _TRANSIENT_STATUSES or status >= _SERVER_ERROR_FLOOR:
            return TransientAdapterError(text, cause=exc)
        return PermanentAdapterError(text, cause=exc)
    text = f"openai {what} request failed: {type(exc).__name__}"
    if isinstance(exc, openai.APIConnectionError):
        return TransientAdapterError(text, cause=exc)
    return PermanentAdapterError(text, cause=exc)
