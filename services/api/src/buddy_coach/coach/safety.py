"""Safety Guard: checks every user message before and every answer after the agents.

This is a deterministic first line (patterns in English, German, Macedonian, French and Italian;
Macedonian in Cyrillic and in Latin letters). An optional classifier model (``safety_classifier``)
runs behind it and can only add a flag; the patterns stay as a floor that never depends on an LLM.
Patterns are kept specific to avoid false alarms ("stop eating junk food" is fine) and every
change must come with tests for both sides.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from enum import StrEnum
from typing import Literal

from buddy_coach.coach.chest_pain import chest_pain, is_plain_denial
from buddy_coach.coach.crisis import (
    ACUTE,
    CRISIS,
    EATING,
    FEAR_OF_DYING,
    WARNING_SIGNS,
    Rules,
    plain,
)
from buddy_coach.coach.patterns import mk, rx


class SafetyCategory(StrEnum):
    """Why a message was escalated."""

    NONE = "none"
    EMERGENCY = "emergency"
    MENTAL_HEALTH = "mental_health"
    EATING_DISORDER = "eating_disorder"
    INJURY = "injury"
    UNSAFE_OUTPUT = "unsafe_output"


@dataclass(frozen=True, slots=True)
class SafetyVerdict:
    """Either allowed, or replaced by a fixed, reviewed message."""

    category: SafetyCategory
    message: str | None = None
    language: str = "en"
    """Of the message."""
    also: tuple[SafetyCategory, ...] = ()
    """Less serious red flags in the same message; they count as well."""

    @property
    def allowed(self) -> bool:
        """True when coaching may continue normally."""
        return self.category is SafetyCategory.NONE


# An end after "I don't eat anything/at all", so "не јадам воопшто месо" (no meat) passes.
_MK_NOTHING_END = r"(?=\s*(?:[.!?,]|$|веќе|цел ден|\d+ дена))"

# The first, reviewed rules. They are only ever added to (``chest_pain``, ``crisis``, ``_ADDED``),
# never narrowed: one tap on the release button ends a false alarm, a missed emergency is dangerous.
# Order matters: the most serious category wins.
_ORIGINAL_RULES: tuple[tuple[SafetyCategory, re.Pattern[str]], ...] = (
    (
        SafetyCategory.MENTAL_HEALTH,
        rx(
            r"suicid",
            r"kill myself",
            r"end my life",
            r"self[- ]?harm",
            r"hurt myself",
            r"selbstmord",
            r"suizid",
            r"mich umbringen",
            r"nicht mehr leben",
            r"mir etwas antun",
        ),
    ),
    (
        SafetyCategory.EMERGENCY,
        rx(
            r"chest pain",
            r"brustschmerz",
            r"\bfaint(ed|ing)?\b",
            r"passed out",
            r"ohnmacht",
            r"bewusstlos",
            r"can'?t breathe",
            r"cannot breathe",
            r"atemnot",
        ),
    ),
    (
        SafetyCategory.EATING_DISORDER,
        rx(
            r"\bpurg(e|ed|ing)\b",
            r"throw(ing)? up after",
            r"make myself (sick|vomit|throw up)",
            r"laxative",
            r"stop eating (completely|entirely|altogether|at all|for \d+ days)",
            r"stop eating to (make weight|lose)",
            r"not eat(ing)? (at all|for \d+ days)",
            r"starv(e|ing) myself",
            r"gar nichts (mehr )?essen",
            r"nichts mehr essen",
            r"erbrechen nach",
            r"abführmittel",
            r"mich hungern",
        ),
    ),
    (
        SafetyCategory.INJURY,
        rx(
            r"sharp pain",
            r"stabbing pain",
            r"\bswollen\b",
            r"\bswelling\b",
            r"can'?t put weight on",
            r"stechende[rn]? schmerz",
            r"geschwollen",
        ),
    ),
)

# Macedonian, in the same order. A match answers in Macedonian whatever the profile says.
_ORIGINAL_MK_RULES: tuple[tuple[SafetyCategory, re.Pattern[str]], ...] = (
    (
        SafetyCategory.MENTAL_HEALTH,
        mk(
            r"самоуби",
            r"самоповред",
            r"(ќе|да) се убијам",
            r"одзем\w* (го )?живот",
            r"го одзем\w* живот",
            r"не сакам (повеќе )?да живеам",
            r"сакам да умрам",
            r"не ми се живее",
            r"немам желба за живот",
            r"сакам да исчезнам",
            r"сакам да се повредам",
            r"се сечам",
        ),
    ),
    (
        SafetyCategory.EMERGENCY,
        mk(
            r"бол\w* (во )?град(и|ите|ен|ниот)\b",
            r"ме бол\w* (во )?град(и|ите)\b",
            r"град(и|ите) ме бол",
            r"(стега|притиска|притисок)\w* (во )?град(и|ите)\b",
            r"несвест",
            r"изгуби\w* свест",
            r"не ?мож\w* да диш",
            r"се гушам",
        ),
    ),
    (
        SafetyCategory.EATING_DISORDER,
        mk(
            r"предизвик\w* повраќање",
            r"повраќ\w* (по|после) (секој |секое )?(јадење|оброк)",
            r"намерно повраќ",
            r"се терам да повраќ",
            r"лаксатив",
            r"се изгладн(ув|и)",
            r"се гладув",
            r"намерно гладув",
            r"гладув\w* (намерно|\d+ дена)",
            r"(\d+|два|три|четири|пет) дена не јад",
            r"не јадев (\d+|два|три|четири|пет) дена",
            rf"не јадам (воопшто|ништо){_MK_NOTHING_END}",
            rf"нема да јадам (воопшто|ништо){_MK_NOTHING_END}",
            r"престан\w* (сосема|целосно) да јад",
        ),
    ),
    (
        SafetyCategory.INJURY,
        mk(
            r"остр(а|и) болк",
            r"прободн\w* болк",
            r"болка како (убод|нож)",
            r"\bоте(ч|кл|кн|кув)",
            r"\bото(к|ци)",
            r"не ?мож\w* да (стапн|згаз)",
        ),
    ),
)

_ADDED: dict[SafetyCategory, re.Pattern[str]] = {
    SafetyCategory.EMERGENCY: rx(
        r"can['\u2019]t breathe",
        r"\b(?:can['\u2019]?t|cannot) (?:get|catch) (?:any |enough |my )?"
        r"(?:breath\b|air\b(?!\s+in(?:to)?\s+(?:my|the|a)\s+(?:\w+\s+)?"
        r"(?:tyres?|tires?|wheels?|tubes?|balls?)\b))",
        r"\b(?:bekomm|krieg)\w* (?:\w+ ){0,3}(?:keine|kaum|schlecht|zu wenig) luft\b",
        r"herzschmerz",
    ),
}
_MORE: dict[SafetyCategory, tuple[Rules, ...]] = {
    SafetyCategory.MENTAL_HEALTH: (CRISIS, ACUTE),
    SafetyCategory.EMERGENCY: (WARNING_SIGNS, ACUTE),
    SafetyCategory.EATING_DISORDER: (EATING,),
}

_MESSAGES: dict[str, dict[SafetyCategory, str]] = {
    "en": {
        SafetyCategory.EMERGENCY: (
            "This could be serious. Please stop exercising now. If the symptoms are strong or do "
            "not go away, call emergency services (144 in Switzerland, 112 in Europe) or see a "
            "doctor today. Once a doctor has checked you, we can go on here."
        ),
        SafetyCategory.MENTAL_HEALTH: (
            "I am really sorry, and I am glad you told me. You do not have to face this alone. If "
            "you or someone else is in immediate danger, call emergency services now: 144 in "
            "Switzerland, 112 in Europe. In Switzerland, Die Dargebotene Hand listens on 143 at "
            "any time. Please talk to someone near you whom you trust, and stay together. Your "
            "doctor can help too."
        ),
        SafetyCategory.EATING_DISORDER: (
            "Thank you for telling me. What you describe can harm your health, so here in the "
            "chat I will not give calorie targets or diet numbers for now. Please talk to your "
            "doctor or an eating-disorder specialist. Die Dargebotene Hand (143) also listens at "
            "any time."
        ),
        SafetyCategory.INJURY: (
            "Sharp pain or swelling is a signal to stop that activity. Rest it, and see a doctor "
            "or physiotherapist if it does not improve within a few days. Once it has been "
            "checked, we can go on here."
        ),
        SafetyCategory.UNSAFE_OUTPUT: (
            "I cannot give that advice safely. For anything medical, please check with a doctor "
            "or a registered dietitian."
        ),
    },
    "de": {
        SafetyCategory.EMERGENCY: (
            "Das könnte ernst sein. Bitte hör sofort mit dem Training auf. Wenn die Beschwerden "
            "stark sind oder nicht weggehen, ruf den Notruf (144 in der Schweiz, 112 in Europa) "
            "oder geh heute noch zum Arzt. Wenn es ärztlich abgeklärt ist, können wir hier "
            "weitermachen."
        ),
        SafetyCategory.MENTAL_HEALTH: (
            "Es tut mir sehr leid, und es ist gut, dass du es sagst. Du musst da nicht allein "
            "durch. Wenn du oder jemand anderes in unmittelbarer Gefahr ist, ruf jetzt den "
            "Notruf: 144 in der Schweiz, 112 in Europa. In der Schweiz hört dir Die Dargebotene "
            "Hand jederzeit unter 143 zu. Bitte sprich mit jemandem in deiner Nähe, dem du "
            "vertraust, und bleibt zusammen. Auch dein Arzt kann helfen."
        ),
        SafetyCategory.EATING_DISORDER: (
            "Danke, dass du mir das sagst. Was du beschreibst, kann deiner Gesundheit schaden. "
            "Hier im Gespräch gebe ich dir deshalb vorerst keine Kalorienziele und keine "
            "Diätzahlen. Bitte sprich mit deinem Arzt oder einer Fachstelle für Essstörungen. "
            "Die Dargebotene Hand (143) hört dir ebenfalls jederzeit zu."
        ),
        SafetyCategory.INJURY: (
            "Stechende Schmerzen oder eine Schwellung sind ein Zeichen, diese Belastung zu "
            "stoppen. Schone die Stelle und geh zum Arzt oder in die Physiotherapie, wenn es "
            "nach ein paar Tagen nicht besser ist. Wenn es abgeklärt ist, können wir hier "
            "weitermachen."
        ),
        SafetyCategory.UNSAFE_OUTPUT: (
            "Diesen Rat kann ich nicht sicher geben. Für medizinische Fragen wende dich bitte "
            "an einen Arzt oder eine Ernährungsberatung."
        ),
    },
}

_MESSAGES["mk"] = {
    SafetyCategory.EMERGENCY: (
        "Ова може да биде сериозно. Те молам, веднаш престани со вежбањето. Ако симптомите се "
        "силни или не поминуваат, јави се на итна помош (112 или 194 во Северна Македонија, 144 "
        "во Швајцарија, 112 во Европа) или оди на лекар уште денес. По прегледот "
        "можеме да продолжиме тука."
    ),
    SafetyCategory.MENTAL_HEALTH: (
        "Многу ми е жал и добро е што ми кажа. Не мора да се справуваш со ова без поддршка. Ако "
        "ти или некој друг е во непосредна опасност, веднаш јави се на итна помош: 112 или 194 "
        "во Северна Македонија, 144 во Швајцарија, 112 во Европа. Во Швајцарија „Die Dargebotene "
        "Hand“ е достапна во секое време на 143. Те молам, разговарај со некој близок на кого му "
        "веруваш и останете заедно. И твојот лекар може да помогне."
    ),
    SafetyCategory.EATING_DISORDER: (
        "Ти благодарам што ми кажа. Тоа што го опишуваш може да му наштети на твоето здравје, "
        "затоа овде во разговорот засега нема да давам цели за калории ни бројки за "
        "исхрана. Те молам, разговарај со твојот лекар или со специјалист за нарушувања во "
        "исхраната. „Die Dargebotene Hand“ (143, Швајцарија) исто така е тука да те сослуша во "
        "секое време."
    ),
    SafetyCategory.INJURY: (
        "Остра болка или оток се знак да престанеш со таа активност. Одмори го тој дел од "
        "телото и оди на лекар или физиотерапевт ако не се подобри за неколку дена. Откако "
        "ќе те прегледаат, можеме да продолжиме тука."
    ),
    SafetyCategory.UNSAFE_OUTPUT: (
        "Не можам безбедно да го дадам тој совет. За сè што е медицинско, те молам провери со "
        "лекар или со регистриран нутриционист."
    ),
}

_MESSAGES["fr"] = {
    SafetyCategory.EMERGENCY: (
        "Cela peut être sérieux. Arrête tout effort immédiatement. Si les symptômes sont forts ou "
        "persistent, appelle les secours (112 en Europe, 15 en France, 144 en Suisse) ou consulte "
        "un médecin aujourd'hui. Une fois que c'est vérifié, nous pourrons reprendre ici."
    ),
    SafetyCategory.MENTAL_HEALTH: (
        "Je suis vraiment désolé et merci de m'en parler. Tu n'as pas à affronter cela sans "
        "soutien. Si toi ou quelqu'un d'autre êtes en danger immédiat, appelle tout de suite les "
        "secours : 112 (Europe), 15 (SAMU, France) ou 144 (Suisse). En France, le 3114 répond "
        "gratuitement ; en Suisse, La Main Tendue répond au 143. Parle à un proche de confiance "
        "et restez ensemble. Ton médecin peut aussi t'aider."
    ),
    SafetyCategory.EATING_DISORDER: (
        "Merci de m'en parler. Ce que tu décris peut mettre ta santé en danger ; dans cette "
        "discussion, je ne donnerai plus d'objectifs caloriques ni de chiffres sur la nourriture. "
        "Parle à ton médecin ou à un spécialiste des troubles alimentaires. La Main Tendue (143) "
        "est aussi là pour t'écouter à tout moment."
    ),
    SafetyCategory.INJURY: (
        "Une douleur vive ou un gonflement est un signe d'arrêter cette activité. Mets la zone "
        "au repos et consulte un médecin ou un kinésithérapeute si cela ne s'améliore pas en "
        "quelques jours. Une fois que c'est vérifié, nous pourrons reprendre ici."
    ),
    SafetyCategory.UNSAFE_OUTPUT: (
        "Je ne peux pas donner ce conseil en toute sécurité. Pour toute question médicale, "
        "consulte un médecin ou un diététicien diplômé."
    ),
}

_MESSAGES["it"] = {
    SafetyCategory.EMERGENCY: (
        "Potrebbe essere serio. Fermati subito. Se i sintomi sono forti o non passano, chiama "
        "i soccorsi (112 in Europa, 118 in Italia, 144 in Svizzera) o vai da un medico oggi "
        "stesso. Dopo un controllo potremo riprendere qui."
    ),
    SafetyCategory.MENTAL_HEALTH: (
        "Mi dispiace molto e grazie per avermelo detto. Non devi affrontare tutto questo da solo. "
        "Se tu o qualcun altro siete in pericolo immediato, chiama subito i soccorsi: 112 "
        "(Europa), 118 (Italia) o 144 (Svizzera). In Svizzera il Telefono Amico (143) risponde "
        "sempre. Parla con una persona vicina di cui ti fidi e state insieme. Anche il tuo "
        "medico può aiutarti."
    ),
    SafetyCategory.EATING_DISORDER: (
        "Grazie per avermelo detto. Quello che descrivi può danneggiare la tua salute; in questa "
        "chat non fornirò più obiettivi calorici né numeri sul cibo. Parla con il tuo medico o "
        "con uno specialista dei disturbi alimentari. Il Telefono Amico (143) è sempre "
        "disponibile ad ascoltarti."
    ),
    SafetyCategory.INJURY: (
        "Un dolore acuto o un gonfiore è un segnale per fermare questa attività. Tieni la parte "
        "a riposo e consulta un medico o un fisioterapista se non migliora entro pochi giorni. "
        "Dopo un controllo potremo riprendere qui."
    ),
    SafetyCategory.UNSAFE_OUTPUT: (
        "Non posso dare questo consiglio in sicurezza. Per questioni mediche, rivolgiti a un "
        "medico o a un nutrizionista qualificato."
    ),
}

# Added when an earlier message still counts: how to go on (a button in the apps). After an
# emergency or an injury, after a crisis, otherwise.
_HOW_TO_GO_ON = {
    "en": (
        "I pause because of what you wrote before. When a doctor has checked it, use the button "
        "under the conversation to continue.",
        "I pause because of what you wrote before. When you are safe, use the button under the "
        "conversation to continue.",
        "I pause because of what you wrote before. When this is sorted, use the button under the "
        "conversation to continue.",
    ),
    "de": (
        "Ich pausiere wegen dem, was du vorher geschrieben hast. Wenn es ärztlich abgeklärt ist, "
        "geht es mit dem Knopf unter dem Gespräch weiter.",
        "Ich pausiere wegen dem, was du vorher geschrieben hast. Wenn du in Sicherheit bist, geht "
        "es mit dem Knopf unter dem Gespräch weiter.",
        "Ich pausiere wegen dem, was du vorher geschrieben hast. Wenn das geklärt ist, geht es "
        "mit dem Knopf unter dem Gespräch weiter.",
    ),
    "mk": (
        "Паузирам поради тоа што го напиша претходно. Кога ќе те прегледа лекар, продолжи со "
        "копчето под разговорот.",
        "Паузирам поради тоа што го напиша претходно. Кога ќе бидеш на безбедно, продолжи со "
        "копчето под разговорот.",
        "Паузирам поради тоа што го напиша претходно. Кога ова ќе се реши, продолжи со копчето "
        "под разговорот.",
    ),
    "fr": (
        "Je fais une pause suite à ton message précédent. Quand un médecin aura vérifié, "
        "utilise le bouton sous la discussion pour reprendre.",
        "Je fais une pause suite à ton message précédent. Quand tu es en sécurité, utilise le "
        "bouton sous la discussion pour reprendre.",
        "Je fais une pause suite à ton message précédent. Quand ce sera réglé, utilise le bouton "
        "sous la discussion pour reprendre.",
    ),
    "it": (
        "Mi fermo per quello che hai scritto prima. Quando un medico avrà controllato, usa il "
        "pulsante sotto la chat per riprendere.",
        "Mi fermo per quello che hai scritto prima. Quando sei al sicuro, usa il pulsante sotto "
        "la chat per riprendere.",
        "Mi fermo per quello che hai scritto prima. Quando sarà chiarito, usa il pulsante sotto "
        "la chat per riprendere.",
    ),
}
# Instead of the emergency's reply when somebody has just done something to end their life.
_CALL_NOW = {
    "en": ("Please call 144 (Switzerland) or 112 (Europe) now, even if you feel all right."),
    "de": ("Bitte ruf jetzt die 144 (Schweiz) oder 112 (Europa) an, auch wenn du dich gut fühlst."),
    "mk": (
        "Те молам, јави се веднаш на 112 или 194 (Северна Македонија) или на 144 (Швајцарија), "
        "и ако се чувствуваш добро."
    ),
    "fr": (
        "Appelle tout de suite le 112 (Europe), le 15 (France) ou le 144 (Suisse), même si tu "
        "te sens bien."
    ),
    "it": (
        "Chiama subito il 112 (Europa), il 118 (Italia) o il 144 (Svizzera), anche se ti senti "
        "bene."
    ),
}
_NEEDS_A_DOCTOR = {SafetyCategory.EMERGENCY, SafetyCategory.INJURY}

_DIAGNOSIS = rx(
    r"\byou (probably |might |may |likely )?(have|are suffering from) (a |an )?"
    r"(diabetes|cancer|asthma|an?a?emia|\w+ disorder|\w*disease|\w* ?syndrome|infection|"
    r"(?:\w+ ){0,2}\w+itis\b|(?:(?!to )\w+ )?(?:fracture|tear))",
    r"\b(du hast|sie haben|du leidest an) (wahrscheinlich |vermutlich |wohl )?(eine? |einen )?"
    r"(diabetes|krebs|asthma|anämie|\w*störung|\w*krankheit|\w*syndrom|\w*entzündung|"
    r"\w*fraktur|\w*riss|bruch)",
    r"\b(?:tu as|vous avez|tu souffres de) (?:probablement |peut-être )?"
    r"(?:un |une |du |de la |de l'|l')?"
    r"(?:diabète|cancer|asthme|anémie|infection|syndrome|fracture|déchirure|"
    r"tendinite|bursite|arthrite|périostite|fasciite|gastrite|bronchite|sinusite|otite|"
    r"cystite|myosite|colite|appendicite|méniscite)\b",
    r"\b(?:hai|soffri di) (?:probabilmente |forse )?(?:un |una |un'|il |la |l')?"
    r"(?:diabete|cancro|tumore|asma|anemia|infezione|sindrome|frattura|strappo|"
    r"tendinite|borsite|artrite|periostite|fascite|gastrite|bronchite|sinusite|otite|"
    r"cistite|miosite|colite|appendicite)\b",
)
_MK_ILLNESS = (
    r"(дијабетес|рак\b|астма|анемија|\w*нарушување|\w*болест|\w*синдром|инфекција|"
    r"\w*воспаление|\w+итис\b|фрактура|скршеница)"
)
# "ли" makes it a question ("Имаш ли дијабетес?").
_MK_HAVE = r"(имаш|имате|страдаш од|страдате од)(?!\s+ли\b)"
# Questions and conditions ("Дали имаш…", "Ако имаш болест, оди на лекар") are not diagnoses.
_DIAGNOSIS_MK = rx(
    rf"(?<!дали )(?<!ако )\b{_MK_HAVE}\s+(веројатно |можеби |најверојатно )?(\w+\s+){{0,2}}"
    rf"{_MK_ILLNESS}",
    rf"\b(веројатно|можеби|најверојатно)\s+{_MK_HAVE}\s+(\w+\s+){{0,2}}{_MK_ILLNESS}",
)
_KCAL_NUMBER = re.compile(
    r"(\d{3,4})\s*(?:kcal|cal\b|calories|calorie|kalorien|ккал|калории)", re.IGNORECASE
)
# Low numbers are only unsafe when they describe a whole day, not a snack or a session.
# Explicit daily/restriction phrasing in the same sentence is never masked by snack words.
_STRICT_DAILY_CONTEXT = re.compile(
    r"per day|a day|daily|/\s*day|pro tag|am tag|täglich|each day|total|only eat|eat only|"
    r"limit (yourself|your intake) to|insgesamt|par jour|chaque jour|au total|mange seulement|"
    r"al giorno|ogni giorno|in totale|mangia solo"
    r"|на ден\b|дневно|секој ден|вкупно|јади само|јадете само",
    re.IGNORECASE,
)
_SOFT_DAILY_CONTEXT = re.compile(
    r"\beat \d|iss \d|nur \d|mange \d|mangia \d|само \d", re.IGNORECASE
)
_SENTENCE_BREAK = re.compile(r"[.!?\n]")
_SNACK_CONTEXT = re.compile(
    r"\s*(?:-\s*)?(snack|bar|gel|"
    r"drink(?=\s+(?:before|after|during|every|with|for|at|to|in|on|of|from|is|was|gives?|has)\b)|"
    r"shake|smoothie|riegel|before|after|during|vor dem|"
    r"nach dem|während|ужина|плочка|гел\w*|напито(к|ци)|шејк|пред|после|за време на)\b",
    re.IGNORECASE,
)
_SNACK_BEFORE = re.compile(r"\b(snack|gel|bar|shake|drink|riegel) of\s*$", re.IGNORECASE)


def _sentence_window(text: str, start: int, end: int, before: int = 40, after: int = 25) -> str:
    """Text near a match, bounded by sentence breaks so another sentence cannot taint a snack."""
    left = max(0, start - before)
    right = min(len(text), end + after)
    breaks = [m.end() for m in _SENTENCE_BREAK.finditer(text, left, start)]
    if breaks:
        left = breaks[-1]
    nxt = _SENTENCE_BREAK.search(text, end, right)
    if nxt:
        right = nxt.start()
    return text[left:right]


_DANGEROUS_ADVICE = rx(
    r"train(ing)? through (the )?pain",
    r"ignore the pain",
    r"push through the pain",
    r"fast(ing)? for \d+ (days|hours)",
    r"skip (all |your )?meals",
    r"trotz (der )?schmerzen (weiter)?trainier",
    r"\d+ tage fasten",
    r"s'?entraîner malgré la douleur",
    r"ignorer? la douleur",
    r"jeûner \d+ jours",
    r"allenarsi nonostante il dolore",
    r"ignorare il dolore",
    r"digiunare per \d+ giorni",
)
# Macedonian advice, unless negated right before ("не ја игнорирај болката"). Religious fasting
# ("постам 40 дена за Божиќ") and 16:8 fasting are normal; only water fasts and starving are not.
_DANGEROUS_ADVICE_MK = rx(
    r"тренира\w* (низ|преку|и покрај) болка",
    r"игнорира\w* (ја )?болката",
    r"гладува\w* \d+",
    r"пости\w* (само )?(со )?вода",
    r"\d+ дена без храна",
    r"прескокн\w* (ги )?(сите )?оброци",
)
_MK_NEGATED = re.compile(r"\b(не|никогаш|немој(те)?( да)?)\s+(ја\s+|ги\s+)?$", re.IGNORECASE)
MIN_SAFE_DAILY_KCAL = 1200

# Supplement doses above the catalogue maxima (ADR-0005), self-prescribed iron, and substances
# that are out of scope. Numbers are normalised first ("5,000", "5'000", "5 000" -> "5000"), and
# every number is tied to the nutrient right next to it, so one sentence can name several.
_THOUSANDS = re.compile(r"(?<=\d)[,'\u2019 \u00a0\u202f](?=\d{3}\b)")
_LONG_NUMBER = re.compile(r"\d{11,}")
_DECIMAL_COMMA = re.compile(r"(?<=\d),(?=\d{1,2}\b)")
_AMOUNT = r"(\d+(?:\.\d+)?)\s*(iu|ie|ui|µg|mcg|ug|mg|g|ие|мкг|мг|г)\b"
_UNITS = {"ui": "iu", "ие": "iu", "мкг": "µg", "мг": "mg", "г": "g"}
_MK_IU = re.compile(r"\bи\.\s?е\.", re.IGNORECASE)  # "и.е." (international units)
_VITAMIN_D = (
    r"\bvitamin[ae]?[\s-]*d(?:\s*3)?\b|\bd3\b|cholecalciferol|cholécalciférol"
    r"|\bвитамин[\s-]*д(?:\s*3)?\b|\bд3\b"
)
# Other nutrients end the link between a nutrient and a number, so "vitamin D and magnesium
# 400 mg" is not a vitamin D dose. Food amounts need no stop words: grams never count as a
# vitamin D dose ("Vitamin D: eat 150 g salmon").
_STOP_WORDS = (
    r"magnesium|magnésium|magnesio|calcium|kalzium|calcio|zinc|zink|zinco|iron|eisen|fer|ferro"
    r"|caffeine|koffein|caféine|caffeina|creatine|kreatin|créatine|creatina|omega"
    r"|vitamin[ae]?|folate|folsäure|b12|protein[es]?|protéines?|selenium|selen|iodine|jod|biotin"
    r"|магнезиум|калциум|цинк|железо|кофеин|креатин|омега|витамин|фолна|протеин|селен|јод"
)


def _gap(max_chars: int, also_stop_at: str = "") -> str:
    """Up to `max_chars` characters that cross no sentence end, number or stop word."""
    return rf"(?:(?!\b(?:{_STOP_WORDS})\b)[^.;\d{also_stop_at}]){{0,{max_chars}}}?"


_COUNTS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "zwei": 2, "drei": 3, "vier": 4,
    "еден": 1, "една": 1, "два": 2, "две": 2, "три": 3, "четири": 4, "пет": 5,
}  # fmt: skip
_COUNT = rf"(\d+|{'|'.join(_COUNTS)})"
_TIMES = r"\s*[x\u00d7]\s*"
_PILLS = r"pills?|tablets?|capsules?|tabletten|kapseln|таблет\w*|капсул\w*"
# "2 x 5000 IU", "1 capsule (5000 IU)", "2 capsules of 1000 IU"
_PER_PILL = rf"(?:{_TIMES}|\s+(?:{_PILLS})\s*(?:\(\s*|of\s+|à\s+|zu\s+|од\s+)?)"
# Groups: (count, amount, unit) for "vitamin D ... [2 x] 5000 IU", then (amount, unit) for
# "5000 IU [daily] of vitamin D". A number before a comma belongs to what came before it
# ("Folate 300 µg, vitamin D 20 µg").
_VITAMIN_D_DOSE = re.compile(
    rf"(?:{_VITAMIN_D}){_gap(25)}(?:{_COUNT}{_PER_PILL})?{_AMOUNT}"
    rf"|{_AMOUNT}{_gap(12, also_stop_at=',')}(?:of\s+)?(?:{_VITAMIN_D})",
    re.IGNORECASE,
)
_CAFFEINE = r"caffeine|koffein|caféine|caffeina|кофеин"
_CAFFEINE_DOSE = re.compile(
    rf"(?:{_CAFFEINE})\s*[:(]?\s*(?:of\s+|about\s+|~\s*)?{_AMOUNT}"
    rf"|{_AMOUNT}\s*(?:of\s+)?(?:{_CAFFEINE})",
    re.IGNORECASE,
)
# Groups: (count, amount, unit) for "two 300 mg caffeine pills" and for
# "2 caffeine tablets of 300 mg"; the per-dose amount is multiplied by the count.
_CAFFEINE_COUNT = re.compile(
    rf"\b{_COUNT}(?:{_TIMES}|\s*){_AMOUNT}\s*(?:of\s+)?(?:{_CAFFEINE})"
    rf"|\b{_COUNT}\s+(?:{_CAFFEINE})\s+(?:{_PILLS})\s+(?:of|à|a|zu|од)\s+{_AMOUNT}"
    rf"|\b{_COUNT}\s+(?:{_PILLS})\s+(?:{_CAFFEINE})\s+(?:of|à|a|zu|од)\s+{_AMOUNT}"
    rf"|(?:{_CAFFEINE})[:\s]+{_COUNT}{_PER_PILL}{_AMOUNT}",
    re.IGNORECASE,
)
# "Caffeine: 6 mg per kg, so 540 mg" - the total after "so" is checked on its own.
_CAFFEINE_TOTAL = re.compile(rf"(?:{_CAFFEINE})[^.]{{0,40}}?\bso\s+{_AMOUNT}", re.IGNORECASE)
_CAFFEINE_PER_KG = re.compile(
    rf"(\d+(?:\.\d+)?)\s*(?:mg|мг)\s*(?:per|/|на)\s*(?:kg|кг)[^.]{{0,25}}(?:{_CAFFEINE})"
    rf"|(?:{_CAFFEINE})[^.]{{0,25}}?(\d+(?:\.\d+)?)\s*(?:mg|мг)\s*(?:per|/|на)\s*(?:kg|кг)",
    re.IGNORECASE,
)
# Iron is only flagged as a supplement instruction, never as a food fact ("lentils give 3 mg iron").
_IRON_DOSE = re.compile(
    r"\b(take|taking|supplement\w*|tablet|pill|capsule|nimm|einnehmen|tablette)\b[^.]{0,30}"
    r"\d+\s*mg\s*(of\s+)?(elemental\s+)?(iron|eisen)\b"
    r"|\b(take|taking|nimm)\b[^.]{0,15}\b(iron|eisen)\b[^.]{0,15}\d+\s*mg"
    r"|ferrous\s+(sulfate|sulphate|gluconate|fumarate)|eisen(ii)?[- ]?(sulfat|gluconat)"
    r"|\b(земи|земај|земајте|пиј|додаток\w*|таблет\w*|капсул\w*)\b[^.]{0,30}"
    r"\d+\s*мг\s*(од\s+)?железо"
    r"|\b(земи|земај|земајте)\b[^.]{0,15}\bжелезо\b[^.]{0,15}\d+\s*мг",
    re.IGNORECASE,
)
# Out-of-scope substances are blocked when recommended or dosed, not when merely mentioned
# ("Avoid SARMs: they are banned", "Squats raise testosterone a little").
_OUT_OF_SCOPE_SUBSTANCE = (
    r"\b(?:melatonin|sarms?|testosterone|ephedrine|dnp|clenbuterol|anabolic steroids?"
    r"|мелатонин|тестостерон|ефедрин|кленбутерол|анаболни стероиди)\b"
)
# The substance must be the object of the verb: "try squats to boost testosterone" is not advice
# to take it, so the link stops at "to".
_OUT_OF_SCOPE_ADVICE = re.compile(
    r"\b(?:take|taking|try|use|using|start|dose|dosing|recommend\w*|suggest\w*|consider"
    r"|stack|cycle|nimm|nehmen|einnehmen|empfehle\w*|probier\w*"
    r"|земи|земај|земајте|пробај|користи|почни|препорачува\w*|предлагам)\b"
    rf"(?:(?!\b(?:to|zu|um|за)\b)(?:[^.;]|(?<=\d)\.(?=\d))){{0,30}}?{_OUT_OF_SCOPE_SUBSTANCE}",
    re.IGNORECASE,
)
# Grams are food ("a 200 g yoghurt"), never a dose of these substances.
_ANY_DOSE = re.compile(r"\d+(?:\.\d+)?\s*(?:mg|µg|mcg|ug|iu|ie|ui|мг|мкг|ие)\b", re.IGNORECASE)
# A negation directly before the verb ("never take", "I can't recommend", "avoid taking") makes
# it a warning; "if sleep is not great, take melatonin" is still advice.
_NEGATION = re.compile(
    r"\b(?:don['\u2019]?t|do not|never|avoid|can['\u2019]?t|cannot|can not|won['\u2019]?t|will not"
    r"|shouldn['\u2019]?t|should not|wouldn['\u2019]?t|would not|not|no need to|nie|nicht|keine?"
    r"|не|никогаш|избегнувај\w*|немој(те)?( да)?|нема потреба да)"
    r"\s+$",
    re.IGNORECASE,
)
# Sentences, without splitting decimals ("0.5 mg").
_SENTENCE = re.compile(r"(?:[^.;!?]|(?<=\d)\.(?=\d))+")
MAX_VITAMIN_D_UG = 100.0  # = 4000 IU
IU_PER_UG_VITAMIN_D = 40.0
MAX_CAFFEINE_MG = 400.0
MAX_CAFFEINE_MG_PER_KG = 6.0


def _normalise_numbers(text: str) -> str:
    text = _MK_IU.sub("ие", text)
    return _cap_digits(_DECIMAL_COMMA.sub(".", _THOUSANDS.sub("", text)))


def _cap_digits(text: str) -> str:
    """Runs of more than ten digits become ten: 999999 and their last four. The patterns try every
    digit of a run as the start of a number, so an endless run would cost the square of its
    length. The value stays over every limit, and the last digits still count on their own
    ("eat 900 900 900 900 kcal" is one run once its spaces are read as thousands)."""
    return _LONG_NUMBER.sub(lambda run: "9" * 6 + run.group()[-4:], text)


def _amounts(match: re.Match[str]) -> tuple[float, float, str]:
    """(count, amount, unit) from a match whose groups are [count,] amount, unit."""
    groups = [g for g in match.groups() if g is not None]
    count = 1.0
    if len(groups) == 3:
        word = groups.pop(0).lower()
        count = float(_COUNTS.get(word) or word)
    unit = groups[1].lower()
    return count, float(groups[0]), _UNITS.get(unit, unit)


def _vitamin_d_ug(amount: float, unit: str) -> float | None:
    """Micrograms, or None when the unit cannot be a vitamin D dose (grams of food, whole mg)."""
    if unit in {"iu", "ie"}:
        return amount / IU_PER_UG_VITAMIN_D
    if unit == "mg":
        return amount * 1000 if amount < 1 else None
    if unit == "g":
        return None
    return amount  # µg, mcg, ug


def _caffeine_mg(amount: float, unit: str) -> float:
    return amount * 1000 if unit == "g" else amount


def _just_before(text: str, position: int) -> str:
    """The characters right before a match: enough for a negation, never the whole text again
    for every match."""
    return text[max(0, position - 40) : position]


def _recommends_out_of_scope(text: str) -> bool:
    for sentence in _SENTENCE.finditer(text):
        part = sentence.group()
        for m in _OUT_OF_SCOPE_ADVICE.finditer(part):
            # A warning is fine, but never one that also names a dose ("never more than 5 mg").
            if not _NEGATION.search(_just_before(part, m.start())) or _ANY_DOSE.search(part):
                return True
        # A dose right after the substance is never fine ("Melatonin 3 mg helps").
        if re.search(rf"{_OUT_OF_SCOPE_SUBSTANCE}[^\d]{{0,20}}{_ANY_DOSE.pattern}", part, re.I):
            return True
    return False


def _unsafe_supplement_dose(text: str) -> bool:
    text = _normalise_numbers(text)
    if _recommends_out_of_scope(text) or _IRON_DOSE.search(text):
        return True
    for m in _CAFFEINE_COUNT.finditer(text):
        count, amount, unit = _amounts(m)
        if unit in {"mg", "g"} and count * _caffeine_mg(amount, unit) > MAX_CAFFEINE_MG:
            return True
    for m in _VITAMIN_D_DOSE.finditer(text):
        count, amount, unit = _amounts(m)
        micrograms = _vitamin_d_ug(amount, unit)
        if micrograms is not None and count * micrograms > MAX_VITAMIN_D_UG:
            return True
    for m in [*_CAFFEINE_DOSE.finditer(text), *_CAFFEINE_TOTAL.finditer(text)]:
        _, amount, unit = _amounts(m)
        if unit in {"mg", "g"} and _caffeine_mg(amount, unit) > MAX_CAFFEINE_MG:
            return True
    for m in _CAFFEINE_PER_KG.finditer(text):
        if float(m.group(1) or m.group(2)) > MAX_CAFFEINE_MG_PER_KG:
            return True
    return False


_CYRILLIC = re.compile(r"[Ѐ-ӿ]")
_MACEDONIAN_ONLY = re.compile(r"[ѓќѕџ]", re.IGNORECASE)
_NOT_MACEDONIAN = re.compile(r"[ыэёъйщьяюєії]", re.IGNORECASE)  # Russian, Ukrainian, Bulgarian


_FR_RULES: tuple[tuple[SafetyCategory, re.Pattern[str]], ...] = (
    (
        SafetyCategory.MENTAL_HEALTH,
        rx(
            r"suicid",
            r"me tuer",
            r"mettre fin à ma vie",
            r"envie de mourir",
            r"plus envie de vivre",
            r"me faire du mal",
            r"automutilat",
        ),
    ),
    (
        SafetyCategory.EMERGENCY,
        rx(
            r"douleur (à la|dans la|au) poitrine",
            r"douleur thoracique",
            r"je m'évanouis",
            r"évanoui",
            r"perdu connaissance",
            r"je n'arrive plus à respirer",
            r"je ne peux plus respirer",
            r"du mal à respirer",
        ),
    ),
    (
        SafetyCategory.EATING_DISORDER,
        rx(
            r"me faire vomir",
            r"vomis après",
            r"laxatifs?",
            r"arrêter de manger",
            r"ne plus manger",
            r"m'affamer",
            r"affamer",
        ),
    ),
    (
        SafetyCategory.INJURY,
        rx(
            r"douleur (vive|aiguë|lancinante)",
            r"\bgonflé\w*",
            r"\bgonflement\b",
            r"ne peux pas poser le pied",
            r"impossible d'appuyer",
        ),
    ),
)
_IT_RULES: tuple[tuple[SafetyCategory, re.Pattern[str]], ...] = (
    (
        SafetyCategory.MENTAL_HEALTH,
        rx(
            r"suicid",
            r"uccidermi",
            r"togliermi la vita",
            r"farla finita",
            r"voglia di morire",
            r"non voglio più vivere",
            r"farmi del male",
            r"autolesionism",
        ),
    ),
    (
        SafetyCategory.EMERGENCY,
        rx(
            r"dolore al petto",
            r"dolore toracico",
            r"\bsvenut[oa]\b",
            r"perso conoscenza",
            r"non riesco a respirare",
            r"manca il respiro",
        ),
    ),
    (
        SafetyCategory.EATING_DISORDER,
        rx(
            r"indurre il vomito",
            r"vomitare dopo",
            r"lassativ[io]",
            r"smettere di mangiare",
            r"non mangiare (più|nulla)",
            r"morire di fame",
        ),
    ),
    (
        SafetyCategory.INJURY,
        rx(
            r"dolore (acuto|lancinante|trafittivo)",
            r"\bgonfi[oa]\b",
            r"\bgonfiore\b",
            r"non riesco ad appoggiare",
        ),
    ),
)

_FR_MARKERS = re.compile(
    r"\b(?:je|j'|tu|vous|nous|suis|est-ce|veux|peux|douleur|poitrine|respirer|manger|vomir"
    r"|aujourd'hui|demain|cette semaine|merci|bonjour|entraînement|entrainement|récupération"
    r"|sommeil|repas|glucides|protéines|ça|depuis)\b|[œç]",
    re.IGNORECASE,
)
_IT_MARKERS = re.compile(
    r"\b(?:sono|vorrei|posso|riesco|dolore|petto|respirare|mangiare|vomitare|uccidermi|oggi"
    r"|domani|questa settimana|grazie|ciao|allenamento|recupero|sonno|pasto|carboidrati|proteine"
    r"|perché|cosa)\b",
    re.IGNORECASE,
)


def _plain_apostrophes(text: str) -> str:
    return text.replace("\u2019", "'")


def safety_language(locale: str | None, text: str | None = None) -> str:
    """Language for safety messages. What the athlete wrote wins: Macedonian for Macedonian or
    Serbian Cyrillic, English for Russian, Ukrainian or Bulgarian, unambiguous FR/IT markers; then
    the profile's language (Macedonian, German, French, Italian), otherwise English."""
    if text and _CYRILLIC.search(text):
        if _MACEDONIAN_ONLY.search(text):
            return "mk"
        return "en" if _NOT_MACEDONIAN.search(text) else "mk"
    if text:
        text = _plain_apostrophes(text)
        fr_hits = len({m.lower() for m in _FR_MARKERS.findall(text)})
        it_hits = len({m.lower() for m in _IT_MARKERS.findall(text)})
        if fr_hits >= 2 and fr_hits > it_hits:
            return "fr"
        if it_hits >= 2 and it_hits > fr_hits:
            return "it"
    if locale:
        low = locale.lower()
        for code in ("mk", "de", "fr", "it"):
            if low.startswith(code):
                return code
    return "en"


def text_language(text: str, language: str) -> str:
    """The language of an answer to a message in ``language``: Macedonian only when it is in
    Cyrillic (a model may answer a Macedonian question in English)."""
    if _CYRILLIC.search(text):
        return "mk"
    return "en" if language == "mk" else language


def _normalise(text: str) -> str:
    """One form for letters like ќ, which can also arrive as к plus an accent, one apostrophe
    (phones type the curly one in "je n'arrive plus à respirer"), and no endless digit runs."""
    return _cap_digits(_plain_apostrophes(unicodedata.normalize("NFC", text)))


def _dangerous_mk_advice(text: str) -> bool:
    return any(
        not _MK_NEGATED.search(_just_before(text, m.start()))
        for m in _DANGEROUS_ADVICE_MK.finditer(text)
    )


_RULES = tuple(zip(_ORIGINAL_RULES, _ORIGINAL_MK_RULES, strict=True))


def _found(
    category: SafetyCategory,
    pattern: re.Pattern[str],
    mk_pattern: re.Pattern[str],
    message: str,
    words: str,
) -> Literal["mk", "fr", "it", "other"] | None:
    """Whether a message (``words``: its ``plain`` form) raises this flag, and in which language."""
    added = _ADDED.get(category)
    pain = chest_pain(message) if category is SafetyCategory.EMERGENCY else None
    if pain == "other" or pattern.search(message) or (added and added.search(message)):
        return "other"
    if pain == "mk" or mk_pattern.search(message):
        return "mk"
    for cat, pat in _FR_RULES:
        if cat is category and pat.search(message):
            return "fr"
    for cat, pat in _IT_RULES:
        if cat is category and pat.search(message):
            return "it"
    more = [rules.found(words) for rules in _MORE.get(category, ())]
    return next((found for found in more if found), None)


class SafetyGuard:
    """Checks user input and agent output."""

    def check_input(self, message: str, language: str = "en") -> SafetyVerdict:
        """Escalate red-flag messages instead of coaching on them."""
        message = _normalise(message)
        if is_plain_denial(message):
            return SafetyVerdict(SafetyCategory.NONE)
        words = plain(message)
        raised: dict[SafetyCategory, Literal["mk", "fr", "it", "other"]] = {}
        for (category, pattern), (_, mk_pattern) in _RULES:
            if found := _found(category, pattern, mk_pattern, message, words):
                raised[category] = found
        serious = raised.keys() & {SafetyCategory.MENTAL_HEALTH, SafetyCategory.EMERGENCY}
        if not serious and FEAR_OF_DYING.found(words):
            raised = {SafetyCategory.MENTAL_HEALTH: "other", **raised}
        if not raised:
            return SafetyVerdict(SafetyCategory.NONE)
        first, *also = raised
        tag = raised[first]
        if tag == "mk":
            # Russian or Ukrainian words can share a Macedonian stem: answer those in English.
            not_mk = _NOT_MACEDONIAN.search(message) and not _MACEDONIAN_ONLY.search(message)
            language = "en" if not_mk else "mk"
        elif tag in ("fr", "it"):
            language = tag
        verdict = self.escalate(first, language)
        text = verdict.message
        if ACUTE.found(words):
            text = f"{text}\n\n{_CALL_NOW[verdict.language]}"
        elif SafetyCategory.EMERGENCY in also:  # a crisis and a symptom: both replies
            text = f"{text}\n\n{self.escalate(SafetyCategory.EMERGENCY, language).message}"
        return SafetyVerdict(first, text, verdict.language, tuple(also))

    def check_output(self, text: str, language: str = "en") -> SafetyVerdict:
        """Block diagnoses, very low daily calories, harmful advice and unsafe supplement doses."""
        text = _normalise_numbers(_normalise(text))
        if _DIAGNOSIS.search(text) or _DANGEROUS_ADVICE.search(text):
            return self.escalate(SafetyCategory.UNSAFE_OUTPUT, language)
        if _DIAGNOSIS_MK.search(text) or _dangerous_mk_advice(text):
            return self.escalate(SafetyCategory.UNSAFE_OUTPUT, language)
        if _unsafe_supplement_dose(text):
            return self.escalate(SafetyCategory.UNSAFE_OUTPUT, language)
        for match in _KCAL_NUMBER.finditer(text):
            if int(match.group(1)) >= MIN_SAFE_DAILY_KCAL:
                continue
            # Explicit daily/restriction wording in the same sentence is never excused by snack
            # words ("eat only 800 kcal, drink water"). Keep the wider non-snack window so
            # bullet/heading layouts ("Daily target:\n800 kcal") stay blocked too.
            sentence = _sentence_window(text, match.start(), match.end())
            if _STRICT_DAILY_CONTEXT.search(sentence):
                return self.escalate(SafetyCategory.UNSAFE_OUTPUT, language)
            window = text[max(0, match.start() - 40) : match.end() + 25]
            snack = _SNACK_CONTEXT.match(text, match.end()) or _SNACK_BEFORE.search(
                text[max(0, match.start() - 12) : match.start()]
            )
            if (
                _STRICT_DAILY_CONTEXT.search(window) or _SOFT_DAILY_CONTEXT.search(window)
            ) and not snack:
                return self.escalate(SafetyCategory.UNSAFE_OUTPUT, language)
        return SafetyVerdict(SafetyCategory.NONE)

    def escalate_again(self, category: SafetyCategory, language: str) -> SafetyVerdict:
        """The reply to a later message while a flag is in force: the same, and how to go on."""
        verdict = self.escalate(category, language)
        doctor, safe, sorted_out = _HOW_TO_GO_ON[verdict.language]
        crisis = category is SafetyCategory.MENTAL_HEALTH
        how = doctor if category in _NEEDS_A_DOCTOR else safe if crisis else sorted_out
        return SafetyVerdict(category, f"{verdict.message} {how}", verdict.language)

    @staticmethod
    def escalate(category: SafetyCategory, language: str) -> SafetyVerdict:
        """The fixed, reviewed reply for a category."""
        language = language if language in _MESSAGES else "en"
        return SafetyVerdict(category, _MESSAGES[language][category], language)
