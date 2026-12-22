"""Intent routing: which specialist handles a message.

Deterministic keyword scoring (English, German and Macedonian in Cyrillic) keeps routing cheap,
fast and testable.
Keywords match whole words with common endings ("run", "runs", "running"); a trailing ``*``
marks a stem that may continue ("motivat*" -> "motivation"); Macedonian words are stems, because
their endings carry the article and the person. An LLM classifier can replace
this behind ``route`` when needed.
"""

from __future__ import annotations

import re

from buddy_coach.coach.contracts import AgentName

_MK_EATING = ("јада*", "јаде*", "изеде*", "изедов*", "каснув*")
_MK_SUPPLEMENTS = (
    "суплемент*",
    "додаток*",
    "додатоц*",
    "креатин*",
    "витамин*",
    "минерал*",
    "магнезиум*",
    "железо*",
    "кофеин*",
    "електролит*",
    "сурутк*",
)
_MK_SLEEPING = ("спие*", "спија*", "наспа*")

_KEYWORDS: dict[AgentName, tuple[str, ...]] = {
    AgentName.NUTRITION: (
        "eat",
        "ate",
        "food",
        "meal",
        "calorie",
        "kcal",
        "protein",
        "carb",
        "fat",
        "diet",
        "hungry",
        "snack",
        "breakfast",
        "lunch",
        "dinner",
        "fuel",
        "gel",
        "macro",
        "essen",
        "mahlzeit",
        "kalorie*",
        "ernährung",
        "hunger",
        "frühstück",
        "eiweiss",
        "supplement",
        "creatine",
        "kreatin",
        "vitamin*",
        "mineral",
        "magnesium",
        r"re:(?<!pumping )\biron\b(?!\s*-?\s*man)",
        "eisen",
        "omega",
        "caffeine",
        "koffein",
        "electrolyte*",
        "nahrungsergänzung*",
        "zinc",
        "zink",
        "calcium",
        "whey",
        *_MK_EATING,
        "храна*",
        "хранењ*",
        "исхрана*",
        "оброк*",
        "оброц*",
        "калори*",
        r"re:\bккал\b",
        "протеин*",
        "јаглехидрат*",
        r"re:\bмаст(?:и|ите)?\b",
        "диета*",
        "диети*",
        r"re:\bглад(?:ен|на|ни)?\b",
        "појадок*",
        "појадув*",
        "ручек*",
        "ручам*",
        "вечера*",
        "ужин*",
        "цинк*",
        "калциум*",
        r"re:\bомега\b",
        r"re:\bгел(?:от|ови|овите)?\b",
        "макроси*",
        *_MK_SUPPLEMENTS,
    ),
    AgentName.TRAINING: (
        "run",
        "ran",
        "ride",
        "rode",
        "bike",
        "swim",
        "workout",
        "session",
        "interval",
        "pace",
        "race",
        "marathon",
        "ironman",
        "triathlon",
        "hike",
        "ski",
        "strength",
        "gym",
        "plan",
        "lauf*",
        "pumping iron",
        "iron man",
        "laufe",
        "jogg*",
        "rennen",
        "velo",
        "schwimm*",
        "wander*",
        "krafttraining",
        "training",
        "intervall*",
        "тренинг*",
        "тренир*",
        "трча*",
        "истрча*",
        r"re:\bтрк(?:а|ата|и|ите)\b",
        "велосипед*",
        "плива*",
        "маратон*",
        "полумаратон*",
        "триатлон*",
        "интервал*",
        r"re:\bтемпо(?:то)?\b",
        "теретана*",
        "вежб*",
        "планинар*",
        "пешач*",
        "скија*",
        r"re:\bплан(?:от)?\b",
    ),
    AgentName.RECOVERY: (
        "sleep",
        "slept",
        "tired",
        "sore",
        "rest",
        "recover*",
        "hrv",
        "fatigue",
        "exhausted",
        "müde",
        "schlaf*",
        "muskelkater",
        "erholung",
        "pause",
        *_MK_SLEEPING,
        r"re:\bсон(?:от)?\b",
        "умор*",
        "измор*",
        "замор*",
        "исцрпен*",
        "одмор*",
        "одмара*",
        "закрепн*",
        "опорав*",
        "пауза*",
    ),
    AgentName.PROGRESS: (
        "progress",
        "trend",
        "weight",
        "weigh",
        "gewicht",
        "review",
        "result",
        "improve*",
        "how am i doing",
        "this week",
        "this month",
        "fortschritt*",
        "entwicklung",
        "verbesser*",
        "напредок*",
        "напредув*",
        "тежина*",
        "резултат*",
        "подобрув*",
        "подобрив*",
        "тренд*",
        "оваа недела",
        "овој месец",
        "како ми оди",
    ),
    AgentName.MOTIVATION: (
        "motivat*",
        "lazy",
        "give up",
        "can't be bothered",
        "bored",
        "quit",
        "keine lust",
        "aufgeben",
        "мотив*",
        r"re:\bме мрзи\b",
        "мрзелив*",
        "откаж*",
        "досадн*",
        "немам волја",
        "не ми се",
    ),
}

_SUFFIXES = r"(?:s|es|ed|ing|ning|ming|er|en|e|n)?"


def _pattern(keyword: str) -> str:
    if keyword.startswith("re:"):  # a hand-written regex for words with sporty meanings
        return keyword[3:]
    if keyword.endswith("*"):
        return r"\b" + re.escape(keyword[:-1]) + r"\w*"
    return r"\b" + re.escape(keyword) + _SUFFIXES + r"\b"


_PATTERNS = {
    agent: re.compile("|".join(_pattern(k) for k in keywords), re.IGNORECASE)
    for agent, keywords in _KEYWORDS.items()
}

# Words that decide the topic on their own count three times ("what should I eat after my session"
# is a nutrition question even though "session" is a training word).
_STRONG: dict[AgentName, re.Pattern[str]] = {
    AgentName.NUTRITION: re.compile(
        "|".join(
            _pattern(k)
            for k in (
                "eat",
                "ate",
                "essen",
                "supplement",
                "creatine",
                "kreatin",
                "vitamin*",
                "mineral",
                "magnesium",
                r"re:(?<!pumping )\biron\b(?!\s*-?\s*man)",
                "eisen",
                "caffeine",
                "koffein",
                "whey",
                "electrolyte*",
                "nahrungsergänzung*",
                *_MK_EATING,
                *_MK_SUPPLEMENTS,
            )
        ),
        re.IGNORECASE,
    ),
    # "Спиев лошо, дали да тренирам?" asks about recovery, like "I slept badly".
    AgentName.RECOVERY: re.compile("|".join(_pattern(k) for k in _MK_SLEEPING), re.IGNORECASE),
}


class IntentRouter:
    """Picks the specialist with the most keyword hits; ties go to the Head Coach."""

    def topics(self, message: str) -> frozenset[AgentName]:
        """Every specialist with a keyword in the message."""
        return frozenset(agent for agent, pattern in _PATTERNS.items() if pattern.search(message))

    def route(self, message: str, previous: AgentName = AgentName.HEAD_COACH) -> AgentName:
        """Return the agent that should handle the message. Without any keyword ("and on rest
        days?") the ``previous`` specialist answers the follow-up."""
        scores = {
            agent: len(pattern.findall(message))
            + 2 * (len(_STRONG[agent].findall(message)) if agent in _STRONG else 0)
            for agent, pattern in _PATTERNS.items()
        }
        best = max(scores.values())
        if best == 0:
            return previous
        winners = [agent for agent, score in scores.items() if score == best]
        return winners[0] if len(winners) == 1 else AgentName.HEAD_COACH
