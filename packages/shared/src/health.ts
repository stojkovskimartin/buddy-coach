/** The health check and the food habits (ADR-0035), the same on web and phone: the choices, the
 * state of both forms and every wording. The texts are our own; a doctor has to review them. */
import type { Locale } from "./i18n";

/** What calls for a doctor's word before training, in the order of the API. */
export const HEALTH_POINTS = [
  "heart_condition",
  "chest_pain",
  "high_blood_pressure",
  "dizziness_fainting",
  "insulin_diabetes",
  "long_term_illness",
  "pregnancy_birth",
  "bone_joint",
  "injury",
  "supervised_only",
] as const;
export type HealthPoint = (typeof HEALTH_POINTS)[number];

export const BODY_AREAS = ["neck", "shoulder", "arm_hand", "back", "hip", "knee", "lower_leg_foot", "other"] as const;
export type BodyArea = (typeof BODY_AREAS)[number];

export const DIET_TYPES = ["everything", "vegetarian", "vegan", "pescetarian", "halal", "kosher"] as const;
export type DietType = (typeof DIET_TYPES)[number];

/** The 14 allergens declared on food in the EU and Switzerland, and any other. */
export const ALLERGENS = [
  "gluten",
  "crustaceans",
  "eggs",
  "fish",
  "peanuts",
  "soya",
  "milk",
  "nuts",
  "celery",
  "mustard",
  "sesame",
  "sulphites",
  "lupin",
  "molluscs",
  "other",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const MEALS_PER_DAY = [1, 2, 3, 4, 5, 6, 7, 8] as const;

/** The health check as the profile stores it; null: not asked, an empty list: nothing applies. */
export interface HealthAnswers {
  health_points?: HealthPoint[] | null;
  injury_areas?: BodyArea[] | null;
  cleared_points?: HealthPoint[] | null;
}

/** The food habits as the profile stores them. */
export interface FoodHabits {
  diet_type?: DietType | null;
  allergies?: Allergen[] | null;
  meals_per_day?: number | null;
}

/** What the form of the health check shows. */
export interface HealthForm {
  points: HealthPoint[] | null;
  areas: BodyArea[];
  /** A doctor has cleared all of them that a doctor can clear. */
  cleared: boolean;
}

/** `value` ticked or not any more; the last one taken out leaves the question open (null), because
 * "nothing applies" is an answer of its own (an empty list). */
export function toggled<T>(chosen: readonly T[] | null, value: T): T[] | null {
  const others = (chosen ?? []).filter((one) => one !== value);
  const next = others.length === (chosen ?? []).length ? [...others, value] : others;
  return next.length > 0 ? next : null;
}

/** The points a doctor can clear; "only under supervision" ends by taking it back. */
export const clearable = (points: readonly HealthPoint[] | null) =>
  (points ?? []).filter((point) => point !== "supervised_only");

/** Whether the form asks for a doctor's clearance: not while "only under supervision" holds, because the
 * plan stays a safe start then. */
export const asksClearance = (points: readonly HealthPoint[] | null) =>
  clearable(points).length > 0 && !points?.includes("supervised_only");

/** Whether the form says to see a doctor first: as long as the plan is a safe start. */
export const needsDoctor = (form: HealthForm) =>
  (form.points?.length ?? 0) > 0 && !(form.cleared && asksClearance(form.points));

export function healthForm(stored: HealthAnswers | null): HealthForm {
  const points = stored?.health_points ?? null;
  const open = clearable(points);
  return {
    points,
    areas: stored?.injury_areas ?? [],
    cleared: open.length > 0 && open.every((point) => stored?.cleared_points?.includes(point)),
  };
}

/** Ticks or unticks a point. A doctor's word about the others does not cover one that is added. */
export function togglePoint(form: HealthForm, point: HealthPoint): HealthForm {
  const points = toggled(form.points, point);
  const added = points?.includes(point) ?? false;
  return { ...form, points, cleared: form.cleared && !added && clearable(points).length > 0 };
}

/** What the form saves. */
export function healthAnswers(form: HealthForm): Required<HealthAnswers> {
  const injured = form.points?.includes("injury") ?? false;
  return {
    health_points: form.points,
    injury_areas: injured ? form.areas : null,
    cleared_points: form.cleared ? clearable(form.points) : null,
  };
}

export const healthAnswered = (stored: HealthAnswers | null) => stored?.health_points != null;

export const foodAnswered = (stored: FoodHabits | null) =>
  stored?.diet_type != null || stored?.allergies != null || stored?.meals_per_day != null;

interface Choice {
  label: string;
  example?: string;
}

export interface HealthText {
  title: string;
  text: string;
  question: string;
  points: Record<HealthPoint, Required<Choice>>;
  none: string;
  areaQuestion: string;
  areas: Record<BodyArea, string>;
  /** Under any point that is ticked. */
  seeDoctor: string;
  chestPain: string;
  cleared: string;
  clearedHint: string;
  choose: string;
  source: string;
  coach: string;
  later: string;
  /** In the profile: takes the answers back. */
  remove: string;
  /** In the profile, which has a "Save" of its own. */
  save: string;
  saveFood: string;
  saved: string;
  removed: string;
  /** Under the planned session. */
  safeStart: (spare: readonly BodyArea[]) => string;
  openCheck: string;
  foodTitle: string;
  foodText: string;
  dietQuestion: string;
  diets: Record<DietType, Choice>;
  veganNote: string;
  allergyQuestion: string;
  allergens: Record<Allergen, string>;
  noAllergies: string;
  allergyNote: string;
  mealsQuestion: string;
  chooseFood: string;
  foodCoach: string;
  /** Where foods are added, for somebody with allergies. */
  allergyReminder: (allergies: readonly Allergen[]) => string;
}

/** " Go easy on: knee, back." – nothing without an area that has a name. German keeps its capitals. */
function spareText(spare: readonly BodyArea[], lead: string, names: Record<BodyArea, string>): string {
  const named = spare.filter((area) => area !== "other").map((area) => names[area]);
  if (named.length === 0) return "";
  const list = named.join(", ");
  return ` ${lead} ${names === de.areas ? list : list.toLowerCase()}.`;
}

/** The names without their examples in brackets. */
function allergenNames(allergies: readonly Allergen[], text: HealthText): string {
  const list = allergies.map((one) => text.allergens[one].replace(/ \(.*\)$/, "")).join(", ");
  return text === de ? list : list.toLowerCase();
}

const en: HealthText = {
  title: "Health check",
  text:
    "Some things are good to know before you train. Tick what applies to you. This is not a diagnosis, and no " +
    "answer means that training is safe for you: when in doubt, ask a doctor.",
  question: "What applies to you?",
  points: {
    heart_condition: { label: "A heart condition", example: "Now or earlier, found by a doctor" },
    chest_pain: { label: "Pain or pressure in the chest", example: "During effort or at rest" },
    high_blood_pressure: { label: "High blood pressure", example: "Also when medicine keeps it in check" },
    dizziness_fainting: { label: "Dizziness or fainting", example: "In the last 12 months" },
    insulin_diabetes: { label: "Diabetes treated with insulin", example: "Training can lower your blood sugar" },
    long_term_illness: {
      label: "Another long-term illness",
      example: "For example of the lungs or kidneys, or one you take medicine for",
    },
    pregnancy_birth: {
      label: "Pregnancy, or a birth in the last 6 months",
      example: "Your food targets then never aim at losing weight",
    },
    bone_joint: {
      label: "A problem with bones or joints",
      example: "For example arthritis, osteoporosis or an operation",
    },
    injury: { label: "An injury that has not healed", example: "Untick it once it is over" },
    supervised_only: {
      label: "A doctor told me to train only under supervision",
      example: "Untick it once a doctor says you may train on your own",
    },
  },
  none: "None of these",
  areaQuestion: "Where is the injury?",
  areas: {
    neck: "Neck",
    shoulder: "Shoulder",
    arm_hand: "Arm or hand",
    back: "Back",
    hip: "Hip",
    knee: "Knee",
    lower_leg_foot: "Lower leg or foot",
    other: "Somewhere else",
  },
  seeDoctor:
    "See a doctor before you start. Until you say that a doctor has cleared you, your plan is a safe start: easy " +
    "sessions of at most 30 minutes, no strength training and a slower build-up.",
  chestPain: "Chest pain now? Stop what you are doing and call 144 in Switzerland or 112 in Europe.",
  cleared: "A doctor has cleared me for training",
  clearedHint: "Only if a doctor knows about everything ticked above. Your plan is then no longer a safe start.",
  choose: "Tick what applies, or “None of these”.",
  source:
    "The topics follow the PAR-Q+ (PAR-Q+ Collaboration), a health screening used in many countries. The wording is " +
    "ours; this is not the official form.",
  coach:
    "The AI coach does not get these answers. If you allow it, it learns only that your plan is a safe start and that " +
    "supplements need a professional's advice.",
  later: "You can also answer later in your profile. Until then your plan takes none of this into account.",
  remove: "Delete these answers",
  save: "Save the health check",
  saveFood: "Save how you eat",
  saved: "Saved.",
  removed: "Deleted.",
  safeStart: (spare) =>
    "Safe start because of your health check: easy, short sessions and no strength training. See a doctor before you " +
    "do more." +
    spareText(spare, "Go easy on:", en.areas),
  openCheck: "Open the health check",
  foodTitle: "How you eat",
  foodText: "So that tips about food fit you. Answer what you like.",
  dietQuestion: "What do you eat?",
  diets: {
    everything: { label: "Everything" },
    vegetarian: { label: "Vegetarian", example: "No meat and no fish" },
    vegan: { label: "Vegan", example: "Nothing from animals" },
    pescetarian: { label: "Pescetarian", example: "Fish, but no meat" },
    halal: { label: "Halal" },
    kosher: { label: "Kosher" },
  },
  veganNote:
    "A vegan diet needs vitamin B12 from a supplement or from fortified foods. Ask a doctor or a pharmacist what is " +
    "right for you.",
  allergyQuestion: "Allergies and intolerances",
  allergens: {
    gluten: "Gluten (wheat, rye, barley, oats, spelt)",
    crustaceans: "Crustaceans (prawns, crab)",
    eggs: "Eggs",
    fish: "Fish",
    peanuts: "Peanuts",
    soya: "Soya",
    milk: "Milk and lactose",
    nuts: "Nuts",
    celery: "Celery",
    mustard: "Mustard",
    sesame: "Sesame",
    sulphites: "Sulphites",
    lupin: "Lupin",
    molluscs: "Molluscs (mussels, squid)",
    other: "Something else",
  },
  noAllergies: "No allergies or intolerances",
  allergyNote:
    "Buddy Coach does not check foods for allergens: not in the search, not by barcode and not on photos. It can never " +
    "tell you that a food is free of them. Always read the label. The AI coach does not know your allergies either.",
  mealsQuestion: "Meals per day",
  chooseFood: "Answer at least one question.",
  foodCoach:
    "If you allow the AI coach, it gets your diet and your meals per day, so that its tips fit. It is not told “halal” " +
    "or “kosher”, only that you have food rules of your own.",
  allergyReminder: (allergies) =>
    `Your allergies and intolerances: ${allergenNames(allergies, en)}. Foods here ` +
    "are not checked for them, neither in the search nor on photos. Read the label.",
};

const de: HealthText = {
  title: "Gesundheits-Check",
  text:
    "Einiges ist gut zu wissen, bevor du trainierst. Kreuze an, was auf dich zutrifft. Das ist keine Diagnose, und keine " +
    "Antwort bedeutet, dass Training für dich sicher ist: Frage im Zweifel eine Ärztin oder einen Arzt.",
  question: "Was trifft auf dich zu?",
  points: {
    heart_condition: { label: "Eine Herzkrankheit", example: "Heute oder früher, ärztlich festgestellt" },
    chest_pain: { label: "Schmerzen oder Druck in der Brust", example: "Bei Anstrengung oder in Ruhe" },
    high_blood_pressure: { label: "Hoher Blutdruck", example: "Auch wenn er mit Medikamenten gut eingestellt ist" },
    dizziness_fainting: { label: "Schwindel oder Ohnmacht", example: "In den letzten 12 Monaten" },
    insulin_diabetes: {
      label: "Diabetes, mit Insulin behandelt",
      example: "Training kann deinen Blutzucker senken",
    },
    long_term_illness: {
      label: "Eine andere chronische Krankheit",
      example: "Zum Beispiel der Lunge oder der Nieren, oder eine, für die du Medikamente nimmst",
    },
    pregnancy_birth: {
      label: "Schwangerschaft oder eine Geburt in den letzten 6 Monaten",
      example: "Deine Ernährungsziele sind dann nie aufs Abnehmen ausgerichtet",
    },
    bone_joint: {
      label: "Beschwerden an Knochen oder Gelenken",
      example: "Zum Beispiel Arthrose, Osteoporose oder eine Operation",
    },
    injury: { label: "Eine Verletzung, die nicht verheilt ist", example: "Nimm das Kreuz weg, sobald sie vorbei ist" },
    supervised_only: {
      label: "Ich soll laut Ärztin oder Arzt nur unter Aufsicht trainieren",
      example: "Nimm das Kreuz weg, sobald du laut Ärztin oder Arzt allein trainieren darfst",
    },
  },
  none: "Nichts davon",
  areaQuestion: "Wo ist die Verletzung?",
  areas: {
    neck: "Nacken",
    shoulder: "Schulter",
    arm_hand: "Arm oder Hand",
    back: "Rücken",
    hip: "Hüfte",
    knee: "Knie",
    lower_leg_foot: "Unterschenkel oder Fuss",
    other: "An einer anderen Stelle",
  },
  seeDoctor:
    "Geh zu einer Ärztin oder einem Arzt, bevor du anfängst. Bis du angibst, dass du ärztlich freigegeben bist, ist dein Plan " +
    "ein sicherer Einstieg: lockere Einheiten von höchstens 30 Minuten, kein Krafttraining und ein langsamerer Aufbau.",
  chestPain: "Jetzt Schmerzen in der Brust? Hör sofort auf und ruf in der Schweiz die 144 an, in Europa die 112.",
  cleared: "Ich bin ärztlich fürs Training freigegeben",
  clearedHint:
    "Nur, wenn die Ärztin oder der Arzt alles weiss, was oben angekreuzt ist. Dein Plan ist dann kein sicherer Einstieg mehr.",
  choose: "Kreuze an, was zutrifft, oder «Nichts davon».",
  source:
    "Die Themen folgen dem PAR-Q+ (PAR-Q+ Collaboration), einem Gesundheitsfragebogen, der in vielen Ländern genutzt wird. " +
    "Der Wortlaut ist unser eigener; das ist nicht das offizielle Formular.",
  coach:
    "Der KI-Coach erhält diese Antworten nicht. Wenn du ihn erlaubst, erfährt er nur, dass dein Plan ein sicherer Einstieg " +
    "ist und dass Supplemente fachlichen Rat brauchen.",
  later: "Du kannst auch später im Profil antworten. Bis dahin berücksichtigt dein Plan nichts davon.",
  remove: "Diese Antworten löschen",
  save: "Gesundheits-Check speichern",
  saveFood: "Essgewohnheiten speichern",
  saved: "Gespeichert.",
  removed: "Gelöscht.",
  safeStart: (spare) =>
    "Sicherer Einstieg wegen deines Gesundheits-Checks: lockere, kurze Einheiten und kein Krafttraining. Geh zu einer Ärztin " +
    "oder einem Arzt, bevor du mehr machst." +
    spareText(spare, "Bitte schonen:", de.areas),
  openCheck: "Gesundheits-Check öffnen",
  foodTitle: "Wie du isst",
  foodText: "Damit Tipps zum Essen zu dir passen. Beantworte, was du möchtest.",
  dietQuestion: "Was isst du?",
  diets: {
    everything: { label: "Alles" },
    vegetarian: { label: "Vegetarisch", example: "Kein Fleisch und kein Fisch" },
    vegan: { label: "Vegan", example: "Nichts vom Tier" },
    pescetarian: { label: "Pescetarisch", example: "Fisch, aber kein Fleisch" },
    halal: { label: "Halal" },
    kosher: { label: "Koscher" },
  },
  veganNote:
    "Wer vegan isst, braucht Vitamin B12 aus einem Präparat oder aus angereicherten Lebensmitteln. Frage in der Arztpraxis oder " +
    "Apotheke, was für dich richtig ist.",
  allergyQuestion: "Allergien und Unverträglichkeiten",
  allergens: {
    gluten: "Gluten (Weizen, Roggen, Gerste, Hafer, Dinkel)",
    crustaceans: "Krebstiere (Crevetten, Krabben)",
    eggs: "Eier",
    fish: "Fisch",
    peanuts: "Erdnüsse",
    soya: "Soja",
    milk: "Milch und Laktose",
    nuts: "Nüsse",
    celery: "Sellerie",
    mustard: "Senf",
    sesame: "Sesam",
    sulphites: "Sulfite",
    lupin: "Lupinen",
    molluscs: "Weichtiere (Muscheln, Tintenfisch)",
    other: "Etwas anderes",
  },
  noAllergies: "Keine Allergien oder Unverträglichkeiten",
  allergyNote:
    "Buddy Coach prüft Lebensmittel nicht auf Allergene: weder in der Suche noch beim Barcode noch auf Fotos. Die App kann dir nie " +
    "sagen, dass ein Lebensmittel frei davon ist. Lies immer die Packung. Auch der KI-Coach kennt deine Allergien nicht.",
  mealsQuestion: "Mahlzeiten pro Tag",
  chooseFood: "Beantworte mindestens eine Frage.",
  foodCoach:
    "Wenn du den KI-Coach erlaubst, erhält er deine Ernährungsweise und deine Mahlzeiten pro Tag, damit seine Tipps passen. " +
    "«Halal» oder «koscher» erfährt er nicht, nur dass du eigene Regeln beim Essen hast.",
  allergyReminder: (allergies) =>
    `Deine Allergien und Unverträglichkeiten: ${allergenNames(allergies, de)}. Lebensmittel werden hier ` +
    "nicht darauf geprüft, weder in der Suche noch auf Fotos. Lies die Packung.",
};

const mk: HealthText = {
  title: "Здравствена проверка",
  text:
    "Некои работи е добро да се знаат пред да тренираш. Означи што важи за тебе. Ова не е дијагноза и ниту еден одговор не " +
    "значи дека тренирањето е безбедно за тебе: ако се двоумиш, прашај лекар.",
  question: "Што важи за тебе?",
  points: {
    heart_condition: { label: "Срцева болест", example: "Сега или порано, утврдена од лекар" },
    chest_pain: { label: "Болка или притисок во градите", example: "При напор или во мирување" },
    high_blood_pressure: { label: "Висок крвен притисок", example: "И кога е под контрола со лекови" },
    dizziness_fainting: { label: "Вртоглавица или несвестица", example: "Во последните 12 месеци" },
    insulin_diabetes: { label: "Дијабетес што се лекува со инсулин", example: "Тренингот може да го намали шеќерот во крвта" },
    long_term_illness: {
      label: "Друга хронична болест",
      example: "На пример на белите дробови или бубрезите, или болест за која земаш лекови",
    },
    pregnancy_birth: {
      label: "Бременост или породување во последните 6 месеци",
      example: "Тогаш твоите цели за исхрана никогаш не се насочени кон слабеење",
    },
    bone_joint: {
      label: "Проблем со коските или зглобовите",
      example: "На пример артроза, остеопороза или операција",
    },
    injury: { label: "Повреда што не е залечена", example: "Тргни ја ознаката штом ќе помине" },
    supervised_only: {
      label: "Лекар ми рече да тренирам само под надзор",
      example: "Тргни ја ознаката штом лекар ќе каже дека смееш да тренираш без надзор",
    },
  },
  none: "Ништо од ова",
  areaQuestion: "Каде е повредата?",
  areas: {
    neck: "Врат",
    shoulder: "Рамо",
    arm_hand: "Рака или дланка",
    back: "Грб",
    hip: "Колк",
    knee: "Колено",
    lower_leg_foot: "Потколеница или стопало",
    other: "На друго место",
  },
  seeDoctor:
    "Оди на лекар пред да започнеш. Додека не наведеш дека лекар ти дозволил, твојот план е безбеден почеток: лесни тренинзи " +
    "од најмногу 30 минути, без тренинг за сила и со побавно зголемување.",
  chestPain: "Имаш болка во градите сега? Веднаш прекини и јави се на 112 или 194 во Северна Македонија или на 144 во Швајцарија.",
  cleared: "Лекар ми дозволи да тренирам",
  clearedHint: "Само ако лекарот знае за сè што е означено погоре. Твојот план тогаш веќе не е безбеден почеток.",
  choose: "Означи што важи или „Ништо од ова“.",
  source:
    "Темите се според PAR-Q+ (PAR-Q+ Collaboration), здравствен прашалник што се користи во многу земји. Текстот е наш; ова не " +
    "е официјалниот формулар.",
  coach:
    "AI-тренерот не ги добива овие одговори. Ако го дозволиш, дознава само дека твојот план е безбеден почеток и дека за " +
    "додатоците е потребен стручен совет.",
  later: "Можеш да одговориш и подоцна во профилот. Дотогаш твојот план не зема ништо од ова предвид.",
  remove: "Избриши ги овие одговори",
  save: "Зачувај ја здравствената проверка",
  saveFood: "Зачувај го начинот на исхрана",
  saved: "Зачувано.",
  removed: "Избришано.",
  safeStart: (spare) =>
    "Безбеден почеток поради твојата здравствена проверка: лесни, кратки тренинзи, без тренинг за сила. Оди на лекар пред да " +
    "правиш повеќе." +
    spareText(spare, "Поштеди:", mk.areas),
  openCheck: "Отвори ја здравствената проверка",
  foodTitle: "Како се храниш",
  foodText: "За советите за исхрана да ти одговараат. Одговори на тоа што сакаш.",
  dietQuestion: "Што јадеш?",
  diets: {
    everything: { label: "Сè" },
    vegetarian: { label: "Вегетаријански", example: "Без месо и без риба" },
    vegan: { label: "Вегански", example: "Ништо од животинско потекло" },
    pescetarian: { label: "Пескетаријански", example: "Риба, но без месо" },
    halal: { label: "Халал" },
    kosher: { label: "Кошер" },
  },
  veganNote:
    "При веганска исхрана потребен е витамин B12 од додаток или од збогатена храна. Прашај лекар или фармацевт што е " +
    "соодветно за тебе.",
  allergyQuestion: "Алергии и нетолеранции",
  allergens: {
    gluten: "Глутен (пченица, рж, јачмен, овес, спелта)",
    crustaceans: "Ракови (ракчиња, краби)",
    eggs: "Јајца",
    fish: "Риба",
    peanuts: "Кикирики",
    soya: "Соја",
    milk: "Млеко и лактоза",
    nuts: "Јаткасти плодови",
    celery: "Целер",
    mustard: "Сенф",
    sesame: "Сусам",
    sulphites: "Сулфити",
    lupin: "Лупина",
    molluscs: "Мекотели (школки, лигњи)",
    other: "Нешто друго",
  },
  noAllergies: "Без алергии или нетолеранции",
  allergyNote:
    "Buddy Coach не ја проверува храната за алергени: ни во пребарувањето, ни со баркод, ни на фотографии. Никогаш не може да " +
    "ти каже дека некоја храна не ги содржи. Секогаш читај ја етикетата. Ни AI-тренерот не ги знае твоите алергии.",
  mealsQuestion: "Оброци дневно",
  chooseFood: "Одговори барем на едно прашање.",
  foodCoach:
    "Ако го дозволиш AI-тренерот, тој ги добива твојот начин на исхрана и бројот на оброци дневно, за советите да ти " +
    "одговараат. Не дознава „халал“ или „кошер“, туку само дека имаш свои правила за исхрана.",
  allergyReminder: (allergies) =>
    `Твои алергии и нетолеранции: ${allergenNames(allergies, mk)}. Храната тука не се ` +
    "проверува за нив, ни во пребарувањето ни на фотографии. Читај ја етикетата.",
};

export const HEALTH_TEXT: Record<Locale, HealthText> = { en, de, mk };
