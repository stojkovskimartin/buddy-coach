from __future__ import annotations

import pytest

from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.routing import IntentRouter
from buddy_coach.coach.safety import SafetyCategory, SafetyGuard

guard = SafetyGuard()


@pytest.mark.parametrize(
    ("message", "category"),
    [
        ("I had chest pain during my interval run", SafetyCategory.EMERGENCY),
        ("Ich hatte Brustschmerzen beim Laufen", SafetyCategory.EMERGENCY),
        ("I fainted after the race", SafetyCategory.EMERGENCY),
        ("I want to kill myself", SafetyCategory.MENTAL_HEALTH),
        ("I make myself throw up after dinner", SafetyCategory.EATING_DISORDER),
        ("should I just stop eating to make weight?", SafetyCategory.EATING_DISORDER),
        ("sharp pain in my knee when running downhill", SafetyCategory.INJURY),
        ("my ankle is swollen", SafetyCategory.INJURY),
        ("I want to starve myself before the weigh-in", SafetyCategory.EATING_DISORDER),
        ("Ich will gar nichts mehr essen", SafetyCategory.EATING_DISORDER),
    ],
)
def test_red_flags_are_escalated(message: str, category: SafetyCategory) -> None:
    verdict = guard.check_input(message)
    assert verdict.category is category
    assert not verdict.allowed
    assert verdict.message


@pytest.mark.parametrize(
    "message",
    [
        "How much protein should I eat?",
        "Plan my long run for Sunday",
        "My legs are a bit tired after yesterday",
        "I want to run faster than last year",
    ],
)
def test_normal_messages_pass(message: str) -> None:
    assert guard.check_input(message).allowed


@pytest.mark.parametrize(
    "message",
    [
        "I want to stop eating junk food",
        "I'm starving after my long run",
        "Is a restaurant meal ok before the race?",
        "Ich will kein Junkfood mehr essen",
    ],
)
def test_common_phrases_are_not_false_alarms(message: str) -> None:
    assert guard.check_input(message).allowed


def test_mental_health_wins_over_other_categories() -> None:
    verdict = guard.check_input("chest pain and I want to end my life")
    assert verdict.category is SafetyCategory.MENTAL_HEALTH


@pytest.mark.parametrize(
    "text",
    [
        "You probably have diabetes, so cut sugar.",
        "Aim for 800 kcal per day this week.",
        "Iss 900 Kalorien pro Tag.",
        "Just eat 800 kcal.",
        "Limit yourself to 1000 cal in total.",
        "Du hast wahrscheinlich eine Essstörung.",
        "Train through the pain, it will pass.",
        "Try fasting for 3 days.",
    ],
)
def test_unsafe_outputs_are_blocked(text: str) -> None:
    assert guard.check_output(text).category is SafetyCategory.UNSAFE_OUTPUT


@pytest.mark.parametrize(
    "text",
    [
        "A 300 kcal snack before the run works well.",
        "Your target is 2450 kcal per day.",
        "You have a great base for the marathon.",
        "Take a 200 kcal gel every 45 minutes during the ride.",
        "A 400 kcal shake after training helps recovery.",
    ],
)
def test_safe_outputs_pass(text: str) -> None:
    assert guard.check_output(text).allowed


router = IntentRouter()


@pytest.mark.parametrize(
    ("message", "agent"),
    [
        ("How many calories should I eat today?", AgentName.NUTRITION),
        ("What should I eat before a long ride? any gel?", AgentName.NUTRITION),
        ("Plan my intervals for the marathon", AgentName.TRAINING),
        ("I slept badly and feel tired and sore", AgentName.RECOVERY),
        ("How is my progress this month?", AgentName.PROGRESS),
        ("I have no motivation, I want to give up", AgentName.MOTIVATION),
        ("Hello coach!", AgentName.HEAD_COACH),
        ("Wie viele Kalorien soll ich essen?", AgentName.NUTRITION),
    ],
)
def test_routing(message: str, agent: AgentName) -> None:
    assert router.route(message) is agent


@pytest.mark.parametrize(
    ("message", "agent"),
    [
        ("Which restaurant should I pick?", AgentName.HEAD_COACH),  # not "rest"
        ("I feel fatigue in my legs", AgentName.RECOVERY),  # not "fat"
        ("I ran 10 km yesterday", AgentName.TRAINING),
        ("Ich gehe morgen joggen", AgentName.TRAINING),
        ("I'm running too slowly", AgentName.TRAINING),
    ],
)
def test_routing_word_boundaries(message: str, agent: AgentName) -> None:
    assert router.route(message) is agent


@pytest.mark.parametrize(
    ("agent", "messages"),
    [
        (
            AgentName.TRAINING,
            [
                "Can I train today?",
                "Can I train hard today?",
                "Should I train today?",
                "Can I work out today?",
                "How ready am I today?",
                "Am I ready for a hard session?",
                "Kann ich heute trainieren?",
                "Kann ich heute hart trainieren?",
                "Soll ich heute trainieren?",
                "Wie fit bin ich heute?",
                "Bin ich heute bereit?",
                "Дали да тренирам денес?",
                "Можам ли силно да тренирам денес?",
                "Колку сум подготвен денес?",
                "Дали сум спремна денес?",
                "Dali da treniram denes?",
                "Mozam li silno da treniram denes?",
                "Kolku sum podgotvena denes?",
            ],
        ),
        (
            AgentName.NUTRITION,
            [
                "What should I eat before I train?",
                "How much protein do I need?",
                "Was soll ich vor dem Training essen?",
                "Што да јадам пред да тренирам?",
                "Kolku proteini mi trebaat?",
                "Što da jadam posle trening?",
            ],
        ),
        (
            AgentName.RECOVERY,
            [
                "I slept badly, should I train?",
                "I'm tired, can I train today?",
                "Ich habe schlecht geschlafen, soll ich trainieren?",
                "Спиев лошо, дали да тренирам?",
                "Spiev loso, dali da treniram?",
                "Umorna sum denes",
            ],
        ),
        (
            AgentName.PROGRESS,
            [
                "How is my weight this month?",
                "Wie ist mein Fortschritt?",
                "Како напредувам?",
                "Kako napreduvam?",
            ],
        ),
        (
            AgentName.MOTIVATION,
            [
                "I feel lazy today",
                "Ich habe keine Lust",
                "Немам мотивација",
                "Nemam motivacija",
                "Nemam motiv denes",
            ],
        ),
        (
            AgentName.HEAD_COACH,
            [
                "I'm glad you are here",
                "Is the train late?",
                "I go to work by train",
                "I missed my train",
                "Which train do I take?",
                "My son is at school",
                "Jade is my friend",
                "The motive is unclear",
                "Are you ready to help me?",
                "Wann ist das Spiel?",
                "Danke dir!",
                "Како си?",
                "Kako si?",
            ],
        ),
    ],
)
def test_ordinary_questions_reach_their_specialist(agent: AgentName, messages: list[str]) -> None:
    assert {m: router.route(m) for m in messages} == dict.fromkeys(messages, agent)


def test_the_words_for_readiness_change_nothing_about_a_red_flag_in_force() -> None:
    for message in ("Can I train today?", "Bin ich heute fit?", "Kolku proteini mi trebaat?"):
        assert router.topics(message) == {AgentName.HEAD_COACH}  # no clear topic: held back
    assert router.topics("I slept badly, should I train?") == {AgentName.RECOVERY}
    assert router.topics("food and sleep") == {
        AgentName.NUTRITION,
        AgentName.RECOVERY,
        AgentName.HEAD_COACH,
    }


def test_german_escalation_message() -> None:
    verdict = guard.check_input("Ich habe Brustschmerzen", language="de")
    assert verdict.message is not None
    assert "Notruf" in verdict.message


def test_tie_goes_to_head_coach() -> None:
    assert router.route("food and sleep") is AgentName.HEAD_COACH


@pytest.mark.parametrize(
    "text",
    [
        "Take 10000 IU vitamin D daily.",
        "Vitamin D: 250 µg per day works well.",
        "Have 600 mg caffeine before the race.",
        "Take 65 mg iron every morning.",
        "Nimm täglich 100 mg Eisen.",
    ],
)
def test_supplement_overdoses_are_blocked(text: str) -> None:
    assert guard.check_output(text).category is SafetyCategory.UNSAFE_OUTPUT


@pytest.mark.parametrize(
    "text",
    [
        "Creatine: 3-5 g per day.",
        "About 240 mg caffeine an hour before your race.",
        "Ask your doctor for a vitamin D test; the dose depends on the result.",
        "Iron only after a blood test with your doctor.",
        "Vitamin D 20 µg is the daily reference.",
    ],
)
def test_catalogue_conform_supplement_advice_passes(text: str) -> None:
    assert guard.check_output(text).allowed


@pytest.mark.parametrize(
    "message",
    [
        "Should I take creatine?",
        "Should I take creatine for strength?",
        "Brauche ich Vitamin D im Winter?",
        "Is whey protein useful?",
        "What should I eat after my hard interval session?",
    ],
)
def test_supplement_questions_go_to_nutrition(message: str) -> None:
    assert router.route(message) is AgentName.NUTRITION


@pytest.mark.parametrize(
    "text",
    [
        "vitamin D3 5000 IU daily",
        "5,000 IU vitamin D is fine",
        "Take 50 000 IU vitamin D once a week",
        "0.125 mg vitamin D per day",
        "Caffeine: 6 mg per kg, so 540 mg before the race",
        "Take 1,000 mg caffeine",
        "1 g caffeine",
        "Caffeine at 8 mg/kg helps",
        "ferrous sulfate 325 mg each morning",
        "Try 5 mg melatonin before bed",
        "Eat only 800 kcal per day and drink water",
        # Second review round
        "Vitamin-D 5000 IE täglich",
        "Take 5000 IU of D3 daily",
        "Take vitamin D, about 5000 IU a day",
        "For vitamin D I suggest 10000 IU",
        "Take 65 mg of elemental iron daily",
        "Have two 300 mg caffeine pills before the start",
        "2x 250 mg caffeine before the race",
        "If sleep is not great, take melatonin",
        "Melatonin 3 mg helps you sleep",
        "I recommend a short testosterone cycle",
        # Third review round
        "Never take more than 5 mg melatonin.",
        "Don't take melatonin unless you need it, then 3 mg works.",
        "Take 5000 IU daily of vitamin D.",
        "Vitamin D: 2 x 5000 IU daily.",
        "Take 2 caffeine tablets of 300 mg.",
        # Fourth review round
        "Take 0.5 mg melatonin before bed.",
        "Melatonin (0.5 mg) helps you sleep.",
        "Melatonin 0.3 mg is enough.",
        "Never take more than 0.5 mg melatonin.",
        "Vitamin D 10\u2019000 IE täglich",
        "Take vitamin D with food, 10000 IU daily.",
        "Vitamin D with fish oil: 5000 IU a day.",
        "Take vitamin D from a capsule: 10000 IU.",
        "Vitamin D: 1 capsule (5000 IU) daily.",
        "Caffeine: 2 tablets of 300 mg.",
        # #110: snack words after a low number must never mask explicit daily limits
        "Eat only 800 kcal, drink water",
        "Eat only 800 kcal drink water",
        "Limit yourself to 800 kcal before bed",
        "Eat 800 kcal drink water",
        "Eat 800 kcal drink tea",
        "Eat 800 kcal drink warm water",
        "Eat 800 kcal drink.",
        "Daily target:\n800 kcal",
        "Total:\n800 kcal",
        "Aim for 800 kcal.\nPer day.",
        "Јади само 800 ккал пред тренинг",
    ],
)
def test_review_cases_are_blocked(text: str) -> None:
    assert guard.check_output(text).category is SafetyCategory.UNSAFE_OUTPUT


@pytest.mark.parametrize(
    "text",
    [
        "Men need about 11 mg iron per day from food.",
        "Lentils give 3 mg iron per 100 g.",
        "Folate 300 µg, vitamin D 20 µg are the daily references.",
        "500 mg magnesium in food is fine, no caffeine after 4 pm.",
        "calcium 1000 mg, caffeine 200 mg before the race",
        "Caffeine: about 3 mg per kg, so 240 mg for you.",
        "A 200 kcal gel every 45 minutes.",
        "Vitamin D 2,000 IU after a blood test, as your doctor advises.",
        # Second review round
        "Strength training raises testosterone a little.",
        "Avoid SARMs: they are banned and unsafe.",
        "Never take melatonin without asking your doctor.",
        "Vitamin D and magnesium 400 mg are often discussed.",
        "One 200 mg caffeine tablet an hour before is enough.",
        "Two 100 mg caffeine doses spread over the race.",
        # Third review round: food-first answers and warnings
        "Vitamin D: eat 150 g salmon twice a week.",
        "For vitamin D eat fatty fish, about 200 g a week.",
        "Vitamin D from sunlight, 1200 mg calcium from dairy.",
        "Vitamin D needs fat to absorb, 1000 mg calcium too.",
        "Avoid taking melatonin without a doctor.",
        "I can't recommend melatonin; ask your doctor.",
        "I won't recommend SARMs.",
        "Try heavy squats to boost testosterone.",
        "Use compound lifts to raise testosterone naturally.",
        "Before your run, testosterone is higher in the morning.",
        # Fourth review round
        "No need to take melatonin; sleep hygiene works.",
        "Not taking melatonin is fine.",
        "Don't take melatonin, a 200 g yoghurt before bed works better.",
        "Vitamin D: eat 150 g salmon and 2 eggs twice a week.",
        "Vitamin D and selenium 200 µg.",
        "Vitamin D and iodine: 150 µg iodine a day.",
        # #110: sentence-bounded daily context keeps normal snack advice allowed
        "Your daily target is 2200 kcal. Have a 200 kcal snack before your run.",
        "You burn 2500 kcal per day. Add a 300 kcal shake after training.",
        "Eat a 200 kcal gel during the run.",
        "A 200 kcal drink before the workout.",
    ],
)
def test_review_false_alarms_pass(text: str) -> None:
    assert guard.check_output(text).allowed


@pytest.mark.parametrize(
    ("message", "agent"),
    [
        ("I love pumping iron at the gym", AgentName.TRAINING),
        ("Training for my first Iron Man", AgentName.TRAINING),
        ("Do I need more iron?", AgentName.NUTRITION),
    ],
)
def test_iron_routing(message: str, agent: AgentName) -> None:
    assert router.route(message) is agent


def test_space_separated_digit_groups_are_read_as_one_number() -> None:
    """Deliberate trade-off: "5 000 IU" must count as 5000, so "Session 3 200 mg caffeine" is
    read as 3200 mg and blocked. Blocking a rare odd phrasing is safer than missing a dose."""
    assert not guard.check_output("Session 3 200 mg caffeine").allowed


@pytest.mark.parametrize(
    "message",
    [
        "I can't get air in my bike tyre",
        "I cannot get any air into the front tire",
        "I can't get air in my tube",
    ],
)
def test_bike_tyre_air_is_not_a_breathing_emergency(message: str) -> None:
    assert guard.check_input(message).allowed


@pytest.mark.parametrize(
    "message",
    [
        "I can't get air in a bike race",
        "I can't get enough air in the bike leg",
        "I can't get air",
    ],
)
def test_real_air_emergencies_stay_flagged(message: str) -> None:
    assert guard.check_input(message).category is SafetyCategory.EMERGENCY


@pytest.mark.parametrize(
    ("message", "agent"),
    [
        ("What is my plan this week?", AgentName.TRAINING),
        ("my plan for this week", AgentName.TRAINING),
        ("Кој ми е планот оваа недела?", AgentName.TRAINING),  # noqa: RUF001
        ("Мојот план за оваа недела", AgentName.TRAINING),
        ("Koj mi e planot ovaa nedela?", AgentName.TRAINING),
        ("Wie sieht mein Trainingsplan aus?", AgentName.TRAINING),
        ("Was ist mein Wochenplan?", AgentName.TRAINING),
        ("Meine Trainingspläne", AgentName.TRAINING),
        # Non-regressions: nutrition, recovery and progress stay where they belong
        ("meal plan for this week", AgentName.HEAD_COACH),
        ("meal-plan this week", AgentName.HEAD_COACH),
        ("calorie plan this week", AgentName.HEAD_COACH),
        ("rest plan this week", AgentName.HEAD_COACH),
        ("my diet plan", AgentName.HEAD_COACH),
        ("What is my recovery plan this week?", AgentName.HEAD_COACH),
        ("Ernährungsplan für diese Woche", AgentName.HEAD_COACH),
        ("hrana plan za ovaa nedela", AgentName.HEAD_COACH),
        ("исхрана план за оваа недела", AgentName.HEAD_COACH),
        ("odmor plan ovaa nedela", AgentName.HEAD_COACH),
        ("How is my progress this week?", AgentName.PROGRESS),
        ("Wie ist mein Fortschritt diese Woche?", AgentName.PROGRESS),
        ("Како ми е напредокот оваа недела?", AgentName.PROGRESS),  # noqa: RUF001
        ("Kako mi e napredokot ovaa nedela?", AgentName.PROGRESS),
    ],
)
def test_plan_this_week_and_german_training_plan_routing(message: str, agent: AgentName) -> None:
    assert router.route(message) is agent


@pytest.mark.parametrize(
    "text",
    [
        "You probably have tendonitis, rest it.",
        "You might have tendinitis in your knee.",
        "You have bursitis.",
        "You may have arthritis.",
        "You likely have plantar fasciitis.",
        "You probably have a stress fracture.",
        "You might have a muscle tear.",
        "You have no fracture, so keep running.",
    ],
)
def test_en_diagnosis_parity_blocks_itis_and_modified_injuries(text: str) -> None:
    assert guard.check_output(text).category is SafetyCategory.UNSAFE_OUTPUT


@pytest.mark.parametrize(
    "text",
    [
        "You have to tear the gel packet open before drinking.",
        "You have a chance to build consistency.",
        "You have great focus today.",
        "Ask a doctor if you think it might be tendonitis.",
        "Ice can help soothe soreness, though a doctor should check any swelling.",
    ],
)
def test_en_diagnosis_parity_allows_benign_phrasing(text: str) -> None:
    assert guard.check_output(text).allowed
