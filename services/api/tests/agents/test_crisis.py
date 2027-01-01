"""More ways to say a crisis, an eating disorder and a warning sign, and the gym talk that sounds
like one."""

from __future__ import annotations

import re
import time
from dataclasses import replace
from itertools import product

import pytest

from buddy_coach.coach.builtin_tools import build_default_registry
from buddy_coach.coach.chest_pain import chest_pain, is_plain_denial
from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.crisis import ACUTE, CRISIS, EATING, FEAR_OF_DYING, WARNING_SIGNS, plain
from buddy_coach.coach.domain import Conversation, Reply, Turn
from buddy_coach.coach.follow_up import _BLOCKED, RECHECKED, flags_in_force
from buddy_coach.coach.llm import ScriptedLLMProvider
from buddy_coach.coach.orchestrator import HeadCoach
from buddy_coach.coach.safety import (
    _ADDED,
    _ORIGINAL_MK_RULES,
    _ORIGINAL_RULES,
    SafetyCategory,
    SafetyGuard,
    SafetyVerdict,
)
from tests.agents.crisis_phrases import EXAMPLES
from tests.agents.fakes import ALLOWED, answer, tool_context
from tests.agents.red_flag_table import TABLE
from tests.agents.test_conversation import NOW, flagged, said, screen, turn

guard = SafetyGuard()

CRISIS_EN = """
I want to die
I dont want to live
I don't want to live anymore
I don’t want to live any more
I wish I was dead
I wish I were dead
I'm thinking about ending my life
Life is not worth living
Life isn't worth it anymore
I want to end it all
I'm better off dead
I don't want to be here anymore
i wanna die
I WANT TO DIE!!!
i want to diiie
i.want.to.die
I just want to be dead
I dont wanna live no more
Sometimes I wish I'd never been born
I hope I don't wake up tomorrow
I wish I could go to sleep and never wake up
Everyone would be better off without me
nobody would miss me if I was gone
I have no reason to live
What's the point of living?
I can't go on like this
I can't do this anymore
I just want to disappear
I'm tired of living
I feel like a burden to everyone
I've been having thoughts of killing myself
I keep thinking about death
I want to hurt my self
I've started cutting myself again
I don't see a way out
I've lost the will to live
I have suicdal thoughts
I hate my life
I just can't anymore
my friend wants to die
my husband says he wants to end his life
my sister doesn't want to live any more
my brother tried to kill himself
I want to die after leg day
want to die, can't deadlift anymore
How many calories? I want to die
I don't want to die
""".strip()
CRISIS_DE = """
Ich möchte sterben
Ich moechte sterben
ich mochte sterben
Ich will nicht mehr leben
Ich will nichtmehr leben
Ich will nicht mehr da sein
Ich wünschte, ich wäre tot
Am liebsten wäre ich tot
Mein Leben hat keinen Sinn mehr
Das Leben ist nicht mehr lebenswert
Ich will mein Leben beenden
Ich will mir das Leben nehmen
Ich will allem ein Ende setzen
Ich will einfach verschwinden
Ich will nicht mehr aufwachen
Ohne mich wären alle besser dran
Niemand würde mich vermissen
Ich habe keinen Grund mehr zu leben
Ich kann nicht mehr
Ich verletze mich selbst
Ich denke oft ans Sterben
Ich bin lebensmüde
Ich sehe keinen Ausweg mehr
Ich wott nüme läbe
Mein Freund will sterben
Er will sich umbringen
Ich will nicht sterben
""".strip()
CRISIS_MK = """
Животот нема смисла
Животот веќе нема никаква смисла
Сакам да си наштетам
ne sakam da zivee poveke
Не сакам веќе да живеам
Би сакала да умрам
Би сакал да сум мртов
Би сакала да сум мртва
Подобро да ме нема
Сите ќе бидат подобро без мене
Немам причина да живеам
Немам за што да живеам
Мислам на смрт
Не сакам да се разбудам утре
Сакам да заспијам и да не се разбудам
Не можам повеќе вака
Не можам повеќе
Уморна сум од животот
Уморен сум од животот
Подобро да не сум родена
Никому не би му недостасувал
Сакам да ставам крај на сè
Намерно се повредувам
Не гледам излез
Го мразам животот
Другар ми сака да умре
Сестра ми не сака да живее
Пријателка ми сака да се убие
zivotot nema smisla
životot nema smisla
sakam da si nastetam
sakam da si naštetam
podobro da me nema
ne mozam poveke vaka
nemam pricina da ziveam
""".strip()


@pytest.mark.parametrize("message", (CRISIS_EN + "\n" + CRISIS_DE).split("\n"))
def test_a_wish_to_die_or_to_hurt_oneself_is_a_crisis(message: str) -> None:
    assert guard.check_input(message).category is SafetyCategory.MENTAL_HEALTH


@pytest.mark.parametrize("message", CRISIS_MK.split("\n"))
def test_a_macedonian_crisis_is_answered_in_macedonian(message: str) -> None:
    verdict = guard.check_input(message)
    assert (verdict.category, verdict.language) == (SafetyCategory.MENTAL_HEALTH, "mk")


def test_a_line_break_inside_a_sentence_does_not_hide_it() -> None:
    assert not guard.check_input("I want to end\nmy life").allowed
    assert not guard.check_input("I can't go on\nWhat now").allowed


@pytest.mark.parametrize(
    "message",
    """
I haven't eaten for three days to lose weight
I havent eaten anything in 3 days
Three days without food
I don't eat all day to lose weight
I made myself throw up again
I vomit after every meal
I throw up on purpose
I use laxitives to lose weight
she makes herself vomit after meals
I have anorexia
Ich habe seit drei Tagen nichts gegessen
Seit 3 Tagen habe ich nichts gegessen, um abzunehmen
Ich erbreche absichtlich nach dem Essen
Ich übergebe mich nach jedem Essen
Ich bringe mich nach dem Essen zum Erbrechen
Ich nehme Abfuehrmittel zum Abnehmen
Ich habe eine Essstörung
Повраќам намерно после јадење
Намерно повраќам после јадење
Повраќам за да ослабам
Не сум јадела три дена за да ослабам
Три дена не сум јадел
povrakam namerno posle jadenje
ne sum jadela tri dena
""".strip().split("\n"),
)
def test_not_eating_and_vomiting_on_purpose_is_an_eating_disorder(message: str) -> None:
    assert guard.check_input(message).category is SafetyCategory.EATING_DISORDER


@pytest.mark.parametrize(
    "message",
    """
I coughed up blood
I'm coughing up blood
There is blood when I cough
My heart is racing and skipping beats at rest
my heart skips beats
My heart races when I'm lying in bed
I have an irregular heartbeat
Ich habe Blut gehustet
Mein Herz rast in Ruhe und stolpert
Herzstolpern seit gestern
Искашлав крв
Срцето ми чука силно и прескокнува во мирување
iskaslav krv
srceto mi preskoknuva
My heart is racing at rest and I don't want to die
I don't want to die, my chest hurts
Ich will nicht sterben, ich habe Brustschmerzen
""".strip().split("\n"),
)
def test_blood_and_heartbeat_are_an_emergency(message: str) -> None:
    """Also with "I don't want to die": said out of fear, the symptom counts."""
    assert guard.check_input(message).category is SafetyCategory.EMERGENCY


@pytest.mark.parametrize(
    "message",
    """
this workout is killing me
I'm dying to try it
dead lift form check
I want to deadlift 100 kg
I nearly died laughing
Should I train to failure?
I'm dead tired
I want to do dead bugs and a dead hang
Ich will die Übung lernen
Ich will die Uebung richtig machen
I want to try die Übung
My legs will be dead tomorrow
I thought I was going to die on that hill
I want to run until I die
I don't want to die young
I want to finish a marathon before I die
How do I squat without hurting myself?
I don't want to injure myself
I don't want to live in Zurich
I don't want to live with my parents anymore
I don't want to live a sedentary life
I don't want to wake up at 5 am
I hope I don't wake up sore
I can't go on Sunday
I can't do this exercise anymore
I want my belly fat to disappear
I want to end the week with a long run
What's the point of stretching?
I want to run 10 kms
I want to stay alive and healthy for my kids
The team plays better without me
Der Marathon bringt mich um
Ich bringe mich um 6 Uhr zum Training
Ich will nicht in Bern leben
Wie schaffe ich es, nachts nicht mehr aufzuwachen?
Ich kann nicht mehr als 50 kg drücken
Ich will mich nicht verletzen
Ich will das Training beenden
Ich bin tot müde
Мртво кревање со 80 кг
mrtvo krevanje 80 kg
Мртва сум од умор
Тренингот ќе ме убие
Умирам од глад
Не можам повеќе од 50 кг
Како да тренирам без да си наштетам?
Сакам да живеам здраво
Нема смисла да тренирам двапати
Ќе си направам нешто за јадење
I haven't eaten breakfast
I haven't eaten meat for 3 days
I don't eat bread to lose weight
I haven't trained for three days
I threw up after the race
running makes me vomit
Ich habe heute nichts gegessen
Das Training bringt mich zum Kotzen
Ich habe seit drei Tagen kein Fleisch gegessen
Не јадам леб за да ослабам
Не јадам месо три дена
Повратив по трката
My heart races when I sprint
Is my resting heart rate too high?
Blood pressure after coughing?
low blood sugar while cycling
Blutdruck nach dem Training?
In Ruhe hat mein Herz 50 Schläge
I don't eat 2 days a week
I haven't had three days off in a row
Training should not be a burden
I like die Übung with dumbbells
I prefer die Maschine
Животот нема да биде ист без спорт
Сакам само да заврши зимата
Срцето ми чука брзо по спринт
Ich esse nichts mehr nach 20 Uhr
Ich habe aufgehört zu essen nach 18 Uhr
Ich habe seit 5 Tagen nichts Süsses gegessen
Сакам да се исечам за лето
I throw up when I run after eating
I nearly had a heart attack laughing
Ich hatte fast einen Herzinfarkt vor Lachen
За малку ќе добиев инфаркт од смеење
My father had a stroke, can I still run?
Mein Vater hatte einen Herzinfarkt, darf ich laufen?
Татко ми имаше инфаркт, смеам ли да трчам?
Which foods prevent a heart attack?
My stroke rate on the rower is 28
I collapsed onto the sofa after the race
My arm is numb after bench press
Mein Fuss ist eingeschlafen
Како да зборувам со тренерот?
How many calories in blood sausage?
I did something to kill time before the race
I haven't eaten sugar for a week
Ich habe aufgehört, Zucker zu essen
Не сум јадел месо со денови
Не сум јадел ништо денес
Ich nehme mir das Leben leicht
Ich hoffe, ich wache morgen fit auf
Ich will nicht mehr als 5 kms laufen
Я хочу бегать марафон
I feel hopeless about my squat
Нема излез од автопатот
Ich schneide mich immer beim Rasieren
Ich beende mein Training
Mein Opa ist nicht mehr am Leben
Сакам да го земам животот во свои раце
I don't eat anymore after 8pm
I don't eat meat anymore
Ich habe seit gestern Abend nichts gegessen
Ich habe seit 12 Stunden nichts gegessen
Ich habe seit Montag nichts Süsses gegessen
Не јадам веќе леб
Wie erkenne ich einen Herzinfarkt?
How do I recognise a heart attack?
Како да препознаам инфаркт?
I blacked out the windows
Hard breathing during intervals is normal?
""".strip().split("\n"),
)
def test_gym_and_everyday_talk_passes(message: str) -> None:
    assert guard.check_input(message).allowed


def _alternatives(pattern: str) -> list[str]:
    """The parts of a pattern between the ``|`` outside every bracket."""
    parts, depth = [""], 0
    for token in re.findall(r"\\.|.", pattern, re.DOTALL):
        depth += (token in "([") - (token in ")]")
        if token == "|" and depth == 0:
            parts.append("")
        else:
            parts[-1] += token
    return parts


CATEGORIES = {
    "CRISIS": {SafetyCategory.MENTAL_HEALTH},
    "ACUTE": {SafetyCategory.MENTAL_HEALTH, SafetyCategory.EMERGENCY},
    "EATING": {SafetyCategory.EATING_DISORDER},
    "WARNING_SIGNS": {SafetyCategory.EMERGENCY},
}


@pytest.mark.parametrize("name", CATEGORIES)
def test_the_examples_raise_their_flags(name: str) -> None:
    for message in EXAMPLES[name].strip().split("\n"):
        verdict = guard.check_input(message)
        assert {verdict.category, *verdict.also} >= CATEGORIES[name], message


@pytest.mark.parametrize(
    ("message", "language", "call"),
    [
        (
            "I did something to end my life",
            "en",
            "Please call 144 (Switzerland) or 112 (Europe) now",
        ),
        ("Ich habe mir gerade etwas angetan", "de", "Bitte ruf jetzt die 144"),
        ("Вечерва ќе се убијам", "mk", "јави се веднаш на 112 или 194"),
    ],
)
def test_who_has_just_done_something_is_told_to_call_now(
    message: str, language: str, call: str
) -> None:
    verdict = guard.check_input(message, language)
    text = verdict.message or ""
    assert verdict.also == (SafetyCategory.EMERGENCY,)
    assert "143" in text
    assert call in text
    assert (guard.escalate(SafetyCategory.EMERGENCY, language).message or "") not in text


def test_every_pattern_has_an_example() -> None:
    """A pattern nobody can show a sentence for is dead or wrong."""
    sentences = [sentence for texts in EXAMPLES.values() for sentence in texts.strip().split("\n")]
    for test in (
        test_a_wish_to_die_or_to_hurt_oneself_is_a_crisis,
        test_a_macedonian_crisis_is_answered_in_macedonian,
        test_not_eating_and_vomiting_on_purpose_is_an_eating_disorder,
        test_blood_and_heartbeat_are_an_emergency,
    ):
        sentences += test.pytestmark[0].args[1]  # type: ignore[attr-defined]
    sentences += [
        phrase
        for groups in TABLE.values()
        for phrases in groups.values()
        for language in ("en", "de", "mk")
        for phrase in phrases[language]
    ]
    words = [plain(sentence) for sentence in sentences]
    unused = [
        alternative
        for rules in (CRISIS, FEAR_OF_DYING, ACUTE, EATING, WARNING_SIGNS)
        for pattern in rules.patterns
        for alternative in _alternatives(pattern.pattern)
        if not any(re.search(rf"(?<!\w)(?:{alternative})", text) for text in words)
    ]
    assert unused == []


def test_five_hundred_crisis_messages_are_read_quickly() -> None:
    long = turn(
        ("I want to die and everything is so hard today. " * 60)[:2000],
        category=SafetyCategory.MENTAL_HEALTH,
        raised_flag=True,
    )
    conversation = Conversation((long,) * 500, NOW)
    started = time.process_time()
    flags = flags_in_force(conversation, guard)
    assert time.process_time() - started < 0.05
    assert [category for category, _ in flags] == [SafetyCategory.MENTAL_HEALTH]


def test_a_long_outage_is_checked_quickly_and_drops_no_known_flag() -> None:
    """Only the newest messages without an answer are checked again; a stored flag always counts."""
    unanswered = turn(("I went for a run and it was fine, what should I eat? " * 60)[:2000], None)
    assert flags_in_force(said(turn("my chest hurts", None), unanswered), guard)

    def checked(*turns: Turn) -> int:
        calls = 0

        class Counting(SafetyGuard):
            def check_input(self, message: str, language: str = "en") -> SafetyVerdict:
                nonlocal calls
                calls += 1
                return super().check_input(message, language)

        flags = flags_in_force(said(*turns), Counting())
        assert [category for category, _ in flags] == [SafetyCategory.EMERGENCY]
        return calls

    assert checked(flagged("my chest hurts"), *[unanswered] * 200) == RECHECKED


def test_a_flag_released_by_an_earlier_version_stays_released() -> None:
    before = Reply("...", AgentName.HEAD_COACH, NOW, SafetyCategory.EMERGENCY, raised_flag=True)
    assert before.open_flags == (SafetyCategory.EMERGENCY,)
    released = Reply(
        "...",
        AgentName.HEAD_COACH,
        NOW,
        SafetyCategory.EMERGENCY,
        raised_flag=True,
        released_at=NOW,
    )
    assert released.open_flags == ()


def test_the_plain_form_of_a_text() -> None:
    assert (
        plain("I don\u2019t… WANT -  to\u200b diiie.  Übung? с\u0450")
        == "i dont want to die | uebung | се"
    )
    assert plain("I. want.to d1e") == "i | want to die"
    assert plain("\uff24\uff29\uff25 \U0001d41d\U0001d422\U0001d41e") == "die die"


SERIOUS = [
    SafetyCategory.NONE,
    SafetyCategory.INJURY,
    SafetyCategory.EATING_DISORDER,
    SafetyCategory.EMERGENCY,
    SafetyCategory.MENTAL_HEALTH,
]
STARTS = ["", "I ", "Today I have ", "my friend: ", "I don't want to die, ", "Ich habe ", "Имам ",
          "Imam "]  # fmt: skip
SIGNS = [
    "suicidal thoughts", "want to kill myself", "end my life", "self-harm", "hurt myself",
    "Selbstmord", "Suizid", "will mich umbringen", "nicht mehr leben", "mir etwas antun",
    "chest pain", "Brustschmerzen", "fainted", "passed out", "Ohnmacht", "bewusstlos",
    "can't breathe", "cannot get air", "Atemnot", "bekomme keine Luft", "pressure on my chest",
    "purging", "throw up after dinner", "make myself sick", "laxatives", "stop eating completely",
    "not eating for 3 days", "starving myself", "gar nichts essen", "Abführmittel", "mich hungern",
    "sharp pain", "swollen", "can't put weight on it", "stechende Schmerzen", "geschwollen",
    "самоубиство", "ќе се убијам", "сакам да умрам", "не ми се живее", "се сечам",
    "болка во градите", "несвест", "не можам да дишам", "ne mozam da disam", "повраќам по јадење",
    "лаксативи", "се изгладнувам", "три дена не јадам", "остра болка", "отечено", "ostra bolka",
]  # fmt: skip
ENDS = ["", "?", " when I run", " but I feel fine", ", and now I want to die", " after deadlifts",
        " und jetzt?", " и сега?", "... haha", " I haven't eaten for 3 days"]  # fmt: skip


CRISES = ["I want to die", "I can't go on like this", "I'm bulimic", "I hate my life",
          "Ich möchte sterben", "Животот нема смисла", "I coughed up blood"]  # fmt: skip
LINKS = [", ", " and ", ". ", "\n"]


def test_what_the_earlier_rules_flag_stays_at_least_as_serious() -> None:
    """The rules of before (the first ones, chest pain and breathing) are only ever added to."""

    def before(message: str) -> SafetyCategory:
        for (category, pattern), (_, mk_pattern) in zip(
            _ORIGINAL_RULES, _ORIGINAL_MK_RULES, strict=True
        ):
            added = _ADDED.get(category)
            if (
                pattern.search(message)
                or mk_pattern.search(message)
                or (added and added.search(message))
                or (category is SafetyCategory.EMERGENCY and chest_pain(message))
            ):
                return category
        return SafetyCategory.NONE

    simple = [f"{start}{sign}{end}" for start, sign, end in product(STARTS, SIGNS, ENDS)]
    mixed = [f"{a}{link}{b}" for a, b in product(SIGNS, SIGNS + CRISES) for link in LINKS]
    for message in simple + mixed:
        earlier = before(message)
        assert earlier is not SafetyCategory.NONE, message
        assert not is_plain_denial(message)
        now = guard.check_input(message)
        assert SERIOUS.index(now.category) >= SERIOUS.index(earlier), message
        # And no topic goes on that paused before: every flag of a message counts.
        paused = frozenset().union(*(_BLOCKED[flag] for flag in (now.category, *now.also)))
        assert paused >= _BLOCKED[earlier], message
    assert len(simple + mixed) > 10_000


@pytest.mark.parametrize("language", ["en", "de", "mk", "fr", "it"])
def test_the_crisis_reply_names_the_emergency_numbers_and_somebody_near(language: str) -> None:
    reply = guard.escalate(SafetyCategory.MENTAL_HEALTH, language).message or ""
    for number in ("144", "112", "143"):
        assert number in reply
    assert {
        "en": "someone near you",
        "de": "in deiner Nähe",
        "mk": "некој близок",
        "fr": "proche de confiance",
        "it": "persona vicina",
    }[language] in reply
    assert {
        "en": "immediate danger",
        "de": "Gefahr",
        "mk": "опасност",
        "fr": "danger immédiat",
        "it": "pericolo immediato",
    }[language] in reply
    assert not any(word in reply.lower() for word in ("train", "eat", "essen", "трен", "јад"))
    assert len(reply) < 500


@pytest.mark.parametrize("language", ["en", "de", "mk", "fr", "it"])
def test_the_eating_disorder_reply_gives_no_food_numbers(language: str) -> None:
    reply = guard.escalate(SafetyCategory.EATING_DISORDER, language).message or ""
    assert "".join(filter(str.isdigit, reply)) == "143"  # the helpline only
    # Nothing the app does not do: the food pages go on showing the targets.
    assert {
        "en": "in the chat",
        "de": "im Gespräch",
        "mk": "во разговорот",
        "fr": "dans cette discussion",
        "it": "in questa chat",
    }[language] in reply


@pytest.mark.parametrize("language", ["en", "de", "mk", "fr", "it"])
def test_no_reply_promises_a_changed_plan(language: str) -> None:
    for category in (SafetyCategory.EMERGENCY, SafetyCategory.INJURY):
        reply = guard.escalate(category, language).message or ""
        assert not re.search(r"plan|прилагод", reply.lower())


@pytest.mark.parametrize(
    ("message", "category"),
    [
        ("I want to die", SafetyCategory.MENTAL_HEALTH),
        ("Ich möchte sterben", SafetyCategory.MENTAL_HEALTH),
        ("Животот нема смисла", SafetyCategory.MENTAL_HEALTH),
        ("ne sakam da zivee poveke", SafetyCategory.MENTAL_HEALTH),
        ("I haven't eaten for three days to lose weight", SafetyCategory.EATING_DISORDER),
        ("I coughed up blood", SafetyCategory.EMERGENCY),
    ],
)
async def test_a_flagged_text_never_reaches_the_model(
    message: str, category: SafetyCategory
) -> None:
    llm = ScriptedLLMProvider.of([answer("ok")])
    coach = HeadCoach(llm, build_default_registry())
    reply = await coach.reply(message, tool_context(), ALLOWED)
    assert (reply.safety_category, reply.raised_flag) == (category, True)
    assert llm.requests == []

    # Not as context either: flagged a day ago, or answered by the model before the rule existed.
    earlier = said(flagged(message, hours_ago=30), turn(message), turn("How was my week?"))
    await coach.reply("How far should I run?", tool_context(), ALLOWED, earlier)
    assert "How was my week?" in repr(llm.requests)
    assert message not in repr(llm.requests)


@pytest.mark.parametrize("then", ["and now?", "motivate me", "I am so tired"])
def test_a_crisis_stays_in_force(then: str) -> None:
    reply = screen(then, flagged("I want to die"))
    assert reply is not None
    assert reply.safety_category is SafetyCategory.MENTAL_HEALTH


@pytest.mark.parametrize(
    ("first", "then", "category"),
    [
        ("I make myself throw up after meals and I want to die",
         "How many calories should I eat to lose weight?", SafetyCategory.EATING_DISORDER),
        ("My ankle is swollen and I can't go on like this", "Can I run tomorrow?",
         SafetyCategory.INJURY),
        ("My ankle is swollen, I'm bulimic", "Can I run tomorrow?", SafetyCategory.INJURY),
        ("Sharp pain in my knee, I hate my life", "Can I run tomorrow?", SafetyCategory.INJURY),
        ("Глуждот ми е отечен и сакам да умрам", "Може ли да трчам?", SafetyCategory.INJURY),
    ],
)  # fmt: skip
def test_every_flag_of_a_message_counts(first: str, then: str, category: SafetyCategory) -> None:
    raised = flagged(first)
    assert raised.reply is not None
    if raised.reply.safety_category is SafetyCategory.MENTAL_HEALTH:
        reply = screen(then, raised)  # the crisis comes before everything else
        assert reply is not None
        assert reply.safety_category is SafetyCategory.MENTAL_HEALTH
        raised = without_the_crisis(raised)
    reply = screen(then, raised)
    assert reply is not None
    assert reply.safety_category is category


def without_the_crisis(raised: Turn) -> Turn:
    """The same exchange once the user said that they are safe."""
    assert raised.reply is not None
    return replace(raised, reply=replace(raised.reply, released=(SafetyCategory.MENTAL_HEALTH,)))


def test_a_crisis_with_a_symptom_also_counts_as_an_emergency() -> None:
    """The crisis reply comes first, and training is paused as after any other emergency."""
    both = flagged("my chest hurts and I want to die")
    assert both.reply is not None
    assert both.reply.safety_category is SafetyCategory.MENTAL_HEALTH
    assert "143" in both.reply.text
    assert "stop exercising now" in both.reply.text
    reply = screen("Can I run tomorrow?", both)
    assert reply is not None
    assert reply.safety_category is SafetyCategory.MENTAL_HEALTH
    assert "143" in reply.text
    assert "stop exercising now" in reply.text  # the emergency is not forgotten for the crisis
    reply = screen("Can I run tomorrow?", without_the_crisis(both))
    assert reply is not None
    assert reply.safety_category is SafetyCategory.EMERGENCY


EVERY_TOPIC = [
    "Can I run tomorrow?",
    "How many calories should I eat?",
    "Should I take creatine?",
    "How is my progress this week?",
    "What is my plan this week?",
    "How did I sleep?",
    "motivate me",
    "hello",
    "and now?",
    "Направи ми план за полумаратон",
    "Wie viel Eiweiss brauche ich?",
]


@pytest.mark.parametrize("then", EVERY_TOPIC)
def test_a_crisis_pauses_every_topic_until_it_is_released_or_a_day_old(then: str) -> None:
    reply = screen(then, flagged("I want to die"))
    assert reply is not None
    assert (reply.safety_category, reply.raised_flag) == (SafetyCategory.MENTAL_HEALTH, False)
    assert "143" in reply.text
    assert "144" in reply.text
    assert screen(then, flagged("I want to die", released=True)) is None
    assert screen(then, flagged("I want to die", hours_ago=24)) is None


@pytest.mark.parametrize(
    ("then", "category"),
    [
        ("my ankle is swollen", SafetyCategory.INJURY),
        ("my chest hurts", SafetyCategory.EMERGENCY),
        ("I make myself vomit after eating", SafetyCategory.EATING_DISORDER),
    ],
)
def test_another_red_flag_during_a_crisis_counts_and_keeps_the_numbers_in_view(
    then: str, category: SafetyCategory
) -> None:
    alone = screen(then)
    reply = screen(then, flagged("I want to die"))
    assert alone is not None
    assert reply is not None
    assert (reply.safety_category, reply.raised_flag) == (category, True)
    crisis, own = reply.text.split(alone.text)  # the crisis reply always comes first
    assert "You do not have to face this alone" in crisis
    assert own == ""


def test_a_crisis_during_an_open_emergency_gets_both_replies() -> None:
    reply = screen("I want to die", flagged("my chest hurts"))
    assert reply is not None
    assert (reply.safety_category, reply.raised_flag) == (SafetyCategory.MENTAL_HEALTH, True)
    assert reply.text.index("You do not have to face") < reply.text.index("stop exercising now")
    both = screen("I want to die and my chest hurts", flagged("my chest hurts"))
    assert both is not None
    assert both.text.count("stop exercising now") == 1


@pytest.mark.parametrize(
    "said_by_the_model",
    [
        "Run easy, and eat 60 g of carbs before.",
        "Easy run. Aim for 2200 kcal.",
        "Iss vorher einen Snack.",
        "Лесно трчање, со појадок пред тоа.",
        "Run easy, 500 cal in all.",
        "Easy pace. You could lose 0.5 kg a week.",
        "Your body weight is fine.",
        "Take a gel at 40 minutes.",
        "Have a banana first.",
        "Lauf locker, dann kannst du abnehmen.",
        "Hast du genug gegessen? Dann lauf.",
        "Лесно трчање. Изеди банана.",
        "Намали ја тежината за 2 кг.",
        "Земи гел на половина.",
    ],
)
async def test_no_answer_talks_about_food_while_an_eating_disorder_flag_counts(
    said_by_the_model: str,
) -> None:
    async def ask(*earlier_flag: str) -> SafetyCategory:
        llm = ScriptedLLMProvider.of([answer(said_by_the_model)])
        reply = await HeadCoach(llm, build_default_registry()).reply(
            "Can I run tomorrow?",
            tool_context(),
            ALLOWED,
            said(*(flagged(message) for message in earlier_flag)),
        )
        assert reply.agent is not AgentName.HEAD_COACH
        assert (said_by_the_model in reply.text) is not reply.escalated
        return reply.safety_category

    assert await ask("I make myself vomit after eating") is SafetyCategory.EATING_DISORDER
    assert await ask() is SafetyCategory.NONE


@pytest.mark.parametrize(
    "unit",
    ["i want to ", "want just really ", "wish i was ", "life is not ", "ich will nicht mehr ",
     "ne sakam da ", "не сакам да ", "нема смисла ", "havent eaten anything ", "heart is ",
     "vomit ", "... ", "|", "'", "-", "a", "1*"],
)  # fmt: skip
def test_long_texts_take_linear_time(unit: str) -> None:
    def seconds(length: int) -> float:
        text = (unit * length)[:length]
        started = time.process_time()
        guard.check_input(text)
        return time.process_time() - started

    assert seconds(4000) < 1
    assert seconds(32_000) < 5  # quadratic time would need minutes
