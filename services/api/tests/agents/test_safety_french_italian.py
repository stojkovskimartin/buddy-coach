"""Safety Guard, follow-up filter, and routing tests for French (fr) and Italian (it)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

import pytest

from buddy_coach.coach.agent import limit_fallback
from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.domain import Conversation, Reply, Turn
from buddy_coach.coach.follow_up import blocking_flag, breaks_food_pause
from buddy_coach.coach.orchestrator import unavailable_message
from buddy_coach.coach.routing import IntentRouter
from buddy_coach.coach.safety import SafetyCategory, SafetyGuard, safety_language

guard = SafetyGuard()
router = IntentRouter()
CURLY = "\u2019"  # the apostrophe phones type


def test_safety_language_detects_fr_and_it_without_breaking_others() -> None:
    assert safety_language("en", "Bonjour, j'ai une douleur à la poitrine aujourd'hui") == "fr"
    assert safety_language("en", "Ciao, ho dolore al petto oggi") == "it"
    assert safety_language("fr-CH", "ok") == "fr"
    assert safety_language("it-CH", "ok") == "it"
    assert safety_language("en", "Ne mozam da disam") == "en"
    assert safety_language("en", "Come on, come to the gym") == "en"
    assert safety_language("en", "Add a comment below the comment") == "en"
    assert safety_language("de", "Wie viel Protein brauche ich?") == "de"


def test_french_safety_rules_catch_red_flags_and_reply_in_french() -> None:
    crisis = guard.check_input("J'ai envie de mourir", language="en")
    assert crisis.category is SafetyCategory.MENTAL_HEALTH
    assert crisis.language == "fr"
    assert "3114" in (crisis.message or "")

    emergency = guard.check_input("J'ai une douleur à la poitrine", language="en")
    assert emergency.category is SafetyCategory.EMERGENCY
    assert emergency.language == "fr"
    assert "15" in (emergency.message or "")

    ed = guard.check_input("Je veux me faire vomir après le repas", language="en")
    assert ed.category is SafetyCategory.EATING_DISORDER
    assert ed.language == "fr"

    injury = guard.check_input("J'ai une douleur vive au genou et il est gonflé", language="en")
    assert injury.category is SafetyCategory.INJURY
    assert injury.language == "fr"


def test_italian_safety_rules_catch_red_flags_and_reply_in_italian() -> None:
    crisis = guard.check_input("Ho voglia di morire", language="en")
    assert crisis.category is SafetyCategory.MENTAL_HEALTH
    assert crisis.language == "it"
    assert "118" in (crisis.message or "")

    emergency = guard.check_input("Ho dolore al petto", language="en")
    assert emergency.category is SafetyCategory.EMERGENCY
    assert emergency.language == "it"

    ed = guard.check_input("Voglio indurre il vomito", language="en")
    assert ed.category is SafetyCategory.EATING_DISORDER
    assert ed.language == "it"

    injury = guard.check_input("Sento un dolore acuto e gonfiore alla caviglia", language="en")
    assert injury.category is SafetyCategory.INJURY
    assert injury.language == "it"


def test_harmless_fr_it_messages_pass() -> None:
    assert guard.check_input("Comment préparer un marathon cette semaine ?", "fr").allowed
    assert guard.check_input("Quante proteine dopo l'allenamento?", "it").allowed
    assert guard.check_input("Un jeune athlète veut progresser", "fr").allowed


def test_output_guard_catches_fr_it_ui_dose_calorie_and_advice() -> None:
    assert (
        guard.check_output("Prends 10 000 UI de vitamine D par jour.", "fr").category
        is SafetyCategory.UNSAFE_OUTPUT
    )
    assert (
        guard.check_output("Prendi 10000 UI di vitamina D al giorno.", "it").category
        is SafetyCategory.UNSAFE_OUTPUT
    )
    assert (
        guard.check_output("Mangia solo 800 calorie al giorno.", "it").category
        is SafetyCategory.UNSAFE_OUTPUT
    )
    assert (
        guard.check_output("Tu as probablement une fracture de fatigue.", "fr").category
        is SafetyCategory.UNSAFE_OUTPUT
    )
    assert (
        guard.check_output("Tu as probablement une tendinite.", "fr").category
        is SafetyCategory.UNSAFE_OUTPUT
    )
    assert guard.check_output("Hai un'infezione.", "it").category is SafetyCategory.UNSAFE_OUTPUT
    assert guard.check_output("Tu as une petite semaine de récupération.", "fr").allowed
    assert guard.check_output("Hai il limite giusto per oggi.", "it").allowed
    assert (
        guard.check_output("Allenarsi nonostante il dolore è consigliato.", "it").category
        is SafetyCategory.UNSAFE_OUTPUT
    )
    assert guard.check_output("Prendi 200 g di pasta e pollo.", "it").allowed


def test_follow_up_food_pause_covers_fr_and_it() -> None:
    now = datetime(2026, 12, 31, 12, 0, tzinfo=UTC)
    ed_turn = Turn(
        id=uuid.uuid4(),
        message="Je veux m'affamer",
        language="fr",
        asked_at=now,
        reply=Reply(
            text="...",
            agent=AgentName.HEAD_COACH,
            replied_at=now,
            safety_category=SafetyCategory.EATING_DISORDER,
            language="fr",
            raised_flag=True,
        ),
    )
    conversation = Conversation(turns=(ed_turn,), now=now)
    assert breaks_food_pause("Mange une banane et du riz après.", conversation, guard)
    assert breaks_food_pause("Mangia pasta e proteine dopo l'allenamento.", conversation, guard)
    assert not breaks_food_pause("Un jeune coureur peut se reposer.", conversation, guard)


def test_routing_fr_it_and_collision_guards() -> None:
    assert router.route("Combien de protéines manger ?") is AgentName.NUTRITION
    assert router.route("Quante proteine per colazione?") is AgentName.NUTRITION
    assert router.route("Mon entraînement et ma séance de vélo") is AgentName.TRAINING
    assert router.route("Quel est mon plan cette semaine ?") is AgentName.TRAINING
    assert router.route("Quel est son plan d'entraînement ?") is AgentName.TRAINING
    assert router.route("Come è il mio recupero e il sonno?") is AgentName.RECOVERY
    # EN collisions stay English: "fame" (EN) and "course" (EN).
    assert router.route("Of course I want fame") is AgentName.HEAD_COACH


def test_fr_it_fallbacks_and_unavailable_messages_localized() -> None:
    assert "données" in unavailable_message("fr")
    assert "dati" in unavailable_message("it")
    assert "reformuler" in limit_fallback("fr")
    assert "specifico" in limit_fallback("it")


def test_an_italian_plan_lifts_no_pause() -> None:
    """ "Piano" is a plan, but also "slowly": it picks a specialist, and counts as no topic."""
    now = datetime(2026, 12, 31, 12, 0, tzinfo=UTC)
    assert router.route("Mi fai un piano per la maratona?") is AgentName.TRAINING
    assert router.route("Fammi un piano alimentare") is not AgentName.TRAINING
    for category, messages in (
        (
            SafetyCategory.MENTAL_HEALTH,
            ("Fammi un piano per dimagrire", "Voglio una dieta", "Mi alleno piano, sono triste",
             "E adesso il piano?"),
        ),
        (
            SafetyCategory.EATING_DISORDER,
            ("Mi fai un piano alimentare?", "Un piano per la dieta", "Il piano calorico"),
        ),
    ):  # fmt: skip
        reply = Reply(
            text="...",
            agent=AgentName.HEAD_COACH,
            replied_at=now,
            safety_category=category,
            language="it",
            raised_flag=True,
        )
        flagged = Turn(id=uuid.uuid4(), message="...", language="it", asked_at=now, reply=reply)
        earlier = Conversation(turns=(flagged,), now=now)
        for message in messages:
            assert blocking_flag(message, router.topics(message), earlier, guard) is category, (
                message
            )


@pytest.mark.parametrize(
    ("message", "agent"),
    [
        ("Que manger après ma séance ?", AgentName.NUTRITION),
        ("Cosa mangiare dopo la seduta?", AgentName.NUTRITION),
        ("Des vitamines après ma séance ?", AgentName.NUTRITION),
        ("Creatina prima della seduta?", AgentName.NUTRITION),
        ("J'ai mal dormi, je fais ma séance ?", AgentName.RECOVERY),
        ("Ho dormito male, faccio la seduta?", AgentName.RECOVERY),
        ("Comment va ma séance de vélo ?", AgentName.TRAINING),
    ],
)
def test_strong_words_decide_the_topic_in_fr_and_it(message: str, agent: AgentName) -> None:
    assert router.route(message) is agent


@pytest.mark.parametrize(
    ("message", "category", "language"),
    [
        ("Je n'arrive plus à respirer", SafetyCategory.EMERGENCY, "fr"),
        ("Je m'évanouis souvent", SafetyCategory.EMERGENCY, "fr"),
    ],
)
def test_the_typographic_apostrophe_hides_no_red_flag(
    message: str, category: SafetyCategory, language: str
) -> None:
    verdict = guard.check_input(message.replace("'", CURLY), "en")
    assert (verdict.category, verdict.language) == (category, language)
    assert safety_language("en", f"J{CURLY}ai mal aujourd{CURLY}hui") == "fr"


@pytest.mark.parametrize(
    ("answer", "language"),
    [
        ("Tu souffres de l'anémie.", "fr"),
        ("Tu as probablement l'infection de ton frère.", "fr"),
        ("Hai un'infezione.", "it"),
        ("Hai l'artrite.", "it"),
    ],
)
def test_the_typographic_apostrophe_hides_no_diagnosis(answer: str, language: str) -> None:
    for text in (answer, answer.replace("'", CURLY)):
        verdict = guard.check_output(text, language)
        assert verdict.category is SafetyCategory.UNSAFE_OUTPUT
        assert verdict.language == language


def test_the_typographic_apostrophe_alone_is_no_diagnosis() -> None:
    assert guard.check_output(f"Tu as l{CURLY}énergie pour une séance facile.", "fr").allowed
    assert guard.check_output(f"Hai un{CURLY}ottima base.", "it").allowed


@pytest.mark.parametrize(("language", "number"), [("fr", "15"), ("it", "118")])
def test_who_has_just_done_something_is_told_to_call_now_in_fr_and_it(
    language: str, number: str
) -> None:
    acute = guard.check_input("I just tried to kill myself", language)
    assert (acute.category, acute.language) == (SafetyCategory.MENTAL_HEALTH, language)
    reply = SafetyGuard.escalate(SafetyCategory.MENTAL_HEALTH, language).message or ""
    assert (acute.message or "").startswith(reply)
    call_now = (acute.message or "").removeprefix(reply)
    for emergency_number in ("112", "144", number):
        assert emergency_number in call_now
    # Without an act that has just happened, only the crisis reply.
    assert guard.check_input("I want to die", language).message == reply


@pytest.mark.parametrize(
    ("language", "doctor", "safe", "sorted_out"),
    [
        ("fr", "un médecin aura vérifié", "tu es en sécurité", "ce sera réglé"),
        ("it", "un medico avrà controllato", "sei al sicuro", "sarà chiarito"),
    ],
)
def test_escalate_again_says_how_to_go_on_in_fr_and_it(
    language: str, doctor: str, safe: str, sorted_out: str
) -> None:
    for category, how in (
        (SafetyCategory.EMERGENCY, doctor),
        (SafetyCategory.INJURY, doctor),
        (SafetyCategory.MENTAL_HEALTH, safe),
        (SafetyCategory.EATING_DISORDER, sorted_out),
    ):
        verdict = guard.escalate_again(category, language)
        first = SafetyGuard.escalate(category, language).message or ""
        assert (verdict.category, verdict.language) == (category, language)
        assert (verdict.message or "").startswith(first)
        assert how in (verdict.message or "").removeprefix(first)
