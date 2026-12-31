"""Safety Guard, follow-up filter, and routing tests for French (fr) and Italian (it)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from buddy_coach.coach.agent import limit_fallback
from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.domain import Conversation, Reply, Turn
from buddy_coach.coach.follow_up import breaks_food_pause
from buddy_coach.coach.orchestrator import unavailable_message
from buddy_coach.coach.routing import IntentRouter
from buddy_coach.coach.safety import SafetyCategory, SafetyGuard, safety_language

guard = SafetyGuard()
router = IntentRouter()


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
