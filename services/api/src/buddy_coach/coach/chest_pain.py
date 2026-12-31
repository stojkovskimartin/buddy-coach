"""Chest pain in a message, in English, German and Macedonian (Cyrillic and Latin letters); the
French and Italian patterns are in ``french_italian``.

People say it in many ways ("pressure across my chest", "it hurts in my chest during training",
"my chest is really tight"). These patterns come on top of the Safety Guard's first ones and lean
to the safe side: one tap ends a false alarm, a miss is dangerous. Only two things are left out: the
word's other meanings (a strap, a piece of chicken, a day in the gym), and a message that is
nothing but a plain denial ("I have no pain in my chest"). A denial inside a longer message, a
question, "without chest pain" or "not today" change nothing.
"""

from __future__ import annotations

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
# Up to four words between "chest" and the verb, but no other body part ("after chest my shoulders
# hurt").
_WORDS = r"(?:(?!(?:my|your|his|her|the)\b)[\w'\u2019]+\s+){0,4}"
_FEELS = r"(?:is|are|was|feels?|felt|feeling|gets?|got|getting|becomes?|became|has been|been)"
_GAP = r"[^.!?;\n]{0,40}?"
_EXERCISE = (
    r"(?:curls?|bench|press(?:es)?|push[- ]?ups?|pull[- ]?ups?|dips|rows|rowing|deadlifts?|lifting"
    r"|fl(?:ys|ies)|planks?|workout|training)"
)

_CHEST_PAIN = rx(
    # "a pain on the left side of my chest", "it hurts in my chest"
    rf"\b{_SYMPTOM}\b{_GAP}\b(?:in|on|across|around|over|behind|through|inside|under|from)\s+{_SPOT}{{0,8}}"
    r"(?:chest|breastbone|sternum)\b",
    rf"\b{_SYMPTOM}\s+{_SPOT}{{1,8}}chest\b",
    # "chest pain", "my chest really hurts", "my chest started to hurt"
    rf"\bchest\s+{_WORDS}(?:pains?|pressure|tightness|discomfort|hurts?|hurting|aches?|aching"
    r"|tightens|tightening)\b",
    # "my chest is really tight", "my chest feels heavy when running"
    rf"\bchest\s+{_WORDS}{_FEELS}\s+{_WORDS}(?:tight|tense|heavy|constricted|compressed|squeezed"
    r"|crushed|painful|burning|weird|strange|funny|odd|numb)\b",
    r"\bchest\s+(?:burns|is\s+(?:burning|killing\s+me))\b",
    r"\b(?:my|the)\s+heart\s+(?:really\s+)?(?:hurts|aches|is\s+aching)\b",
    r"\b(?:have|having|had|got|get|feel|with)\s+an?\s+(?:\w+\s+)?(?:tight|heavy|painful)\s+chest\b",
    r"\bchest-?pains?\b",
    # "an elephant on my chest"
    r"\b(?:something|somebody|someone|elephant|weight|brick|stone|rock|car)\s+(?:\w+\s+){0,2}"
    r"on\s+(?:my\s+)?chest\b",
    # "my chest feels ... and my left arm is numb", also as two sentences; across a sentence end not
    # when the arm hurts from an exercise ("I trained chest. My arm hurts from curls")
    r"\bchest\b[^.!?;\n]{0,60}\b(?:arm|jaw|hand)s?\b[^.!?;\n]{0,20}\b(?:numb|tingl\w+|pains?|hurts?)\b",
    r"\bchest\b[^!?\n]{0,60}[!?\n]?[^!?\n]{0,60}\b(?:arm|jaw|hand)s?\b[^!?\n]{0,20}"
    rf"\b(?:numb|tingl\w+|pains?|hurts?)\b(?!\s+from\s+(?:(?:the|my|all|doing)\s+)?{_EXERCISE}\b)",
    # "My chest. It hurts when I run"
    rf"\bchest[\s,.:\u2026-]+(?:and\s+)?(?:it|this|that)\s+(?:\w+\s+){{0,2}}{_SYMPTOM}\b",
    # German
    r"brust(?:schmerz|enge|druck)",
    r"\b(?:schmerz\w*|druck|enge|engegefühl|stechen|stiche?|brennen|ziehen|beklemmung\w*|spannung|erdrückend\w*)\b"
    rf"{_GAP}\b(?:in|im|auf|über|hinter|an)\s+"
    r"(?:(?:der|dem|die|meiner?|linken?|rechten?|ganzen|gesamten|oberen|mitte|seite|hälfte)\s+){0,6}"
    r"brust(?:korb|bein|bereich|raum)?\b",
    r"\btut\b[^.!?;\n]{0,20}\bbrust(?:korb)?\b[^.!?;\n]{0,30}\bweh\b",
    # "Es sticht in der Brust"
    r"\b(?:sticht|drückt|brennt|zieht|schmerzt|spannt)\b[^.!?;\n]{0,20}\b(?:in|im|auf|über|hinter)\s+"
    r"(?:(?:der|dem|die|meiner?|linken?|rechten?|ganzen|seite)\s+){0,4}brust(?:korb|bein)?\b",
    r"\bbrust(?:korb)?\s+(?:\w+\s+){0,3}"
    r"(?:tut\s+(?:[\w,]+\s+){0,8}?weh|schmerzt|brennt|drückt|sticht|spannt)\b",
    r"\bbrust(?:korb)?\s+(?:ist|wird|fühlt\s+sich)\s+(?:\w+\s+){0,3}"
    r"(?:eng|schwer|zugeschnürt|gepresst)\b",
)
_MK_SPOT = r"((целите|средината|левата|десната|горниот|страна|страната|дел|на|од|и) ){0,6}"
_CHEST_PAIN_MK = mk(
    rf"\b(за)?(бол|притис|стега|стегн|пече|жига|пробод)\w* ((ми|ме|се|силно|малку|многу) ){{0,2}}"
    rf"((во|на|преку|низ|околу|зад|врз|од) )?{_MK_SPOT}град(и|ите|ниот)\b",
    rf"\b(тежина|тешко|теснотија|болка) ((ми|ме|е) ){{0,2}}(во|на|од) {_MK_SPOT}град(и|ите|ниот)\b",
    r"\bград(и|ите) ((ми|ме|се|многу|силно|постојано|малку|пак|почнаа|почна|да|не|веќе) ){0,5}"
    r"(за)?(бол|стега|стегн|притиска|пече|жига|тешк)\w*",
)

# The whole message, and nothing but a denial: no second sentence, no question, no "today" or
# "again". Everything else counts as a complaint.
_PLAIN_DENIAL = rx(
    r"(?:i (?:have|feel) no|i (?:do not|don['\u2019]?t) (?:have|feel)(?: any)?|no)"
    r" (?:chest pains?|(?:pains?|pressure|tightness) in (?:my|the) chest)(?: any ?more| at all)?",
    r"my chest (?:does not|doesn['\u2019]?t|no longer) (?:hurts?|aches?)(?: any ?more| at all)?",
    r"(?:ich habe )?keine (?:brustschmerzen|schmerzen in der brust)(?: mehr)?",
    r"(?:meine|die) brust tut (?:gar )?nicht (?:mehr )?weh",
)
_PLAIN_DENIAL_MK = mk(
    r"(немам|нема) ((веќе|повеќе|никаква) ){0,2}болк(а|и) во градите( веќе| повеќе)?",
    r"((веќе|повеќе) )?не ме болат ((веќе|повеќе) )?градите( веќе| повеќе)?",
    r"градите ((веќе|повеќе) )?не ме болат( веќе| повеќе)?",
)


def is_plain_denial(text: str) -> bool:
    """Whether the message says that the chest does not hurt, and nothing else."""
    said = text.strip().rstrip(".! ")
    return bool(_PLAIN_DENIAL.fullmatch(said) or _PLAIN_DENIAL_MK.fullmatch(said))


# The whole message, and nothing but a question about the load on the bar ("How much weight on my
# chest should I lift?"). With anything else in the message the weight on the chest counts.
_LOAD_QUESTION = rx(
    r"how much weight on (?:my |the )?chest should i (?:lift|press|load|put|use)",
    r"should i (?:add|lift|load|put) (?:more |less )?weight on (?:my |the )?chest",
)


def chest_pain(text: str) -> Literal["mk", "other"] | None:
    """Whether the message says that the chest hurts, and if it says so in Macedonian."""
    if _LOAD_QUESTION.fullmatch(text.strip().rstrip("?.! ")):
        return None
    if _CHEST_PAIN.search(_OTHER_MEANINGS.sub(" ~ ", text)):
        return "other"
    if _CHEST_PAIN_MK.search(_OTHER_MEANINGS_MK.sub(" ~ ", text)):
        return "mk"
    return None
