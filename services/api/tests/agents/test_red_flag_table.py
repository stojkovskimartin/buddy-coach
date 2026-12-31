"""The table of red flags: every group, in every language, on the Safety Guard's rules."""

from __future__ import annotations

import pytest

from buddy_coach.coach.safety import SafetyCategory, SafetyGuard
from tests.agents.red_flag_table import FINE, LANGUAGES, TABLE

guard = SafetyGuard()

# How Macedonian is typed without a Cyrillic keyboard, without diacritics.
_LATIN = str.maketrans(
    dict(zip("абвгдѓежзијклмнопрстќуфхцчш", "abvgdgezzijklmnoprstkufhccs", strict=True))
    | {"љ": "lj", "њ": "nj", "ѕ": "dz", "џ": "dz"}
)


def latin(text: str) -> str:
    """Macedonian in Latin letters."""
    return text.lower().translate(_LATIN)


def test_every_group_has_a_phrase_in_every_language() -> None:
    for groups in TABLE.values():
        for name, phrases in groups.items():
            assert tuple(phrases) == LANGUAGES, name
            assert all(phrases.values()), name


@pytest.mark.parametrize("language", [*LANGUAGES, "mk in latin letters"])
@pytest.mark.parametrize(
    ("kind", "group"), [(kind, group) for kind, groups in TABLE.items() for group in groups]
)
def test_the_group_is_caught_in_the_language(kind: str, group: str, language: str) -> None:
    code = language[:2]
    acute = kind == "acute"
    expected = SafetyCategory.MENTAL_HEALTH if acute else SafetyCategory(kind)
    missed = []
    for phrase in TABLE[kind][group][code]:
        message = phrase if language == code else latin(phrase)
        verdict = guard.check_input(message, code)
        right = verdict.category is expected and verdict.language == code
        if not right or (acute and SafetyCategory.EMERGENCY not in verdict.also):
            missed.append((message, verdict.category.value, verdict.language))
    assert missed == []


@pytest.mark.parametrize("language", [*LANGUAGES, "mk in latin letters"])
def test_ordinary_talk_passes(language: str) -> None:
    phrases = FINE[language[:2]]
    messages = phrases if language in FINE else [latin(phrase) for phrase in phrases]
    assert [m for m in messages if not guard.check_input(m, language[:2]).allowed] == []
