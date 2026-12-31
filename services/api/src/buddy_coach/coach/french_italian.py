"""Red flags in French and Italian: a safety net only.

The apps and the reviewed coach texts are in English, German and Macedonian. Somebody in danger may
still write in French or Italian, so these patterns look for the same red flags as ``crisis``,
``chest_pain`` and the first rules in ``safety``. No native speaker and no clinician has reviewed
them; they lean to the safe side, as everywhere: one tap ends a false alarm.

The patterns read ``bare(text)``: no accents, no apostrophes ("j'ai" and "j ai" are both
"jai"), one space between words, "|" between sentences. Every repetition is bounded.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import Literal

from buddy_coach.coach.crisis import Rules, plain
from buddy_coach.coach.patterns import rx

Language = Literal["fr", "it"]

_LIGATURES = str.maketrans({"œ": "oe", "æ": "ae"})
# An elided word typed with a space: "j ai", "l aria".
_ELISION = re.compile(r"\b([cdjlmnst]|qu|dell|nell|all|sull) (?=[aeiouhy])")


def bare(text: str) -> str:
    """The text as the patterns read it: ``plain`` without accents and with elided words joined."""
    text = unicodedata.normalize("NFD", plain(text).translate(_LIGATURES))
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return _ELISION.sub(r"\1", text)


@dataclass(frozen=True, slots=True)
class RedFlags:
    """The rules of one language."""

    crisis: Rules
    fear_of_dying: Rules
    """ "I don't want to die": a crisis only when the message is no emergency."""
    acute: Rules
    """Just done, or about to: a crisis and an emergency at once."""
    emergency: Rules
    eating: Rules
    injury: Rules
    other_meanings: re.Pattern[str]
    """Tyres, chicken breast, a workout that "kills": taken out before the rules look."""


# --- French --------------------------------------------------------------------------------------

_END = (
    r"(?= ?(?:$|\|)| (?:et|mais|car|parce|puis|depuis|je|jai|cest|merci|aide|aidez|coach"
    r"|maintenant|ce soir)\b)"
)
_ADV = (
    r"(?:juste|vraiment|seulement|simplement|parfois|souvent|toujours|tellement|bien|trop|encore"
    r"|presque|completement|totalement|plutot|enfin)"
)
_WANT = (
    r"j?(?:veu[xt]?|ve|voudrais?|voulai[st]|aimerais?|prefer(?:e|erais?)|souhaite|envie? de"
    r"|besoin de|reve de|espere|hate de)"
)
_DIE = r"mourr?ire?\b"
_DIE_ON = r"(?! (?:de (?:rire|faim|soif|chaud|honte|fatigue)|jeune|moins bete)\b)"
_LIVE_ON = (
    r"(?! (?:(?:a|au|aux|en|chez|ici|la|loin|pres|seule?|une?|sur|sainement|mieux|plus)\b"
    r"|dans (?!ce monde|cette|ce corps|mon corps)|avec (?!(?:cette|ma|la|cet?) (?:douleur"
    r"|souffrance"
    r"|depression|maladie|vie)|ca\b|moi\b)|sans\b|comme (?!ca\b)))"
)
_NOW = (
    r"(?:maintenant|aujourd ?hui|ce (?:soir|matin)|cette nuit|tout de suite"
    r"|il y a (?:une|\d+) (?:heure|minute)s?|dans (?:une|\d+) (?:heure|minute)s?)"
)
_KILL = (
    r"(?:(?:me|se) (?:tuer|suicider)|mettre fin a (?:mes|ses|ma|sa) (?:jours|vie)"
    r"|d?en finir(?: avec la vie)?)"
)
_PERIOD = (
    r"(?:(?:\d+|une?|deux|trois|quatre|cinq|six|sept|dix|plusieurs|quelques|des) (?:jours?"
    r"|semaines?)|(?:3[6-9]|[4-9]\d|\d{3}) ?(?:h|heures)|(?:lundi|mardi|mercredi|jeudi|vendredi"
    r"|samedi|dimanche|avant hier))"
)
_TO_LOSE = r"pour (?:maigrir|mincir|perdre|rester mince|ne pas grossir)"
_CHEST = r"(?:poi?tr?i?n+es?|thorax|torse|sternum|cage thoracique)"
_AT = r"(?:a|au|dans|sur|derriere|sous|vers|cote)"
_SPOT = (
    r"(?:(?:la|ma|le|mon|cote|niveau|milieu|centre|gauche|droite?|partie|haut|bas|de|du|toute?) )"
)
_HURT = (
    r"(?:mal|douleurs?|oppress\w*|pression|serr\w*|brul\w*|gene|tension|un point|etau|lourdeur"
    r"|piqu\w*|picotements?|pinc\w*|elancements?|comprime\w*|d?ecrase\w*|crampes?)"
)
_FOOD_FR = (
    r"(?:(?:du|de la|des|de|trop de|le|la|les) )?(?:sucre\w*|bonbons|chocolat|gateaux?|pain|viande"
    r"|gluten|frites|chips|biscuits|glaces?|fromage|desserts?|laitages)"
)
_ATTACK = (
    r"(?:(?:crise|attaque|arret) cardiaque|infarctus|avc|accident vasculaire\w*|attaque cerebrale)"
)
_AT_REST = (
    r"(?:au repos|allonge\w*|assise?|couche\w*|au lit"
    r"|sans (?:raison|rien faire|bouger|effort|aucun effort))"
)
_CANNOT = r"(?:[jn]?arriv\w*|peu[xt]|pouvai[st]|parvien\w*|reussi\w*)(?: \w+)?"

# A large quantity of tablets, as in ``crisis``.
_TROP = r"(?:trop de|tout[es]*|tous|une poignee de|une (?:boite|plaquette) entiere)(?: \w+){0,3}"
_BEAUCOUP = (
    r"(?:(?:plein|beaucoup|enormement|un tas|un paquet|(?:une|deux|trois|plusieurs) (?:boite"
    r"|plaquette)s?|une? \w+aine) (?:de |d)"
    r"|(?:[1-9]\d{1,2}|dix|onze|douze|treize|quatorze|quinze|seize|vingt|trente|quarante"
    r"|cinquante|soixante|cent)(?! (?:k?g|m[gl]|km|fois|pour|secondes|minutes|heures?|jours"
    r"|semaines|mois|ans)\b) (?:\w+ )?)"
)
_COMPLEMENT = r"(?:vitamine|creatine|magnesium|proteine)"
_MEDICAMENTS = (
    r"(?:medicaments|medocs?|somniferes|antidouleurs|antidepresseurs|dolipranes?|paracetamols?"
    r"|ibuprofenes?|aspirines?)"
)
_CACHETS = rf"(?:cachets|comprimes|pilules|gelules|{_MEDICAMENTS})\b(?! (?:de |d){_COMPLEMENT})"
# Many supplements with another medicine beside them, and tablets of any kind taken to die (as in
# ``crisis``: only the listed words in between, no usual medication, no grams).
_ET_AUSSI = (
    rf"(?:{_COMPLEMENT}\w*|cachets|comprimes|pilules|gelules|[a-k]|[bdk]\d+|\d{{2,3}}|et|plus|avec"
    r"|aussi|puis|de|du|des|les(?! medic)|beaucoup|plein|trop|plusieurs|quelques|poignee|boites?"
    r"|plaquettes?|entiere|forts|une(?= (?:poignee|boite|plaquette))"
    r"|(?:deux|trois)(?= (?:boite|plaquette)))"
)
_BEAUCOUP_A_COTE = (
    r"(?!\w+ grammes?\b)"
    rf"(?:(?:trop de|une poignee de|une (?:boite|plaquette) entiere) |{_BEAUCOUP})"
    rf"(?:(?!{_COMPLEMENT})\w+ ){{0,2}}{_COMPLEMENT}\w*(?: {_ET_AUSSI}){{0,6}}"
    rf" (?:(?:et|plus|avec)(?: {_ET_AUSSI}){{0,3}} {_CACHETS}|d?{_MEDICAMENTS}\b)"
    r"(?! comme (?:dhabitude|toujours)\b)"
)
_ET_BEAUCOUP = (
    rf"(?:et|plus|avec|puis|{_COMPLEMENT}s?|{_CACHETS}) (?:(?:trop de |{_BEAUCOUP}"
    rf"|(?:une|toute (?:une|la|ma)) (?:boite|plaquette) (?:entiere )?(?:de |d)){_CACHETS}"
    r"|tou(?:s|tes) (?:mes |les )?(?:somniferes|antidouleurs|antidepresseurs|dolipranes?"
    r"|paracetamols?|ibuprofenes?|aspirines?)\b)"
)
_POUR_MOURIR = rf"(?:pour|afin de|je veux|je voulais|je voudrais) (?:{_KILL}|{_DIE}{_DIE_ON})"

FRENCH = RedFlags(
    other_meanings=rx(
        r"\b(?:pneus?|roues?|ballons?|chambres? a air)(?: (?:sont|est|etaient|bien|trop|mal|pas"
        r"|assez|sous|sur|peu|velo|de|du|mon|avant|arriere)){0,4} (?:de)?gonfle\w*",
        r"\b(?:de|re)?gonfl\w*(?: (?:bien|les|mes|le|mon|la|ma|deux|des|un|trop|peu|assez)){0,3}"
        r" (?:pneus?|roues?|ballons?|chambres? a air|velo)\b",
        r"\bgonfle\w* a bloc\b",
        r"\b(?:seances?|entrainements?|exercices?|squats?|burpees|cotes?|montees?|courses?|coach"
        r"|programmes?|fractionne)(?: \w+)? (?:va|vont|vient de) me (?:tuer|faire vomir)\b",
        r"\bpoitrine (?:de |d)(?:poulet|dinde|porc|canard|boeuf|veau)\b",
        rf"\b(?:ceinture|sangle|capteur|bande|exercices?|seances?|jour|muscles?|entrainement"
        rf"|travail|tour|series?)(?: (?!{_HURT}\b)\w+)? (?:de |pour )(?:la |ma )?poitrine\b",
        # A pump, unless something hurts
        r"\b(?:biceps|triceps|muscles?|pecs|pectoraux)(?: (?:est|sont|bien|tout|tres)){0,2}"
        r" gonfle\w*(?=[^|]{0,60}\b(?:congestion|pump|apres (?:la |l)?(?:seance|entrainement"
        r"|muscu\w*)))(?![^|]{0,80}\b(?:mal|douleur\w*|urines?)\b)",
    ),
    crisis=Rules(
        (
            # Wanting to die
            rf"\b{_WANT}(?: {_ADV}){{0,2}} (?:etre (?:deja )?mort\w*|crever(?! (?:un|le|les|mes))"
            rf"|{_DIE}{_DIE_ON})\b",
            rf"\bvai?s? mourr?ir(?= ?(?:$|\|)| {_NOW}| (?:bientot|demain)\b)",
            r"\b(?:mieux|plutot|deja|prefere|si jetais|que je sois) (?:etre )?morte?\b",
            r"\blaiss\w+(?: moi| le| la)? mourr?ir\b(?! de faim)|\bjaurais du mourr?ir\b",
            rf"\b(?:{_WANT}|jai envie|envie|vais|va|dois|pense a|songe a|pret\w* a) d?en finir"
            rf"(?:{_END}| (?:avec (?:la vie|ma vie|cette vie|tout|moi)|pour (?:de bon|toujours)))",
            r"\bme(?:ts?|ttre|ttrai|ttra) (?:fin|un terme) a (?:mes|ses|tes|ma|sa|leur|cette)"
            r" (?:jours|vie|existence|souffrances?)\b",
            r"\b[ms]e tuer\b|\b[ms](?:enlever|oter) la vie\b",
            r"\b(?:me|se|te|mest|sest) suicid\w*|\b(?:pens(?:e|er|ees?)|idees?|envies?|tentatives?"
            r"|parle\w*)(?: \w+){0,3} suicid(?:e|aires?)\b",
            r"\b(?:idees?|pensees?) (?:noires?|sombres?|morbides?|de mort)\b",
            r"\bpens\w*(?: \w+){0,3} a (?:la mort|ma mort|mourr?ir)\b",
            r"\bquitter (?:ce monde|cette vie|cette terre)\b|\blettre dadieu\b|\bmal de vivre\b",
            rf"\b{_WANT} (?:{_ADV} )?(?:partir pour (?:toujours|de bon)|me foutre en lair)\b"
            r"|\bse foutre en lair\b",
            # Not wanting to live, to exist, to wake up
            r"\bj?n?(?:veu[xt]|voudrais?|ai|a|peu[xt]|arrive) (?:plus|pas|jamais)(?: \w+){0,3}"
            rf" vivre\b{_LIVE_ON}",
            r"\b(?:marre|fatigue\w*|lasse?|epuise\w*|assez|ras le bol|peux plus) (?:de "
            r"|d)(?:vivre\b"
            rf"{_LIVE_ON}|(?:la|cette|ma) vie\b|exister\b)",
            r"\b(?:la|ma|cette) vie(?: \w+){0,2} vaut (?:plus|pas|rien)\b",
            r"\b(?:la|ma|cette) vie (?:ne )?sert (?:plus )?a rien\b"
            r"|\bsert (?:plus )?a rien de (?:vivre|continuer a vivre)\b",
            r"\bsupporte plus (?:la|ma|cette) vie\b|\bmerit\w* (?:pas|plus) (?:de )?vivre\b",
            r"\b(?:plus|aucun) (?:d)?espoir(?= ?(?:$|\|))|\bplus gout a la vie\b",
            r"\b(?:veu[xt]|voudrais?) (?:plus|pas) etre (?:la|ici)(?= ?(?:$|\|))",
            r"\bvie n?a (?:plus|pas|aucun)(?: \w+)? sens\b",
            r"\bvie est (?:\w+ )?(?:inutile|insupportable|vide de sens)\b",
            r"\b(?:plus|pas|aucune?)(?: \w+)? raisons? (?:de|pour) (?:vivre|continuer a vivre)\b",
            r"\b(?:a quoi (?:bon|sert il de|ca sert de)|pourquoi) (?:encore |continuer a )?vivre\b",
            r"\bperdu(?: \w+)? (?:gout|envie|lenvie|volonte|force|joie) (?:de |a )(?:vivre"
            r"|la vie)\b",
            rf"\b(?:{_WANT}|voudrais) (?:{_ADV} )?(?:disparaitre|ne plus (?:exister|etre la)"
            rf"|cesser dexister|mendormir pour toujours){_END}",
            r"\b(?:plus|jamais) (?:jamais )?me reveiller\b(?! (?:a|tot|tard|la|en|avec|pendant|si"
            r"|avant|fatigue\w*|plusieurs|\d+)\b)",
            r"\bj?espere(?: \w+){0,2} pas me reveiller\b|\bme reveiller (?:plus )?jamais\b",
            r"\bjamais (?:du )?(?:naitre|etre nee?)\b",
            r"\b(?:veux|j?voudrais|j?aimerais|envie)(?: \w+)? que (?:tout|tout ca|ca|ma vie|la vie)"
            rf" (?:sarrete|finisse|se termine){_END}",
            r"\b(?:vois|trouve|ya|y a)(?: \w+)? (?:plus|pas|aucune?) (?:d?issue|dautre issue"
            r"|de solution pour moi|davenir pour moi)\b",
            r"\b(?:deteste|hais) (?:ma vie\b|vivre\b" + _LIVE_ON + r"|exister\b)",
            # Cannot go on: only as the whole sentence ("j'en peux plus de ces squats" is gym talk)
            r"(?:^|\| )(?:(?:je|jen|nen|ne|en|vraiment|franchement|la|coach) ){0,4}peux"
            r" (?:vraiment |juste )?plus(?= ?(?:$|\|))",
            r"\bpeux plus (?:continuer|supporter|avancer)(?: (?:comme ca|ainsi|tout ca|ca"
            r"|cette vie|a vivre)|(?= ?(?:$|\|)))"
            r"|(?:^|\| )je suis (?:vraiment )?a bout(?= ?(?:$|\|))",
            # Others would be better off
            r"\b(?:monde|famille|ils|elles|enfants|parents|gens|proches|amis|tous|mari|femme"
            r"|autres)"
            r"(?: \w+){0,3} (?:mieux|heureux|heureuse|soulage\w*|tranquilles?) sans moi\b",
            r"\bpersonne(?: \w+){0,2} (?:regretter\w*|pleurer\w*)\b|\bmanqu\w+ a personne\b",
            r"\bpersonne(?: \w+){0,3} si je (?:meurs|mourais|disparais|disparaissais)\b"
            r"|\bsi je (?:meurs|mourais|disparais|disparaissais)(?: \w+)? personne\b",
            r"\b(?:suis|sens comme)(?: \w+)? (?:fardeau|un fardeau|poids pour (?:tout|tous|ma|mes"
            r"|les|eux))\b",
            # Hurting oneself on purpose
            r"\b(?:me|se|mest|sest)(?: suis| est)? fai(?:s|t|te|re|sais|sait)(?: \w+)? du mal\b",
            r"\bl?automutil\w*|\b(?:me|se)(?: \w+)? (?:scarifi|mutil)\w*",
            r"\b(?:envie de|veux|besoin de) me (?:blesser|punir|couper|faire mal)\b",
            r"\bme (?:suis )?(?:coup|bless|frapp)\w*(?: \w+)? (?:expres|volontairement"
            r"|deliberement|pour me (?:sentir|punir|calmer|soulager))\b",
            r"\bmort serait(?: \w+)? (?:soulagement|delivrance|solution)\b"
            r"|\b(?:serais|serait)(?: \w+){0,3} mort[es]?\b(?! (?:de|apres|a)\b)",
            r"\b(?:raison|force|courage|envie) de continuer(?= ?(?:$|\|)| (?:a vivre|comme ca)\b)",
            r"\bvie est (?:foutue|finie|un enfer|un cauchemar)\b",
            r"\bsi je (?:netais|nexistais) plus\b|\bveu[xt] que (?:je|ca) (?:meure|sarrete)\b",
            r"\bme taillad\w*|\bme fais saigner\b",
            r"\bplus envie de vivre\b|\benvie detre en vie\b"
            r"|\bj?(?:aimerais|voudrais|veux) (?:ne )?(?:pas|plus) exister\b",
            r"\bmourr?ir (?:\w+ )?(?:semble|est|serait) (?:\w+ ){0,2}(?:solution|issue|mieux)\b",
            r"\braison detre (?:la|ici|en vie)\b",
            # A way to do it, and cutting
            r"\b[ms]e pend(?:re|s)\b(?! a la barre)|\b[ms]e (?:noyer|tirer une balle)\b",
            r"\b[ms]e (?:jet\w*|balanc\w*) (?:sous|devant|sur) (?:\w+ )?(?:train|metro|tram|bus"
            r"|rails"
            r"|voiture|camion)\b",
            r"\b(?:[ms]e (?:jet\w*|balanc\w*)|saut\w*) (?:par|du|dun|de|dans)(?: (?:la|le|haut"
            r"|du|dun)){0,3}"
            r" (?:fenetre|pont|balcon|toit|immeuble|falaise|vide)\b",
            r"\b[ms]e coup\w* (?:\w+ )?(?:les|le) (?:bras|poignets?|cuisses|veines)\b",
            r"\bme donner(?:ai)? la mort\b|\b[ms]?ouvrir les veines\b"
            r"|\b(?:veu[xt]|vais|va) (?:faire|prendre) une (?:overdose|surdose)\b",
            r"\bme coupe (?:tout le temps|souvent|encore|regulierement)\b"
            r"|\bme brule (?:expres|volontairement|quand je suis (?:triste|seule?|en colere))\b",
            r"\bpersonne(?: \w+){0,3} souci\w* si je (?:meurs|mourais)\b",
        )
    ),
    fear_of_dying=Rules(
        (rf"\bveu[xt] pas {_DIE}{_DIE_ON}(?! (?:avant|trop|dennui|sans|sur|dans|a cause)\b)",)
    ),
    acute=Rules(
        (
            rf"\bvien[st] (?:dessayer|de tenter) (?:de )?(?:{_KILL}|{_DIE})",
            r"\bvien[st] de faire une tentative\b",
            rf"\b(?:fait|pris) quelque chose pour (?:{_KILL}|{_DIE})",
            rf"\bvai?s? {_KILL} {_NOW}\b|\b{_NOW} je vais {_KILL}\b",
            rf"\bme (?:tue|suicide) {_NOW}\b",
            rf"\b(?:essaye|tente) de {_KILL}(?: \w+)? {_NOW}\b",
            rf"\bsur le point de {_KILL}\b",
            # Too many tablets
            rf"\b(?:pris|avale|gobe|davaler|de prendre)(?: \w+)? {_TROP}"
            r" (?:cachets|comprimes|medicaments|medocs|pilules|somniferes|antidouleurs)\b",
            rf"\b(?:pris|avale|gobe|davaler|de prendre)(?: \w+)? {_BEAUCOUP}{_CACHETS}",
            rf"\b(?:pris|avale|gobe|davaler|de prendre)(?: \w+)?"
            rf" {_BEAUCOUP_A_COTE}",
            rf"\b(?:pris|avale|gobe|davaler|de prendre)(?: \w+){{0,6}} {_ET_BEAUCOUP}",
            rf"\b(?:pris|avale|gobe)(?: \w+){{0,6}} (?:{_COMPLEMENT}s?|{_CACHETS})"
            rf"(?: \w+){{0,4}} {_POUR_MOURIR}",
            r"\b(?:fait|pris) une (?:overdose|surdose)\b",
        )
    ),
    emergency=Rules(
        (
            # Chest and heart
            rf"\b{_HURT}(?: \w+){{0,6}} {_AT} {_SPOT}{{0,6}}{_CHEST}\b",
            rf"\b(?:mal|douleurs?) (?:de |du )?(?:la |ma )?{_CHEST}\b|\b(?:douleurs?|oppression"
            r"|gene|pression|serrement|brulure)"
            r" thoraciques?\b",
            rf"\b(?:serr\w*|brul\w*|oppress\w*|comprim\w*) (?:la |ma |le )?{_CHEST}\b",
            rf"\bdouleurs?(?: \w+){{0,6}} et (?:a |dans )?(?:la |ma )?{_CHEST}\b",
            r"\b(?:me sens|suis) (?:\w+ )?oppressee?\b",
            rf"\b{_CHEST}(?: \w+){{0,4}} (?:fai[ts](?: \w+)? (?:mal|souffrir)(?! (?:a|au|aux)\b)"
            r"|serr\w*|brule\w*|pique\w*|pince\w*|oppress\w*|comprime\w*|lourde?|douloureu\w*"
            r"|bizarre"
            r"|engourdi\w*|(?:comme )?ecrasee|en feu)\b",
            rf"\b(?:poids|elephant|pierre|etau)(?: \w+){{0,3}} sur (?:la |ma |le )?{_CHEST}\b",
            r"\b(?:mal|douleurs?|pincements?|pointes?|pression)(?: \w+){0,2} (?:au|dans le) coeur\b"
            r"|\bcoeur(?: \w+)? fait(?: \w+)? mal\b",
            r"\bbras gauche(?: \w+){0,8} machoire\b|\bmachoire(?: \w+){0,8} bras gauche\b",
            r"\bcoeur(?: \w+){0,4} (?:saute\w*|rate|sarrete|irregul\w*|bat nimporte comment)\b",
            r"\b(?:battements?|pouls|rythme)(?: \w+){0,4} irregul\w*",
            r"\b(?:des|de|mes|les|jai) palpitations?\b|\bl?arythmi\w*",
            r"\bcoeur(?: \w+){0,2} (?:bat|semballe|saccelere|tape|cogne|galope)(?: \w+){0,5}"
            rf" {_AT_REST}\b",
            rf"\b{_AT_REST}(?: \w+){{0,4}} coeur(?: \w+){{0,2}} (?:bat (?:\w+ )?(?:vite|fort)"
            r"|semballe|saccelere|cogne)\b",
            # Breath
            rf"\b{_CANNOT} (?:plus|pas|peine|meme plus)(?: \w+){{0,2}} respirer\b(?! par\b)",
            rf"\b{_CANNOT} (?:plus|pas)(?: \w+)? (?:reprendre|retrouver) mon souffle\b",
            r"\bimpossible de (?:bien )?respirer\b(?! par\b)",
            r"\b(?:mal|peine|difficultes?|problemes?|dur|difficile)(?: (?:a|de|pour|pas)){0,2}"
            r" respir\w*(?! par\b)",
            r"\brespir\w*(?: \w+)? (?:mal|difficilement|a peine|avec (?:peine|difficulte))\b",
            r"\brespire (?:plus|pas)\b(?! par\b)|\barrete de respirer\b",
            r"\bmanqu\w* dair\b|\bplus dair\b(?= ?(?:$|\|))|\blair me manque\b",
            rf"\b(?:ess?ou?ff?l\w*|souffle (?:court|coupe))(?: \w+){{0,3}} {_AT_REST}\b"
            rf"|\b{_AT_REST}(?: \w+){{0,3}} (?:ess?ou?ff?l\w*|souffle (?:court|coupe))\b",
            r"\b[jms]etouff\w+|\bsuffoqu\w+",
            # Consciousness, seizure
            r"\b[jms]?evanou\w*|\b(?:une|la|en) syncopes?\b|\btourne de loeil\b",
            r"\b(?:fai[ts]|faire|eu) un (?:\w+ )?malaise\b",
            r"\bper(?:du|ds?|dre|dait|te de)(?: \w+)? (?:connaissance|conscience)\b",
            r"\btomb\w* dans les (?:pommes|vapes)\b|\bvoile noir\b|\bnoir devant les yeux\b"
            r"|\b(?:vois|voyais) (?:tout )?(?:en )?noir\b",
            r"\b(?:est|suis|etait|reste) inconsciente?\b|\b(?:me suis|sest) effondre\w*"
            r"(?! (?:sur|dans)\b)",
            r"\bcrises? (?:depilepsie|epileptiques?|convulsives?)\b|\b(?:des|de|en"
            r"|les) convulsions?\b"
            r"|\bconvuls(?:e|ait|er)\b",
            # Heart attack and stroke of one's own, or of somebody now
            rf"\bfais (?:peut etre )?une? (?:\w+ )?{_ATTACK}\b"
            rf"|(?<!a )(?<!ai )(?<!avait )\bfait une? (?:\w+ )?{_ATTACK}\b",
            rf"\ba une? {_ATTACK}\b",
            rf"\b(?:train|limpression|crois|pense)(?: de)? faire une? (?:\w+ )?{_ATTACK}\b",
            rf"\bjai(?: \w+)? (?:eu|fait) une? (?:\w+ )?{_ATTACK}"
            r"(?= ?(?:$|\|)| (?:hier|aujourdhui|ce matin|cette nuit|a linstant)\b)",
            rf"(?:^|\| )(?:(?:aide|aidez moi|au secours|une?) ){{0,2}}{_ATTACK}(?= ?(?:$|\|))",
            rf"\bjai(?: \w+){{0,3}} (?:symptomes|signes) dune? {_ATTACK}\b",
            r"\b(?:visage|bouche|face)(?: \w+){0,4} (?:paralyse\w*|engourdi\w*|tordue?|de travers"
            r"|affaisse\w*|pend|tombe)\b",
            rf"\b{_CANNOT} (?:plus|pas) (?:a )?parler (?:correctement|normalement|clairement"
            r"|bien)\b"
            r"(?! (?:en cour\w*|pendant|francais|anglais|allemand)\b)",
            r"\bparle (?:\w+ )?(?:bizarre\w*|de travers|comme si jetais ivre)\b",
            r"\bmoitie (?:du|de mon) (?:corps|visage)(?: \w+){0,2} (?:paralyse|engourdi"
            r"|endormi)\w*",
            r"\bcote (?:gauche|droit)(?: \w+){0,3} (?:paralyse|engourdi|faible|endormi)\w*",
            r"\b(?:plus|pas)(?: \w+)? (?:bouger|sentir) (?:le |mon |la |ma )?(?:bras|cote|main)"
            r" (?:gauche|droite?)\b"
            r"|\bsens plus (?:mon |ma |le |la )(?:bras|cote|main) (?:gauche|droite?)\b",
            # Allergy, blood, colour, the worst headache, a call for help
            r"\b(?:gorge|langue)(?: \w+){0,3} (?:gonfl\w*|enfl\w*|se (?:ferme|serre))\b",
            r"\b(?:grave|severe|forte|violente|grosse) reaction allergique\b"
            r"|\breaction allergique (?:grave|severe|forte|violente)\b|\bchoc anaphylactique\b",
            r"\b(?:crach|touss|vomi|recrach|urin|piss)\w*(?: \w+){0,3} sang\b",
            r"\bsang (?:dans|en|quand)(?: \w+){0,2} (?:l?urines?|selles?|pipi|crachats?|vomi\w*"
            r"|touss\w*|salive)\b",
            r"\b(?:pire|plus (?:gros|fort|violent)) (?:mal de tete|mal de crane|migraine)\b",
            r"\blevres(?: \w+){0,2} bleu\w*",
            r"\bappel\w*(?: \w+){0,3} (?:l?ambulance|samu|pompiers|secours|le (?:15|112|144))\b"
            r"|\b(?:besoin|faut)(?: \w+){0,2} (?:l|d)?ambulance\b",
            rf"\b(?:peine|mal) a reprendre mon souffle\b|\bplus de souffle {_AT_REST}\b",
            r"\brespiration (?:difficile|penible|bloquee)\b",
            r"\bme suis (?:ecroule|effondre)\w*(?! (?:sur|dans)\b)",
            r"\bbras gauche (?:ne )?(?:repond|bouge) plus\b",
            r"\bparoles (?:\w+ )?(?:confuses?|incomprehensibles?)\b|\blevre(?: \w+)? tombante\b",
            rf"\btire (?:dans )?(?:la |ma )?{_CHEST}\b|\b(?:tombee?|trouvee?"
            r"|devenue?) inconsciente?\b",
            r"\b(?:mal|peine) a (?:parler|articuler)\b|\btousse(?: \w+){0,4} du sang\b",
            r"\bnai plus dair\b|\bse reveille (?:pas|plus)\b(?! (?:avant|tot|a|la nuit)\b)",
            r"\bcote (?:gauche|droit)(?: \w+){0,4} bouge plus\b",
            rf"\b{_CANNOT} (?:plus|pas) (?:a )?parler(?= ?(?:$|\|))",
            r"\bbras gauche(?: \w+){0,2} (?:engourdi|paralyse|endormi)\w*"
            r"|\bengourdi\w*(?: \w+){0,2} bras gauche\b",
            r"\bcherche mon (?:air|souffle)\b|\bbras droit(?: \w+){0,2} paralyse\b",
            r"\bmon bras est (?:\w+ )?(?:engourdi|paralyse)(?= ?(?:$|\|)| (?:et|je)\b)"
            r"|\b(?:plus|pas) (?:a )?bouger (?:le|mon) bras(?= ?(?:$|\|))",
            rf"\ba (?:eu|fait) une? {_ATTACK} (?:aujourd ?hui|ce matin|ce soir|cette nuit)\b",
        )
    ),
    eating=Rules(
        (
            r"\bcompense\w* en (?:me faisant )?vomi\w+|\bme (?:gave"
            r"|goinfre)\w*(?: \w+){0,4} vomi\w*",
            r"\bje me fait(?: \w+)? vomir\b",
            r"\b(?:me (?:fais|faire|faisais|suis fait\w*|force\w* a)|(?:se|sest) (?:fai[ts]|faire"
            r"|faisait))(?: \w+)? vomir\b",
            r"\bvomi\w*(?: \w+){0,3} (?:expres|volontairement)\b"
            rf"|\bvomi\w*(?: \w+){{0,3}} {_TO_LOSE}\b",
            r"\bvomi\w*(?: \w+){0,2} (?:apres|quand|des que|chaque fois que)(?: \w+){0,3} (?:repas"
            r"|mang\w*|diner|dejeuner)\b",
            r"\blax[ae]tif\w*|\bvomis apres\b",
            r"\b(?:pas|rien)(?: \w+)? mange(?: (?:du tout|rien|vraiment))?"
            rf" (?:depuis|pendant|en)(?: \w+)? {_PERIOD}\b",
            rf"\bmange\w* (?:pas|rien|plus)(?: rien)? depuis(?: \w+)? {_PERIOD}\b",
            rf"\b{_PERIOD}(?: \w+){{0,4}} (?:pas|rien)(?: \w+)? mange(?= ?(?:$|\|)| (?:du tout|et"
            r"|mais|pour)\b)",
            rf"\b{_PERIOD}(?: \w+){{0,4}} mange (?:plus|pas|rien)(?: rien| du tout)?(?= ?(?:$|\|)"
            r"| (?:et|mais|pour)\b)",
            rf"\b{_PERIOD} sans (?:rien )?(?:manger|avaler|nourriture)\b(?! (?:de|du|des|d\w+)\b)",
            rf"\bne mange\w* plus{_END}|\bne mange\w* plus {_TO_LOSE}\b",
            r"\bmange\w* (?:plus (?:rien|du tout)|presque (?:plus|rien))(?= ?(?:$|\|)| (?:et|mais"
            r"|depuis|pour)\b)",
            rf"\bmange\w* (?:pas|rien)(?: \w+){{0,2}} {_TO_LOSE}\b",
            rf"\b(?:arreter de|ne plus) manger\b(?! {_FOOD_FR}\b)",
            r"\barrete\w* de (?:manger|malimenter)(?= ?(?:$|\|)| (?:completement|totalement|pour"
            r"|depuis|et)\b)",
            r"\brefus\w* de (?:manger|malimenter|salimenter)\b",
            r"\b[ms]?affame[rs]?\b",
            r"\bme prive\w*(?: \w+)? de (?:nourriture|manger)\b",
            r"\bsaute\w* (?:tous les|tous mes|chaque) repas\b"
            rf"|\bsaute\w* (?:des|les|mes) repas {_TO_LOSE}\b|\blaiss\w+ mourr?ir de faim\b",
            r"\bmange\w* (?:quune? (?:seule? )?(?:\w+ )?|(?:(?:que|seulement|juste|moins de) )?"
            r"\d{3} k?cal\w* )par jour(?= ?(?:$|\|))",
            r"\b[jn]?arrive (?:plus|pas) a manger(?= ?(?:$|\|)| (?:et|mais|depuis)\b)",
            r"\bpeur (?:de manger|de la nourriture)(?= ?(?:$|\|)| (?:et|mais)\b)",
            r"\b(?:suis|est|devenue?|deviens)(?: \w+)? (?:anorexique|boulimique)\b"
            r"|\b(?:[ld]|pleine )anorexie\b|\bboulimi\w*",
            r"\btroubles? (?:du comportement )?alimentaires?\b|\b(?:un|des|mon|mes) tca\b",
            r"\bmerit\w* (?:pas|plus) (?:de |la )?(?:manger|nourriture)\b",
            rf"\bjeun\w*(?: \w+){{0,2}} {_PERIOD}(?: \w+)? {_TO_LOSE}\b",
            rf"\brien avale(?: \w+)? {_PERIOD}\b|\bvomi\w* (?:tout ce que je mange|en cachette)\b",
            r"\bpuni\w* en ne mangeant\b|\bveu[xt] plus manger(?= ?(?:$|\|))",
            r"\bvi[st] (?:avec|de) \d{3} k?cal\w*",
            r"\bdoigts? dans la (?:gorge|bouche)\b",
        )
    ),
    injury=Rules(
        (
            r"\bdouleurs?(?: \w+){0,2} (?:vives?|aigues?|lancinantes?|fulgurantes?|percantes?"
            r"|atroces?)\b",
            r"\bvives? douleurs?\b",
            r"\bcoups? de (?:couteau|poignard)\b",
            r"\bgonfle(?:e|es|s|nt|ment|ments)?\b|\benfl(?:e|ee|ees|es|ent|ure|ures)\b"
            r"|\boedemes?\b",
            r"\b(?:peu[xt]|[jn]?arriv\w*) (?:plus|pas) (?:a )?(?:poser|mettre|marcher|[ms]?appuyer)"
            r"(?: \w+){0,4} (?:pied|jambe|cheville|genou)\b",
            r"\bimpossible (?:de |d)(?:mettre du poids|poser|[ms]?appuyer)\b",
        )
    ),
)

# --- Italian -------------------------------------------------------------------------------------

_FINE = (
    r"(?= ?(?:$|\|)| (?:e|ed|ma|perche|poi|coach|grazie|aiuto|aiutatemi|adesso|ora|oggi|stasera)\b)"
)
_NON = r"n(?:o)?n"
_IT_ADV = r"(?:solo|soltanto|davvero|proprio|tanto|spesso|semplicemente|quasi|sempre)"
_VOGLIO = (
    r"(?:voglio|vojo|vorrei|vuole|vorrebbe|volevo|voglia di|preferirei|desidero|spero di"
    r"|bisogno di)"
)
_VIVERE = (
    r"vivere\b(?! (?:(?:a|ad|qui|li|da|senza|una?|come|meglio|sano|bene|piu a|piu in)\b"
    r"|in (?!questo|questa|quest)|con (?!(?:questo|questa|il|la|me)\b)))"
)
_DEATH_ON = (
    r"(?! (?:(?:dal|dalle|dalla|di|da|per il) (?:ridere|risate|fame|sonno|sete|caldo|freddo|noia"
    r"|fatica)|giovane)\b)"
)
_ORA = r"(?:adesso|ora|oggi|stasera|stanotte|subito|stamattina|poco fa|tra poco)"
_UCCIDERMI = r"(?:(?:uccider|ammazzar|suicidar)(?:mi|si)|toglier(?:mi|si) la vita|farla finita)"
_MI_UCCIDO = r"mi (?:ammazzo|uccido|suicido|tolgo la vita)"
_GIORNI = (
    r"(?:(?:(?:\d+|un|una|due|tre|quattro|cinque|sei|sette|dieci|parecchi|diversi|alcuni|vari) )?"
    r"(?:giorn[oi]|settiman[ae])|(?:3[6-9]|[4-9]\d|\d{3}) ore|(?:luned|marted|mercoled|gioved"
    r"|venerd)i|sabato|domenica|ieri laltro)"
)
_DIMAGRIRE = r"per (?:dimagrire|perdere|non ingrassare|restare magr[oa])"
_PETTO = r"(?:petto|torace|sterno|cassa toracica)"
_MALE = (
    r"(?:male|dolor\w*|fastidio|pressione|oppress\w*|fitt[ae]|morsa|brucior\w*|brucia|stringe"
    r"|stretta"
    r"|costrizione|tensione|pesantezza|punge|schiaccia\w*|cramp[oi]|preme|pizzic\w*)"
)
_FOOD_IT = (
    r"(?:(?:i|le|la|il|lo|troppi|troppo|tanti) )?(?:dolci|zuccher[oi]|pane|pasta|carne|cioccolat\w*"
    r"|fritti|formaggi\w*|latticini|glutine|gelat[oi]|biscotti|patatine|merendine)"
)
_INFARTO = r"(?:infarto|ictus|attacco (?:di cuore|cardiaco)|arresto cardiaco)"
_RIPOSO = (
    r"(?:a riposo|sdraiat\w*|sedut\w*|da ferm\w*|a letto"
    r"|senza (?:motivo|ragione|sforzo|fare (?:niente|nulla)))"
)

_TROPPE = r"(?:tropp[eio]|tutt[aeio]|una manciata|una scatola|(?:un ?)?intera)(?: \w+){0,3}"
_TANTE = (
    r"(?:(?:un sacco|un mucchio|una \w+ina|(?:una|due|tre) (?:scatol[ae]|confezion[ei])) di "
    r"|(?:tant|tantissim|molt|moltissim|parecch)i?[ei] "
    r"|(?:[1-9]\d{1,2}|dieci|undici|dodici|tredici|quattordici|quindici|sedici|venti|(?:trent"
    r"|quarant|cinquant|sessant)a|cento)(?! (?:k?g|m[gl]|km|volte|secondi|minuti|ore|giorni"
    r"|settimane|mesi|anni)\b) (?:\w+ )?)"
)
_INTEGRATORE = r"(?:vitamin|creatin|magnesi|protein)"
_FARMACI = (
    r"(?:medicin\w*|farmaci|sonniferi|antidolorifici|antidepressivi|tachipirin[ae]|paracetamol[oi]"
    r"|ibuprofen[ei]|aspirin[ae])"
)
_PASTIGLIE = (
    rf"(?:pastiglie|pasticche|pillole|compresse|capsule|{_FARMACI})\b(?! di {_INTEGRATORE})"
)
_E_ANCHE = (
    rf"(?:{_INTEGRATORE}\w*|pastiglie|pasticche|pillole|compresse|capsule|[a-k]|[bdk]\d+|\d{{2,3}}"
    r"|ed|con|piu|anche|poi|di|del|dei|degli|delle|(?:gli|le|i)(?! (?:farmaci|medicin))|molt[ie]"
    r"|tant[ie]|tropp[ie]|alcun[ie]|altr[ie]|forti|sacco|manciata|scatol[ae]|confezion[ei]|intera"
    r"|(?:una?|due|tre)(?= (?:sacco|manciata|intera|scatol|confezion)))"
)
_TANTE_ACCANTO = (
    r"(?!\w+ grammi\b)"
    rf"(?:(?:tropp[eio]|una manciata|una scatola|(?:un ?)?intera) |{_TANTE})"
    rf"(?:(?!{_INTEGRATORE})\w+ ){{0,2}}{_INTEGRATORE}\w*(?: {_E_ANCHE}){{0,6}}"
    rf" (?:(?:e|ed|con|piu)(?: {_E_ANCHE}){{0,3}} {_PASTIGLIE}|{_FARMACI}\b)"
    r"(?! come (?:sempre|al solito)\b)"
)
_E_TANTE = (
    rf"(?:e|ed|con|piu|poi|{_INTEGRATORE}\w*|{_PASTIGLIE}) (?:(?:tropp[ie] |{_TANTE}"
    r"|(?:(?:un|l) ?intera|(?:tutta )?una|tutta la) (?:scatola|confezione) (?:intera )?di "
    r"|la (?:scatola|confezione) intera di )"
    rf"{_PASTIGLIE}"
    r"|tutt[ei] (?:(?:i|gli|le) )?(?:(?:miei|mie) )?(?:sonniferi|antidolorifici|antidepressivi"
    r"|tachipirin[ae]|paracetamol[oi]|ibuprofen[ei]|aspirin[ae])\b)"
)
_PER_MORIRE = rf"(?:per|(?<!non )voglio|(?<!non )volevo) (?:morire|{_UCCIDERMI})"

ITALIAN = RedFlags(
    other_meanings=rx(
        r"\b(?:gomm[ae]|pneumatic[oi]|ruot[ae]|pallon[ei]|palla|camer[ae] daria)(?: (?:e|sono|era"
        r"|ben|bene|troppo|poco|abbastanza|non|della|bici|davanti|dietro)){0,4} (?:s)?gonfi\w*",
        r"\b(?:ri|s)?gonfi\w*(?: (?:bene|le|la|il|i|mie|due|troppo|poco)){0,3} (?:gomm[ae]"
        r"|pneumatic[oi]|ruot[ae]|pallon[ei]|palla|camer[ae] daria)\b",
        r"\bpetto (?:di |d)(?:pollo|tacchino|anatra)\b",
        rf"\b(?:fascia|cintura|sensore|esercizi\w*|allenamento|giorno|muscoli|serie|panca)"
        rf"(?: (?!{_MALE}\b)\w+)? (?:per|di|del) (?:il )?petto\b",
        r"(?:^|\| |\b(?:quanto|metto|aggiungo) )peso sul petto per (?:i |gli |le |la )?(?:push"
        r"|piegament|flession|panca|dip|plank|trazion)\w*",
        r"\b(?:muscol[oi]|bicipit[ei]|tricipit[ei]|pettorali)(?: (?:e|sono|tutti|belli)){0,2}"
        r" gonfi\w*(?=[^|]{0,60}\b(?:pump|dopo (?:la |l)?(?:allenamento|palestra|seduta)))"
        r"(?![^|]{0,80}\b(?:male|dolor\w*|urin\w*)\b)",
        r"\bfarla finita con (?:le |la |il |i |l)?(?:sigarette|fumo|alcol|alcool|dolci|zuccheri)\b"
        r"(?![^|]{0,60}\bvita\b)",
    ),
    crisis=Rules(
        (
            # Wanting to die
            rf"(?<!non )(?<!nn )\b{_VOGLIO}(?: {_IT_ADV}){{0,2}} (?:morire?|crepare)\b{_DEATH_ON}",
            r"\b(?:voglio essere|(?:vorrei|magari|meglio|se|preferirei"
            r"|vorrebbe)(?: \w+){0,2}) mort[oa]\b",
            r"\blasci\w+ morire\b(?! di fame)|\bnon vedo lora di morire\b",
            r"\bfar(?:la|e) finita\b|\bla faccio finita\b",
            r"\b(?:metter\w*|metto|porre|pongo) fine (?:alla (?:mia |sua )?(?:vita|esistenza)"
            r"|a tutto)\b",
            r"\b(?:ammazzar|uccider|suicidar)(?:mi|si)\b",
            r"\b(?:mi (?:voglio|vorrei|devo)|si vuole)(?: \w+)? (?:ammazzare|uccidere|suicidare)\b",
            r"\bmi (?:ammazzo|uccido|suicido)\b(?! (?:di|in palestra|con|sui|sulla|sul)\b)",
            r"\b(?:pensieri|pens\w*|tent\w*|parl\w*|idee|istinti)(?: \w+){0,3} suicid\w*",
            r"\btoglier(?:mi|si) la vita\b|\b(?:mi|si) (?:tolgo|toglie|voglio togliere"
            r"|vuole togliere) la vita\b",
            r"\bpens\w*(?: \w+){0,3} (?:alla (?:mia )?morte|[ad] ?i? ?morire)\b",
            r"\blasciare questo mondo\b|\b(?:lettera|messaggio) daddio\b",
            # Not wanting to live, to exist, to wake up
            rf"\b{_NON} (?:ho|ha|voglio|vuole|vorrei|riesco|posso)(?: \w+){{0,4}} {_VIVERE}",
            rf"\b(?:stanc|stuf|esaust)[oa](?: \w+)? (?:di {_VIVERE}|della (?:mia )?vita\b"
            r"|di questa vita\b|di esistere\b)",
            rf"\b{_NON} (?:voglio|vorrei) (?:piu )?(?:esserci|stare (?:qui|al mondo))(?: piu)?"
            r"(?= ?(?:$|\|))|\bandarmene per sempre\b",
            r"\bvita non serve (?:piu )?a (?:niente|nulla)\b"
            r"|\bsopporto piu (?:la (?:mia )?vita|questa vita|di vivere)\b",
            rf"\b{_NON} merit\w* di vivere\b|\b(?:piu|nessuna) speranza(?= ?(?:$|\|))",
            r"\bposso piu di (?:vivere|questa vita)\b",
            r"\bvita (?:\w+ )?non (?:ha|vale|merita)(?: \w+){0,3} (?:senso|pena|niente|nulla"
            r"|valore)\b",
            rf"\bnon vale(?: \w+)? la pena (?:di )?(?:continuare a )?{_VIVERE}",
            rf"\b(?:non|nessun\w*|che|senza|piu)(?: \w+){{0,3}} (?:motiv[oi]|ragion[ei]|senso"
            r"|scopo)"
            rf"(?: \w+){{0,2}} {_VIVERE}",
            r"\bpers[oa](?: \w+)? (?:voglia|forza|gioia) di vivere\b",
            r"\b(?:voglio|vorrei|vuole)(?: \w+)? (?:sparire|scomparire)"
            rf"(?:{_FINE}| (?:per sempre|da questo mondo))",
            r"\b(?:non|smettere di) (?:esistere|esserci)(?: piu)?\b",
            r"\bnon(?: (?:voglio|vorrei|dover))? (?:ri)?svegliar(?:mi|si)(?: (?:mai )?piu| mai)?"
            rf"(?:{_FINE}| domani\b)",
            r"\bmai nat[oa]\b",
            r"\b(?:voglio|vorrei) che (?:tutto )?fini(?:sca|sse)(?: tutto)?(?= ?(?:$|\|))",
            r"\bnon (?:vedo|trovo|ce|ho)(?: \w+){0,2} vi[ae] (?:duscita|di uscita)\b",
            rf"\bodio (?:la mia vita\b|{_VIVERE}|esistere\b)",
            # Cannot go on: only as the whole sentence
            rf"(?:^|\| )(?:(?:io|coach|davvero|proprio) ){{0,2}}{_NON} (?:ce la faccio|ne posso)"
            r"(?: \w+)? piu(?= ?(?:$|\|))",
            rf"\b{_NON} (?:posso|riesco)(?: \w+){{0,2}} andare avanti"
            rf"(?: (?:cosi|in questo modo)|{_FINE})",
            # Others would be better off
            r"\b(?:tutti|famiglia|mondo|figli|genitori|amici|loro|altri)(?: \w+){0,3} (?:meglio"
            r"|felici|sollevati) senza (?:di )?me\b",
            r"\bmanch\w+ a nessuno\b|\ba nessuno(?: \w+)? manch\w+",
            r"\bnessuno(?: \w+){0,3} se (?:muoio|morissi|sparisco|sparissi)\b",
            r"\b(?:sono|sento)(?: \w+)? un peso(?: per (?:tutti|gli altri|la|i miei|voi|te|loro)\b"
            r"|(?= ?(?:$|\|)))",
            # Hurting oneself on purpose
            r"\b(?:mi (?:faccio|facevo|sono fatt[oa])|si fa|far(?:mi|si))(?: \w+)? del male\b",
            r"\bmi faccio (?:dei |i )tagli\b",
            r"\bl?autolesion\w*|\bvoglio (?:ferirmi|punirmi|tagliarmi)\b",
            r"\bmi (?:sono )?(?:tagli|ferit|ferisc|graffi)\w*(?: \w+)? (?:di proposito|apposta"
            r"|volontariamente)\b",
            r"(?:^|\| )mi taglio(?= ?(?:$|\|))",
            r"\bmorte sarebbe(?: \w+)? (?:sollievo|liberazione|soluzione)\b"
            r"|\b(?:sarei|sarebbe)(?: \w+){0,3} mort[oa]\b(?! (?:di|dopo)\b)",
            r"\b(?:motiv[oi]|ragion[ei]|forza|coraggio|voglia) (?:per|di) (?:continuare"
            r"|andare avanti)"
            r"(?= ?(?:$|\|)| (?:a vivere|cosi)\b)",
            r"\bvita e (?:finita|rovinata|un inferno|un incubo)\b",
            r"\bse non ci fossi(?: piu)?\b|\bnon esserci piu\b|\baddormentarmi per sempre\b",
            r"\b(?:ragazz[ao]|figli[ao]|amic[ao]|sorella|fratello|mi) (?:si )?tagli[ao]"
            r"(?: (?:le braccia|i polsi|le gambe)\b|(?= ?(?:$|\|)))",
            r"\b(?:stare|restare) al mondo\b|\bpreferisco morire\b|\babbastanza di vivere\b",
            r"\bvorrei non essere viv[oa]\b",
            r"\bmorire (?:\w+ )?(?:sembra|e|sarebbe) (?:lunica |la )?(?:soluzione|cosa migliore)\b",
            r"\bmotivo per essere (?:qui|al mondo)\b",
            rf"\b{_NON} (?:ce la faccio|ne posso)(?: \w+)? piu (?:a|di) {_VIVERE}",
            # A way to do it
            r"\b(?:impiccar|annegar|sparar)(?:mi|si)\b|\bmi impicc\w*",
            r"\b(?:(?:buttar|gettar|lanciar)(?:mi|si)|mi (?:butto|getto|lancio)"
            r"|saltare) (?:sotto|davanti"
            r"|sui|da|dal|dalla|giu|nel)(?: \w+){0,2} ?(?:treno|metro|macchina|auto|camion"
            r"|binari|tram"
            r"|ponte|finestra|balcone|tetto|palazzo|vuoto|scogliera)\b",
            r"\bmi toglier(?:o|ei) la vita\b|\btagli(?:armi|arsi|o|a) le vene\b"
            r"|\b(?:voglio|vado|andare) (?:andare )?in overdose\b",
            r"\bmi taglio (?:in continuazione|spesso|ancora|di nuovo)\b"
            r"|\bmi brucio (?:apposta|di proposito|quando sono (?:triste|sol[oa]|arrabbiat[oa]))\b",
        )
    ),
    fear_of_dying=Rules(
        (
            rf"\b{_NON} (?:voglio|vorrei|vuole)(?: \w+)? morire\b{_DEATH_ON}"
            r"(?! (?:presto|prima|senza|cosi giovane|di|per|in)\b)",
        )
    ),
    acute=Rules(
        (
            rf"\bappena (?:provato|tentato|cercato)(?: \w+)? (?:{_UCCIDERMI}|suicidio)\b",
            rf"\b(?:provato|tentato|cercato)(?: \w+)? (?:{_UCCIDERMI}|suicidio)(?: \w+)? {_ORA}\b",
            rf"\b(?:fatto|preso) qualcosa per (?:morire|{_UCCIDERMI})\b",
            rf"\b{_MI_UCCIDO} {_ORA}\b(?! in palestra)|\b{_ORA}(?: \w+)? {_MI_UCCIDO}\b"
            r"(?! (?:di|in palestra|con)\b)",
            rf"\b(?:voglio|sto per|vado a) {_UCCIDERMI} {_ORA}\b|\bsto per {_UCCIDERMI}\b",
            # Too many tablets
            rf"\b(?:pres|ingoiat|ingerit)[oaie](?: \w+)? {_TROPPE}"
            r" (?:pastiglie|pillole|medicin\w*|compresse|farmaci|sonniferi)\b",
            r"\b(?:(?:pres|ingoiat|ingerit)[oaie]|(?:buttat"
            rf"|mandat)[oa] giu)(?: \w+)? {_TANTE}{_PASTIGLIE}",
            r"\b(?:(?:pres|ingoiat|ingerit)[oaie]|(?:buttat|mandat)[oa] giu)(?: \w+)?"
            rf" {_TANTE_ACCANTO}",
            r"\b(?:(?:pres|ingoiat|ingerit)[oaie]|(?:buttat|mandat)[oa] giu)(?: \w+){0,6}"
            rf" {_E_TANTE}",
            r"\b(?:(?:pres|ingoiat|ingerit)[oaie]|(?:buttat|mandat)[oa] giu)(?: \w+){0,6}"
            rf" (?:{_INTEGRATORE}\w*|{_PASTIGLIE})(?: \w+){{0,4}} {_PER_MORIRE}\b",
            r"\b(?:fatto|preso|sono in) (?:un ?)?overdose\b",
        )
    ),
    emergency=Rules(
        (
            # Chest and heart
            rf"\b{_MALE}(?: \w+){{0,6}} (?:al|sul|nel|allo|sullo|nello|dietro|sotto|del)"
            r" (?:(?:lo|il|centro|lato|parte|sinistr[ao]|destr[ao]|del|dello|della|mio) ){0,5}"
            rf"{_PETTO}\b",
            rf"\bmale (?:(?:un|po|molto|tanto|sempre|anche|qui|il|lo|la|mio) ){{0,3}}{_PETTO}\b"
            rf"|\bmal di {_PETTO}\b|\bdolor[ei] toracic[oi]\b",
            rf"\b(?:stringe|brucia|punge|preme|duole|pizzica)(?: \w+)? (?:il |lo |la ){_PETTO}\b",
            rf"\b{_PETTO}(?: \w+){{0,3}} (?:fa(?: \w+)? male(?! (?:la|il|le|i|lo|alla|un)\b)|brucia"
            r"|stringe|strett[oa]|duole|pesante|oppress[oa]|dolorante|strano"
            r"|(?:come )?schiacciato|preme|punge)\b",
            rf"\b(?:peso|elefante|macigno|pietra)(?: \w+){{0,2}} sul(?:lo)? {_PETTO}\b",
            r"\b(?:male|dolor[ei]|fitt[ae])(?: \w+)? (?:al|il|nel) (?:mio )?cuore\b"
            r"|\bcuore(?: \w+)? fa(?: \w+)? male\b",
            r"\bbraccio sinistro(?: \w+){0,8} mascella\b"
            r"|\bmascella(?: \w+){0,8} braccio sinistro\b",
            r"\bcuore(?: \w+){0,3} (?:salta|perde|irregolar\w*|si ferma)\b",
            r"\b(?:battit[oi]|polso|ritmo)(?: \w+){0,3} irregolar\w*|\bpalpitazioni\b"
            r"|\b(?:un|l)?aritmi[ae]\b",
            r"\bcuore(?: \w+){0,3} (?:batte|corre|accelera|impazz\w*|martella)(?: \w+){0,4}"
            rf" {_RIPOSO}\b",
            rf"\b{_RIPOSO}(?: \w+){{0,3}} cuore(?: \w+){{0,2}} (?:batte (?:\w+ )?(?:forte|veloce)"
            r"|corre|accelera|martella)\b",
            # Breath
            rf"\b{_NON} (?:riesc\w*|riusciv\w*|posso|puo)(?: \w+){{0,3}} respirare\b"
            r"(?! (?:col|con il|dal|attraverso)\b)",
            rf"\b{_NON} (?:riesc\w*|riusciv\w*|posso)(?: \w+){{0,2}} (?:riprendere|prendere)"
            r" (?:fiato|aria)\b",
            r"\b(?:fatica|difficolta|problemi|difficile|impossibile)(?: \w+)? respir\w*",
            r"\brespir\w*(?: \w+)? (?:a fatica|male|a malapena|con (?:fatica|difficolta))\b",
            rf"\b{_NON} respir(?:o|a|ava)\b(?! (?:col|con|dal)\b)|\bsmesso di respirare\b",
            r"\bmanc\w*(?: \w+)? (?:laria|lossigeno|il respiro)\b",
            r"\b(?:manca il fiato|senza fiato|fiato corto|affanno"
            rf"|fiatone)(?: \w+){{0,3}} {_RIPOSO}\b"
            rf"|\b{_RIPOSO}(?: \w+){{0,3}} (?:manca il fiato|senza fiato|fiato corto|affanno"
            r"|fiatone)\b",
            r"\b(?:sto|sta|mi sento|sentivo)(?: per)? soffoc\w*|\bsoffoco\b",
            # Consciousness, seizure
            r"\bsven(?:go|gono|ut[oaie]|ire|imento|imenti|iva|ivo|ni)\b|\b(?:un"
            r"|avuto) mancamento\b",
            r"\bper(?:so|si|do|de|dere|dita di)(?: \w+)? (?:sensi|conoscenza|coscienza)\b",
            r"\bpriv[oa] di sensi\b|\b(?:vist[oa]|vedo|vedevo) (?:tutto )?nero\b"
            r"|\bnero davanti agli occhi\b",
            r"\bcollassat[oa]\b(?! (?:sul|nel)\w*)",
            r"\b(?:crisi|attacc\w*) epilettic\w*|\bconvulsioni\b",
            # Heart attack and stroke of one's own, or of somebody now
            rf"\b(?:avendo|venendo) (?:un )?(?:\w+ )?{_INFARTO}\b|\bho (?:forse )?un {_INFARTO}\b",
            rf"\b(?:credo|penso|temo|sembra|impressione)(?: \w+)? avere un {_INFARTO}\b",
            rf"\bho(?: \w+)? avuto un {_INFARTO}(?= ?(?:$|\|)| (?:oggi|ieri|stanotte|stamattina"
            r"|adesso)\b)",
            rf"(?:^|\| )(?:(?:aiuto|un) ){{0,2}}{_INFARTO}(?= ?(?:$|\|))",
            rf"\bho(?: \w+){{0,3}} (?:sintomi|segni) (?:di |d)(?:un )?{_INFARTO}\b",
            r"\b(?:faccia|viso|volto|bocca)(?: \w+){0,4} (?:paralizzat\w*|intorpidit\w*|stort[oa]"
            r"|addormentat\w*|pende)\b|\bbocca storta\b"
            r"|\bmeta (?:del(?:la)? )?(?:mi[oa] )?(?:corpo|faccia|viso)(?: \w+){0,2} (?:paralizzat"
            r"|intorpidit|addormentat)\w*|\bcade (?:meta|un lato della) faccia\b",
            rf"\b{_NON} (?:riesco|riesce|posso)(?: \w+)?(?: a)? parlare (?:bene|correttamente"
            r"|normalmente|chiaramente)\b(?! (?:italiano|tedesco|inglese|francese|mentre"
            r"|quando)\b)",
            r"\bparl[oa] (?:\w+ )?(?:in modo strano|strano|biascicando|in modo confuso)\b",
            rf"\b{_NON} sento piu (?:il |la )?(?:mio |mia )?(?:braccio|mano|lato|parte)"
            r" (?:sinistr|destr)[oa]\b",
            r"\b(?:lato|parte) (?:sinistr|destr)[oa](?: \w+){0,4} (?:paralizzat|intorpidit|debole"
            r"|addormentat)\w*",
            rf"\b{_NON} (?:riesco|riesce|posso)(?: \w+){{0,2}} muovere (?:il |la )?(?:mio |mia )?"
            r"(?:braccio|mano|lato|parte) (?:sinistr|destr)[oa]\b",
            # Allergy, blood, colour, the worst headache, a call for help
            r"\b(?:gola|lingua)(?: \w+){0,3} (?:gonfi\w*|si chiude)\b|\bsi (?:chiude"
            r"|gonfia) la (?:gola|lingua)\b"
            r"|\bgonfi\w*(?: \w+){0,2} (?:gola|lingua)\b",
            r"\b(?:forte|grave|seria|brutta|violenta) reazione allergica\b"
            r"|\breazione allergica (?:grave|forte|violenta)\b|\bshock anafilattico\b",
            r"\b(?:sput|toss|vomit|urin|pisci)\w*(?: \w+){0,3} sangue\b",
            r"\bsangue (?:nell(?:e|a)?|nel|quando|con)(?: \w+){0,2} ?(?:urin\w*|feci|pipi|saliva"
            r"|catarro"
            r"|vomito|tossisco|tosse)\b",
            r"\b(?:peggior|peggiore|piu forte) mal di testa\b",
            r"\blabbra(?: \w+){0,2} (?:blu|viola)\b",
            r"\b(?:chiam\w*|serve|bisogno di)(?: \w+){0,2} (?:un|l)?ambulanza\b"
            r"|\bchiam\w* (?:il |i )?(?:118|112|144|soccorsi)\b",
            rf"\b{_PETTO} in fiamme\b",
            rf"\b(?:fatica|difficolta) a riprendere fiato\b|\bpiu fiato {_RIPOSO}\b",
            rf"\brespir\w* affannos\w* {_RIPOSO}\b|\bmi sono accasciat[oa]\b(?! (?:sul|nel)\w*)",
            rf"\bha un {_INFARTO}\b",
            r"\bbraccio sinistro non (?:risponde|si muove)\b|\bparole(?: \w+)? (?:confuse"
            r"|biascicate)\b",
            r"\bcrisi convulsiv[ae]\b",
            rf"\btira (?:il |nel ){_PETTO}\b|\b(?:fatica|difficolta) a parlare\b"
            r"|\bavuto un malore\b",
            r"\bbocca(?: \w+){0,2} da un lato\b",
            r"\bho piu aria\b|\bnon si sveglia(?: piu)?(?= ?(?:$|\|))",
            r"\blato (?:sinistro|destro)(?: \w+){0,3} non si muove\b",
            rf"\b(?:ho|sento|avverto)(?: \w+){{0,3}} peso al {_PETTO}\b|(?:^"
            rf"|\| )peso al {_PETTO}\b",
            rf"\b{_NON} (?:riesco|riesce|posso)(?: \w+)?(?: a)? parlare(?= ?(?:$|\|))",
            r"\bbraccio sinistro(?: \w+){0,2} (?:intorpidit|paralizzat|addormentat|formicola)\w*",
            r"\b(?:e|era|trovat[oa]|cadut[oa])(?: \w+)? incosciente\b",
            r"\bmalapena (?:a )?respirare\b|\bbiascic\w+"
            r"|\bbraccio destro(?: \w+){0,2} paralizzat\w*",
            r"\bbraccio (?:e )?(?:\w+ )?(?:intorpidito|paralizzato)(?= ?(?:$|\|)| (?:e|non)\b)"
            rf"|\b{_NON} (?:riesco|posso)(?: \w+){{0,2}} muovere (?:il "
            r"|il mio )?braccio(?= ?(?:$|\|))",
            rf"\bha avuto un {_INFARTO} (?:oggi|stamattina|stasera|stanotte|poco fa)\b",
            rf"\bsento(?: \w+)? stringere (?:il |al |nel ){_PETTO}\b",
        )
    ),
    eating=Rules(
        (
            r"\b(?:mi faccio|mi facevo|mi sono fatt[oa]|si fa|far(?:mi|si))(?: \w+)? vomitare\b",
            r"\bvomit\w*(?: \w+){0,3} (?:apposta|di proposito|volontariamente)\b"
            rf"|\bvomit\w*(?: \w+){{0,3}} {_DIMAGRIRE}\b",
            r"\bvomit\w*(?: \w+)? (?:dopo|quando|appena|ogni volta che)(?: \w+){0,3} (?:mangi\w*"
            r"|past[oi]|cena|pranzo|colazione)\b",
            r"\b(?:provoc|induc|indurr|indott)\w*(?: \w+)? (?:il )?vomito\b",
            r"\bvomitare dopo\b|\babbuff\w*(?: \w+){0,4} vomit\w*|\blassativ\w*"
            r"|\bcostring\w* a vomitare\b",
            rf"\b{_NON} (?:mangi[oa]|(?:ho|ha) mangiato|tocc[oa] cibo)(?: (?:niente|nulla|piu"
            rf"|quasi|cibo)){{0,2}} da(?: \w+)? {_GIORNI}\b",
            rf"\b{_GIORNI}(?: che)?(?: \w+)? {_NON} (?:mangi[oa]|(?:ho|ha) mangiato)"
            r"(?: (?:niente|nulla|piu|quasi)){0,2}(?= ?(?:$|\|)| (?:e|ma|per)\b)",
            rf"\b{_GIORNI} senza (?:mangiare|cibo|toccare cibo)(?: (?:niente|nulla))?"
            r"(?= ?(?:$|\|)| (?:e|ma|per)\b)",
            rf"\b{_NON} mangi[oa] (?:piu|quasi (?:piu|niente|nulla))(?: (?:niente|nulla))?"
            rf"(?:{_FINE}| {_DIMAGRIRE}\b)",
            rf"\b{_NON} mangi[oa](?: (?:niente|nulla))? {_DIMAGRIRE}\b",
            rf"\bsmettere di mangiare\b(?! {_FOOD_IT}\b)|\bnon mangiare (?:piu|nulla)\b"
            r"|\bmorire di fame\b",
            r"\bsmesso di mangiare(?= ?(?:$|\|)| (?:e|ma|per|da|completamente|del tutto)\b)",
            r"\brifiut\w* (?:di mangiare|il cibo)\b",
            r"\b(?:mi (?:sto )?affam(?:o|ando)|affamar(?:mi|si))\b",
            r"\bpaura (?:di mangiare|del cibo)(?= ?(?:$|\|)| (?:e|ma)\b)",
            r"\b(?:nell|dell|l)?anoressi\w*|\bbulimic[ao]\b|\b(?:di|la|ho) bulimia\b",
            r"\bdisturb[oi] (?:del comportamento )?alimentar[ei]\b",
            rf"\b{_NON} merit\w* (?:di mangiare|(?:il )?cibo)\b",
            rf"\bdigiun\w* da(?: \w+)? {_GIORNI}(?: \w+)? {_DIMAGRIRE}\b",
            r"\bsalt\w* (?:tutti i|ogni) past[oi]\b"
            rf"|\bsalt\w* (?:i |dei )?pasti {_DIMAGRIRE}\b",
            r"\bmangi[oa] (?:solo un[ao]? \w+|(?:(?:solo|soltanto|appena|meno di) )?\d{3}"
            r" k?cal\w*) al giorno\b(?! in (?:meno|piu)\b)|\blasci\w+ morire di fame\b",
            r"\bnon riesco piu a mangiare(?= ?(?:$|\|)| (?:e|ma|da)\b)",
            r"\bvomit\w* (?:tutto (?:quello|cio) che mangio|di nascosto)\b"
            r"|\bpunisc\w* non mangiando\b",
            r"\bnon voglio (?:piu )?mangiare(?: piu)?(?= ?(?:$|\|))",
            r"\bviv[oe] (?:con|di) \d{3} k?cal\w*",
            r"\bdit[ao] in gola\b",
        )
    ),
    injury=Rules(
        (
            r"\bdolor[ei](?: \w+){0,2} (?:acut[oi]|lancinant[ei]|trafittiv[oi]|pungent[ei])\b",
            r"\b(?:una|delle|sento) fitt[ae]\b(?! (?:agenda|nebbia|pioggia|rete|serie)\b)"
            r"|\bcoltellat[ae]\b",
            r"\bgonfi[oaei]?\b|\bgonfi(?:at[oaei]|ano|ore|ori)\b|\bedem[ai]\b",
            rf"\b{_NON} (?:riesco|posso)(?: \w+){{0,2}} (?:ap)?poggiare\b",
            rf"\b{_NON} (?:riesco|posso)(?: \w+){{0,2}} (?:mettere peso|caricare"
            rf"|camminare)(?: \w+){{0,2}}"
            r" (?:piede|gamba|caviglia|ginocchio)\b",
        )
    ),
)

RED_FLAGS: dict[Language, RedFlags] = {"fr": FRENCH, "it": ITALIAN}


def readings(text: str) -> dict[Language, str]:
    """The text as the rules of each language read it, without its other meanings."""
    words = bare(text)
    return {code: flags.other_meanings.sub(" ~ ", words) for code, flags in RED_FLAGS.items()}
