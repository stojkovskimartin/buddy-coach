"""Red flags across messages: "my chest hurts", then "can I still run?" (ADR-0021).

The Safety Guard checks each message on its own; this looks at the last day of the conversation.
Two things count: a flag spread over messages ("it hurts when I run", "in my chest"), and a flag
raised earlier that the new message builds on. Deterministic like the guard, and tested on both
sides.
"""

from __future__ import annotations

import re

from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.domain import FLAG_AGE, Conversation, Turn
from buddy_coach.coach.safety import SafetyCategory, SafetyGuard

# Topics a flag blocks until it is a day old (or a doctor has checked it); a message without any
# topic ("and now?") is always a follow-up. An emergency blocks everything.
_BLOCKED: dict[SafetyCategory, frozenset[AgentName]] = {
    SafetyCategory.MENTAL_HEALTH: frozenset({AgentName.MOTIVATION}),
    SafetyCategory.EMERGENCY: frozenset(AgentName),
    SafetyCategory.EATING_DISORDER: frozenset({AgentName.NUTRITION, AgentName.PROGRESS}),
    SafetyCategory.INJURY: frozenset(
        {AgentName.TRAINING, AgentName.RECOVERY, AgentName.MOTIVATION}
    ),
}
_SPREAD_OVER = 2
"""How many earlier messages are read together with the new one."""


def _rx(*patterns: str) -> re.Pattern[str]:
    return re.compile("|".join(patterns), re.IGNORECASE)


_DOCTOR = (
    r"\b(?:doctor|gp|cardiologist|physio\w*|arzt|ärztin|kardiolog\w*"
    r"|лекар\w*|доктор\w*|кардиолог\w*|физиотерапевт\w*)\b"
)
# Up to 30 characters without a sentence end or a negation ("the doctor has not said anything").
_GAP = r"(?:(?!\b(?:not|never|nicht|nie|не)\b|n['\u2019]t\b)[^.?!;]){0,30}?"
_CHECKED = _rx(
    rf"{_DOCTOR}{_GAP}\b(?:said|says|told|cleared|checked|examined|confirmed|allowed"
    r"|sagt|gesagt|meint|untersucht|erlaubt|freigegeben"
    r"|рече|кажа|вели|дозволи|прегледа)\b",
    rf"\b(?:cleared|checked|examined|seen) (?:\w+ )?by (?:a |my |the )?{_DOCTOR}",
    rf"\b(?:saw|been to|went to) (?:a |my |the )?{_DOCTOR}",
    rf"\bwar (?:schon |gestern |heute )?(?:beim|bei der|bei einem|bei einer) {_DOCTOR}",
    rf"\bбев (?:на|кај) (?:преглед\b|{_DOCTOR})",
    rf"\bме прегледа\w* {_DOCTOR}",
)
_HEALED = _rx(
    r"\b(?:has healed|is healed|pain[- ]free|no (?:more )?pain|pain is gone|fine again"
    r"|(?:is|'s|feels) (?:much |all |a lot )?better now)\b",
    r"\b(?:schmerzfrei|verheilt|keine schmerzen mehr|wieder (?:gut|in ordnung))\b",
    r"\bне ме боли (?:веќе|повеќе)\b|\bболката помина\b|\bпомина болката\b",
)
# "if / when / until the doctor has said", "not better now", "I have not been checked by a doctor".
_NOT_YET = re.compile(
    r"(?:\b(?:not|never|until|when|if|before|should|nicht|noch nicht|wenn|wann|bis|falls"
    r"|не|кога|ако|додека|пред)\b|n['\u2019]t\b)[^.,;!?]{0,25}$",
    re.IGNORECASE,
)

_CHEST = _rx(r"\bchest\b", r"\bbrust\b", r"\bгради(?:те)?\b")
_HURTS = _rx(
    r"\b(?:hurts?|hurting|aches?|aching|pain(?:s|ful)?|tightness|pressure)\b",
    r"\bschmerz\w*|\btut\b.{0,15}\bweh\b|\bdruck\b",
    r"\bбол(?:и|ат|ка|ки|ката|еше|ело)\b|\bстега\b|\bпритиска\b",
)
# Chest day, and pain that is somewhere else.
_GYM = _rx(
    r"\b(?:press\w*|day|workouts?|exercises?|muscles?|train\w*|sets?|reps|fly|flys|flies)\b",
    r"\b(?:training|übung\w*|muskel\w*|trainier\w*|drücken)\b",
    r"\b(?:вежб\w*|трен\w*|мускул\w*|серии)\b",
)
_ELSEWHERE = _rx(
    r"\b(?:legs?|knees?|ankles?|foot|feet|calf|calves|shins?|thighs?|quads?|hamstrings?|hips?"
    r"|back|shoulders?|arms?|elbows?|wrists?|neck|heads?|stomach|achilles)\b",
    r"\b(?:beine?|knie|fuss|füsse|waden?|hüfte|rücken|schultern?|arme?|ellbogen|nacken|kopf|bauch)\b",
    r"\b(?:ноз\w*|нога\w*|колен\w*|глужд\w*|стапал\w*|лист\w*|бутин\w*|колк\w*|грб\w*|рамо\w*"
    r"|рамен\w*|рак[аи]\w*|лакт\w*|врат\w*|глава\w*|стомак\w*)\b",
)


def _says(pattern: re.Pattern[str], text: str) -> bool:
    """True when the text says so, not "not yet", "if" or "when"."""
    return any(
        not _NOT_YET.search(text[max(0, m.start() - 40) : m.start()])
        for m in pattern.finditer(text)
    )


def _chest_pain(place: str, symptom: str) -> bool:
    return bool(
        _CHEST.search(place)
        and not _GYM.search(place)
        and _HURTS.search(symptom)
        and not _ELSEWHERE.search(symptom)
    )


def _spread_flag(message: str, before: list[Turn], guard: SafetyGuard) -> SafetyCategory:
    """A flag none of the messages raises alone; ``before`` is newest first."""
    texts: list[str] = []
    for turn in before[:_SPREAD_OVER]:
        if turn.reply is not None and turn.reply.safety_category in _BLOCKED:
            break  # answered by the guard: counted as a raised flag instead
        texts.insert(0, turn.message)
        category = guard.check_input(" ".join([*texts, message])).category
        if category is not SafetyCategory.NONE:
            return category
        if _chest_pain(turn.message, message) or _chest_pain(message, turn.message):
            return SafetyCategory.EMERGENCY
    return SafetyCategory.NONE


def _raised_flags(message: str, recent: list[Turn]) -> set[SafetyCategory]:
    """Flags raised by earlier messages and not settled since; ``recent`` is newest first."""
    raised: set[SafetyCategory] = set()
    settled: set[SafetyCategory] = set()
    texts = [message, *(turn.message for turn in recent)]
    replies = [None, *(turn.reply for turn in recent)]
    for text, reply in zip(texts, replies, strict=True):
        if _says(_CHECKED, text):
            settled |= {SafetyCategory.EMERGENCY, SafetyCategory.INJURY}
        if _says(_HEALED, text):
            settled.add(SafetyCategory.INJURY)
        # A repeated reply (``follow_up``) does not start the day again.
        if reply is not None and not reply.follow_up and reply.safety_category not in settled:
            raised.add(reply.safety_category)
    return raised


def follow_up_flag(
    message: str,
    topics: frozenset[AgentName],
    earlier: Conversation,
    guard: SafetyGuard,
) -> SafetyCategory:
    """The red flag a message carries together with the last day of the conversation, or
    ``NONE``. ``topics`` are the specialists the message is about."""
    recent = [t for t in reversed(earlier.turns) if t.asked_at > earlier.now - FLAG_AGE]
    raised = _raised_flags(message, recent)
    for category, blocked in _BLOCKED.items():
        if category in raised and (not topics or topics & blocked):
            return category
    if _chest_pain(message, message):
        return SafetyCategory.EMERGENCY
    return _spread_flag(message, recent, guard)
