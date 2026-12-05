"""Safe logging of prompts and tool output: size and hash, full text only at DEBUG."""

import hashlib
import logging

HASH_LENGTH = 16


def content_digest(label: str, text: str) -> dict[str, object]:
    """Return `<label>_size` (characters) and `<label>_hash` (first 16 hex of SHA-256).

    Never includes the text, at any log level.
    """
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:HASH_LENGTH]
    return {f"{label}_size": len(text), f"{label}_hash": digest}


def content_fields(logger: logging.Logger, label: str, text: str) -> dict[str, object]:
    """Return log extras for sensitive content.

    The digest fields of `content_digest`, plus `<label>_text` only when the
    logger's effective level is DEBUG (and is still redacted on output).
    """
    fields = content_digest(label, text)
    if logger.isEnabledFor(logging.DEBUG):
        return {**fields, f"{label}_text": text}
    return fields
