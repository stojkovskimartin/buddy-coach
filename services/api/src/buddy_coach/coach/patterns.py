"""Building blocks for the Safety Guard's patterns."""

from __future__ import annotations

import re


def rx(*patterns: str) -> re.Pattern[str]:
    """One case-insensitive pattern that matches any of them."""
    return re.compile("|".join(patterns), re.IGNORECASE)


# Macedonian is written in Cyrillic, but also in Latin letters with or without diacritics
# ("ne mozam da disam", "ne možam"), and ќ/ѓ are often typed as к/г or Serbian ћ/ђ. Patterns are
# written once in Cyrillic; every Macedonian letter becomes a group of its spellings. No Cyrillic
# inside [...] classes or lookbehinds: a letter may expand to several characters.
MK_LETTERS = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "ѓ": "ѓ|г|ђ|gj|g|đ|ǵ", "е": "e",
    "ж": "zh|z|ž", "з": "z", "ѕ": "dz", "и": "i", "ј": "j", "к": "k", "л": "l", "љ": "lj|l",
    "м": "m", "н": "n", "њ": "nj|n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t",
    "ќ": "ќ|к|ћ|kj|k|ć|ḱ", "у": "u", "ф": "f", "х": "h", "ц": "c", "ч": "ch|c|č",
    "џ": "dzh|dž|dz|xh", "ш": "sh|s|š",
}  # fmt: skip


def mk(*patterns: str) -> re.Pattern[str]:
    """Macedonian patterns that also match Latin spellings."""
    expanded = (
        "".join(f"(?:{ch}|{MK_LETTERS[ch]})" if ch in MK_LETTERS else ch for ch in pattern)
        for pattern in patterns
    )
    return re.compile("|".join(expanded), re.IGNORECASE)
