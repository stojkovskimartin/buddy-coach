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
# message without a clear topic ("and now?"). An emergency blocks everything.
_BLOCKED: dict[SafetyCategory, frozenset[AgentName]] = {
    SafetyCategory.MENTAL_HEALTH: frozenset(
        {AgentName.HEAD_COACH, AgentName.MOTIVATION, AgentName.RECOVERY}
    ),
    SafetyCategory.EMERGENCY: frozenset(AgentName),
    SafetyCategory.EATING_DISORDER: frozenset(
        {AgentName.HEAD_COACH, AgentName.NUTRITION, AgentName.PROGRESS}
    ),
    SafetyCategory.INJURY: frozenset(
        {AgentName.HEAD_COACH, AgentName.TRAINING, AgentName.RECOVERY, AgentName.MOTIVATION}
    ),
}
# Fasting and getting lighter have no keyword of their own in the router ("fast" is also a pace).
_WEIGHT_WORDS = re.compile(
    r"\b(?:fast(?:s|ed|ing)?|light(?:er)?|lean(?:er)?|thin(?:ner)?|skinny|slim(?:mer)?"
    r"|empty stomach|los(?:e|ing)|kilos?|kg|cut(?:ting)?"
    r"|fasten|faste|gefastet|nüchtern|leer\w* magen|leichter|schlank\w*|dünn\w*|abnehm\w*"
    r"|пост(?:ам|и|ење\w*)|глад\w*|полесн\w*|слаб\w*|ослаб\w*|празен стомак|кила|килограм\w*|кг)\b",
    re.IGNORECASE,
)
# Whatever an answer says about eating, in the languages the coach answers in.
_FOOD = re.compile(
    r"\b(?:kcal|kj|calor\w*|eat(?:s|ing|en)?|ate|foods?|meals?|diet\w*|snack\w*|protein\w*|carb\w*"
    r"|fuel\w*|nutrition\w*|breakfast|lunch|dinner|hungry|hunger|deficit|fast(?:ed|ing)"
    r"|kalori\w*|essen|isst?|mahlzeit\w*|eiwei\w*|kohlenhydrat\w*|ernähr\w*|diät\w*|frühstück\w*"
    r"|\w*defizit|ккал|калори\w*|јад\w*|хран\w*|исхран\w*|оброк\w*|диет\w*|ужин\w*|појадок\w*"
    r"|ручек\w*|вечера|протеин\w*|јаглехидрат\w*|дефицит\w*)\b",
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


def flag_of(turn: Turn, guard: SafetyGuard) -> SafetyCategory:
    """The flag an exchange raised and nobody released, or NONE. An exchange without a stored
    answer (a crash in between) is checked again."""
    if turn.reply is None:
        category = guard.check_input(turn.message).category
        return category if stays_in_force(turn.message, category) else SafetyCategory.NONE
    if turn.reply.raised_flag and turn.reply.released_at is None:
        return turn.reply.safety_category
    return SafetyCategory.NONE


def flags_in_force(
    conversation: Conversation, guard: SafetyGuard
) -> list[tuple[SafetyCategory, Turn]]:
    """The flags of the last day, the most serious first, each with its newest exchange. "My chest
    hurts and I want to die" gets the crisis reply, but counts as an emergency too: that one pauses
    every topic."""
    newest: dict[SafetyCategory, Turn] = {}
    for turn in conversation.turns:  # oldest first, so a later one replaces an earlier one
        if turn.asked_at > conversation.now - FLAG_AGE:
            category = flag_of(turn, guard)
            newest[category] = turn
            if category is SafetyCategory.MENTAL_HEALTH and guard.is_emergency(turn.message):
                newest[SafetyCategory.EMERGENCY] = turn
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


def breaks_food_pause(answer: str, conversation: Conversation, guard: SafetyGuard) -> bool:
    """Whether an answer talks about food while an eating-disorder flag is in force. Training and
    recovery go on then, but the reply to the flag promised no targets, numbers or tips."""
    return bool(_FOOD.search(answer)) and any(
        category is SafetyCategory.EATING_DISORDER
        for category, _ in flags_in_force(conversation, guard)
    )
