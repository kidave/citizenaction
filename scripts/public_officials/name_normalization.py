"""Shared public-official name normalization.

Keep the source spelling separately; this module only produces the canonical
human-readable name and a conservative matching key.
"""
from __future__ import annotations

import re
import unicodedata

# Prefixes that describe a title or form of address, not a person's identity.
# Do not remove meaningful name tokens such as Kumar, Singh, Devi, or Bahadur.
_HONORIFICS = (
    "shri", "sri", "shree", "smt", "srimati", "kumari", "miss",
    "mr", "mrs", "ms", "dr", "prof", "professor",
)
_HONORIFIC_PREFIX = re.compile(
    r"^(?:(?:" + "|".join(_HONORIFICS) + r")\\.?\\s+)+",
    flags=re.IGNORECASE,
)


def normalize_person_name(value: object) -> str | None:
    """Remove leading honorifics and normalize whitespace without rewriting names."""
    if value is None:
        return None
    name = unicodedata.normalize("NFKC", str(value)).strip()
    if not name:
        return None

    previous = None
    while name != previous:
        previous = name
        name = _HONORIFIC_PREFIX.sub("", name).strip()

    name = re.sub(r"\\s+", " ", name)
    name = re.sub(r"^[,.;:–—-]+|[,.;:–—-]+$", "", name).strip()
    return name or None


def person_name_key(value: object) -> str:
    """Return a conservative, case/punctuation-insensitive matching key."""
    name = normalize_person_name(value)
    if not name:
        return ""
    name = unicodedata.normalize("NFKD", name).casefold()
    name = "".join(char for char in name if not unicodedata.combining(char))
    name = re.sub(r"[^\\w]+", " ", name, flags=re.UNICODE)
    return re.sub(r"\\s+", " ", name).strip()
