"""What counts as text in a fetched page, and how its bytes become a string."""

import codecs

_TEXT_APPLICATION_TYPES = frozenset({"application/json", "application/xml"})
_TEXT_APPLICATION_SUFFIXES = ("+json", "+xml")


def is_text_content_type(content_type: str) -> bool:
    """True for `text/*`, JSON, XML and `+json` / `+xml` media types; parameters are ignored."""
    media_type = content_type.split(";", 1)[0].strip().lower()
    return (
        media_type.startswith("text/")
        or media_type in _TEXT_APPLICATION_TYPES
        or (
            media_type.startswith("application/")
            and media_type.endswith(_TEXT_APPLICATION_SUFFIXES)
        )
    )


def decode_text(data: bytes, charset: str | None) -> str:
    """Decode with `charset`; an unknown or missing charset means UTF-8; bad bytes are replaced."""
    try:
        encoding = codecs.lookup(charset).name if charset else "utf-8"
    except LookupError:
        encoding = "utf-8"
    return data.decode(encoding, errors="replace")
