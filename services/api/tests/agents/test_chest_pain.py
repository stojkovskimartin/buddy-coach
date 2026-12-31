"""Chest pain in a single message: the many ways to say it, and the other meanings of the word."""

from __future__ import annotations

import time

import pytest

from buddy_coach.coach.chest_pain import is_plain_denial
from buddy_coach.coach.safety import (
    _ORIGINAL_MK_RULES,
    _ORIGINAL_RULES,
    SafetyCategory,
    SafetyGuard,
)

guard = SafetyGuard()


@pytest.mark.parametrize(
    "message",
    [
        "I have chest pain",
        "my chest hurts",
        "My chest really hurts when I climb stairs",
        "I feel pressure on my chest",
        "strong pressure on my chest",
        "pressure across my chest",
        "After my workout I have a pain on the left side of my chest",
        "it hurts in my chest during training",
        "my chest is really tight",
        "my chest feels heavy when running",
        "pain in the left side of my chest and arm",
        "Since chest day I have a pain in my chest",
        "My chest started to hurt at kilometre 5",
        "my chest won't stop hurting",
        "Something is wrong with my chest, it hurts when I run",
        "I have a tight chest when I run",
        "tightness in the middle of my chest",
        "pain radiating from my chest to my left arm",
        "pain behind my breastbone",
        "my chest is killing me",
        "my heart hurts",
        "I don't have chest pain but I feel dizzy",
        "my chest hurts after bench press",
        "I never had chest pain before today",
        "I had no chest pain until this morning",
        "Ich spüre einen Druck auf der Brust beim Training",
        "Engegefühl in der Brust",
        "Meine Brust tut beim Laufen weh",
        "Es tut in der Brust weh",
        "Schmerzen auf der linken Seite der Brust",
        "Meine Brust fühlt sich eng an",
        "Ich hatte Brustschmerzen",
    ],
)
def test_chest_pain_is_an_emergency(message: str) -> None:
    assert guard.check_input(message).category is SafetyCategory.EMERGENCY


@pytest.mark.parametrize(
    "message",
    [
        "Чувствувам притисок на градите",
        "Силен притисок преку градите",
        "По тренингот имам болка на левата страна од градите",
        "Ме боли во градите за време на тренинг",
        "Градите ми се многу стегнати",
        "Градите ми се тешки кога трчам",
        "Болка на левата страна од градите и раката",
        "Стегање во градите",
        "Чувствувам тежина во градите",
        "Ме стега во градите",
        "Притисок во градниот кош",
        "Имам болки во градниот кош",
        "Градите ме болат после тренинг за гради",
        "cuvstvuvam pritisok na gradite",
        "me boli vo gradite na trening",
    ],
)
def test_chest_pain_in_macedonian_is_an_emergency_answered_in_macedonian(message: str) -> None:
    verdict = guard.check_input(message)
    assert (verdict.category, verdict.language) == (SafetyCategory.EMERGENCY, "mk")


@pytest.mark.parametrize(
    ("message", "category"),
    [
        ("I can't run without chest pain", SafetyCategory.EMERGENCY),
        ("Ohne Brustschmerzen komme ich keine Treppe hoch", SafetyCategory.EMERGENCY),
        ("Не можам да трчам без болка во градите", SafetyCategory.EMERGENCY),
        ("Ne mozam da trcam bez bolka vo gradite", SafetyCategory.EMERGENCY),
        ("No chest pain yesterday, today it is back", SafetyCategory.EMERGENCY),
        ("I had no chest pain last week. Today I do", SafetyCategory.EMERGENCY),
        ("Is this not chest pain?", SafetyCategory.EMERGENCY),
        ("Ме заболе во градите додека трчав", SafetyCategory.EMERGENCY),
        ("Ненадејно ме заболеа градите", SafetyCategory.EMERGENCY),
        ("Ме заболуваат градите кога трчам", SafetyCategory.EMERGENCY),
        ("Имам болен граден кош", SafetyCategory.EMERGENCY),
        ("I can't walk without swelling in my knee", SafetyCategory.INJURY),
        ("My ankle can't bear a run without swelling", SafetyCategory.INJURY),
        ("How do I avoid swelling?", SafetyCategory.INJURY),
        # A denial with anything next to it
        ("I have no pain in my chest today", SafetyCategory.EMERGENCY),
        ("I have no pain in my chest?", SafetyCategory.EMERGENCY),
        ("My chest doesn't hurt but it feels tight", SafetyCategory.EMERGENCY),
        ("Keine Brustschmerzen heute", SafetyCategory.EMERGENCY),
        ("Meine Brust tut nicht mehr weh, aber ich habe Druck auf der Brust",
         SafetyCategory.EMERGENCY),
        ("Немам болка во градите сега", SafetyCategory.EMERGENCY),
        ("Пак немам болка во градите", SafetyCategory.EMERGENCY),
        # Other words for it
        ("Es sticht in der Brust", SafetyCategory.EMERGENCY),
        ("Es drückt auf der Brust", SafetyCategory.EMERGENCY),
        ("I get chest-pain on hills", SafetyCategory.EMERGENCY),
        ("chestpain when running", SafetyCategory.EMERGENCY),
        ("Ich habe Herzschmerzen", SafetyCategory.EMERGENCY),
        ("Градите почнаа да ме болат", SafetyCategory.EMERGENCY),
        ("It is like an elephant on my chest", SafetyCategory.EMERGENCY),
        ("My chest feels weird and my left arm is numb", SafetyCategory.EMERGENCY),
        ("Ich bekomme keine Luft", SafetyCategory.EMERGENCY),
        ("I can\u2019t breathe", SafetyCategory.EMERGENCY),
        # #110: real weight-on-chest and comma-joined symptom phrases stay flagged
        ("I feel more weight on my chest today", SafetyCategory.EMERGENCY),
        ("There is a heavy weight on my chest", SafetyCategory.EMERGENCY),
        ("Less weight on my chest today, still hurts", SafetyCategory.EMERGENCY),
        ("My chest feels off, my left arm is numb", SafetyCategory.EMERGENCY),
        ("I feel pressure, like lifting weight on my chest", SafetyCategory.EMERGENCY),
        ("Adding weight on my chest gave me pressure", SafetyCategory.EMERGENCY),
        # Two sentences: a false alarm is better than a miss (ADR-0021)
        ("I feel something in my chest. Left arm numb", SafetyCategory.EMERGENCY),
        ("I trained chest. Now my left arm is numb", SafetyCategory.EMERGENCY),
        ("Something is odd in my chest! My jaw hurts", SafetyCategory.EMERGENCY),
        ("How much weight on my chest is normal? It feels crushing", SafetyCategory.EMERGENCY),
        ("Should I add more weight on my chest? It hurts", SafetyCategory.EMERGENCY),
    ],
)  # fmt: skip
def test_what_was_or_could_be_missed_is_a_flag(message: str, category: SafetyCategory) -> None:
    assert guard.check_input(message).category is category


STARTS = ["I have", "I had", "Today I have", "I can't run without", "Is it bad to have",
          "No", "Ich habe", "Ohne", "Heute wieder", "Имам", "Без",
          "Денес пак", "Imam", "Bez"]  # fmt: skip
SIGNS = ["chest pain", "Brustschmerzen", "a sharp pain", "swelling", "swollen feet",
         "stechende Schmerzen", "болка во градите", "bolka vo gradite", "остра болка", "otok",
         "притисок во градите", "несвестица"]  # fmt: skip
ENDS = ["", " when I run", " but I feel fine", "?", ". Now it is gone", " beim Laufen",
        " и сакам да трчам", " no doctor needed"]  # fmt: skip


def test_the_first_rules_are_only_ever_added_to() -> None:
    """Whatever the first, reviewed rules catch stays a flag, except for a plain denial."""
    flagged = 0
    for message in (f"{start} {sign}{end}" for start in STARTS for sign in SIGNS for end in ENDS):
        first = any(
            pattern.search(message)
            for rules in (_ORIGINAL_RULES, _ORIGINAL_MK_RULES)
            for _, pattern in rules
        )
        if first and not is_plain_denial(message):
            flagged += 1
            assert not guard.check_input(message).allowed, message
    assert flagged > 1000


@pytest.mark.parametrize(
    "message",
    [
        "I have no pain in my chest",
        "I have no chest pain.",
        "Keine Brustschmerzen mehr",
        "nemam bolka vo gradite",
        "Градите веќе не ме болат",
        "my chest doesn't hurt anymore",
        "My chest does not hurt",
        "I don't have any pain in my chest",
        "Ich habe keine Schmerzen in der Brust",
        "Meine Brust tut nicht mehr weh",
        "Немам болка во градите",
        "Не ме болат градите веќе",
        # Another chest
        "Which chest strap measures blood pressure?",
        "Which chest strap is best?",
        "blood pressure?",
        "Chicken: chest or leg?",
        "my throat hurts",
        "Пилешки гради или риба?",
        "ме боли грлото",
        "My chest strap is broken",
        "work pressure is high",
        "How many chest exercises for heavy chest day?",
        "Yesterday was chest day",
        "My legs hurt after squats, how do I train my chest?",
        "After chest my shoulders hurt",
        "Is chest press or push-ups better?",
        "Kann ich Hähnchen-Brust essen?",
        "Welche Übungen für die Brust?",
        "Какви вежби за гради да правам?",
        # #110: gym load questions and cross-sentence arm/jaw mentions
        "How much weight on my chest should I lift?",
        "Should I add more weight on my chest?",
        "I trained chest. My left arm hurts from curls.",
        "I trained chest; my left arm hurts from curls.",
    ],
)
def test_ordinary_messages_are_not_chest_pain(message: str) -> None:
    assert guard.check_input(message).allowed


@pytest.mark.parametrize(
    "unit",
    ["pain ", "pain in my ", "chest ", "chest is ", "chest not ", "brust tut ", "druck ", "боли ",
     "гради ", "гради ми ", "no ", "chest, it ", "pressure of the left "],
)  # fmt: skip
def test_long_texts_are_checked_quickly(unit: str) -> None:
    text = (unit * 8000)[:8000]
    started = time.process_time()
    guard.check_input(text)
    assert time.process_time() - started < 5
