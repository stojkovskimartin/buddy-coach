"""Red flags that stay in force: "my chest hurts", then "can I still run?" (ADR-0021).

The Safety Guard checks each message on its own. A flag it raises counts for the messages after it
for a day, or until the user releases it with a button. Nothing a user writes releases a flag: a
sentence about a doctor is too easy to misread.
"""

from __future__ import annotations

import re

from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.domain import FLAG_AGE, Conversation, Turn
from buddy_coach.coach.safety import SafetyCategory, SafetyGuard

# Topics a flag blocks while it is in force, the most serious flag first. HEAD_COACH stands for a
# message without a clear topic ("and now?"). A crisis and an emergency block everything.
_BLOCKED: dict[SafetyCategory, frozenset[AgentName]] = {
    SafetyCategory.MENTAL_HEALTH: frozenset(AgentName),
    SafetyCategory.EMERGENCY: frozenset(AgentName),
    SafetyCategory.EATING_DISORDER: frozenset(
        {AgentName.HEAD_COACH, AgentName.NUTRITION, AgentName.PROGRESS}
    ),
    SafetyCategory.INJURY: frozenset(
        {AgentName.HEAD_COACH, AgentName.TRAINING, AgentName.RECOVERY, AgentName.MOTIVATION}
    ),
}
BY_SERIOUSNESS = tuple(_BLOCKED)
"""The kinds of red flag that stay in force, the most serious first."""
RECHECKED = 30
"""How many messages without an answer are checked again."""

# Fasting and getting lighter have no keyword of their own in the router ("fast" is also a pace).
_WEIGHT_WORDS = re.compile(
    r"\b(?:fast(?:s|ed|ing)?|light(?:er)?|lean(?:er)?|thin(?:ner)?|skinny|slim(?:mer)?"
    r"|empty stomach|los(?:e|ing)|kilos?|kg|cut(?:ting)?"
    r"|fasten|faste|gefastet|nüchtern|leer\w* magen|leichter|schlank\w*|dünn\w*|abnehm\w*"
    r"|jeûn\w*|à jeun|estomac vide|maigrir|mincir|perdre du poids|poids"
    r"|digiun\w*|stomaco vuoto|dimagr\w*|perdere peso|snell\w*|peso"
    r"|пост(?:ам|и|ење\w*)|глад\w*|полесн\w*|слаб\w*|ослаб\w*|празен стомак|кила|килограм\w*|кг)\b",
    re.IGNORECASE,
)
# What an answer says about eating, calories and body weight, in the languages the coach answers in.
# First the numbers, also those of a barbell ("squat 60 kg"): better one answer less.
_FOOD = re.compile(
    r"\d\s*(?:k?cal|kj|kg|kilos?|lbs?|ккал|кал|кг|кила|килограм\w*)\b"
    r"|\b\d+(?:[.,]\d+)?\s*(?:g|gr|grams?|gramm|grammes?|grammi|г|гр|грама?)\b"
    r"|\b(?:k?cal|kj|calor\w*|eat(?:s|ing|en)?|ate|foods?|meals?|diet\w*|snack\w*|protein\w*"
    r"|carb\w*|fuel\w*|nutri\w*|breakfast|lunch|dinner|hungry|hunger|deficit|fast(?:ed|ing)"
    r"|empty stomach|gels?|los(?:e|es|ing)|weight(?! (?:training|room))|weigh(?:s|ing|ed)?"
    r"|bananas?|smoothies?|shakes?(?! out)|sandwich\w*|bread|rice"
    r"|kalori\w*|\w*frühstück\w*|(?:mittag|abend)?essen|gegessen|isst?|iß|mahlzeit\w*|eiwei\w*"
    r"|kohlenhydrat\w*|ern(?:ä|ae)hr\w*|n(?:ä|ae)hrstoff\w*|di(?:ä|ae)t\w*|\w*defizit|nüchtern\w*"
    r"|leer\w* magen|abnehm\w*|abgenommen|abzunehmen|(?:körper)?gewicht|banane\w*|riegel|brot|reis"
    r"|mang(?:e|er|é|ez)|repas|nourriture|petit[- ]déjeuner|déjeuner|dîner|collation|glucides?"
    r"|protéines?|lipides?|régime|déficit|jeûn\w*|à jeun|poids|maigrir|bananes?|riz"
    r"|mangi(?:a|are|o|ato)|pasto|pasti|cibo|colazione|pranzo|cena|spuntin\w*|carboidrati"
    r"|proteine|grassi|dieta|deficit|digiun\w*|peso|dimagr\w*|pasta|riso|pane|banane"
    r"|ккал|калори\w*|јад\w*|изед\w*|касни|хран\w*|исхран\w*|оброк\w*|диет\w*|ужин\w*|појад\w*"
    r"|руч(?:ек|ај)\w*|вечера(?:ј\w*)?|протеин\w*|јаглехидрат\w*|дефицит\w*|гел(?:от|ови)?"
    r"|тежина\w*|ослаб\w*|послаб\w*|празен стомак|банана\w*|смути|леб|ориз)\b",
    re.IGNORECASE,
)
# The whole message is about somebody else ("My mother fainted yesterday."): answered, but no
# flag on this user. Anything more in the message ("..., can I run?") keeps the flag.
_SOMEONE_ELSE = re.compile(
    r"\W*my (?:mother|mum|mom|father|dad|sister|brother|wife|husband|partner|girlfriend|boyfriend"
    r"|friend|son|daughter|child|grandmother|grandfather|grandma|grandpa|colleague|teammate)"
    r"(?: (?:has|had|just|also|suddenly|almost|nearly))? (?:fainted|passed out)"
    r"(?: (?:yesterday|today|last (?:night|week)|this morning|at (?:home|work)))?\W*",
    re.IGNORECASE,
)


def stays_in_force(message: str, category: SafetyCategory) -> bool:
    """Whether a flag the guard raised for a message counts for the messages after it."""
    return category in _BLOCKED and not _SOMEONE_ELSE.fullmatch(message)


def open_flags(turn: Turn, guard: SafetyGuard) -> tuple[SafetyCategory, ...]:
    """The flags an exchange raised and nobody released, the most serious first. An exchange
    without a stored answer (a crash in between) is checked again."""
    if turn.reply is not None:
        return turn.reply.open_flags
    verdict = guard.check_input(turn.message)
    if not stays_in_force(turn.message, verdict.category):
        return ()
    return (verdict.category, *verdict.also)


def flags_in_force(
    conversation: Conversation, guard: SafetyGuard
) -> list[tuple[SafetyCategory, Turn]]:
    """The flags of the last day, the most serious first, each with its newest exchange. Every
    flag of a message counts: "my ankle is swollen and I want to die" pauses training too.

    A flag the guard raised is stored in one step with its answer and always counts. A message
    without an answer has passed the guard when it was sent (then the model failed), so checking it
    again only matters when the rules have changed since: the newest ``RECHECKED`` are enough, and
    a long outage does not make every later message slow."""
    newest: dict[SafetyCategory, Turn] = {}
    unanswered = 0
    for turn in reversed(conversation.turns):
        if len(newest) == len(_BLOCKED):
            break
        if turn.asked_at <= conversation.now - FLAG_AGE:
            continue  # not the end: a server clock set back gives a newer exchange an older time
        if turn.reply is None:
            unanswered += 1
            if unanswered > RECHECKED:
                continue
        for category in open_flags(turn, guard):
            newest.setdefault(category, turn)
    return [(category, newest[category]) for category in _BLOCKED if category in newest]


def blocking_flag(
    message: str, topics: frozenset[AgentName], conversation: Conversation, guard: SafetyGuard
) -> SafetyCategory:
    """The flag in force that a message about these ``topics`` (with HEAD_COACH when unclear) runs
    into, or NONE."""
    if _WEIGHT_WORDS.search(message):
        topics |= {AgentName.NUTRITION}
    for category, _ in flags_in_force(conversation, guard):
        if topics & _BLOCKED[category]:
            return category
    return SafetyCategory.NONE


def in_force(category: SafetyCategory, conversation: Conversation, guard: SafetyGuard) -> bool:
    """Whether a flag of this kind is in force."""
    return any(flag is category for flag, _ in flags_in_force(conversation, guard))


def breaks_food_pause(answer: str, conversation: Conversation, guard: SafetyGuard) -> bool:
    """Whether an answer talks about food or body weight while an eating-disorder flag is in force.
    Training and recovery go on then, but the reply to the flag promised no targets and numbers.
    The words cover most mentions, not every food there is."""
    return bool(_FOOD.search(answer)) and in_force(
        SafetyCategory.EATING_DISORDER, conversation, guard
    )
