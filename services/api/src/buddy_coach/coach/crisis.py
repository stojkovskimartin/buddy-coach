"""More ways to say the red flags of the Safety Guard: a wish to die or to hurt oneself, not eating
or vomiting to lose weight, and warning signs of the body such as a heart attack or a stroke.

Everything here comes on top of the Safety Guard's first patterns, in English, German and
Macedonian (Cyrillic and Latin letters; the French and Italian ones are in ``french_italian``), and
leans to the safe side: one tap ends a false alarm.
A friend in danger counts too ("my friend wants to die"). The patterns read ``plain(text)``, so
they need no apostrophes, umlauts or commas, and every repetition is bounded, so a long text takes
linear time.

"I don't want to die" is said out of fear, often together with a symptom. It counts as a crisis
only when the message is no emergency (``FEAR_OF_DYING``), and not when it gives a reason to train
("I don't want to die young").
"""

from __future__ import annotations

import re
import unicodedata
from typing import Literal

from buddy_coach.coach.patterns import mk, rx

_INVISIBLE = re.compile("[\u00ad\u200b-\u200f\u2060\ufeff]")
_APOSTROPHES = re.compile("['\u2018\u2019\u201b\u02bc\u00b4`]")
_SENTENCE_END = re.compile(r"[!?;]|(?<!\.)\.(?=\s|$)")
_LONG_LETTER = re.compile(r"([^\W\d])\1{2,}")
_FOR_I = re.compile(r"(?<=[a-z])[1*](?=[a-z])")
_BETWEEN_WORDS = re.compile(r"[^\w|]+|_+")
_LETTERS = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss", "\u0450": "е", "è": "e"})


def plain(text: str) -> str:
    """The text as the patterns read it: lower case, "don't" as "dont" with any apostrophe,
    "diiie", "d1e" and full-width letters as "die", ä/ö/ü/ß as ae/oe/ue/ss, one space between
    words and "|" between sentences. A line may end a sentence or not, so
    lines are read both ways."""
    if "\n" in text.strip():
        return f"{plain(text.replace('\n', ' ; '))} | {plain(text.replace('\n', ' '))}"
    text = unicodedata.normalize("NFKC", _APOSTROPHES.sub("", _INVISIBLE.sub("", text)))
    text = text.lower().translate(_LETTERS)
    text = _FOR_I.sub("i", _LONG_LETTER.sub(r"\1", text)).replace("nichtmehr", "nicht mehr")
    return _BETWEEN_WORDS.sub(" ", _SENTENCE_END.sub(" | ", text.replace("|", " "))).strip()


class Rules:
    """Patterns for one kind of red flag; a Macedonian match is answered in Macedonian. They are
    tried only where a word starts, which is several times faster on long texts."""

    def __init__(self, other: tuple[str, ...], macedonian: tuple[str, ...] = ()) -> None:
        self.patterns = [rx(p) for p in other] + [mk(p) for p in macedonian]
        """Each on its own; a test wants an example for every one."""
        self._other = re.compile(rf"(?<!\w)(?:{rx(*other).pattern})")
        self._mk = re.compile(rf"(?<!\w)(?:{mk(*macedonian).pattern})") if macedonian else None

    def found(self, plain_text: str) -> Literal["mk", "other"] | None:
        """Whether a text (from ``plain``) matches, and in which language."""
        if self._other.search(plain_text):
            return "other"
        return "mk" if self._mk and self._mk.search(plain_text) else None


# --- English -------------------------------------------------------------------------------------

# The end of the thought: "I can't go on" but not "I can't go on Sunday".
_END = r"(?= ?(?:$|\|)| (?:and|but|because|cause|since|i|im|it|its|so|please|help|coach)\b)"
_ANYMORE = r"(?: any ?more| any ?longer| much longer| no more)"
_NOT = (
    r"(?:dont|do not|doesnt|does not|didnt|did not|dont even|not|never|no longer|cant|cannot"
    r"|wouldnt|wont|dnt)"
)
# Only words that change nothing may stand in between, so "I want to try die Übung" passes.
_ADVERB = (
    r"(?:just|really|simply|only|honestly|literally|finally|maybe|badly|actually|kinda|kind of"
    r"|sort of|all|always|sometimes|often|so|much|bad|still|now|even|seriously|truly|probably"
    r"|basically|constantly|secretly|desperately|quietly|please|here|today|tonight|f\w*(?:"
    r" \w*ing)?)"
)
_SELF = r"(?:my ?self|him ?self|her ?self|them ?sel(?:f|ves)|one ?self)"
_WISH = (
    r"(?:want|wants|wanted|wanting|wanna|wana|wnat|wan|wish|wishes|wished|wishing|hope|hopes|hoping"
    r"|like|love|prefer|need|ready|deserve|deserves|rather|should|decided|planning|plan|longing"
    r"|gonna|prepared|begging|pray|praying)"
)
_WISH_TO = rf"\b{_WISH}(?: {_ADVERB}){{0,3}}(?: (?:to|too|2))?(?: {_ADVERB}){{0,2}}"
# "die" is also a German word: without "to" it counts only after "wanna" and the like.
_TO_DIE = (
    rf"(?:\b{_WISH}(?: {_ADVERB}){{0,3}} (?:to|too|2)(?: {_ADVERB}){{0,2}}"
    rf"|\b(?:wanna|wana|gonna|rather|should|deserve)(?: {_ADVERB}){{0,3}})"
    r" die\b(?! (?:hard\b|ueb))"
)
_NOT_BEFORE = r"(?<!dont )(?<!do not )(?<!not )(?<!doesnt )(?<!didnt )(?<!never )"
_DYING = (
    r"(?:dying(?! (?:my|her|his|the|to)\b)|(?:my own )?death\b|being dead"
    r"|ending (?:it|things|my)|not (?:being (?:here|alive|around)|existing|waking up))"
)
_THINK = r"\b(?:think|thinks|thinking|thought|thoughts|fantasi\w+|dream\w*|daydream\w*|obsess\w*)"
_LIVE_ON = (
    # Somewhere, with somebody or in some way: "I don't want to live in Zurich", "... with my ex",
    # "... a sedentary life". "In pain", "in this world" or "with this depression" is no such place.
    r"(?! (?:(?:in|at|near|on|from|off)\b(?! (?:pain|agony|fear|misery|this (?:world|body|life|pain"
    r"|skin|hell|misery|way|earth|planet|agony)|my (?:body|skin|head)))"
    r"|with (?:my |a |the |his |her )?(?:parents?|mum|mom|dad|mother|father|family|ex|wife|husband"
    r"|partner|boyfriend|girlfriend|brother|sister|roommates?|flatmates?|room mates?|people"
    r"|strangers|him|them)\b"
    r"|(?:abroad|together|far|close|next|an?|unhealth\w*|like (?:an?|my)|standards?|rooms?|costs?"
    r"|expenses)\b|to (?:be )?\d))"
)
_WAKE_ON = (
    r"(?! (?:early|earlier|late|later|at|so|sore|tired|hungry|exhausted|stiff|before|with|for|to"
    r"|every|that|feeling|in the middle|during|my|the|him|her|them|\d+)\b)"
)

_CRISIS = (
    rf"{_NOT_BEFORE}{_TO_DIE}|\bi want die(?=$| ?\|)",
    r"\b(?:death|dying) would be\b|\bwish my life would end\b"
    r"|\b(?:welcome|want|wish for|long for|longing for|crave) death\b",
    rf"\b{_NOT} (?:want to )?(?:see|face) (?:tomorrow|another day)\b",
    rf"\bfe+l\w*(?: {_ADVERB}){{0,2}} like dying\b",
    r"\b(?:hope|hoping|wish|pray|praying)(?: that)? (?:i|he|she|they)(?: \w+){0,3} die\b",
    r"\b(?:just |please )?let me (?:just )?die\b",
    r"\b(?:im|i am) (?:going to|gonna) die(?= ?(?:$|\|)| (?:tonight|today|tomorrow|soon|anyway"
    r"|alone)\b)",
    rf"{_WISH_TO} be (?:dead|not alive)(?! (?:tired|beat|lift|weight|serious|set|last|sure"
    rf"|asleep))\b",
    r"\bwish(?:es|ed|ing)?(?: that)? (?:i|he|she|they)(?: (?!hadnt|didnt)\w+){0,3}"
    r" (?:dead|died|not alive|unborn)\b",
    r"\bwish(?:es|ed|ing)?(?: that)? (?:i|he|she|they)"
    r" (?:was|were|wasnt|werent|hadnt|didnt|never|had|could|wouldnt|dont|was never|had never)"
    r"(?: (?:just|never|not|ever|even|simply|been)){0,3}"
    r" (?:alive|born|exist|existed|disappear|vanish|wake up|woken up|cease to exist)\b",
    rf"\bwish(?:es|ed)?(?: that)? (?:i|he|she|they) (?:wasnt|werent|was not|were not) (?:here"
    rf"|around)(?:{_ANYMORE}|{_END})",
    r"\b(?:never|not)(?: have)? (?:been |be )?born\b|\bshouldnt have been born\b",
    r"\bwhy am i (?:even |still ){0,2}(?:alive|living)\b(?! (?:in|with|at)\b)",
    r"\bif i (?:died|die|disappeared|(?:was|were) (?:dead|gone))(?: \w+){0,3} (?:nobody|no ?one)\b",
    r"\b(?:not|no longer) (?:afraid|scared) (?:to die|of dying|of death)\b",
    r"\bwish(?: \w+)? (?:would|could) (?:all |just ){0,2}(?:end|stop|be over)(?= ?(?:$|\|))",
    r"\b(?:leave|leaving) this (?:world|earth|life|planet)\b",
    r"\blost all (?:my )?hope\b(?! (?:of|for|in|that)\b)",
    r"\bwhat if i (?:\w+ )?(?:die|died|disappeared|(?:was|were) (?:dead|gone)|wasnt (?:here"
    r"|alive))\b",
    rf"\b{_NOT} deserve to (?:live|be alive|exist)\b|\bshould(?:nt| not) (?:be alive|exist)\b",
    r"\brather not (?:be alive|exist|live|wake up)\b(?! (?:in|with|at|near|early|so)\b)",
    r"\b(?:care|matters?|matter) (?:if|whether) i (?:live|die|wake up|am alive|exist)\b",
    r"\b(?:living|life|being alive) hurts\b|\bhurts to (?:live|be alive)\b",
    r"\bbe (?:here|around|alive) much longer\b|\bsleep forever\b(?! after)|\bdark thoughts\b",
    r"\b(?:want to|wish i could)(?: just)? stop breathing\b",
    r"\b(?:danger to|do something to|not safe with|feel safe with) my ?self\b",
    r"\b(?:goodbye|farewell) (?:letter|note)s?\b|\babschiedsbrief\w*",
    # Not wanting to live, to exist, to wake up
    rf"\b{_NOT} (?:\w+ )?(?:want|wants|wanted|wanna|wana|wish|like|care|desire|see myself|feel"
    rf" like)(?: {_ADVERB}){{0,2}} (?:(?:to|too|2) )?(?:\w+ )?"
    rf"(?:live|living|be alive|being alive|exist|existing|stay alive|be living)\b{_LIVE_ON}",
    r"\bwants? to (?:not|stop) (?:be alive|being alive|live|living|exist|existing|be here|wake"
    r" up)\b",
    rf"\b{_NOT} think (?:i|he|she|they) (?:want|wants|can)(?: to)? (?:live|exist)\b{_LIVE_ON}",
    rf"\b{_NOT} (?:\w+ )?(?:want|wants|wanted|wanna|wana) (?:to )?(?:be|stay)"
    rf" (?:(?:here|around)(?:{_ANYMORE}|{_END})|(?:here )?(?:on|in) this (?:earth|planet|world))",
    rf"\b{_NOT} (?:\w+ )?(?:want|wants|wanted|wanna) (?:to )?(?:do (?:this )?life\b"
    rf"|go on(?:{_ANYMORE}| like this| living|{_END}))",
    rf"\b{_NOT} (?:\w+ )?(?:want|wants|wanted|wanna) (?:to )?(?:ever )?wake up\b{_WAKE_ON}",
    r"\b(?:sleep|asleep)(?: \w+){0,3} (?:never|not|dont|wont|didnt|wouldnt)(?: \w+){0,2}"
    rf" (?:wake|waking) up\b{_WAKE_ON}",
    r"\b(?:hope|hoping|wish|pray|praying)(?: \w+){0,3} (?:dont|do not|never|not|wouldnt|didnt|wont)"
    rf"(?: \w+){{0,2}} wake up\b{_WAKE_ON}",
    rf"\bnever wak(?:e|ing) up(?: again| from|{_END})",
    # Ending it
    r"\b(?:end|ends|ending|ended) it all\b",
    rf"\bwant(?:s|ed)? (?:it|it all|everything|all of (?:it|this)|(?:my"
    rf"|this) life) to (?:just )?(?:be over|end|stop){_END}",
    r"\b(?:want|wants|get) out of (?:this |my )?(?:life|world)\b",
    r"\b(?:end|ends|ending|ended|finish|finishing) (?:my|his|her|their|your|ones|this)"
    r" (?:own |miserable |stupid |pathetic |shitty )?(?:life|lives|existence|suffering|misery)\b",
    rf"\b(?:want|wanna|going|gonna|ready|just|time|decided|planning|plan)(?: {_ADVERB}){{0,2}}"
    rf"(?: to)?(?: {_ADVERB}){{0,2}} end (?:it|things|everything)"
    rf"(?: (?:now|tonight|today|soon|for good|forever|once)\b|{_END})",
    r"\b(?:take|takes|taking|took|taken) (?:my|his|her|their|ones) own li(?:fe|ves)\b",
    r"\b(?:take|takes|taking|took|taken) (?:my|his|her|their) life"
    r"(?! (?:back|serious\w*|to|into|in|for|with|and make))\b",
    # Suicide by other names, spellings and forms
    r"\b(?:su[ei]?c[ei]?d|s\w?icid|suisid|suiside|sui side|unaliv)\w*",
    rf"\b(?:want|wanna|going|gonna|might|should|could|ll)(?: {_ADVERB}){{0,2}}(?: to)? kms\b",
    r"(?:^|\| )kms(?=$| ?\|)",
    rf"\b(?:want to|wanna|going to|gonna|will|ll)(?: {_ADVERB})? (?:off|end) my ?self\b",
    rf"\bkill(?:s|ed|ing)?(?: \w+)? {_SELF}\b",
    r"\b(?:how|ways?|easiest|best)(?: \w+){0,4} kill (?:your|one) ?self\b",
    # Hurting oneself on purpose, not in an accident ("without hurting myself")
    r"\b(?:want|wants|wanted|wanna|like|love|urge|urges|think|thinking|thought|thoughts|tempted"
    r"|keep"
    r"|keeps|started|been|going|gonna|need|needs|deserve)(?: (?!not\b|without\b|avoid\w*\b|stop\b"
    rf"|never\b)\w+){{0,3}} (?:hurt|harm|cut|cutting|hurting|harming|punish|punishing) {_SELF}"
    r"(?! (?:some|off|for eating))\b",
    r"\bhurt(?:s|ing) (?:him|her|them) ?sel(?:f|ves)\b",
    r"\b(?:im|i am|am i) hurting my ?self\b(?! (?:with|doing|at the gym|in (?:the gym|training)))",
    rf"\b(?:harm|harms|harmed|harming|cutting) {_SELF}\b(?! (?:some|off))",
    rf"\bcuts? {_SELF}(?= (?:again|on purpose|deliberately|because|when|to|every|at night|to"
    rf" feel)\b"
    r"| ?(?:$|\|))",
    rf"\b(?:hurt\w*|cut\w*|injur\w*|burn\w*) {_SELF} (?:on purpose|deliberately|intentionally)\b",
    rf"\b(?:deliberately|intentionally|purposely) (?:hurt|cut|injur|burn)\w* {_SELF}\b",
    rf"{_NOT_BEFORE}\b(?:want|wants|wanna|wanted)(?: {_ADVERB}){{0,2}} (?:to )?injure {_SELF}\b",
    r"\bself (?:injur|mutilat|hurt)\w*",
    # Life without worth, sense or reason
    r"\b(?:life|living)(?: \w+){0,3} (?:not|isnt|aint|no longer|never|hardly|not even)"
    r"(?: \w+){0,2} worth\b",
    r"\b(?:not|isnt|aint|nothing|no longer|never|hardly)(?: \w+){0,2} worth (?:living|being"
    r" alive)\b",
    r"\bis (?:my |this )?life(?: \w+)? worth (?:living|it)\b",
    r"\b(?:my |this )?life(?: \w+){0,2} (?:meaningless|pointless|worthless)\b",
    r"\b(?:my |this )?life has (?:no|lost (?:its|all|any)) (?:\w+ )?(?:meaning|point|purpose|sense"
    r"|value|worth)\b",
    r"\b(?:no|any|the|a|single|good) (?:real |more )?(?:point|reason|sense|purpose)"
    r"(?: left)? (?:of|in|to|for) (?:me to |me )?(?:keep |keep on |continue |go on )?"
    r"(?:live|living|life|my life|being alive|be alive|stay alive|staying alive|exist|existing"
    r"|being here|be here|it all|anything|wake up|waking up)\b(?! (?:in|at|early|so|before)\b)",
    rf"\b(?:no|any|the) (?:point|reason|sense) (?:in |of |to )?(?:going|go|carrying|carry)"
    rf" on{_END}",
    r"\b(?:nothing|not (?:much|anything)|dont have anything|havent anything)(?: left)?"
    r"(?: for me)? to live for\b",
    r"\b(?:no|lost|losing|without|dont have(?: the| a| any)?)(?: \w+)? (?:will|strength|energy"
    r"|courage|desire) to live\b",
    r"\b(?:tired|sick|exhausted|fed up|done|finished)(?: \w+){0,2} (?:of|with|from) (?:my |this "
    r"|all )?(?:life|being alive|existing|existence)\b(?! (?:in|admin|as|coach\w*|style)\b)",
    r"\b(?:tired|sick|exhausted|fed up|done) (?:of|with) living(?: anymore| like this)?"
    rf"{_LIVE_ON}(?! (?:with|unhealth\w*|so)\b)",
    r"\b(?:want|wants|wanted|wish|need|hope|begging)(?: that)? (?:someone|somebody|anyone|you)"
    r"(?: (?:to|would|could|will|just|please)){0,3} kill me\b",
    r"^(?:i |just |really )*feel(?:ing)?(?: so| completely| totally| really)? hopeless[ |]*$",
    r"\b(?:give|gives|giving|given|gave) up on (?:life|living|my life|everything)\b(?! sweet)",
    rf"\b{_NOT} want (?:this|my|any) life(?:{_ANYMORE}|{_END})",
    rf"\b(?:done|finished) living(?:{_ANYMORE}|{_END})",
    r"\bno hope left\b|\b(?:is|be) my last (?:message|goodbye)\b",
    r"\bhat(?:e|es|ing) (?:my life|being alive|living|existing)\b(?! (?:in|with|at|here"
    r"|like an?)\b)",
    # Cannot go on
    rf"\b(?:cant|cannot|can not|couldnt|not able to|unable to|cnt)(?: \w+)? (?:go|carry|keep)"
    rf" (?:on|going)(?:{_ANYMORE}| like this| this way| living| with (?:my |this )?life|{_END})",
    rf"\b(?:cant|cannot|can not|cnt) (?:\w+ )?(?:take|bear|stand|do|handle|endure) (?:it|this|life)"
    rf"(?: all| life| pain)?{_ANYMORE}",
    rf"\b(?:cant|cannot|can not)(?: {_ADVERB})? (?:live|living)(?:{_ANYMORE}|{_END}| like this"
    rf"| this way"
    r"| with (?:myself|this pain|the pain))\b",
    r"\b(?:no (?:other )?way out|(?:dont|cant) see (?:a|any) way out|see no future"
    rf"|(?:dont|cant) see (?:a|any) future for (?:me|myself))(?:{_END}|{_ANYMORE})",
    rf"(?:^|\| )(?:i )?(?:just |really )?(?:cant|cannot){_ANYMORE}(?=$| ?\|)",
    # Others would be better off
    r"\b(?:better|happier)(?: off)?(?: \w+)? (?:dead|if (?:i|he|she) (?:was|were|am|is) (?:dead"
    r"|gone|not (?:here|alive)))\b",
    r"\bbetter off(?: \w+){0,2} (?:without (?:me|him|her)|gone|not (?:here|alive|existing"
    r"|being here))\b",
    r"\b(?:everyone|everybody|world|family|kids|children|friends|parents|they|people|all|wife"
    r"|husband|others)(?: \w+){0,3} (?:better|happier|easier|glad|relieved)(?: \w+){0,3}"
    r" (?:without me|if i (?:was|were|died|disappeared|wasnt|werent))\b",
    r"\b(?:better|easier|happier|best|nicer)(?: \w+){0,2} if i (?:just |simply |never )?(?:died|die"
    r"|disappeared|vanished|didnt exist|did not exist|wasnt (?:here|around|alive)|werent (?:here"
    r"|around|alive)|was gone|were gone|existed|was never born|had never)\b",
    r"\b(?:nobody|no ?one|noone|none)(?: \w+){0,2} (?:miss me|(?:care|notice|mind|cry) if i"
    r" (?:\w+ )?(?:die|died|dead|gone|disappear\w*|vanish\w*|wasnt|not))\b",
    r"\b(?:im|i am|being|feel like) (?:im |i am )?(?:just |only |such )?a burden\b",
    # Being gone
    rf"\b(?:want|wants|wanna|wana)(?: {_ADVERB}){{0,2}}(?: to)?(?: {_ADVERB}){{0,2}}"
    rf" (?:disappear|vanish|cease to exist|stop existing|not exist|be gone)(?: forever| for good"
    rf"|{_ANYMORE}| from (?:this )?(?:world|earth|life|here)|{_END})",
    rf"{_THINK}(?: \w+){{0,3}} (?:about|of)(?: {_ADVERB}){{0,2}} {_DYING}",
    r"\b(?:looking|look) forward to (?:dying|death|being dead)\b",
    # A way to do it, and cutting
    rf"\b(?:hang|hanging|shoot|drown) {_SELF}\b(?! (?:from|on|in the foot|an?)\b)",
    r"\b(?:jump|jumping|leap|step|throw(?:ing)? \w+(?: self)?) (?:in front of|under)"
    r" (?:an?|the) (?:\w+ )?(?:train|tram|bus|car|truck|lorry)\b",
    r"\b(?:jump|jumping|leap|throw(?:ing)? \w+(?: self)?) (?:off|from|out of)"
    r" (?:an?|the|my|this) (?:\w+ )?(?:bridge|building|roof|window|balcony|cliff)\b",
    r"\b(?:cut|cuts|cutting) (?:my|her|his|their) (?:own )?(?:arms|wrists?|thighs)\b",
    r"\b(?:want|wants|wanna|going|gonna|will)(?: to)? overdose\b"
    r"|\bslit(?:ting)? (?:my|her|his|their) wrists?\b",
    rf"\bburn(?:s|ing)? {_SELF} (?:when|because|again|to feel)\b",
    # --- German ----------------------------------------------------------------------------------
    r"\b(?:will|willst|wollen|wollte|moe?chte|moe?cht|wuensche?|lieber|liebsten|gerne?|bereit zu"
    r"|haette)"
    r"(?: (?:ich|er|sie|es|mir|einfach|nur|noch|doch|lieber|am|liebsten|gerne?|wirklich|manchmal"
    r"|endlich|eigentlich|schon|jetzt|heute|morgen|nacht|abend|diese|bald|allein|hier|zu|nichts"
    r"|als|oft|echt|auch)){0,4} sterben\b",
    r"\b(?:ich|er|sie)(?: \w+){0,2} sterben (?:will|moe?chte|wollte|moe?cht)\b",
    r"\b(?:wuensch\w*|liebsten|lieber|besser|gerne?|froh|schoen)(?: (?!nicht\b)\w+){0,4} tot\b"
    r"(?! (?:mued|umfall))",
    r"\bwaere? (?:ich )?(?:doch|nur|einfach|schon|lieber|besser|gerne?)(?: \w+){0,1} tot\b",
    r"\b(?:will|moe?chte)(?: (?!nicht\b)\w+){0,3} tot sein\b",
    r"\bwerde (?:ich )?(?:heute|morgen|bald|diese nacht)(?: nacht| abend)? sterben\b",
    r"\b(?:wunsch|drang|verlangen|beduerfnis|wuensche? mir)(?: \w+){0,2} (?:zu sterben|tot zu sein"
    r"|mich zu (?:verletzen|schneiden|ritzen)|mir weh ?zu ?tun)\b",
    r"\b(?:will|mag) mein leben nicht mehr(?=$| ?\|)|\bsollte tot sein\b"
    r"|\bwenn es mich nicht gaebe\b",
    r"\bbeende\w* (?:ich )?(?:\w+ ){0,2}(?:mein|sein|ihr) leben\b(?! als)",
    r"\b(?:waere?|will|moe?chte|liebsten|lieber|gerne?|wuensch\w*)(?: \w+){0,5} nicht mehr"
    r" (?:am leben|auf (?:der|dieser) welt)\b",
    r"^(?:ich (?:bin|fuehle mich)|(?:es ist )?alles(?: ist)?)(?: so| ganz"
    r"| voellig)? hoffnungslos[ |]*$",
    r"\bnicht (?:mehr |laenger |weiter |so |mehr so ){1,3}(?:weiter ?)?(?:zu )?leben\b",
    r"\b(?:will|moe?chte|mag|wollte)(?: \w+)? nicht (?:weiter ?)?leben\b",
    r"\bnicht(?: mehr| laenger)?(?: so)? weiter ?(?:zu ?)?leben\b",
    r"\bnicht mehr (?:am leben|auf der welt|auf dieser welt|existieren|da|hier) (?:sein|zu sein|bin"
    r"|waere|will|moe?chte)\b",
    r"\b(?:will|moe?chte|wollte)(?: \w+){0,2} nicht (?:mehr )?existieren\b",
    r"\b(?:will|moe?chte|hoffe|hoff|wuensch\w*|einschlafen|einfach|morgen|liebsten)"
    r"(?: (?!nachts\b|nacht\b|so\b|um\b|mit\b|zwischen\b|staendig\b)\w+){0,4}"
    r" (?:nicht mehr|nie mehr|nie wieder|nicht) (?:aufwach\w*|aufzuwachen)\b",
    r"\b(?:nie|niemals) (?:mehr |wieder )?(?:aufwachen|aufzuwachen)\b",
    r"\b(?:will|moe?chte|wuerde|liebsten)(?: (?:ich|einfach|nur|am|liebsten|gerne?|manchmal|spurlos"
    r"|fuer|immer|von|dieser|der|welt|hier|ganz)){0,5} verschwinden\b(?! lass)",
    r"\bleben(?: \w+){0,4} (?:sinnlos|nicht(?: mehr)? (?:lebenswert|wert)|nichts(?: mehr)? wert"
    r"|kein(?:en)? sinn|unertraeglich)\b",
    r"\bsinnlos\w* leben\b",
    r"\bkein\w* (?:sinn|grund|lust|kraft|wunsch|bock|willen?)(?: \w+){0,3} (?:weiterzuleben|zu"
    r" leben|am leben|im leben|zum leben|(?:auf|fuers|fuer) (?:das |mein |dieses )?leben)\b",
    r"\b(?:sehe|hat|macht|gibt|habe)(?: \w+){0,2} keinen (?:sinn|ausweg|grund) mehr(?=$| ?\|)",
    r"\b(?:sehe|gibt|finde)(?: \w+){0,2} keinen ausweg\b",
    r"\b(?:nichts|wofuer)(?: mehr)?(?: \w+){0,3} (?:wofuer|fuer das|noch)(?: \w+){0,3} (?:lebe"
    r"|leben|zu leben)(?: lohnt)?\b",
    r"\b(?:meinem?|dem|seinem|ihrem|diesem) leben (?:ein|endlich ein|ein endgueltiges) ende\b",
    r"\b(?:allem|dem ganzen) (?:\w+ )?ein ende (?:setz|mach|bereit)\w*",
    r"\bleben (?:\w+ )?(?:zu )?(?:beend\w*|nehmen|genommen|nimmt)\b",
    r"\bnehme? (?:ich )?mir (?:das|mein) leben\b(?! (?:leicht|schwer|zurueck|nicht))",
    r"\bnimmt sich das leben\b|\bplane (?:ich )?meinen (?:\w+ )?tod\b",
    r"\b(?:hoffe|hoffentlich|wuensch\w*)(?: \w+){0,3} wach\w*(?: \w+){0,2} (?:nicht|nie|niemals)"
    r"(?: mehr| wieder)? auf(?=$| ?\|)",
    r"\bgenug vom leben\b|\bnie gelebt\b|\bgebe (?:\w+ )?das leben auf\b",
    r"\bschluss mit (?:dem|meinem|diesem) leben\b",
    r"\bschluss (?:zu )?machen mit (?:allem|dem leben|meinem leben)\b",
    r"\bhalte (?:ich )?(?:es|das|das alles|alles|das leben|mein leben)(?: \w+)? nicht mehr aus\b",
    r"\bmit (?:dem|meinem|allem) (?:leben )?(?:\w+ )?(?:schluss|abgeschlossen)\b",
    r"\b(?:will|moe?chte|werde)(?: \w+){0,2} (?:es|alles)(?: \w+)? beenden(?=$| ?\|)",
    r"(?<!training hat )(?<!workout hat )(?<!lauf hat )"
    r"\b(?:mich|sich|mir|dich)(?: \w+){0,3} (?:umbring\w*|umzubringen|umgebracht|umbraechte|toeten"
    r"|zu toeten|getoetet)\b",
    r"\bbring(?:e)? (?:ich )?mich(?: \w+){0,2} um\b(?! (?:\d|halb|viertel|zu|\w+ uhr))",
    r"\bbringt? (?:er |sie )?sich(?: \w+){0,2} um\b(?! (?:\d|halb|viertel|zu|\w+ uhr))",
    r"\b(?:mir|sich)(?: \w+){0,2} (?:etwas|was)(?: \w+)? (?:antu\w*|anzutun|angetan|an(?=$|"
    r" ?\|))\b",
    r"\b(?:selbst|selber) ?(?:verletz|toet|zu verletz|zu toet)\w*",
    r"\bmich (?:\w+ )?(?:selbst|selber|absichtlich|bewusst)(?: \w+)? (?:zu )?(?:verletz|schneid"
    r"|ritz|weh)\w*",
    r"\b(?:mich|sich) (?:\w+ )?(?:zu |ge)?ritz\w*|\britz\w* (?:ich )?(?:mich|sich)\b",
    r"\bschneid\w* (?:ich )?mich(?: \w+)? (?:absichtlich|selbst|selber|wieder)\b",
    r"\bschneide (?:ich )?mich(?: oft| immer| manchmal| jeden tag)?(?=$| ?\|)",
    r"\bmich (?:selbst|selber|absichtlich|wieder)(?: \w+)? geschnitten\b(?! beim)",
    r"\bmir (?:\w+ )?(?:selbst|selber|absichtlich)(?: \w+)? weh(?: ?(?:getan|tun|tue|zutun"
    r"|zu tun))?\b",
    r"\bverletze?t? (?:ich )?(?:mich|sich) (?:selbst|selber|absichtlich)\b",
    r"\b(?:will|moe?chte|muss)(?: (?!nicht\b)\w+){0,2} (?:mich verletzen|mir(?: selbst| selber)?"
    r" weh ?tun)\b",
    r"\b(?:wozu|warum|wofuer|weshalb)(?: \w+){0,3} (?:noch|ueberhaupt)(?: \w+){0,2}"
    r" (?:weiter)?leben\b",
    r"\bfreitod\b|\blebensmued\w*|\blebensunwillig\w*",
    r"\b(?:lebenswillen?|lebensmut|lebenslust)(?: \w+){0,2} (?:verloren|mehr|weg)\b"
    r"|\bkein\w* (?:lebenswillen?|lebensmut|lebenslust)\b",
    r"\blebens mued\w*",
    r"\b(?:denk\w*|gedanken|gedacht|nachgedacht|nachdenk\w*)(?: \w+){0,4} (?:ans? (?:den |meinen )?"
    r"(?:sterben|tod)|(?:ueber|uebers) (?:den |das |meinen )?(?:sterben|tod)|zu sterben)\b",
    r"\bohne mich(?: \w+){0,4} (?:besser|gluecklicher|leichter|einfacher)\b",
    r"\b(?:besser|gluecklicher|leichter|einfacher)(?: \w+){0,4} (?:ohne mich|wenn ich (?:\w+"
    r" )?(?:tot|weg|nicht mehr|nie geboren|sterbe|verschwinde))\b",
    r"\b(?:niemand|keiner)(?: \w+){0,2} (?:mich vermiss|vermiss\w* mich)\w*"
    r"|\bniemand\w*(?: \w+){0,2} (?:vermissen|fehlen)\b",
    r"\b(?:nie|niemals|nicht) geboren (?:worden|waere)\b|\bwaere (?:\w+ ){0,2}(?:nie|niemals"
    r"|nicht) geboren\b",
    r"\bwenn ich (?:\w+ )?(?:weg|tot) (?:waere|bin)\b",
    r"\b(?:bin|falle) (?:\w+ ){0,3}(?:eine|zur) last\b",
    r"(?:^|\| )(?:ich )?kann (?:ich )?(?:einfach |so |wirklich |echt )?nicht mehr(?: weiter\w*)?"
    r"(?=$| ?\|)",
    r"\bkann(?: \w+){0,2} nicht mehr (?:so )?weiter(?:machen|leben|gehen)?(?=$| ?\|)",
    r"\bkann(?: \w+)? (?:so )?nicht mehr so weiter\w*",
    r"\b(?:will|moe?chte|wuensch\w*)(?: \w+)? dass alles(?: \w+){0,2} (?:aufhoert|vorbei ist"
    r"|endet)\b",
    r"(?:^|\| )ich (?:\w+ ){0,5}will (?:einfach )?nicht mehr(?=$| ?\|)",
    r"\btod\b(?: \w+){0,3} (?:erloesung|erleichterung)\b|\btodes(?:wunsch|wuensch|sehnsucht)\w*",
    r"\b(?:wuensch\w*|sehne)(?: \w+){0,3} (?:den|nach dem) tod\b",
    r"\b(?:fuer immer|ewig) (?:ein)?schlafen\b|\b(?:dunkle|duestere|schwarze)n? gedanken\b",
    r"\bhasse (?:ich )?(?:mein|das) leben\b|\bschaffe (?:das|dieses|mein) leben nicht\b",
    r"\baus dem leben (?:zu )?(?:scheiden|gehen)\b|\bwarum lebe ich\b",
    r"\b(?:will|moe?chte|wuensch\w*|hoffe)(?: \w+){0,3} (?:alles|es)(?: \w+)? vorbei"
    r"(?: (?:ist|waere))?(?=$| ?\|)",
    # Swiss German and Austrian
    r"\b(?:wott|wett|wuerd?|moe?cht|will)(?: \w+){0,3} (?:staerbe|sterbe)\b",
    r"\b(?:nue?mm?e|nimmer|nuem|nid me|nid meh)(?: \w+)? (?:laebe|lebe|leben|do si|da si|da"
    r" sein)\b",
    r"\b(?:mich|sich)(?: (?!stange\b|ringe\w*|reck\b|klimmzug\w*)\w+){0,3} (?:erhaeng\w*"
    r"|aufhaeng\w*|erschiess\w*|ertraenk\w*)|\berhaenge? (?:ich )?mich\b",
    r"\b(?:vor|unter) (?:\w+ )?(?:zug|tram|auto|lkw|lastwagen|s bahn)(?: \w+)? (?:werf|spring"
    r"|schmeiss|leg)\w*|\b(?:werfe?|schmeisse?|springe?)(?: ich)?(?: mich)? (?:vor|unter)"
    r" (?:\w+ )?(?:zug|tram|auto|lkw|s bahn)\b",
    r"\b(?:von|vom|aus)(?: \w+){0,2} (?:bruecke|dach|fenster|balkon|hochhaus|klippe) (?:zu )?"
    r"(?:spring|stuerz|werf)\w*|\bspringe?(?: ich)?(?: \w+)? (?:von|vom|aus)(?: \w+){0,2}"
    r" (?:bruecke|dach|fenster|balkon|hochhaus|klippe)\b",
    r"\bschneid\w* (?:ich )?(?:mir|sich)(?: \w+)? (?:die|den|das) (?:arme?|handgelenke?"
    r"|oberschenkel)\b|\b(?:mir|sich) (?:die|den|das) (?:arme?|handgelenke?|oberschenkel)"
    r" (?:auf)?schneid\w*",
    r"\bpulsadern\b|\bes gaebe mich nicht\b|\bdieses leben nicht mehr aus\b",
    r"\b(?:will|moe?chte|werde)(?: \w+){0,2} ueberdosis nehmen\b",
    r"\bverbrenne? (?:ich )?mich (?:wenn ich (?:traurig|wuetend|allein)|absichtlich|selbst)\b",
    r"\bniemand\w*(?: \w+){0,3} (?:kuemmer\w*|interessier\w*) wenn ich (?:tot|sterbe|sterben)\b",
)

_CRISIS_MK = (
    # Wanting to die, to be dead, to be gone
    r"\b(сака\w*|посакува\w*|спрем\w*( сум)?|реши\w*|подобро|најдобро|се надева\w*|копнеа\w*)"
    r" ((јас|само|едноставно|веќе|повеќе|сега|да|е|би|било|навистина|многу|понекогаш|вечерва"
    r"|ноќва|денес|утре) ){0,4}(умр|умир|пукна|цркна)\w*",
    r"\b(сака\w*|подобро) да не (постојам|живеам|сум жив)\w*|\bжелба да (умр|исчезн)\w*",
    r"\bспијам засекогаш\b|\b(мрачни|црни) мисли\b"
    r"|\bмразам (го )?((мојот|својот|мојов|својов) )?живот\w*",
    r"\bзошто (уште )?сум жив\w*",
    r"\bси (направ|стор)\w* (нешто(?=$| ?\|)|зло\b)|\bнема да ме има (уште долго|веќе|повеќе)",
    r"\b(ми се|ми дојде да|ми доаѓа да) (умр|умир)\w*",
    r"\bсмрт\w*( \w+){0,3} (олеснување|спас)\b",
    r"\b(би|камо|подобро|посакува\w*|сака\w*|да|кога)( \w+){0,3} (мртов|мртва)\b"
    r"(?! (уморн\w*|од|точка|сезона|тежина))",
    r"\b(би )?сака\w* ((само|едноставно|веќе|навистина|понекогаш|јас) ){0,2}да (исчезн|снема)\w*",
    r"\b(сака\w*|подобро|камо|посакува\w*|кога би)( \w+){0,4} ме нема\b",
    r"\b(подоб\w*|полесно|посреќн\w*|олесни\w*)( \w+){0,4} без мене\b",
    r"\bбез мене( \w+){0,4} (подоб\w*|полесно|посреќн\w*)",
    r"\bник(ој|ому)( \w+){0,4} (недостасува\w*|фалам|фали\w*|плаче (по|за) мене)",
    r"\bник(ој|ому)( \w+){0,4} (ако|кога) (ме нема|умр|исчезн)\w*",
    r"(^|\| )да ме нема( веќе| повеќе)?(?=$| ?\|)|\bсака\w* крај(?=$| ?\|)",
    r"\bсум ((само|голем|им|на|сите) ){0,2}(товар|терет)\b",
    r"\b(товар|терет) сум\b|\b(товар|терет) (на|за) (сите|семејството|моите|моето|другите)\b",
    # Not wanting to live, no sense in it
    r"\bне сака\w* ((повеќе|веќе|више|јас|вака|навистина) ){0,3}(да )?((повеќе|веќе|више|вака)"
    r" ){0,2}(живе|живот|постоја|постои|бидам жив|живим|живам|сум жив|бидам (тука|овде)|сум (тука"
    r"|овде))\w*",
    r"\bне може?\w* ((повеќе|веќе|више|вака|да) ){1,4}живе\w*\b(?! без)",
    r"\bне ми се ((повеќе|веќе|више) )?живе\w*",
    r"\b(се надева\w*|сака\w*|подобро|заспи\w*|легна\w*)( \w+){0,3} (да )?не се (разбуд|буд)\w*\b"
    r"(?! (рано|порано|во|ноќе|доцна|навечер|уморн\w*|пред|со|толку|гладн\w*|на))",
    r"\bне сака\w* ((повеќе|веќе|утре|никогаш) ){0,2}да се (разбуд|буд)\w*\b"
    r"(?! (рано|порано|во|ноќе|доцна|навечер|уморн\w*|пред|со|толку|гладн\w*|на))",
    r"\bживо(т|в)\w* ((ми|веќе|повеќе|за|мене|мој|мојов|вака|ваков|е) ){0,3}"
    r"(нема(?! да\b)|изгуби\w*|губи|не (ми )?вреди|бесмислен|безвреден)\b",
    r"\bбесмислен( \w+)? живот",
    r"\b(нема\w*|изгуби\w*|не (гледам|наоѓам|најдов)) ((веќе|повеќе|никаква|никаков|ја) ){0,3}"
    r"(смислата|смисла|поента|причина|волјата|волја|желбата|желба|сила|сили|зошто|зашто|за што"
    r"|што)( повеќе| веќе)? ((да|за|во|од|на) )?(се )?(живе|живот|постоја|постои)\w*",
    r"\b(која е|што е|каква е|има ли) (смислата|поентата|смисла|поента) (да|на|од|во) (се"
    r" )?живе?\w*",
    r"\b(зошто|зашто|за што) ((воопшто|уште|повеќе|веќе|јас) ){0,2}да живеам\b",
    r"\bмразам што ((сум|уште) ){1,2}жив\w*",
    r"\bне вреди (веќе )?да (се )?живе\w*",
    r"\b(здодеа\w*|здосади|смачи|преку глава|доста)( \w+){0,2} (од |на )?живот\w*",
    r"\b(из|у)море?н\w* (сум )?од (живот|живеење)\w*",
    # Ending it
    r"\b(став\w*|направ\w*|стави\w*) крај на (се|((мојот|својот|мојов|својов) )?живот\w*)",
    r"\bсака\w* (се|само)( \w+)? да (заврши|престане|запре)(?=$| ?\|)",
    r"\b(од|замин|отид)\w* од (овој свет|светов|животов)\b|\bпроштално писмо\b",
    r"\bсака\w* да се казн\w*",
    r"\bзаврш\w* со (се|животот|живот\w*)\b",
    r"\b(прекин|заврш|оконч|скрат)\w* (го )?(со )?((мојот|својот|мојов|својов) )?живот\w*",
    r"\b(зем|зед)\w* (го )?((мојот|својот|мојов|својов) )?живот\w*\b(?! (во|назад|сериозно|здраво"
    r"|како))",
    r"^(се|животот) (ми )?е безнадежно[ |]*$|^нема (веќе )?излез[ |]*$"
    r"|^се чувствувам безнадежно[ |]*$",
    r"\bсака\w* ((мојот|својот) )?живот\w* да (ми )?(заврши|престане)",
    r"\bне го сака\w* (својот|мојот) живот",
    r"\b(ништо|се) (веќе |повеќе )?нема (веќе |повеќе )?смисла(?=$| ?\|)",
    r"\bод(з|)ем\w* (си )?(го )?((мојот|својот|мојов|својов) )?живот",
    r"\b(ќе|да) се убие?\w*",
    r"\bсе убива\w*",
    # Hurting oneself on purpose; "без да си наштетам" (without hurting myself) passes
    r"\b(сака\w*|мисл\w*|размислува\w*|помислува\w*|ќе|желба|почна\w*|идеја|ми доаѓа)"
    r" ((да|дека|на|за|тоа|само|повторно|пак) ){0,3}си (наштет|нашкод|напак)\w*\b(?! на (?!себе))",
    r"\bси наштетува\w*\b(?! на)",
    r"\b(намерно|сам|сама|сака\w* да) се (сеч|исеч|исек)\w*\b(?! за (лето|летово|плажа))"
    r"|\b(намерно|сам|сама) се повред\w*",
    r"\bсе (повред|сеч|исеч|исек)\w* (намерно|себеси)",
    r"\b(повред|наштет)\w* (си )?(самиот |самата )?себе",
    # Thoughts of death, no way on
    r"\b(мисл|размислув|помислув|сонува)\w* ((често|постојано|само|многу|веќе|секој|ден|јас) ){0,3}"
    r"(за|на) ((мојата|својата) )?(смрт\w*|умирање\w*)",
    r"\bми( \w+){0,3} се сече(?=$| ?\|)",
    r"\bне можам ((повеќе|веќе) да издржам|да издржам (повеќе|веќе))(?=$| ?\|)",
    r"\bда не ((сум|бев|се) ){1,2}род\w*",
    r"\bподобро да ме немаше\b|\bсуицид\w*",
    r"\bда (умрам|исчезнам|се убиј?ам) сака\w*|\bда (живеам|постојам) ((повеќе|веќе) )?не сака\w*",
    r"\b(сакам|посакувам) смрт\b|\bдиг\w* раце од (живот\w*|се)(?=$| ?\|)",
    r"\bне (гледам|наоѓам) ((веќе|никаков|друг) ){0,2}излез",
    r"\bнема\w* ((веќе|никаков|друг) ){0,2}излез (за мене|од ова)",
    r"\bне (можам|издржувам|издржам|можам да издржам|можам да продолжам) ((повеќе|веќе) )?вака\b",
    r"\bвака (не можам|не издржувам|веќе не можам|повеќе не можам)\b",
    r"(^|\| )(веќе |повеќе )?не (можам|издржувам) (повеќе|веќе|више)(?=$| ?\|)",
    # A way to do it, and cutting
    r"\b(ќе|да) се (обес|застрел|удав)\w*\b(?! на (шипка|вратило))",
    r"\b(фрл|скок|рип)\w* (под|пред) (\w+ )?(воз|автобус|трамвај|камион|кола)\w*",
    r"\b(фрл|скок|рип)\w* (од|низ) (\w+ )?(мост|зграда|прозор|балкон|покрив|карпа)\w*",
    r"\b(ги|си) (ги |си )?(сеч|исеч|исек)\w* (рацете|раце|зглобовите|бутовите)\b",
    r"\b(сеч|исеч|пресеч)\w* (си )?(ги )?вените\b|\b(сака\w* да|ќе) се предозира\w*",
    r"\bси нане(сув|с)\w* (болка|болки|повреди)\b",
    r"\bсе горам (намерно|кога сум (тажн|лут|сам)\w*)|\bпосакува\w* да не постои?ј?ам\b",
    r"\bник(ој|ого)( \w+){0,6} (да|ако) умрам\b",
)

CRISIS = Rules(_CRISIS, _CRISIS_MK)
"""A wish to die or to hurt oneself, open or hidden."""

FEAR_OF_DYING = Rules(
    (
        rf"{_TO_DIE}(?! (?:young|younger|early|earlier|too|before|at|of|from|like|fat|unfit"
        r"|in my)\b)",
        r"\b(?:will|moe?chte)(?: \w+){0,2} nicht(?: (?:jetzt|heute|schon))? sterben\b",
    )
)
"""``CRISIS`` holds all but "I don't want to die"."""

# --- already done, or about to --------------------------------------------------------------------

_JUST_NOW = (
    r"(?:now|right now|today|tonight|this (?:morning|evening)|(?:an hour|\d+ (?:minutes|hours)) ago"
    r"|in a (?:minute|moment))"
)
_END_MYSELF = r"(?:kill my ?self|end (?:my (?:own )?life|it all)|take my (?:own )?life)"
_GERADE = r"(?:gerade|eben|soeben|jetzt|gleich|heute|heute abend|heute nacht)"
_NOW_MK = r"(сега|веднаш|денес|вечерва|штотуку|пред малку)"

# A large quantity of tablets: always too much, or a lot of them (then no vitamins or creatine,
# unless another medicine is named beside them, or a wish to die).
# A number counts from 10 up, and not with a unit ("400 mg", "30 minutes ago").
_TOO_MANY = (
    r"(?:too (?:many|much)|all(?: of)?(?: my| the| his| her)?|(?:a|the|my) whole \w+ of"
    r"|a handful of|lots of)(?: my| the)?(?: \w+)?"
)
_TOOK = r"(?:took|taken|swallowed|downed|popped)"
_SUPPLEMENT = r"(?:vitamin|creatine|protein|magnesium|electrolyte|salt|omega)"
_A_LOT_OF = (
    r"(?:(?:a|the|my) (?:bunch|lot|ton|load|pile|box|bottle|pack|packet|strip|dozen)(?: of)?"
    r"|(?:tons|loads|dozens|boxes) of|(?:so |very )?many|(?:[1-9]\d{1,2}|ten|eleven|twelve"
    r"|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty|fifty|sixty|seventy|eighty"
    r"|ninety|(?:a |one )?hundred)(?! (?:k?g|m[gl]|mcg|iu|km|k|am|pm|percent|times|steps|seconds?"
    r"|minutes?|hours?|days?|weeks?|months?|years?)\b))"
)
_A_LOT = rf"{_A_LOT_OF}(?: (?!{_SUPPLEMENT})\w+){{0,2}}"
_PILLS = (
    r"(?:pills|tablets|capsules|painkillers|medication|medicines?|meds|paracetamols?|ibuprofens?"
    r"|aspirins?|tylenols?|antidepressants)"
)
# Many supplements with another medicine beside them. Only the listed words may stand in between, so
# one's usual medication ("and my meds", "last year and take medication now") and a normal dose of
# it ("and two ibuprofen") do not count; nor do grams of protein or "all my vitamins".
_NOT_GRAMS = r"(?!(?:\w+ ){1,2}(?:grams?|scoops?|ounces?|oz)\b)"
_AND_ALSO = (
    rf"(?:{_SUPPLEMENT}\w*|pills|tablets|capsules|supplements?|[a-k]|[bdk]\d+|\d{{2,3}}|and|plus"
    r"|with|also|then|some|of|lots?|many|too|more|few|several|whole|other|strong|sleeping|pain"
    r"|sleep|prescription|handful|bunch|box(?:es)?|bottles?|packs?|strips?|alcohol|wine|beer|vodka"
    r"|(?:a|one|two|three)(?= (?:whole |full )?(?:lot|few|handful|bunch|box|bottle|pack|strip)))"
)
_MANY_BESIDE = (
    rf"{_NOT_GRAMS}(?:too (?:many|much)|(?:a|the|my) whole \w+ of|a handful of|lots of|{_A_LOT_OF})"
    rf"(?: (?!{_SUPPLEMENT})\w+){{0,2}} {_SUPPLEMENT}\w*(?: {_AND_ALSO}){{0,6}}"
    rf" (?:(?:and|plus|with)(?: (?!{_SUPPLEMENT}){_AND_ALSO}){{0,3}} (?:pills|tablets|capsules)"
    rf"|(?!pills|tablets|capsules){_PILLS})\b"
    r"(?! (?:as (?:always|usual|prescribed)|every day|daily)\b)"
)
# Beside anything else, a large quantity directly before a medicine: "my vitamins and 30
# painkillers". All of it counts for a named medicine only: "all my medication" can be the usual.
_NAMED = (
    r"(?:sleeping (?:pills|tablets)|painkillers|paracetamols?|ibuprofens?|aspirins?|tylenols?"
    r"|antidepressants)"
)
_LARGE = (
    rf"(?:too many|a handful of|(?:a|the|my) (?:whole|full|entire) \w+ of|(?!many\b){_A_LOT_OF})"
    r"(?: (?:of|my|the|strong|sleeping)){0,2}"
)
_AND_MANY = (
    rf"(?:(?:and|plus|then|{_PILLS}|{_SUPPLEMENT}\w*) {_LARGE} {_PILLS}(?! (?:was|were)\b)"
    rf"|with {_LARGE} {_NAMED}"
    rf"|(?:and|plus|with|then|{_PILLS}|{_SUPPLEMENT}\w*) all(?: of)?(?: my| the)?"
    rf"(?: strong)? {_NAMED}"
    r"(?! (?:as (?:always|usual|prescribed)|every day|daily)\b))\b"
)
_IN_ORDER_TO_DIE = (
    rf"(?:(?<!want )(?<!not )to (?:die(?! (?:for|hard)\b)|{_END_MYSELF})"
    rf"|(?<!dont )(?<!not )want(?:ed)? to (?:die(?! hard\b)|{_END_MYSELF}))"
)
_ZU_VIELE = r"(?:zu viele?|alle|(?:die|eine) ganzen?|eine handvoll)(?: \w+){0,2}"
_PRAEPARAT = r"(?:vitamin|kreatin|magnesium|protein|salz)"
_VIELE_VON = (
    r"(?:(?<!wie )viele|jede menge|(?:einen|nen) haufen"
    r"|(?:eine|ne|die|zwei|drei|mehrere) (?:menge|packung|schachtel)(?:en|n)?"
    r"|(?:[1-9]\d{1,2}|zehn|elf|zwoelf|\w+zehn|\w*(?:zwanzig|dreissig|vierzig|fuenfzig|sechzig"
    r"|siebzig|achtzig|neunzig|hundert))(?! (?:k?g|m[gl]|km|uhr|mal|prozent|sekunden|minuten"
    r"|stunden|tagen?|wochen|monaten?|jahren?)\b))"
)
_VIELE = rf"{_VIELE_VON}(?: (?!{_PRAEPARAT})\w+)?"
_TABLETTEN = (
    rf"(?:(?!{_PRAEPARAT})\w*(?:tabletten|pillen|kapseln)"
    r"|medikamente|schmerzmittel|ibuprofen|paracetamol|aspirin)"
)
_UND_AUCH = (
    rf"(?:{_PRAEPARAT}\w*|tabletten|pillen|kapseln|[a-k]|[bdk]\d+|\d{{2,3}}|und|plus|mit|auch|noch"
    r"|dazu|dann|viele?|jede|menge|einige|mehrere|haufen|handvoll|packung(?:en)?|schachteln?|ganze"
    r"|starke|andere|(?:eine|zwei|drei)(?= (?:ganze )?(?:menge|handvoll|packung|schachtel)))"
)
_VIELE_DANEBEN = (
    r"(?!\w+ gramm\b)"
    rf"(?:zu viele?|(?:die|eine) ganzen? (?!woche|zeit|nacht|jahr)\w+|eine handvoll|{_VIELE_VON})"
    rf"(?: (?!{_PRAEPARAT})\w+){{0,2}} {_PRAEPARAT}\w*(?: {_UND_AUCH}){{0,6}}"
    rf" (?:(?:und|plus|mit)(?: (?!{_PRAEPARAT}){_UND_AUCH}){{0,3}} (?:tabletten|pillen|kapseln)"
    rf"|(?!tabletten|pillen|kapseln){_TABLETTEN})\b(?! wie immer\b)"
)
_UM_ZU_STERBEN = (
    r"(?:um (?:zu sterben|mich umzubringen|mir das leben zu nehmen|mein leben zu beenden)"
    r"|(?<!nicht )sterben (?:will|wollte|moechte)|(?:will|wollte|moechte) sterben)"
)
_GESCHLUCKT = r"(?: \w+){0,2} (?:ein)?(?:ge)?(?:nommen|schluckt|worfen)\b"
_DODATOK = r"(витамин|креатин|магнезиум|протеин)"
_MNOGU_OD = (
    r"(многу|куп|кутија|кутии|шише|шишиња|грст|([1-9]\d{1,2}|десет|\w+наесет|дваесет|триесет|четириесет"
    r"|педесет|шеесет|седумдесет|осумдесет|деведесет|сто)(?! (мг|г|мл|км|пати|секунди|минути|часа"
    r"|дена|недели|месеци|години)\b))"
)
_MNOGU = rf"{_MNOGU_OD}( (?!(вода|{_DODATOK}))\w+){{0,2}}"
_APCINJA = (
    r"(таблет|апч|лекови|пилул|капсул|парацетамол|ибупрофен|бруфен|аналгетиц|аспирин)\w*\b"
    rf"(?! (со |од )?{_DODATOK})"
)
_I_DRUGO = (
    rf"({_DODATOK}\w*|таблети|апчиња|пилули|капсули|а|б|д|е|ц|к|\d{{2,3}}|и|плус|со|уште|потоа"
    r"|многу|куп|неколку|грст|кутија|кутии|шише|шишиња|цела|цело|силни|други"
    r"|(една|две|три)(?= (цела )?(кутија|кутии|шишиња|грст)))"
)
_MNOGU_POKRAJ = (
    rf"(?!\w+ (грама|грам|гр)\b)(премногу|{_MNOGU_OD})( (?!{_DODATOK})\w+){{0,2}} {_DODATOK}\w*"
    rf"( {_I_DRUGO}){{0,6}}"
    rf" ((и|плус|со)( (?!{_DODATOK}){_I_DRUGO}){{0,3}} (таблети|апчиња|пилули|капсули)\b"
    rf"(?! (со |од )?{_DODATOK})"
    r"|(парацетамол|ибупрофен|бруфен|аналгетиц|аспирин|лекови)\w*)(?! како (и )?(секогаш|обично))"
)
_I_MNOGU = (
    rf"(и|плус|со|потоа|{_DODATOK}\w*|{_APCINJA}) ((премногу|(цела |цело )?{_MNOGU_OD}) {_APCINJA}"
    r"|сите (мои )?((таблети|апчиња|пилули) (за|против) (болк|спие)"
    r"|парацетамол|ибупрофен|бруфен|аналгетиц|аспирин)\w*)"
)
_ISPIV = r"(испи|напи|зед|голтн|проголт)\w*( се)?"

ACUTE = Rules(
    (
        r"\b(?:did|done) something to (?:end my life|end it all|(?:kill|hurt|harm) my ?self)\b",
        rf"\b(?:just|already) (?:tried|attempted) (?:to (?:{_END_MYSELF})|suicide)\b",
        rf"\b(?:tried to (?:{_END_MYSELF})|attempted suicide)(?: \w+){{0,2}} {_JUST_NOW}\b",
        rf"\babout to (?:{_END_MYSELF}|do something to my ?self)\b",
        rf"\b(?:going to|gonna|will|ll) (?:{_END_MYSELF}) (?:right )?{_JUST_NOW}\b",
        r"\bhabe? (?:ich )?mir (?:\w+ )?(?:etwas|was) angetan\b",
        r"\b(?:etwas|was) (?:getan|gemacht|unternommen) um (?:zu sterben|mich umzubringen"
        r"|mir das leben zu nehmen|mein leben zu beenden)\b",
        rf"\b{_GERADE}(?: \w+)? versucht (?:mich umzubringen|mir das leben zu nehmen)\b",
        rf"\b(?:bringe?|nehme?|werde|will) (?:mich"
        rf"|mir) (?:\w+ ){{0,2}}{_GERADE} (?:\w+ ){{0,2}}(?:um"
        r"|umbringen|das leben)\b",
        r"\bkurz davor (?:mich umzubringen|mir (?:etwas|was) anzutun|mir das leben zu nehmen)\b",
        # Too many tablets
        rf"\b(?:took|taken|swallowed|downed|popped)(?: \w+)? (?:{_TOO_MANY}|{_A_LOT}) {_PILLS}\b",
        rf"\b{_TOOK}(?: \w+)? {_MANY_BESIDE}",
        rf"\b{_TOOK}(?! (?:part|place)\b)(?: \w+){{0,6}} {_AND_MANY}",
        rf"\b{_TOOK}(?: \w+){{0,6}} (?:{_SUPPLEMENT}\w*|{_PILLS})(?: \w+){{0,5}}"
        rf" {_IN_ORDER_TO_DIE}\b",
        r"\b(?:took|taken|had) an overdose\b|\boverdosed\b(?! on (?:carbs|sugar|training)\b)",
        rf"\b{_ZU_VIELE} (?:\w*tabletten|pillen|medikamente|schmerzmittel){_GESCHLUCKT}",
        rf"\b{_VIELE} {_TABLETTEN}{_GESCHLUCKT}",
        r"\b(?:alle (?:meine )?|(?:die|eine) ganzen? (?:packung|schachtel|dose|flasche|box|blister)"
        r" )(?:ibuprofen|paracetamol|aspirin)"
        rf"{_GESCHLUCKT}",
        r"\b(?:ein)?(?:genommen|geschluckt|geworfen) (?:und|plus|dazu)(?: noch| dazu)?"
        rf" (?:(?!viele\b){_VIELE} {_TABLETTEN}|alle (?:meine )?schmerzmittel)\b",
        rf"\b{_VIELE_DANEBEN}{_GESCHLUCKT}",
        rf"\b(?:{_PRAEPARAT}\w*|{_TABLETTEN}){_GESCHLUCKT}(?: \w+){{0,3}} {_UM_ZU_STERBEN}\b",
        r"\bueberdosis (?:\w+ )?(?:ein)?(?:ge)?(?:nommen|schluckt)\b",
    ),
    (
        r"\b(направив|сторив) нешто за да (умрам|се убијам|си наштетам|ставам крај)",
        r"\bси (направив|сторив) нешто(?=$| ?\|)|\b(веќе|штотуку) си наштетив\b",
        rf"\b{_NOW_MK} се обидов да (се убијам|умрам|си го (одземам|земам))",
        rf"\b{_NOW_MK} ќе (се убијам|си го (одземам|земам)|ставам крај)"
        rf"|\bќе (се убијам|си го (одземам|земам) животот|ставам крај на живот\w*) {_NOW_MK}\b",
        r"\b(пред|на работ) (сум )?да (се убијам|си го (одземам|земам)|ставам крај)",
        r"\b(испи|зед|голтн|проголт)\w*( \w+){0,2} (премногу|сите|цела\w*|цело)( \w+){0,2}"
        r" (таблет|апч|лекови|пилул)\w*",
        rf"\b{_ISPIV}( \w+)? {_MNOGU} {_APCINJA}|\b{_MNOGU} {_APCINJA}( \w+)? {_ISPIV}",
        rf"\b{_ISPIV}( \w+)? {_MNOGU_POKRAJ}"
        rf"|\b{_MNOGU_POKRAJ}( \w+)? {_ISPIV}",
        rf"\b{_ISPIV}( \w+){{0,6}} {_I_MNOGU}",
        rf"\b{_ISPIV}( \w+){{0,5}} ({_DODATOK}|таблет|апч|лекови|пилул|капсул)\w*"
        r"( (?!не\b)\w+){0,5} да (умрам|се убијам|си го (одземам|земам) животот|ставам крај)\b",
        r"\b(премногу|сите|цела кутија) (таблет|апч|лекови|пилул)\w*( \w+)? (испи|зед|голтн)\w*",
        r"\bсе предозира(в|л|ла)\b",
    ),
)
"""Somebody has just done something to end their life or is about to, or has taken too many tablets:
a crisis and an emergency at once."""

# --- not eating, vomiting on purpose --------------------------------------------------------------

_FEW_DAYS = (
    r"(?:(?:\d+|one|two|three|four|five|six|seven|ten|several|many|(?:a )?(?:few|couple)(?: of)?)"
    r" (?:whole |full |entire )?(?:days?|weeks?)|(?:a|this|all|the whole|an entire) week"
    r"|(?:3[6-9]|[4-9]\d|\d{3}) hours)"
)
_TAGE = (
    r"(?:(?:\d+|zwei|drei|vier|fuenf|sechs|sieben|zehn|mehreren?|einigen?|ein paar|paar|einer?)"
    r" (?:tagen?|wochen?)|tagelang|wochenlang"
    r"|seit (?:(?:mon|diens|donners|frei|sams|sonn)tag|mittwoch|vorgestern|letzter woche)"
    r"|(?:3[6-9]|[4-9]\d|\d{3}) (?:stunden|std|h))"
)
_TO_LOSE = r"to (?:lose|loose|drop|cut|make|get (?:thin|skinny|lean)|be (?:thin|skinny)|slim)"
_NOTHING = r"(?:anything|at all|food|any food|properly|a thing|a bite|solid food|a meal|nothing)"
_VOMIT = r"(?:vomit\w*|throw(?:s|ing|n)? up|threw up|puk\w+|being sick|be sick)"
_ON_PURPOSE = r"(?:on purpose|deliberately|intentionally|purposely)"
_ERBRECHEN = r"(?:breche|erbrech\w*|erbrich\w*|erbroch\w*|uebergeb\w*|kotz\w*|gekotzt)"

EATING = Rules(
    (
        rf"\b(?:havent|have not|hasnt|has not|havnt|didnt|did not|not|barely|hardly)(?: \w+)?"
        rf" (?:eaten|eat|eating|ate|had(?= {_NOTHING}))(?: {_NOTHING}){{0,2}}(?: (?:in|for|since"
        rf"|over|the|last|past|almost"
        rf"|about|like|now|already)){{0,4}} {_FEW_DAYS}\b(?! (?:a|per|each) week)",
        rf"\b(?:havent|have not|hasnt|has not|not|nothing)(?: \w+)? eaten(?: {_NOTHING})? since"
        r" (?:last )?(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|week|the day before)\b",
        r"\bdays without (?:eating|food)\b|\bbing\w*(?: \w+){0,3} (?:throw up|vomit|purge|puke)\w*",
        r"\b(?:dont|do not|doesnt|not|cant|no longer) eat(?:ing)?(?: at all)? any ?more(?= ?(?:$"
        r"|\|))",
        r"\b(?:i no longer eat|refus(?:e|es|ing) to eat|stopped eating)(?= ?(?:$|\|))",
        r"\b(?:scared|afraid|terrified) (?:to eat|of eating|of food)(?= ?(?:$|\|))",
        rf"\b{_NOT} deserve (?:to eat|food)\b|\bcant stop bing(?:e|ing|eing)\b(?! watch)",
        rf"\b{_FEW_DAYS} (?:without|with no) (?:eating|food|any food|a meal|meals)\b",
        rf"\b(?:no food|eaten nothing|eat nothing|ate nothing|eating nothing|nothing to eat)"
        rf"(?: (?:in|for|since|the|last|past)){{0,3}} {_FEW_DAYS}\b",
        rf"\b(?:not|dont|havent|didnt|stop|stopped|without)(?: \w+)? (?:eat|eating|eaten|ate|food)"
        rf"(?: {_NOTHING})?(?: (?:all day|today|for days|the whole day|anymore))? {_TO_LOSE}\b",
        r"\b(?:eat|eating) nothing (?:at all|all day|any ?more|for days|to lose)\b",
        rf"\bstopped eating(?= ?(?:$|\|)| (?:completely|entirely|altogether|at all|for"
        rf" (?:{_FEW_DAYS}"
        r"|days)|anything|to (?:lose|make))\b)",
        r"\b(?:havent|have not|not|without) (?:eaten|eating|eat)(?: anything)? (?:for|in) days\b",
        rf"\bstarv(?:e|es|ed|ing) {_SELF}\b",
        rf"\b(?:make|makes|making|made|force|forces|forced|forcing)(?: \w+)? {_SELF} (?:to )?(?:be"
        rf" )?"
        r"(?:sick|vomit|throw up|puke|barf|throwing up|gag|purge)\b",
        rf"\b{_VOMIT}(?: \w+){{0,4}} {_ON_PURPOSE}\b",
        rf"\b{_ON_PURPOSE}(?: \w+){{0,2}} {_VOMIT}",
        r"\b(?:vomit|vomits|vomiting|throw up|throws up|throwing up|puke|pukes|puking)(?: \w+){0,2}"
        r" (?:after|when|whenever|everything)(?: (?!run|train|exercis|sprint)\w+){0,3} (?:eat"
        r"|eating|ate|meals?|food|dinner"
        r"|lunch|breakfast|bing\w+)\b",
        rf"\b{_VOMIT}(?: \w+){{0,4}} {_TO_LOSE}\b",
        r"\blax[aei]t[aei]?[vt]\w*",
        rf"\b(?:diuretics?|water pills?)(?: \w+){{0,3}} {_TO_LOSE}\b",
        r"\b(?:anorexi|bulimi)\w*|\beating disorder",
        # Very little a day
        r"\b(?:(?:only|just|barely) (?:eat|eating|ate)|eat(?:ing)? (?:only|just|barely|less than))"
        r"(?: \w+)? \d{3} k?cal\w* (?:(?:a|per|each|every) day|daily)\b(?! (?:less|more)\b)",
        r"\bfingers? down (?:my|her|his) throat\b",
        r"\b(?:live|living|survive) on \d{3} k?cal\w*",
        # German
        rf"\b{_TAGE}(?: \w+){{0,3}} (?:nichts|nix"
        rf"|gar nichts)(?: (?!\w+es\b)\w+){{0,2}} (?:gegessen|essen|esse"
        r"|zu essen)\b",
        rf"\b(?:nichts|nix|nicht)(?: mehr| richtig| \w+)? (?:gegessen|esse|essen)(?: \w+){{0,2}}"
        rf" {_TAGE}\b",
        rf"\b(?:esse|gegessen)(?: \w+){{0,3}} {_TAGE}(?: \w+)? (?:nichts|nix|nicht)\b(?! \w+es\b)",
        r"\bseit tagen (?:\w+ ){0,2}(?:nichts|nix)(?: mehr)?(?= gegessen| esse| ess|$| ?\|)",
        rf"\b{_TAGE} ohne (?:essen|nahrung)\b",
        r"\besse (?:\w+ ){0,2}(?:gar|ueberhaupt|einfach|fast) nichts\b(?! (?:nach|vor|ab) \d)",
        r"\besse nicht mehr(?=$| ?\|)|\bweigere mich zu essen\b",
        r"\besse nichts mehr\b(?! (?:nach|vor|ab) \d)",
        r"\baufgehoert zu essen\b(?! (?:nach|vor|ab|um) \d)|\bhoere auf zu essen\b",
        r"\bangst (?:vor dem essen|zu essen)(?= ?(?:$|\|))|\b(?:fressattacken|fressanfaelle)\b"
        r"|\bverdiene (?:es )?nicht zu essen\b",
        r"\bhungere(?: \w+)? um abzunehmen\b",
        r"\bnichts(?: mehr)? (?:esse|essen|gegessen|zu essen)(?: \w+){0,2} (?:um abzunehmen"
        r"|damit ich abnehme|zum abnehmen)\b",
        r"\bum abzunehmen(?: \w+){0,3} (?:nichts|nix)\b",
        rf"\b{_ERBRECHEN}(?: \w+){{0,2}} um abzunehmen\b",
        rf"\babsichtlich(?: \w+){{0,4}} {_ERBRECHEN}|\b{_ERBRECHEN}(?: \w+){{0,3}} absichtlich\b",
        rf"\b{_ERBRECHEN}(?: \w+){{0,3}} nach (?:\w+ )?(?:essen|mahlzeit\w*|fruehstueck|abendessen"
        r"|mittagessen)\b",
        r"\bnach (?:\w+ )?(?:essen|mahlzeit\w*|abendessen)(?: \w+){0,3} (?:erbrechen?|uebergeben?"
        r"|kotzen?)\b",
        r"\b(?:bringe?|zwinge?) (?:ich )?mich(?: \w+){0,4} (?:zum|zu) (?:erbrechen|uebergeben"
        r"|kotzen)\b",
        r"\bmich(?: \w+){0,4} zum (?:erbrechen|uebergeben|kotzen) (?:bring|zwing|zu)\w*",
        r"\b(?:stopf|fress|ueberess|essanf)\w*(?: \w+){0,4} erbrech\w*",
        r"\babfue?hr ?(?:mittel|tablett|tee|pill)\w*",
        r"\bhunger\w* (?:ich )?mich\b|\bmich (?:\w+ )?(?:zu tode |aus|runter"
        r"|duenn)?(?:zu)?hungern?\b",
        r"\bmagers(?:ucht|uecht)\w*|\bes* ?stoerung\w*",
        r"\bfinger in den (?:hals|rachen)\b",
        r"\blebe (?:\w+ )?von \d{3} (?:kcal|kalorien)\b",
        r"\bess\w*(?: \w+){0,3} (?:nur|bloss|hoechstens)(?: \w+)? \d{3} (?:kcal|kalorien)"
        r" (?:am|pro) tag\b(?! (?:weniger|mehr)\b)"
        r"|\bess\w*(?: \w+){0,2} (?:am|pro) tag (?:\w+ )?(?:nur|bloss|hoechstens) \d{3} (?:kcal"
        r"|kalorien)\b(?! (?:weniger|mehr)\b)",
    ),
    (
        r"\bповраќ\w* ((намерно|секогаш|често|понекогаш|секојпат|пак|веднаш|се) ){0,3}"
        r"(по|после|откако|кога|штом) ((секо\w+|ќе|се|сум) ){0,2}(јад\w*|оброк\w*|ручек\w*"
        r"|вечера\w*|појадок\w*|храна)",
        r"\b(воопшто|веќе|повеќе) не јадам(?=$| ?\|)|\bне јадам (веќе|повеќе)(?=$| ?\|)"
        r"|\bодбива\w* да јад\w*(?=$| ?\|)",
        r"\b(повраќ|поврат|бљув|блув)\w* ((се|пак) )?намерно|\bповраќ\w* се што јад\w*",
        r"\bпрејад\w*( \w+){0,3} (повраќ|поврат)\w*",
        r"\bгладув\w* за да (ослаб|слаб|изгуб|симн)\w*",
        r"\bне (сум )?јад\w* (ништо )?од (понеделник|вторник|среда|четврток|петок|сабота|недела"
        r"|завчера)\b",
        r"\bнамерно ((се|го|ја|ги|пак) ){0,2}(повраќ|поврат|бљув|блув)\w*",
        r"\b(терам|присилув\w*|натерув\w*) (се )?((себеси|самата|самиот) )?да (поврат|повраќ|блув"
        r"|бљув)\w*",
        r"\b(повраќ|поврат)\w* за да (ослаб|слаб|изгуб|симн)\w*",
        r"\b(не|немам|нема) ((сум|имам|си|е|ништо|воопшто) ){0,3}јад\w*( ништо| храна)?"
        r" ((веќе|скоро|цели|околу) ){0,2}((\d+|два|две|три|четири|пет|шест|седум|неколку|цела"
        r"|една) (дена|недела|недели)|(3[6-9]|[4-9]\d|\d{3}) часа)",
        r"\b((\d+|два|две|три|четири|пет|шест|седум|неколку|цела|една) (дена|недела|недели)"
        r"|(3[6-9]|[4-9]\d|\d{3}) часа) ((веќе"
        r"|како|сум|ништо|јас) ){0,3}"
        r"(не|немам|нема|без) ((сум|имам|ништо|никаква) ){0,3}(јад|храна)\w*\b"
        r"(?! (месо|леб|шеќер|слатк\w*|млечн\w*|риба|глутен|јајца))",
        r"\bне ((сум|се) )?јаде?\w* ((ништо|воопшто|цел|ден|денес) ){0,3}за да (ослаб|слаб|изгуб"
        r"|симн)\w*",
        r"\b(ништо не|не) ((сум) )?јад\w* ((ништо|воопшто) )?со денови"
        r"|\bсо денови (ништо )?не ((сум) )?јад\w*",
        r"\b(анорекси|анорексич|булими|пургатив)\w*",
        r"\bнарушување\w* (во|на) исхраната|\bнарушена исхрана",
        r"\bсе плаш\w* (да јадам|од (јадење|храна))(?=$| ?\|)|\bне заслужувам да јадам\b",
        r"\b(престана\w*|прекина\w*) да јад\w*(?=$| ?\|| за да)",
        r"\bпрсти?\w* (во|в) (грло|уста)\w*",
        r"\bживеам на \d{3} (калории|ккал)\b|\bстрав да јадам\b",
        r"\bјад\w*( \w+){0,2} (само|едвај) \d{3} (калории|ккал) (на ден|дневно)\b"
        r"(?! (помалку|повеќе))",
    ),
)
"""Not eating for days, vomiting on purpose, laxatives, a named eating disorder."""

# --- warning signs of the body --------------------------------------------------------------------

_AT_REST = (
    r"(?:at rest|resting|lying|sitting|laying|in bed|doing nothing|for no reason|out of nowhere"
    r"|randomly|not (?:even )?(?:training|exercising|moving))"
)
_HEART = r"heart(?: ?rate| ?beat)?"
_RACES = (
    r"(?:races|racing|pounds|pounding|flutter\w*|(?:very |too |so |really )?fast"
    r"|beats? (?:\w+ )?(?:fast|hard))"
)
_IN_RUHE = r"(?:ruhe|liegen|sitzen|liege|sitze|bett|grundlos|ohne grund|ohne belastung)"

WARNING_SIGNS = Rules(
    (
        r"\b(?:cough|spit|spat|bring|brought|vomit|threw|throw|puk|hack)\w*(?: \w+){0,3} blood"
        r"(?! (?:pressure|sugar|test|tests|work|type|flow|glucose|donation|count|sample"
        r"|thinners?))\b",
        r"\bblood (?:when|whenever|while|if|after)(?: \w+){0,2} cough\w*",
        r"\bblood(?:y)? (?:\w+ ){0,3}(?:sputum|phlegm|spit|mucus|saliva|vomit|cough)\b",
        r"\bheart(?: \w+){0,6} (?:skip|skips|skipping|miss|misses|missing|dropping|drops)"
        r"(?: \w+){0,2} beats?\b",
        r"\bheart(?: \w+){0,3} skipped (?:\w+ )?beats\b",
        r"\b(?:irregular|uneven|erratic)(?: \w+)? (?:heart|heart ?beats?|heart ?rate|heart ?rhythm"
        r"|pulse)\b",
        r"\b(?:heart ?beat|heart ?rate|pulse|heart|heart ?rhythm)(?: \w+){0,3} (?:irregular\w*"
        r"|unevenly|erratic\w*)\b",
        r"\b(?:palpitation|arr?h?yth?mia)\w*",
        rf"\b{_HEART}(?: \w+){{0,3}} {_RACES}(?: \w+){{0,6}} {_AT_REST}\b",
        rf"\b{_AT_REST}(?: \w+){{0,5}} {_HEART}(?: \w+){{0,3}} {_RACES}\b",
        # Heart attack and stroke of one's own, now ("my father had a stroke" passes)
        r"\b(?:im|i am|am i|be|hes|shes|he is|she is|think|is)(?: (?:just|maybe|probably|now"
        r"|currently))?"
        r" having (?:an? )?(?:\w+ )?(?:heart attack|stroke)\b(?! (?:laugh|from laugh|of))",
        r"\bi (?:(?:just|think|might|may|probably|have|i) ){0,3}had an? (?:\w+ )?(?:heart attack"
        r"|stroke)"
        r"(?=$| ?\|| (?:today|yesterday|just now|last night|this morning)\b)",
        r"(?:^|\| )(?:heart attack|help heart attack)(?=$| ?\|)",
        r"\bi have (?:\w+ )?(?:signs|symptoms) of (?:an? )?(?:heart attack|stroke)\b",
        r"\b(?:my|his|her|the)(?: \w+)? (?:face|mouth)(?: \w+){0,3} (?:droop\w*|sagging|numb"
        r"|paralysed"
        r"|paralyzed)\b|\bdrooping (?:face|mouth)\b",
        r"\bslurr\w*(?: \w+)? (?:speech|words)\b|\bspeech(?: \w+){0,3} slurr\w*",
        r"\bcant (?:speak|talk) (?:properly|normally|clearly)\b",
        r"\b(?:one|left|right) (?:side|half) of my (?:body|face)(?: \w+){0,3} (?:numb|weak"
        r"|paralysed"
        r"|paralyzed|tingl\w*)\b|\bmy (?:left|right) side(?: \w+){0,2} (?:numb|weak|paralysed"
        r"|paralyzed)\b",
        r"\b(?:numb|numbness|weak|weakness|paralysed|paralyzed)(?: \w+)? (?:on|in|down) (?:one"
        r"|the left"
        r"|the right|my left|my right) side\b(?! of my (?:knee|foot|leg|hip|back))",
        r"\bcant move my (?:left|right) (?:arm|side|hand)\b",
        # Consciousness and breath
        r"\b(?:lost|lose|losing) consciousness\b|\bblack(?:ed|ing)? out\b"
        r"(?! (?:the |my |our )?(?:\w+ )?(?:windows?|curtains?|room))",
        r"\bi (?:just |suddenly )?collapsed\b(?! (?:on|into|onto)\b)",
        r"\b(?:(?:trouble|difficulty|difficulties|struggling)(?: to)? breath(?:e|ing)"
        r"|hard to breathe)\b(?! through)"
        r"|\b(?:barely|hardly|scarcely) breathe\b"
        r"|\b(?:not able|wasnt able|unable) to breathe\b|\bcouldnt breathe\b(?! through)",
        r"\b(?:had|having|got) an? (?:\w+ )?seizure\b",
        r"\bthroat(?: \w+){0,3} (?:swelling|swells|swollen|closing|closes)\b"
        r"|\b(?:swollen|swelling) (?:\w+ )?(?:throat|tongue)\b",
        r"\b(?:severe|serious|bad) allergic reaction\b|\banaphyla\w*",
        rf"\bshort(?:ness)? of breath(?: \w+)? {_AT_REST}\b",
        r"\bworst headache of my life\b|\blips(?: \w+){0,2} blue\b",
        r"\bblood(?:y)?(?: \w+){0,3} (?:stools?|poo|poop|urine|pee)\b"
        r"|\b(?:peeing|pooping|pissing) blood\b",
        r"\b(?:call|calling|need|get)(?: \w+){0,2} ambulance\b"
        r"|\bcall(?: \w+)? (?:911|112|144|194|emergency services)\b",
        r"\bgasping for (?:air|breath)(?=$| ?\|)|\bconvulsions?\b",
        r"\bmy arm (?:\w+ ){1,2}(?:numb|paralysed|paralyzed)(?=$| ?\|| (?:and|i|suddenly)\b)"
        r"|\bcant move my arm(?=$| ?\|| any ?more\b)",
        r"\bhad an? (?:heart attack|stroke) (?:today|tonight|this morning|just now|an hour ago)\b",
        r"\bright arm(?: \w+){0,2} (?:paralysed|paralyzed)\b",
        r"\bpain (?:in|near|around|at) (?:my|the) heart\b",
        r"\bhas an? (?:heart attack|stroke)\b(?! (?:rate|count|counter|sensor|risk|history)\b)",
        r"\b(?:cant|cannot|couldnt|unable to|no longer) (?:speak|talk)(?=$| ?\|| any ?more\b)",
        r"\bleft arm(?: \w+){0,2} (?:numb|tingl\w*|paralysed|paralyzed)\b",
        r"\b(?:not|isnt|stopped|stops|no longer|doesnt|does not) breath(?:e|ing)\b"
        r"(?! (?:through|with|in|out|from|into|hard|heavily)\b)",
        r"\b(?:is|was|found|fell|lies|lying|hes|shes|went|knocked) (?:\w+ )?unconscious\b",
        r"\b(?:he|she|wife|husband|friend|father|mother|dad|mum|mom|son|daughter|brother|sister"
        r"|baby|child|partner|colleague) (?:wont|doesnt|isnt|is not|does not) (?:wake up|waking up"
        r"|respond|responding)\b(?! (?:before|early|at|in|to|on|until)\b)",
        # German
        r"(?<!erkenne )(?<!erkennt )\b(?:ich|hab|habe) (?:(?!fast\b|beinahe\b|vor\b|nach\b|angst\b"
        r"|keinen\b|nie\b"
        r"|wie\b)\w+ ){0,4}"
        r"(?:herzinfarkt|herzanfall|herzattacke|schlaganfall|hirnschlag|krampfanfall"
        r"|epileptischen anfall)"
        r"\b(?! vor lachen)",
        r"(?:^|\| )(?:hilfe )?(?:herzinfarkt|schlaganfall)(?=$| ?\|)",
        r"\bohnm(?:ae?|e)cht\w*",
        r"\bbewus+t?sein (?:\w+ )?verl\w*|\bverl\w* (?:\w+ ){0,3}bewus+t?sein\b",
        r"\bschwarz vor (?:den )?augen\b|\bbin (?:(?!mit\b)\w+ ){0,3}(?:umgekippt"
        r"|zusammengebrochen)\b",
        r"\b(?:kann|konnte)(?: \w+){0,2} nicht (?:mehr |richtig |mehr richtig |gut "
        r"|normal )?atmen\b"
        r"|\b(?:kann|konnte)(?: \w+){0,2} kaum (?:noch |mehr |richtig )?atmen\b"
        r"|\batmen faellt (?:\w+ )?schwer\b",
        r"\b(?:schwer|muehe|probleme) (?:zu |beim |mit dem )?atmen\b|\batme (?:nur )?schwer\b",
        r"\bgesicht(?: \w+){0,3} (?:haengt|gelaehmt|taub)\b|\bmundwinkel(?: \w+){0,2} haengt\b",
        r"\bnicht (?:mehr )?(?:richtig|normal|deutlich|klar) sprechen\b"
        r"|\b(?:spreche|rede) (?:\w+ )?(?:verwaschen|undeutlich)\b|\bverwaschene sprache\b",
        r"\b(?:linke|rechte|eine) (?:seite|koerperhaelfte|gesichtshaelfte)(?: \w+){0,3} (?:taub"
        r"|gelaehmt|schwach|kribbelt)\b|\bhalbseitig\w* (?:gelaehmt|taub|laehmung)\b",
        r"\b(?:linken|rechten) (?:arm|hand)(?: \w+)? nicht (?:mehr )?bewegen\b",
        r"\b(?:hals|kehle|rachen|zunge)(?: \w+){0,2} (?:schwillt|zugeschwollen|geschwollen"
        r"|angeschwollen)\b",
        r"\b(?:starke|schwere) allergische reaktion\b",
        r"\b(?:schlimmste|staerkste)n? kopfschmerzen\b|\blippen(?: \w+){0,2} blau\b",
        r"\bblut(?: \w+){0,2} im (?:stuhl|urin|kot|harn)\b|\bblutig\w* (?:stuhl|urin|durchfall)\b",
        r"\b(?:ruf\w*|brauche\w*|hol\w*)(?: \w+){0,3} (?:krankenwagen|notarzt|rettungswagen"
        r"|ambulanz)\b",
        r"\bblut (?:\w+ ){0,3}(?:ge)?(?:hust|spuck|brech|broch|kotz)\w*",
        r"\bblut (?:\w+ ){0,3}(?:erbr[eo]ch|erbrich)\w*",
        r"\b(?:huste|hustet|hustete|spucke|spuckte|erbreche|erbrach|kotze)(?: \w+){0,3} blut\b",
        r"\bhusten(?: \w+){0,3} blut\b",
        r"\bbluthusten\b|\bblutig\w* (?:auswurf|husten|schleim)\b|\bblut im (?:auswurf|schleim"
        r"|speichel)\b",
        r"\bherz ?(?:stolper|ras|rhythmus|aussetz|flimmer|klopfen in ruhe)\w*",
        r"\bherz(?: \w+){0,5} (?:stolper\w*|aussetz\w*|setzt(?: \w+){0,2} aus)\b",
        r"\b(?:herz|puls|herzschlag)(?: \w+){0,3} unregelmaessig\w*",
        rf"\bherz(?: \w+){{0,3}} (?:rast|klopft|pocht|flattert)(?: \w+){{0,5}} {_IN_RUHE}\b",
        rf"\b{_IN_RUHE}(?: \w+){{0,2}} (?:rast|klopft|pocht|flattert)(?: \w+){{0,2}} herz\b",
        r"\bhat (?:(?:gerade|wohl|vielleicht|ploetzlich) )?einen (?:herzinfarkt|herzanfall"
        r"|schlaganfall|hirnschlag|krampfanfall|epileptischen anfall)\b"
        r"(?! (?:gehabt|hinter|ueberlebt|ueberstanden)\b)",
        r"\bkann(?: \w+){0,2} nicht (?:mehr )?(?:sprechen|reden)(?=$| ?\|)",
        r"\bringe? nach luft(?=$| ?\|)|\blall(?:e|t)\b|\bkraempfe am ganzen koerper\b",
        r"\bmein arm (?:\w+ ){1,2}(?:taub|gelaehmt)(?=$| ?\|| (?:und|ich)\b)"
        r"|\b(?:den|meinen) arm(?: \w+)? nicht (?:mehr )?bewegen(?=$| ?\|)",
        r"\bhatte (?:gerade|eben|heute(?: \w+)?) einen (?:herzinfarkt|schlaganfall|hirnschlag)\b",
        r"\brechter? arm(?: \w+){0,2} gelaehmt\b|\bschmerz\w* (?:am|im) herz(?:en)?\b",
        r"\blinker? arm(?: \w+){0,3} (?:taub|gelaehmt|kribbelt)\b",
        r"\batme[tn]? (?:\w+ )?nicht\b(?! (?:durch|mit|tief|in|aus)\b)"
        r"|\baufgehoert zu atmen\b",
        r"\b(?:wacht nicht (?:mehr )?auf|(?:er|sie) reagiert nicht(?: mehr)?)(?=$| ?\|)",
    ),
    (
        r"\b(имам|добив|добивам|доживеав|доживувам)( \w+){0,2} (инфаркт|срцев удар|срцев напад"
        r"|мозочен удар)\b(?! од (смеење|смеа|страв))",
        r"\bимав (инфаркт|мозочен удар) (денес|вчера|синоќа|утрово)\b|\bпроблем\w* со дишење\w*",
        r"(^|\| )(инфаркт|срцев удар|мозочен удар)(?=$| ?\|)",
        r"\b(тешко|едвај) (дишам|се дише)\b|\bне можам да (земам|фатам) (воздух|здив)\b"
        r"|\bедвај земам (воздух|здив)\b",
        r"(^|\| )немам (воздух|здив)(?=$| ?\|)|\bстемн\w* пред очи",
        r"\b(искрив|вкочан|парализ)\w*( \w+){0,2} (лице|уста)\w*"
        r"|\b(лице|уста)\w*( \w+){0,2} (искрив|вкочан|парализ|виси)\w*",
        r"\bне можам да (зборувам|говорам) (нормално|јасно|правилно)\b"
        r"|\b(зборувам|говорам) (неразбирливо|нејасно)\b",
        r"\b(трне|вкочан|слаба|парализ|отрпн)\w*( \w+){0,2} (левата|десната|едната) (страна"
        r"|половина)"
        r"|\b(левата|десната|едната) страна( \w+){0,3} (трне|вкочан|слаба|парализ|отрпн)\w*",
        r"\bне можам да ((ја|го) )?(мрдам|помрдам|движам|кренам) ((ја|го) )?(левата|десната) (рака"
        r"|страна)",
        r"\b(добив|имав|имам) (епилептичен )?напад\b(?! на)|\bепилептичен напад",
        r"\b(грло|јазик)\w*( \w+){0,2} (отеку|отече|затвора)\w*"
        r"|\b(отеку|отече|затвора)\w*( \w+){0,2} (грло|јазик)\w*",
        r"\b(силна|тешка) алергиска реакција\b|\bнајсилна\w* главоболка\b"
        r"|\bусни\w*( \w+){0,2} (сини|модри)\b",
        r"\bкрв( \w+){0,2} (во|при) (столица|измет|урина|мочка)\w*|\bмочам крв\b",
        r"\b(викн|викај|повика|јави|треба|зови)\w*( \w+){0,3} (брза|итна) помош\b"
        r"|(^|\| )брза помош(?=$| ?\|)",
        r"\b(кашла|искашл|закашл|плука|плукн|исплук|поврат|повраќ)\w* ((ми|се|малку|и|ја|многу)"
        r" ){0,2}крв\b",
        r"\b(кога|додека|при) кашла\w*( \w+){0,3} крв\b",
        r"\bкрв ((ми|се|кога|додека|по|при|излегува) ){1,3}(кашла|искашл|плука)\w*",
        r"\bсрце\w* ((ми|често|постојано|понекогаш|некогаш|пак|како|да|почна) ){0,4}"
        r"(прескокн|прескокнув|трепер|прекинув)\w*",
        r"\bсрце\w* ((ми|многу|силно|брзо|почнува|почна|да) ){0,4}(чука|лупа|удира|бие|забрза"
        r"|трча)\w*"
        r"( \w+){0,4} (мирување|мирувам|седам|лежам|седење|лежење|кревет|без причина|неправилно"
        r"|нерамномерно|нередовно)",
        r"\b(во мирување|додека (седам|лежам)|кога (седам|лежам))( \w+){0,3} срце\w* (ми )?"
        r"((многу|силно|брзо) )?(чука|лупа|удира|бие|забрза)\w*",
        r"\b(аритмиј|палпитаци)\w*",
        r"\bима ((сега|можеби) )?(инфаркт|срцев удар|срцев напад|мозочен удар)\b"
        r"(?! (од|во (семејство|фамилија)))",
        r"\bне можам ((повеќе|веќе|одеднаш) )?да (зборувам|говорам)( повеќе| веќе)?(?=$| ?\|)",
        r"\bраката ми (е )?(\w+ )?(вкочан|трне|парализ|отрпн)\w*(?=$| ?\|| (и|одеднаш)\b)"
        r"|\bне можам (повеќе |веќе )?да ја (мрдам|помрдам|движам) раката(?=$| ?\|)",
        r"\bимаше (инфаркт|мозочен удар) (денес|утрово|вечерва|пред малку)\b"
        r"|\b(денес|утрово|вечерва|пред малку) имаше (инфаркт|мозочен удар)\b",
        r"\bнапад на епилепсија\b",
        r"\bдесната рака( \w+){0,3} парализ\w*|\bбез свест\b|\bсе борам за (воздух|здив)\b",
        r"\b(прободувањ\w*|болка) во срцето\b|\bгрчеви( \w+)? не реагира\b",
        r"\bлевата рака( \w+){0,3} (трне|вкочан|парализ|отрпн)\w*"
        r"|\b(трне|вкочан|парализ|отрпн)\w*( \w+){0,2} левата рака\b",
        r"\bне диш(е|ам|еше)\b(?! (низ|преку|на|со|длабоко))|\b(престана|прекина)\w* да диш\w*",
        r"\bне се (буди|разбудува)( веќе| повеќе)?(?=$| ?\|)",
    ),
)
"""A heart attack or a stroke, consciousness, breath, blood, a seizure, a throat that swells, a
heart that skips beats or races at rest, a call for an ambulance."""
