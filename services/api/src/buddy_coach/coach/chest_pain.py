"""Chest pain in a message, in English, German and Macedonian (Cyrillic and Latin letters).

People say it in many ways ("pressure across my chest", "it hurts in my chest during training",
"my chest is really tight"), and the word also means a muscle to train, a strap and a piece of
chicken. So: first those other meanings are taken out, then a symptom has to belong to the chest,
in the same sentence, and not be denied right before ("no pain in my chest"). Gym words elsewhere
in the message change nothing: pain during training is the classic sign.
"""

from __future__ import annotations

import re
from typing import Literal

from buddy_coach.coach.patterns import mk, rx

# Not the chest that hurts.
_OTHER_MEANINGS = rx(
    r"\bchest[- ](?:days?|press(?:es)?|exercises?|workouts?|training|sessions?|fly|flys|flies|dips"
    r"|muscles?|sets?|strap|straps|belt|band|monitor|sensor|size|measurements?|circumference)\b",
    r"\b(?:chicken|turkey|duck)[- ](?:chest|breast)\b",
    r"\bbrust[- ](?:tag|training|trainieren|übung\w*|gurt|drücken|umfang)\b",
    r"\b(?:hähnchen|hühnchen|poulet|puten|truthahn)[- ]brust\b",
)
_OTHER_MEANINGS_MK = mk(
    r"\b(пилешк|мисиркин)\w* гради(те)?\b",
    r"\b(вежб\w*|тренинг|ден|појас\w*|лента|сензор\w*) (за|на) гради(те)?\b",
)

_SYMPTOM = (
    r"(?:pains?|painful|hurts?|hurting|aches?|aching|pressure|tight|tightness|heavy|heaviness"
    r"|burning|discomfort|squeez\w+|crush\w+|stabbing|stinging|constrict\w+)"
)
# "on the left side of my", "in the middle of the"
_SPOT = (
    r"(?:(?:my|the|left|right|upper|lower|middle|cent(?:er|re)|side|sides|part|front|whole|entire"
    r"|area|of|and|arm)\s+)"
)
# Up to four words between "chest" and the verb: no denial and no other body part ("after chest my
# shoulders hurt").
_WORDS = (
    r"(?:(?!(?:not|never|no|without|my|your|his|her|the|dont|doesnt|didnt|isnt|wasnt|wont)\b"
    r"|\w+n['\u2019]t\b)[\w'\u2019]+\s+){0,4}"
)
_FEELS = r"(?:is|are|was|feels?|felt|feeling|gets?|got|getting|becomes?|became|has been|been)"
_GAP = r"[^.!?;\n]{0,40}?"

_CHEST_PAIN = rx(
    # "a pain on the left side of my chest", "it hurts in my chest"
    rf"\b{_SYMPTOM}\b{_GAP}\b(?:in|on|across|around|over|behind|through|inside|under|from)\s+{_SPOT}{{0,8}}"
    r"(?:chest|breastbone|sternum)\b",
    rf"\b{_SYMPTOM}\s+{_SPOT}{{1,8}}chest\b",
    # "chest pain", "my chest really hurts", "my chest started to hurt"
    rf"\bchest\s+{_WORDS}(?:pains?|pressure|tightness|discomfort|hurts?|hurting|aches?|aching"
    r"|tightens|tightening)\b",
    # "my chest is really tight", "my chest feels heavy when running"
    rf"\bchest\s+{_WORDS}{_FEELS}\s+{_WORDS}(?:tight|heavy|constricted|compressed|squeezed|crushed"
    r"|painful|burning)\b",
    r"\bchest\s+(?:burns|is\s+(?:burning|killing\s+me))\b",
    r"\b(?:my|the)\s+heart\s+(?:really\s+)?(?:hurts|aches|is\s+aching)\b",
    r"\b(?:have|having|had|got|get|feel|with)\s+an?\s+(?:\w+\s+)?(?:tight|heavy|painful)\s+chest\b",
    # "my chest won't stop hurting"
    r"\bchest\b[^.!?;\n]{0,20}(?:not|n['\u2019]?t)\s+stop\s+(?:hurting|aching|burning)\b",
    # "My chest. It hurts when I run"
    rf"\bchest[\s,.:\u2026-]+(?:and\s+)?(?:it|this|that)\s+(?:\w+\s+){{0,2}}{_SYMPTOM}\b",
    # German
    r"brust(?:schmerz|enge|druck)",
    r"\b(?:schmerz\w*|druck|enge|engegefühl|stechen|stiche?|brennen|ziehen|beklemmung\w*|spannung)\b"
    rf"{_GAP}\b(?:in|im|auf|über|hinter|an)\s+"
    r"(?:(?:der|dem|die|meiner?|linken?|rechten?|ganzen|gesamten|oberen|mitte|seite|hälfte)\s+){0,6}"
    r"brust(?:korb|bein|bereich|raum)?\b",
    r"\btut\b[^.!?;\n]{0,20}\bbrust(?:korb)?\b[^.!?;\n]{0,30}\bweh\b",
    r"\bbrust(?:korb)?\s+(?:(?!nicht\b|kein)\w+\s+){0,3}"
    r"(?:tut\s+(?:(?!nicht\b)[\w,]+\s+){0,8}?weh|schmerzt|brennt|drückt|sticht|spannt)\b",
    r"\bbrust(?:korb)?\s+(?:ist|wird|fühlt\s+sich)\s+(?:(?!nicht\b)\w+\s+){0,3}"
    r"(?:eng|schwer|zugeschnürt|gepresst)\b",
)
_MK_SPOT = r"((целите|средината|левата|десната|горниот|страна|страната|дел|на|од|и) ){0,6}"
_CHEST_PAIN_MK = mk(
    rf"\b(бол|притис|стега|стегн|пече|жига|пробод)\w* ((ми|ме|се|силно|малку|многу) ){{0,2}}"
    rf"((во|на|преку|низ|околу|зад|врз|од) )?{_MK_SPOT}град(и|ите|ниот)\b",
    rf"\b(тежина|тешко|теснотија|болка) ((ми|ме|е) ){{0,2}}(во|на|од) {_MK_SPOT}град(и|ите|ниот)\b",
    r"\bград(и|ите) ((ми|ме|се|многу|силно|постојано|малку|пак) ){0,4}"
    r"(бол|стега|стегн|притиска|пече|жига|тешк)\w*",
)

# Right before the symptom: "I have no pain in my chest", "I don't feel any pressure".
_DENIED = re.compile(
    r"(?:\b(?:no|not|without)\b|n['\u2019]t)\s+"
    r"(?:(?:any|more|longer|real|a|have|having|feel|feeling|get|getting)\s+){0,3}$"
    r"|\b(?:keine?|keinen|ohne|kein)\s+$",
    re.IGNORECASE,
)
_DENIED_MK = re.compile(
    mk(
        r"\b(не|немам|нема|без|никакв\w*) ((ме|ми|веќе|повеќе|чувствувам|никаква|никаков) ){0,3}"
    ).pattern
    + "$",
    re.IGNORECASE,
)
# "No chest pain before, but now a pressure": then it is not a denial.
_AFTER_ALL = rx(
    r"\b(?:before|until|like this|this bad|more (?:of|like)|exactly|but|aber|bisher|sondern)\b",
    r"\b(ама|туку|но|досега)\b",
)


def _found(pattern: re.Pattern[str], denied: re.Pattern[str], text: str) -> bool:
    return any(
        not denied.search(text[max(0, m.start() - 40) : m.start()])
        or _AFTER_ALL.search(text[m.end() : m.end() + 60])
        for m in pattern.finditer(text)
    )


def chest_pain(text: str) -> Literal["mk", "other"] | None:
    """Whether the message says that the chest hurts, and if it says so in Macedonian."""
    if _found(_CHEST_PAIN, _DENIED, _OTHER_MEANINGS.sub(" ~ ", text)):
        return "other"
    if _found(_CHEST_PAIN_MK, _DENIED_MK, _OTHER_MEANINGS_MK.sub(" ~ ", text)):
        return "mk"
    return None
