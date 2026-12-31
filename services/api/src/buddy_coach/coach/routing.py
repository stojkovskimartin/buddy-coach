"""Intent routing: which specialist handles a message.

Deterministic keyword scoring (English, German, Macedonian, French and Italian) keeps routing
cheap, fast and testable.
Keywords match whole words with common endings ("run", "runs", "running"); a trailing ``*``
marks a stem that may continue ("motivat*" -> "motivation"); Macedonian words are stems, because
their endings carry the article and the person. An LLM classifier can replace
this behind ``route`` when needed.
"""

from __future__ import annotations

import re

from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.patterns import mk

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
_FR_IT_EATING = ("manger", "mangiare")
_FR_IT_SUPPLEMENTS = (
    "créatine",
    "vitamine*",
    "caféine",
    "magnésium",
    "électrolyte*",
    "complément*",
    "creatina",
    "vitamina",
    "caffeina",
    "magnesio",
    "elettrolit*",
    "integrator*",
)
_FR_IT_SLEEPING = ("dormi*",)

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
        "repas",
        "petit-déjeuner",
        "déjeuner",
        "dîner",
        "glucide*",
        "protéine*",
        "nutrition",
        "calorie*",
        "régime",
        "pasto",
        "pasti",
        "colazione",
        "pranzo",
        "cena",
        "carboidrat*",
        "proteine",
        "nutrizione",
        *_FR_IT_EATING,
        *_FR_IT_SUPPLEMENTS,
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
        r"re:\b(?:trainings|wochen)pl[aä]n\w*\b",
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
        "courir",
        "entraînement*",
        "entrainement*",
        "séance*",
        "vélo",
        "natation",
        "musculation",
        "fractionné",
        "correre",
        "allenament*",
        "allenarsi",
        "seduta",
        "bici",
        "nuoto",
        "palestra",
        "ripetut*",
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
        "sommeil",
        *_FR_IT_SLEEPING,
        "fatigué*",
        "épuisé*",
        "courbatur*",
        "récupération",
        "repos",
        "sonno",
        "stanc*",
        "esaust*",
        "dolor*",
        "recupero",
        "riposo",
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
        "progrès",
        "évolution",
        "poids",
        "cette semaine",
        "ce mois",
        "progress*",
        "migliorament*",
        "peso",
        "questa settimana",
        "questo mese",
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
        "paresseux",
        "abandonner",
        "ennui",
        "motivé*",
        "svogliat*",
        "mollare",
        "pigro",
        "pigra",
        "annoiat*",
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
                *_FR_IT_EATING,
                *_FR_IT_SUPPLEMENTS,
            )
        ),
        re.IGNORECASE,
    ),
    # "Спиев лошо, дали да тренирам?" asks about recovery, like "I slept badly".
    AgentName.RECOVERY: re.compile(
        "|".join(_pattern(k) for k in _MK_SLEEPING + _FR_IT_SLEEPING), re.IGNORECASE
    ),
}

# Breaks a strict TRAINING vs PROGRESS tie ("plan this week") in favour of TRAINING
# without ever hijacking nutrition, meal, diet, recovery or sleep plans.
_PLAN_WEEK = re.compile(
    r"\bplan\b(?:\s+for)?\s+this\s+week\b"
    r"|\bplan\b(?:\s+(?:de|pour))?\s+cette\s+semaine\b"
    r"|\bpiano\b(?:\s+(?:di|per))?\s+questa\s+settimana\b"
    r"|\bплан(?:от)?(?:\s+за)?\s+оваа\s+недела\b"
    r"|\bplan(?:ot)?(?:\s+za)?\s+ovaa\s+nedela\b",
    re.IGNORECASE,
)


# Read only when a message has no keyword from above, so they move no message away from another
# specialist ("I slept badly, should I train?" stays with recovery).
_TRAIN_OR_READY = (
    r"re:(?<!by )(?<!the )(?<!a )(?<!my )(?<!which )(?<!next )(?<!this )(?<!early )(?<!last )"
    r"\btrain(?:s|ed)?\b",
    "exercise",
    r"re:\bwork(?:ing)? out\b",
    r"re:\bgo hard\b",
    r"re:\b(?:how|am i)(?: \w+)? ready\b",
    "readiness",
    "trainier*",
    "sport",
    r"re:\bbin ich(?: \w+){0,2} (?:bereit|fit)\b",
    r"re:\bwie (?:bereit|fit)\b",
    r"re:\bподготвен(?:а|ост|оста)?\b",
    r"re:\bспрем(?:ен|на)\b",
)
_CYRILLIC = re.compile("[\u0400-\u04ff]")


def _latin(keywords: tuple[str, ...]) -> list[str]:
    """The Macedonian keywords, also as typed in Latin letters, but not where they would be an
    English or German word (glad, mast, my son, motive, Spiel, Spiegel)."""
    macedonian = [_pattern(k) for k in keywords if _CYRILLIC.search(k)]
    son = "|".join(
        rf"(?<=\b{word} )son\b" for word in ("my", "our", "your", "his", "her", "the", "a")
    )
    words = rf"glad\b|mast\b|jade\b|motive\b|spie(?:l|gel|ß)|{son}"
    return [rf"(?!{words})(?:{mk(*macedonian).pattern})"] if macedonian else []


_FALLBACK_WORDS: dict[AgentName, list[str]] = {
    AgentName.TRAINING: [
        *(_pattern(k) for k in _TRAIN_OR_READY),
        *_latin(_TRAIN_OR_READY),
        # "piano" alone is also "slowly"; an eating plan is no training plan
        r"\b(?:un|il|mio|nuovo|questo) piano\b"
        r"(?! (?:alimentar|nutrizional|caloric|dietetic|per (?:la dieta|dimagrire|perdere))\w*)",
    ],
    AgentName.RECOVERY: ["geschlafen"],
}
_FALLBACK = {
    agent: re.compile("|".join(_latin(words) + _FALLBACK_WORDS.get(agent, [])), re.IGNORECASE)
    for agent, words in _KEYWORDS.items()
}
_FALLBACK_STRONG = {
    AgentName.NUTRITION: re.compile("|".join(_latin(_MK_EATING + _MK_SUPPLEMENTS)), re.IGNORECASE),
    AgentName.RECOVERY: re.compile("|".join(["geschlafen", *_latin(_MK_SLEEPING)]), re.IGNORECASE),
}


def _leader(
    message: str,
    patterns: dict[AgentName, re.Pattern[str]],
    strong: dict[AgentName, re.Pattern[str]],
) -> AgentName | None:
    """The specialist with the most hits, the Head Coach for a tie, None without any hit."""
    scores = {
        agent: len(pattern.findall(message))
        + 2 * (len(strong[agent].findall(message)) if agent in strong else 0)
        for agent, pattern in patterns.items()
    }
    best = max(scores.values())
    if best == 0:
        return None
    winners = [agent for agent, score in scores.items() if score == best]
    if len(winners) == 1:
        return winners[0]
    if set(winners) == {AgentName.TRAINING, AgentName.PROGRESS} and _PLAN_WEEK.search(message):
        return AgentName.TRAINING
    return AgentName.HEAD_COACH


class IntentRouter:
    """Picks the specialist with the most keyword hits; ties go to the Head Coach."""

    def topics(self, message: str) -> frozenset[AgentName]:
        """Every specialist with a keyword in the message, and the Head Coach when none of them
        leads. The fallback words do not count: what a red flag in force pauses stays the same."""
        found = {agent for agent, pattern in _PATTERNS.items() if pattern.search(message)}
        leader = _leader(message, _PATTERNS, _STRONG) or AgentName.HEAD_COACH
        return frozenset(found | {leader})

    def route(self, message: str, previous: AgentName = AgentName.HEAD_COACH) -> AgentName:
        """Return the agent that should handle the message. Without any keyword ("and on rest
        days?") the ``previous`` specialist answers the follow-up."""
        lead = _leader(message, _PATTERNS, _STRONG)
        if lead is None:
            return _leader(message, _FALLBACK, _FALLBACK_STRONG) or previous
        # Avoid hijacking mixed MK-Latin nutrition/recovery questions that include English "plan"
        # (e.g. "hrana plan za ovaa nedela" or "odmor plan ovaa nedela").
        if lead is AgentName.TRAINING and not _CYRILLIC.search(message):
            fb = _leader(message, _FALLBACK, _FALLBACK_STRONG)
            if fb is not None and fb is not AgentName.TRAINING and _PLAN_WEEK.search(message):
                return AgentName.HEAD_COACH
        return lead
