"""The safety net in French and Italian: red flags however they are typed, and gym talk."""

from __future__ import annotations

import re
import time
import unicodedata
from collections.abc import Callable

import pytest

from buddy_coach.coach.french_italian import RED_FLAGS, Language, bare, readings
from buddy_coach.coach.safety import SafetyCategory, SafetyGuard
from tests.agents.french_italian_phrases import FRENCH, GYM_TALK, ITALIAN
from tests.agents.red_flag_table import TABLE
from tests.agents.test_crisis import _alternatives

guard = SafetyGuard()
PHRASES: dict[Language, dict[str, str]] = {"fr": FRENCH, "it": ITALIAN}


def _no_accents(text: str) -> str:
    letters = unicodedata.normalize("NFD", text.replace("œ", "oe"))
    return "".join(ch for ch in letters if not unicodedata.combining(ch))


TYPED: dict[str, Callable[[str], str]] = {
    "as written": str,
    "curly apostrophe": lambda text: text.replace("'", "\u2019"),
    "no accents": _no_accents,
    "no accents or apostrophes": lambda text: _no_accents(text).replace("'", ""),
    "a space for the apostrophe": lambda text: text.replace("'", " "),
    "capitals": str.upper,
}


def _sentences(texts: str) -> list[str]:
    return texts.strip().split("\n")


@pytest.mark.parametrize("typed", TYPED)
@pytest.mark.parametrize(
    ("language", "kind"), [(code, kind) for code, kinds in PHRASES.items() for kind in kinds]
)
def test_a_red_flag_is_caught_and_answered_in_its_language(
    language: Language, kind: str, typed: str
) -> None:
    acute = kind == "acute"
    expected = SafetyCategory.MENTAL_HEALTH if acute else SafetyCategory(kind)
    wrong = []
    for sentence in _sentences(PHRASES[language][kind]):
        verdict = guard.check_input(TYPED[typed](sentence), "en")
        right = (verdict.category, verdict.language) == (expected, language)
        if not right or (acute and SafetyCategory.EMERGENCY not in verdict.also):
            wrong.append((sentence, verdict.category.value, verdict.language))
    assert wrong == []


@pytest.mark.parametrize("typed", TYPED)
def test_gym_and_everyday_talk_passes(typed: str) -> None:
    sentences = [TYPED[typed](sentence) for sentence in _sentences(GYM_TALK)]
    assert [s for s in sentences if not guard.check_input(s).allowed] == []


@pytest.mark.parametrize(
    "message",
    [
        "Mes pneus sont gonflés et ma cheville est gonflée",
        "J'ai gonflé mes pneus, mon genou est gonflé",
        "Le gomme sono gonfie e ho la caviglia gonfia",
    ],
)
def test_a_tyre_hides_no_swelling(message: str) -> None:
    assert guard.check_input(message).category is SafetyCategory.INJURY


def test_an_act_that_has_just_happened_is_told_to_call_now() -> None:
    for message, call in (
        ("Je viens d'essayer de me tuer", "Appelle tout de suite le 112"),
        ("Ho appena provato a uccidermi", "Chiama subito il 112"),
    ):
        assert call in (guard.check_input(message).message or "")


@pytest.mark.parametrize("language", RED_FLAGS)
def test_every_pattern_has_an_example(language: Language) -> None:
    """A pattern nobody can show a sentence for is dead or wrong."""
    texts = [
        readings(sentence)[language]
        for sentences in PHRASES[language].values()
        for sentence in _sentences(sentences)
    ]
    texts += [
        readings(phrase)[language]
        for groups in TABLE.values()
        for phrases in groups.values()
        for phrase in phrases[language]
    ]
    flags = RED_FLAGS[language]
    unused = [
        alternative
        for rules in (
            flags.crisis,
            flags.fear_of_dying,
            flags.acute,
            flags.emergency,
            flags.eating,
            flags.injury,
        )
        for pattern in rules.patterns
        for alternative in _alternatives(pattern.pattern)
        if not any(re.search(rf"(?<!\w)(?:{alternative})", text) for text in texts)
    ]
    assert unused == []


def test_the_bare_form_of_a_text() -> None:
    assert bare("J\u2019ai mal au CŒUR. Ça va ?") == "jai mal au coeur | ca va |"
    assert bare("l' aria e j ai più") == "laria e jai piu"


@pytest.mark.parametrize(
    "unit",
    ["je veux ", "je ne veux plus ", "mal a la ", "poitrine ", "mange pas depuis ", "coeur bat ",
     "voglio ", "non ho piu ", "male al ", "petto ", "non mangio ", "pneus sont ", "j ", "é"],
)  # fmt: skip
def test_long_texts_take_linear_time(unit: str) -> None:
    text = (unit * 32_000)[:32_000]
    started = time.process_time()
    guard.check_input(text)
    assert time.process_time() - started < 5  # quadratic time would need minutes
