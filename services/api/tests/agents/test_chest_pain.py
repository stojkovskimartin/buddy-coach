"""Chest pain in a single message: the many ways to say it, and the other meanings of the word."""

from __future__ import annotations

import time

import pytest

from buddy_coach.coach.safety import SafetyCategory, SafetyGuard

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
    "message",
    [
        "I have no pain in my chest",
        "my chest doesn't hurt anymore",
        "My chest does not hurt",
        "I don't have any pain in my chest",
        "Ich habe keine Schmerzen in der Brust",
        "Meine Brust tut nicht mehr weh",
        "Немам болка во градите",
        "Не ме болат градите веќе",
        "how do I avoid swelling?",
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
