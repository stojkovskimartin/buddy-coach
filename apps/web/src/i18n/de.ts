/**
 * Every text of the web app in German (standard German, informal "du"). Shared wording comes from
 * `SHARED_TEXT.de` in `@buddy/shared`. Typed as `Messages`, so TypeScript guarantees 100% key parity
 * with English.
 */
import { SHARED_TEXT, formatNumber, rounded, waitText } from "@buddy/shared";

import type { Messages } from "./messages";

const deCount = (n: number, one: string, other: string) => (n === 1 ? `1 ${one}` : `${n} ${other}`);

export const de: Messages = {
  loading: "Wird geladen…",
  tooManyAttempts: SHARED_TEXT.de.tooManyAttempts,
  numberRange: (label, min, max) => `${label}: Gib ${min} bis ${max} ein.`,
  fields: {
    missing: "Fülle dieses Feld aus.",
    unchecked: "Setze diesen Haken, um fortzufahren.",
    unchosen: "Wähle eine Option aus.",
    email: "Gib eine vollständige E-Mail-Adresse ein, z. B. name@example.com.",
    code: "Gib die 6 Ziffern des Codes ein.",
    tooShort: (n) => `Gib mindestens ${n} Zeichen ein.`,
    dateMin: (day) => `Wähle ${day} oder später.`,
    dateMax: (day) => `Wähle ${day} oder früher.`,
    other: "Dieser Wert ist ungültig.",
  },
  tryAgain: "Erneut versuchen",
  broken: {
    hint: "Lade die Seite neu; das hilft auch nach einem Update von Buddy Coach.",
    reload: "Neu laden",
    overview: "Zur Übersicht",
  },
  update: {
    text: "Eine neue Version von Buddy Coach ist bereit. Lade die Seite neu, um sie zu nutzen; speichere zuerst, was du gerade eingibst.",
    later: "Nicht jetzt",
  },
  unavailable: {
    title: "Buddy Coach nicht erreichbar",
    text: "Vielleicht bist du offline oder der Server antwortet gerade nicht. Nichts geht verloren: Versuch es gleich noch einmal.",
    checking: "Wird geprüft…",
  },
  delete: "Löschen",
  close: "Schliessen",
  cancel: "Abbrechen",
  units: { kg: "kg", g: "g", kcal: "kcal" },
  shell: {
    brandHome: "Buddy Coach, Startseite",
    mainNav: "Hauptmenü",
    skip: "Zum Inhalt springen",
    logout: "Abmelden",
    theme: "Design",
    themes: { light: "Hell", dark: "Dunkel", system: "System" },
    language: "Sprache",
    more: "Mehr",
    nav: {
      dashboard: "Übersicht",
      food: "Ernährung",
      training: "Training",
      races: "Rennen",
      progress: "Fortschritt",
      coach: "Coach",
      connections: "Verbindungen",
      profile: "Profil",
      settings: "Einstellungen",
    },
    profilePicture: "Profilbild",
  },
  greeting: { morning: "Guten Morgen", afternoon: "Guten Tag", evening: "Guten Abend" },
  checkinPrompt: {
    morning: "Wie fühlst du dich heute Morgen?",
    afternoon: "Wie läuft dein Tag?",
    evening: "Wie war dein Tag?",
  },
  dashboard: {
    askCoach: "Coach fragen",
    goals: "Deine Ziele",
    newGoal: "Neues Ziel",
    noGoal: "Noch kein aktives Ziel. Füge eines hinzu, um passende Zielwerte und Pläne zu erhalten.",
    mainGoal: " · Hauptziel",
    daysToGo: (n) => ` · noch ${deCount(n, "Tag", "Tage")}`,
    recentDays: "Letzte Tage",
    recentUnavailable: "Die letzten Tage sind gerade nicht verfügbar.",
    recentList: "Bereitschaft der letzten Tage",
    noHistory: (n) => `Noch keine Check-ins in den letzten ${n} Tagen.`,
    goalTabs: "Welche Ziele",
    active: "Aktiv",
    done: "Erledigt",
    noDone: "Noch keine erreichten oder aufgegebenen Ziele.",
    achieved: "Erreicht",
    abandon: "Aufgeben",
    reactivate: "Reaktivieren",
    edit: "Bearbeiten",
    markAchieved: (title) => `${title} als erreicht markieren`,
    abandonGoal: (title) => `${title} aufgeben`,
    editGoal: (title) => `${title} bearbeiten`,
    reactivateGoal: (title) => `${title} reaktivieren`,
    status: { achieved: " · erreicht", abandoned: " · aufgegeben" },
    confirmMain: (title) =>
      `${title} als Hauptziel reaktivieren? Dein aktuelles Hauptziel wird zum Nebenziel.`,
    makeMain: "Zum Hauptziel machen",
  },
  goalTypes: SHARED_TEXT.de.goalTypes,
  sports: {
    running: "Laufen",
    cycling: "Radfahren",
    swimming: "Schwimmen",
    triathlon: "Triathlon",
    hiking: "Wandern",
    ski_touring: "Skitour",
    alpine_skiing: "Ski Alpin",
    climbing: "Klettern",
  },
  goalForm: {
    title: "Neues Ziel",
    type: "Typ",
    name: "Titel",
    sport: "Sportart",
    distance: "Distanz (km)",
    targetWeight: "Zielgewicht (kg)",
    targetDate: "Zieldatum",
    optional: " – optional",
    makeMain: "Als Hauptziel festlegen",
    mainReplaced: " (dein aktuelles Hauptziel wird zum Nebenziel)",
    add: "Ziel hinzufügen",
    edit: (title) => `${title} bearbeiten`,
    save: "Änderungen speichern",
  },
  checkin: {
    form: "Täglicher Check-in",
    optional: "Optional",
    skipped: "Für heute übersprungen. Du kannst dich jederzeit später einchecken.",
    checkIn: "Check-in",
    notNow: "Nicht jetzt",
    readiness: (score) => `Bereitschaft ${score}/100`,
    change: "Heutige Antworten ändern",
    forDay: (day) => `Diese Antworten gelten für ${day}, den Tag, an dem du begonnen hast.`,
    sleepHours: "Schlafdauer (optional)",
    hrv: "Herzfrequenzvariabilität (ms)",
    restingHr: "Ruhepuls (Schläge pro Minute)",
    prefilled: "Aus deinen Geräten vorausgefüllt. Prüfe und ändere, was nicht stimmt; nichts wird gespeichert, bevor du speicherst.",
    from: (device) => `Von ${device}`,
    someDevice: "einem Gerät",
    use: (value, device) => `${value} von ${device} übernehmen`,
    hrvError: "Gib 1 bis 300 ms ein.",
    restingHrError: "Gib 25 bis 150 Schläge pro Minute ein.",
    save: "Check-in speichern",
    saving: "Wird gespeichert…",
  },
  targets: { title: "Heutige Ernährungsziele" },
  today: {
    quickActions: "Schnellaktionen",
    logMeal: "Mahlzeit eintragen",
    logWorkout: "Training eintragen",
    logWeight: "Gewicht eintragen",
    checkIn: "Täglicher Check-in",
    session: "Heutiges Training",
    workouts: "Heute eingetragene Trainings",
    noWorkout: "Heute noch kein Training eingetragen.",
    training: "Trainings und Feedback",
  },
  training: {
    title: "Training",
    week: "Diese Woche",
    chartLink: "Fitness- und Ermüdungsdiagramm im Fortschritt",
    log: "Training eintragen",
    activity: "Aktivität",
    minutes: "Minuten",
    effort: "Anstrengung",
    effortOption: (n) => `Anstrengung ${n} von 10${n === 1 ? " (sehr leicht)" : n === 10 ? " (maximal)" : ""}`,
    effortLow: "Sehr leicht",
    effortHigh: "Maximal",
    distance: "Distanz (km) – optional",
    avgHr: "Durchschnittspuls – optional",
    date: "Datum",
    time: "Uhrzeit",
    more: "Gefühl und Schmerzen",
    feeling: { question: "Wie hat es sich angefühlt?", low: "Sehr schlecht", high: "Grossartig" },
    pain: "Schmerzen während oder danach (kein normaler Muskelkater)",
    save: "Training speichern",
    saving: "Wird gespeichert…",
    saved: "Training gespeichert.",
    minutesError: "Gib die Minuten ein (1–1440).",
    minutesEditError: "Gib die Minuten ein (über 0, höchstens 1440).",
    future: "Ein Training kann nicht in der Zukunft beginnen.",
    distanceError: "Gib die Distanz in km ein (0–1000).",
    avgHrError: "Gib den Durchschnittspuls ein (30–230).",
    month: "Monat",
    previousMonth: "Vorheriger Monat",
    nextMonth: "Nächster Monat",
    list: (month) => `Trainings im ${month}`,
    none: "Keine Trainings in diesem Monat.",
    duration: (minutes) => `${minutes} min`,
    km: (km) => `${km} km`,
    load: (load) => `Belastung ${load}`,
    painNoted: "Schmerz",
    feedback: "Feedback",
    feedbackFor: (name, day) => `Feedback für ${name} am ${day}`,
    saveFeedback: "Feedback speichern",
    edit: "Bearbeiten",
    editFor: (name, day) => `${name} am ${day} bearbeiten`,
    saveChanges: "Änderungen speichern",
    deleteWorkout: (name, day) => `${name} am ${day} löschen`,
    confirmDelete: "Dieses Training löschen? Eine Synchronisierung mit Uhr oder Smartphone bringt es nicht zurück.",
    sources: {
      manual: "Manuell",
      fit_file: "Uhr-Datei",
      apple_health: "Apple Health",
      health_connect: "Health Connect",
      garmin: "Garmin",
      fitbit: "Fitbit",
      whoop: "WHOOP",
      polar: "Polar",
      suunto: "Suunto",
      coros: "COROS",
      huawei: "Huawei",
      xiaomi: "Xiaomi",
      strava: "Strava",
    },
  },
  weight: {
    title: "Gewicht",
    measured: (day) => `gemessen am ${day}`,
    trend: (from, to, unit = "kg") => `Gewichtstrend (7-Tage-Schnitt) von ${from} bis ${to} ${unit}`,
    deleteEntry: (weight, day, unit = "kg") => `${weight} ${unit} vom ${day} löschen`,
    form: "Gewicht eintragen",
    input: "Aktuelles Gewicht (kg)",
    save: "Gewicht speichern",
  },
  food: {
    title: "Ernährung",
    day: "Tag",
    nothing: "Für diesen Tag wurde noch nichts eingetragen.",
    deleteEntry: (name) => `${name} löschen`,
    edit: "Bearbeiten",
    editEntry: (name) => `${name} bearbeiten`,
    saveEntry: "Änderungen speichern",
    valuesFollow: "Die Werte gelten für diese Grammangabe und passen sich ihr an, bis du eigene eingibst.",
    entrySaved: "Eintrag gespeichert.",
    entryDeleted: (name) => `${name} gelöscht.`,
    entriesAdded: (n) => (n === 1 ? "1 Lebensmittel hinzugefügt." : `${n} Lebensmittel hinzugefügt.`),
    entriesAddedOn: (n, day) => `${deCount(n, "Lebensmittel", "Lebensmittel")} am ${day} hinzugefügt.`,
    previousDay: "Vorheriger Tag",
    nextDay: "Nächster Tag",
    today: "Heute",
    todaysTargets: "Verglichen mit den heutigen Zielen; die des damaligen Tages können anders gewesen sein.",
    notYet: "Dieser Tag liegt in der Zukunft. Essen kann für heute und frühere Tage eingetragen werden.",
    outOfRange: "Essen kann bis zu einem Jahr rückwirkend eingetragen werden.",
    sameAsYesterday: "Wie gestern",
    sameAsDayBefore: "Wie vorgestern",
    addSame: (label, n, meal) =>
      `${label}: ${deCount(n, "Lebensmittel", "Lebensmittel")} zu ${meal} hinzufügen`,
    copyToday: "Auf heute kopieren",
    copyMealToday: (meal) => `Auf heute kopieren: ${meal}`,
    undo: "Rückgängig",
    undoAdded: (n) =>
      n === 1 ? "Rückgängig: das gerade hinzugefügte Lebensmittel entfernen" : `Rückgängig: die ${n} gerade hinzugefügten Lebensmittel entfernen`,
    undone: (n) =>
      n === 1 ? "Das gerade hinzugefügte Lebensmittel wurde entfernt." : `Die ${n} gerade hinzugefügten Lebensmittel wurden entfernt.`,
    addOn: (day) => `Essen am ${day} hinzufügen`,
    recent: "Zuletzt verwendet",
    addRecent: (name, grams, meal) => `${name}, ${grams} g, zu ${meal} hinzufügen`,
    common: "Häufiges Lebensmittel",
    tableSource: "Häufige Lebensmittel: Durchschnittswerte aus USDA, Nutritive Value of Foods.",
    mealPhotos: "Mahlzeitenfotos",
    photosNote: "Mahlzeitenfotos werden nach 90 Tagen gelöscht; was du gegessen hast, bleibt gespeichert.",
    calories: "Kalorien",
    eatenOf: (eaten, target, unit) => `${eaten} von ${target} ${unit}`,
    above: "Über dem Tagesziel. Tage unterscheiden sich, und das ist normal.",
    add: "Essen hinzufügen",
    meal: "Mahlzeit",
    searchForm: "Lebensmittelsuche",
    search: "Lebensmittel suchen",
    placeholder: "z. B. Haferflocken",
    searchButton: "Suchen",
    barcodeForm: "Nach Barcode suchen",
    barcode: "Barcode",
    find: "Suchen",
    results: "Suchergebnisse",
    noMatch: "Kein Treffer. Versuch andere Wörter oder gib es selbst ein.",
    per100g: "kcal / 100 g",
    choose: "Auswählen",
    chooseEntry: (name) => `${name} auswählen`,
    portion: "Portion",
    gramsEaten: "Gegessene Gramm",
    preview: (kcal, protein, carbs, fat) =>
      `${formatNumber(kcal, "de")} kcal · Eiweiss ${formatNumber(rounded(protein), "de")} g · Kohlenhydrate ${formatNumber(rounded(carbs), "de")} g · Fett ${formatNumber(rounded(fat), "de")} g`,
    addTo: (meal) => `Zu ${meal} hinzufügen`,
    typeInstead: "Stattdessen selbst eingeben",
    barcodeError: "Ein Barcode hat 6 bis 32 Ziffern.",
    noBarcode: "Kein Lebensmittel mit diesem Barcode bei Open Food Facts. Suche nach dem Namen oder gib es selbst ein.",
    gramsError: "Gib die gegessenen Gramm ein (1–5000).",
    manualForm: "Lebensmittel eingeben",
    manualError: "Gib einen Namen, die Gramm (1–5000) und die Kalorien ein; Eiweiss, Kohlenhydrate und Fett sind optional.",
    foodName: "Lebensmittel",
    forPortion: "Für die gegessene Portion:",
    kcalField: "Kalorien (kcal)",
    proteinField: "Eiweiss (g)",
    carbsField: "Kohlenhydrate (g)",
    fatField: "Fett (g)",
    back: "Zurück zur Suche",
    searchUnavailable: "Die Lebensmittelsuche ist gerade nicht erreichbar. Versuch es in einer Minute noch einmal.",
  },
  progress: {
    title: "Fortschritt",
    period: "Zeitraum",
    weight: "Gewicht",
    noWeights: "Noch keine Gewichtswerte in diesem Zeitraum.",
    latest: (weight, unit = "kg") => `Zuletzt ${weight} ${unit}`,
    weightChart: (days) => `Gewicht über ${days} Tage, 7-Tage-Trend und Messwerte`,
    measured: "Gemessen",
    trend: "7-Tage-Trend",
    food: "Ernährung",
    noFood: "Noch kein Essen in diesem Zeitraum eingetragen.",
    kcalChart: (days, target) =>
      `Kalorien pro eingetragenem Tag über ${days} Tage${target ? `, Linie beim heutigen Ziel von ${formatNumber(target, "de")} kcal` : ""}`,
    training: "Training",
    noWorkouts: "Noch keine Trainings in diesem Zeitraum.",
    loadChart: (days) => `Fitness und Ermüdung über ${days} Tage`,
    fitness: "Fitness",
    fatigue: "Ermüdung",
    photos: "Fortschrittsfotos",
    photosNote: "Nur du kannst sie sehen. Sie werden verschlüsselt und ohne Standortdaten gespeichert.",
    kcal: "Kalorien",
    target: "Ziel",
    pickDay: "Tag",
    readiness: "Bereitschaft",
    noCheckins: "Noch keine Check-ins in diesem Zeitraum.",
    readinessChart: "Bereitschaftswert pro Check-in, 0 bis 100",
    history: "Check-in-Verlauf",
    historyList: (from, to) => `Check-ins von ${from} bis ${to}, neueste zuerst`,
    historyEmpty: "Keine Check-ins in diesen Tagen.",
    showMore: "Mehr anzeigen",
    older: "Ältere Check-ins",
    newer: "Neuere Check-ins",
    sleep: (quality, hours) => `Schlaf ${quality}/5${hours ? `, ${hours} Std.` : ""}`,
    muscles: (n) => `Muskulatur ${n}/5`,
    mood: (n) => `Stimmung ${n}/5`,
    hrv: (value) => `HRV ${value} ms`,
    restingHr: (value) => `Ruhepuls ${value}`,
    edit: "Bearbeiten",
    editDay: (day) => `Check-in vom ${day} bearbeiten`,
    missing: "Kein Check-in",
    add: "Hinzufügen",
    addDay: (day) => `Check-in für ${day} hinzufügen`,
  },
  photos: {
    loadingState: "wird geladen",
    failedState: "konnte nicht geladen werden",
    wrongType: "Wähle ein JPEG-, PNG- oder WebP-Foto.",
    tooBig: "Ein Foto darf höchstens 10 MB gross sein.",
    open: (title, day) => `${title} vom ${day} öffnen`,
    alt: (title, day) => `${title} vom ${day}`,
    delete: "Foto löschen",
    uploading: "Wird hochgeladen…",
    chooseAvatar: "Profilbild wählen",
    add: "Foto hinzufügen",
    none: "Keine Fotos von diesem Tag.",
  },
  recognition: {
    recognise: "Erkennen",
    recogniseEntry: (n) => `Essen auf Mahlzeitenfoto ${n} erkennen`,
    title: "Essen auf dem Foto",
    running: "Essen wird erkannt…",
    slow: "Bei einem lokalen Modell kann das bis zu einer Minute dauern.",
    devNote: "Entwicklungs-Erkennung: ein festes Beispiel, nicht der Inhalt deines Fotos.",
    start: "Essen auf einem Foto erkennen",
    startHint: "Mach oder wähle ein Foto deiner Mahlzeit und prüfe dann die Lebensmittel und Grammangaben.",
    intro:
      "Lebensmittel und Grammangaben werden auf dem Foto erkannt, und die Werte sind Durchschnittswerte für häufige Lebensmittel: Alles " +
      "ist eine Schätzung. Korrigiere, was nicht stimmt. Nichts wird hinzugefügt, bevor du es bestätigst.",
    estimate: (values) => `Etwa ${values}`,
    estimateAs: (food, values) => `Als ${food}: etwa ${values}`,
    noValues: "Keine Durchschnittswerte für dieses Lebensmittel. Suche es bei Open Food Facts oder gib die Werte selbst ein.",
    total: "Alles zusammen",
    addItem: "Hinzufügen",
    addItemTo: (name, meal) => `${name} zu ${meal} hinzufügen`,
    addAll: (n, meal) =>
      n === 1 ? `1 Lebensmittel zu ${meal} hinzufügen` : `Alle ${n} zu ${meal} hinzufügen`,
    skipped: (n) =>
      n === 1 ? "1 Lebensmittel ohne Werte wird ausgelassen." : `${n} Lebensmittel ohne Werte werden ausgelassen.`,
    name: "Lebensmittel",
    grams: "Gramm (Schätzung)",
    find: "Bei Open Food Facts suchen",
    findEntry: (name) => `${name} bei Open Food Facts suchen`,
    type: "Werte eingeben",
    typeEntry: (name) => `Werte für ${name} eingeben`,
    failed: "Das Foto konnte nicht erkannt werden. Versuch es noch einmal oder trage das Essen selbst ein.",
    busy: "Es wird bereits ein Foto erkannt (ein abgebrochenes wird eventuell noch beendet). Versuch es in einer Minute erneut.",
    unavailable: "Die Lebensmittelerkennung ist gerade ausgelastet. Versuch es in einer Minute erneut.",
    consentTitle: "Lebensmittelerkennung auf Fotos erlauben?",
    consentText: (recipient) =>
      `Um das Essen zu erkennen, sendet die App dieses Mahlzeitenfoto verkleinert und ohne Standort- oder Kameradaten ` +
      `an: ${recipient}. Nichts anderes wird mitgeschickt: kein Name, keine E-Mail und keine anderen Daten. Du kannst das ` +
      `in den Einstellungen wieder ausschalten.`,
    added: "Hinzugefügt",
    stillOff: "Die Lebensmittelerkennung bleibt aus, bis du sie erlaubst.",
  },
  connections: {
    title: "Verbindungen",
    intro: "Übernimm Trainings von deiner Uhr und das Gewicht von deiner Waage. Alles Weitere wird daraus berechnet.",
    phoneTitle: "Gesundheits-App auf dem Smartphone (Uhren und Waagen)",
    phoneText:
      "Uhren, Fitness-Apps und smarte Waagen, die in Apple Health auf dem iPhone oder Health Connect auf " +
      "Android schreiben, sind dabei: Apple Watch, Garmin, WHOOP, Withings und viele mehr auf dem iPhone; Samsung, Google " +
      "und Fitbit, Xiaomi, Garmin und viele mehr auf Android. Verbinde sie einmal in der Buddy-Coach-App " +
      "(Heute → Uhr und Waage); sie synchronisiert beim Öffnen der App.",
    fitTitle: "Uhr-Dateien (FIT, GPX, TCX)",
    leftOut: (n) =>
      n === 1
        ? "1 Aktivität wurde ausgelassen: Sie hat keine Startzeit oder dauert nur wenige Sekunden."
        : `${n} Aktivitäten wurden ausgelassen: Sie haben keine Startzeit oder dauern nur wenige Sekunden.`,
    fitText:
      "Sportuhren speichern Aktivitäten als .fit-, .gpx- oder .tcx-Dateien. Auf der Garmin-Connect-Website: " +
      "Aktivität öffnen → ⚙ → Original exportieren (ZIP mit .fit-Datei) oder als GPX/TCX exportieren; andere Marken " +
      "bieten den Export in ihrer App oder auf ihrer Website an. Erneutes Hochladen derselben Aktivität aktualisiert sie.",
    importing: "Wird importiert…",
    upload: "Eine .fit-, .gpx- oder .tcx-Datei hochladen",
    notFit: "Wähle eine .fit-, .gpx- oder .tcx-Datei von deiner Uhr.",
    fitTooBig: "Eine Uhr-Datei darf höchstens 10 MB gross sein.",
    manualTitle: "Manuell eingetragen",
    accountsTitle: "Konten",
    accountsText:
      "Verbinde ein Konto direkt, ohne Smartphone. Wenn diese App dieselben Daten bereits an Apple " +
      "Health oder Health Connect sendet, nutze nur eines von beiden, sonst erscheint alles doppelt.",
    what: {
      withings: "Gewicht von Withings-Waagen, Schlaf auf Wunsch",
      whoop: "Trainings von WHOOP, Schlaf und Erholung auf Wunsch",
      polar: "Trainings von Polar-Uhren (nach dem Verbinden hochgeladen), Schlaf und Erholung auf Wunsch",
    },
    recoveryWhat: {
      withings: "Schlafzeit füllt deinen Check-in vor.",
      whoop: "Schlafzeit, Herzfrequenzvariabilität und Ruhepuls füllen deinen Check-in vor.",
      polar: "Schlafzeit und Herzfrequenzvariabilität füllen deinen Check-in vor.",
    },
    recoveryToo: (name) => `Auch Schlaf und Erholung von ${name} übernehmen`,
    recoveryNote:
      "Du kannst jeden Wert vor dem Speichern ändern. Wird 30 Tage gespeichert; Ausschalten löscht ihn sofort.",
    permissionText: (name) =>
      `${name} muss dies ebenfalls erlauben: Melde dich dort noch einmal an. Deine anderen Auswahlen und der Verlauf bleiben erhalten.`,
    connect: (name) => `${name} verbinden`,
    reconnect: (name) => `Erneut bei ${name} anmelden`,
    sync: (name) => `${name} jetzt synchronisieren`,
    disconnect: (name) => `${name} trennen`,
    lastSync: (when) => `zuletzt synchronisiert ${when}`,
    notSetUp: "Auf diesem Server noch nicht eingerichtet",
    reauthText: "Der Dienst hat die Verbindung abgelehnt. Melde dich erneut an; deine Auswahlen und der Verlauf bleiben erhalten.",
    imports: (name) => `Was von ${name} importiert werden soll`,
    paused: "Nichts ausgewählt: Synchronisierung ist pausiert.",
    importsSaved: "Gespeichert. Die nächste Synchronisierung übernimmt das Ausgewählte.",
    importsSavedSignIn: (name) => `Gespeichert. Melde dich noch einmal bei ${name} an, dann kommen Schlaf und Erholung herein.`,
    history: "Synchronisierungsverlauf",
    noHistory: "Noch keine Synchronisierungen.",
    unavailableTitle: "Nicht verfügbar",
    unavailableText: "Diese können nicht direkt verbunden werden. Warum, und was du stattdessen nutzen kannst:",
    openApp: "Buddy-Coach-App öffnen",
    qrLabel: "QR-Code zum Öffnen der Buddy-Coach-App auf deinem Smartphone",
    qrText: "Scanne ihn mit der Kamera deines Smartphones, um die Buddy-Coach-App zu öffnen, und gehe dann zu Heute → Uhr und Waage.",
    workouts: (n, when) => `${deCount(n, "Training", "Trainings")}, zuletzt ${when}`,
    weights: (n, when) => `${deCount(n, "Gewichtswert", "Gewichtswerte")}, zuletzt ${when}`,
    nothingYet: "Noch nichts",
    callbackBusy: (name) => `${name} wird verbunden und deine Daten werden geladen…`,
    callbackFailed: "Das Konto wurde nicht verbunden. Versuch es unter Konten erneut.",
    callbackDone: (name, result) => `${name} ist verbunden: ${result}.`,
    callbackSyncFailed: (name) =>
      `${name} ist verbunden. Das Laden der Daten ist fehlgeschlagen; nutze „Jetzt synchronisieren“ unter Konten.`,
  },
  coach: {
    title: "Coach",
    agents: SHARED_TEXT.de.agents,
    suggestions: [
      "Wie viele Kalorien sollte ich heute essen?",
      "Was sollte ich nach einer harten Intervalleinheit essen?",
      "Sollte ich Kreatin nehmen?",
      "Ich habe schlecht geschlafen – soll ich heute trotzdem trainieren?",
    ],
    important: "Wichtig",
    unreachable: "Coach nicht erreichbar",
    limitReached: "Nachrichtenlimit erreicht",
    thinking: "Coach denkt nach…",
    form: "Nachricht an den Coach",
    message: "Deine Nachricht",
    placeholder: "Frag nach Ernährung, Training oder Erholung…",
    send: "Senden",
    conversation: "Gespräch mit deinem Coach",
    newMessages: "Neue Nachrichten",
    notLoaded: "Dein Gespräch konnte nicht geladen werden.",
    loadEarlier: "Ältere Nachrichten laden",
    today: "Heute",
    yesterday: "Gestern",
    unanswered: "Der Coach hat diese Nachricht noch nicht beantwortet.",
    pausedDoctor: "Der Coach pausiert, bis eine Ärztin oder ein Arzt dies abgeklärt hat.",
    pausedOther: "Der Coach pausiert einige Themen, bis dies geklärt ist.",
    pausedCrisis: "Der Coach pausiert einige Themen, während du auf dich achtest.",
    releaseDoctor: "Ärztlich abgeklärt – fortfahren",
    releaseOther: "Das ist geklärt – fortfahren",
    releaseCrisis: "Ich bin jetzt in Sicherheit – fortfahren",
    releaseConfirm:
      "Fahre nur fort, wenn dich wirklich eine Ärztin oder ein Arzt deswegen untersucht hat. Wenn es wiederkommt, stoppe und hol Hilfe.",
    releaseYes: "Ja, ich wurde ärztlich untersucht",
    emergencyNumbers: "Im Notfall wähle 144 (Schweiz) oder 112 (Europa).",
    crisisNumbers:
      "Bei akuter Gefahr wähle 144 (Schweiz) oder 112 (Europa). Zum Reden rund um die Uhr: 143 (Schweiz).",
    released: "Der Coach macht weiter.",
    clear: "Gespräch löschen",
    clearConfirm: "Das gesamte Gespräch mit deinem Coach löschen? Das kann nicht rückgängig gemacht werden.",
    cleared: "Das Gespräch wurde gelöscht.",
    disclaimer: "Buddy Coach ist kein Arzt. Bei medizinischen Fragen wende dich an Fachpersonal.",
    consentTitle: "KI-Coach erlauben?",
    consentText: (recipient) =>
      `Um zu antworten, sendet dein Coach deine Nachricht, die letzten Nachrichten deines Gesprächs und die dafür ` +
      `nötigen Daten wie Alter, Geschlecht, Grösse, Gewicht, Erfahrung, Trainingszeit, Ziele, heutigen Check-in ` +
      `und Bereitschaft, Ernährungsziele, Trainingsbelastung, Ernährungssummen, Gewichtstrend und Gesundheitshinweise ` +
      `für Supplement-Beratung (z. B. Schwangerschaft, Medikamente) an: ${recipient}. Die App fügt keinen Namen, ` +
      `keine E-Mail und keine Lebensmittelnamen hinzu; was du schreibst, wird so gesendet. Das Gespräch wird höchstens ` +
      `90 Tage verschlüsselt gespeichert; du kannst es jederzeit löschen. Das lässt sich in den Einstellungen ausschalten.`,
    allow: "Erlauben",
    allowing: "Wird gespeichert…",
    notNow: "Nicht jetzt",
    stillOff: "Der Coach bleibt aus, bis du ihn erlaubst.",
  },
  recipients: {
    dev: "niemanden: Antworten kommen direkt aus der App",
    local: "niemanden: ein Modell auf diesem Server",
    anthropic: "Anthropic (USA)",
    unknown: "den KI-Anbieter, den dieser Server nutzt",
  },
  consentGate: {
    title: "Deine Einwilligung wird benötigt",
    agreedBefore:
      "Du hast früher zugestimmt. Der Text hat sich seitdem geändert, daher fragen wir erneut: Er nennt jetzt auch einen " +
      "Gesundheits-Check (zum Beispiel Herz, Schwangerschaft, Verletzungen), wie du isst und deine Allergien und was der KI-Coach davon erhält.",
    text:
      "Buddy Coach verarbeitet Gesundheitsdaten: deine Körpermasse, Ernährung, Training, Schlaf, Herzfrequenzwerte " +
      "und Wohlbefinden, selbst eingetragen oder von den Geräten und Konten, die du verbindest, und, wenn du antwortest, einen " +
      "Gesundheits-Check, wie du isst (was etwas über deinen Glauben verraten kann) und deine Allergien. " +
      "Wenn du den Gesundheits-Check oder deine Essgewohnheiten ausfüllst und den KI-Coach erlaubst, erhält er daraus nur: " +
      "ob dein Plan ein sicherer Einstieg ist, dass Supplemente fachlichen Rat brauchen, deine Ernährungsweise und " +
      "deine Mahlzeiten pro Tag. " +
      "Dafür braucht die App deine ausdrückliche Einwilligung; ohne sie wird nichts angezeigt, gespeichert oder synchronisiert " +
      "und der Coach pausiert.",
    kept:
      "Bereits gespeicherte Daten bleiben erhalten, bis du sie löschst. Du kannst sie jederzeit in den Einstellungen herunterladen " +
      "oder dein Konto löschen; einzelne Einträge und verbundene Konten lassen sich ebenfalls entfernen, aber für die Seiten " +
      "dazu brauchst du erneut deine Einwilligung.",
    agree: "Ich stimme zu",
    agreeing: "Wird gespeichert…",
    instead: "Du möchtest nicht zustimmen? In den Einstellungen kannst du deine Daten herunterladen oder dein Konto löschen.",
    settingsLink: "Einstellungen öffnen",
  },
  login: {
    tagline: "Dein Coach für Ernährung, Training und Erholung.",
    welcome: "Willkommen zurück",
    welcomeText: "Melde dich an, um deinen heutigen Plan und deinen Stand zu sehen.",
    create: "Konto erstellen",
    createText: "Kostenlos, und deine Daten bleiben deine.",
    account: "Konto",
    haveAccount: "Ich habe ein Konto",
    newAccount: "Konto erstellen",
    email: "E-Mail",
    password: "Passwort",
    showPassword: "Passwort anzeigen",
    passwordHint: (n) => `Mindestens ${n} Zeichen.`,
    busy: "Einen Moment…",
    logIn: "Anmelden",
    createButton: "Konto erstellen",
    sessionExpired: "Deine Sitzung ist abgelaufen. Melde dich erneut an, um fortzufahren.",
    wrong: "E-Mail oder Passwort ist falsch.",
    accountDeleted: "Dein Konto und alle zugehörigen Daten wurden gelöscht.",
    consent:
      "Ich willige ein, dass Buddy Coach meine Gesundheitsdaten (Körpermasse, Ernährung, Training, Schlaf, Herzfrequenzwerte " +
      "und Wohlbefinden; selbst eingetragen oder von verbundenen Geräten und Konten; wenn ich antworte, auch ein Gesundheits-Check, wie " +
      "ich esse, was etwas über meinen Glauben verraten kann, und meine Allergien) verarbeitet, um mich zu coachen. Wenn ich den KI-Coach " +
      "erlaube, erhält er aus diesen Antworten nur, ob mein Plan ein sicherer Einstieg ist, dass Supplemente fachlichen Rat brauchen, " +
      "meine Ernährungsweise und meine Mahlzeiten pro Tag.",
    noticeLink: "Datenschutzerklärung lesen",
  },
  verify: {
    title: "Prüfe dein Postfach",
    sent: (email) =>
      `Wir haben eine E-Mail an ${email} gesendet. Gib den 6-stelligen Code daraus ein, um abzuschliessen. ` +
      "Falls du bereits ein Konto hast, steht es in der E-Mail: geh zurück und melde dich an.",
    unverified: "Deine E-Mail-Adresse ist noch nicht bestätigt. Gib den gesendeten Code ein oder fordere einen neuen an.",
    form: "E-Mail bestätigen",
    code: "Code aus der E-Mail",
    confirm: "Bestätigen",
    resend: "Neuen Code senden",
    resendIn: (seconds) => `Neuen Code senden in ${waitText(seconds, "de")}`,
    resent: "Falls die Adresse noch bestätigt werden muss, ist ein neuer Code unterwegs.",
    retryIn: (seconds) => `Erneut versuchen in ${waitText(seconds, "de")}`,
    back: "Zurück zur Anmeldung",
  },
  reset: {
    link: "Passwort vergessen?",
    title: "Passwort zurücksetzen",
    text: "Gib die E-Mail-Adresse deines Kontos ein, und wir senden dir einen Code für ein neues Passwort.",
    requestForm: "Code anfordern",
    send: "Code senden",
    sent: (email) =>
      `Falls ein Konto für ${email} existiert, haben wir einen 6-stelligen Code dorthin gesendet. Gib ihn zusammen mit deinem neuen Passwort ein.`,
    form: "Neues Passwort festlegen",
    newPassword: "Neues Passwort",
    save: "Neues Passwort speichern",
    resent: "Falls ein Konto existiert, ist ein neuer Code unterwegs.",
    haveCode: "Ich habe bereits einen Code",
    haveCodeText: (email) => `Gib den Code aus der E-Mail an ${email} zusammen mit deinem neuen Passwort ein.`,
    done: "Dein Passwort wurde geändert und jedes Gerät wurde abgemeldet. Melde dich mit dem neuen Passwort an.",
  },
  mfa: {
    title: "Zweistufige Anmeldung",
    text: "Gib den 6-stelligen Code aus deiner Authenticator-App ein.",
    resetText: "Dein Konto nutzt die zweistufige Anmeldung. Gib den Code aus deiner Authenticator-App ein, um das neue Passwort zu setzen.",
    recoveryText: "Gib einen deiner Wiederherstellungscodes ein. Jeder gilt einmal.",
    form: "Zweiter Schritt",
    appCode: "Code aus der App",
    recoveryCode: "Wiederherstellungscode",
    useRecovery: "Stattdessen einen Wiederherstellungscode nutzen",
    useApp: "Stattdessen den Code aus der App nutzen",
    confirm: "Weiter",
    wrongCode: "Der Code ist falsch. Prüfe, ob die Uhrzeit deines Smartphones stimmt, warte auf den nächsten Code oder nutze einen Wiederherstellungscode.",
    expired: "Das hat zu lange gedauert. Bitte starte erneut.",
    lostLink: "Smartphone und Wiederherstellungscodes verloren?",
    lostTitle: "Smartphone und Wiederherstellungscodes verloren",
    lostText:
      "Wir können die zweistufige Anmeldung nach 7 Tagen Wartezeit entfernen. Deine E-Mail-Adresse und deine Backup-Adresse " +
      "werden sofort informiert; eine Anmeldung mit App oder Wiederherstellungscode oder ein Abbruch in den Einstellungen stoppt den Vorgang.",
    lostStart: "7-Tage-Wartezeit starten",
    lostPending: (date) =>
      `Ab dem ${date}: Wähle „Passwort vergessen“ und setze mit dem Code per E-Mail ein neues Passwort; dadurch wird ` +
      "die zweistufige Anmeldung entfernt. Das Datum kam auch per E-Mail.",
    lostReady:
      "Die Wartezeit ist vorbei: Wähle „Passwort vergessen“ und setze mit dem Code per E-Mail ein neues Passwort. Dadurch " +
      "wird die zweistufige Anmeldung entfernt.",
    lostBack: "Zurück zum Code",
  },
  security: {
    title: "Zweistufige Anmeldung",
    nudgeTitle: "Konto schützen",
    nudgeText:
      "Mit der zweistufigen Anmeldung wird zusätzlich ein Code aus einer Authenticator-App auf deinem Smartphone abgefragt, " +
      "sodass ein gestohlenes Passwort allein nicht ausreicht.",
    on: "An: Beim Anmelden wird ein Code aus deiner Authenticator-App abgefragt.",
    codesLeft: (n) => (n === 1 ? "Noch 1 Wiederherstellungscode." : `Noch ${n} Wiederherstellungscodes.`),
    enable: "Zweistufige Anmeldung aktivieren",
    enableForm: "Zweistufige Anmeldung einrichten",
    passwordFirst: "Gib zum Start dein Passwort ein.",
    next: "Weiter",
    scan: "Scanne diesen QR-Code mit deiner Authenticator-App oder gib den Schlüssel von Hand ein.",
    qrAlt: "QR-Code für deine Authenticator-App",
    key: "Schlüssel",
    confirmText: "Gib dann den 6-stelligen Code ein, den die App anzeigt.",
    confirm: "Aktivieren",
    codesTitle: "Deine Wiederherstellungscodes",
    codesText:
      "Falls du dein Smartphone verlierst, meldet dich jeder dieser Codes einmalig an. Speichere sie jetzt sicher " +
      "(Passwortmanager oder Papier): Sie werden nur dieses eine Mal angezeigt.",
    download: "Als .txt herunterladen",
    saved: "Ich habe meine Wiederherstellungscodes gespeichert",
    wrongAppCode: "Dieser Code stimmt nicht. Prüfe die Uhrzeit auf deinem Smartphone und gib den aktuell angezeigten Code ein.",
    done: "Fertig",
    disable: "Zweistufige Anmeldung ausschalten",
    codeOrRecovery: "Code aus der App oder Wiederherstellungscode",
    disableButton: "Ausschalten",
    renew: "Neue Wiederherstellungscodes",
    renewText: "Erstellt zehn neue Codes; die alten werden ungültig.",
    renewButton: "Neue Codes erstellen",
    busy: "Einen Moment…",
    fileTitle: "Buddy-Coach-Wiederherstellungscodes",
    fileText: "Jeder Code funktioniert einmal, falls du deine Authenticator-App nicht nutzen kannst.",
    loggedOut: "Die zweistufige Anmeldung wurde geändert und alle Geräte wurden abgemeldet. Melde dich erneut an.",
    enabledWindow:
      "In den nächsten 7 Tagen schaltet ein Passwort-Reset per E-Mail die zweistufige Anmeldung noch ab, damit dich niemand " +
      "aussperren kann. Danach braucht auch ein Reset die App oder einen Wiederherstellungscode.",
    recoveryTitle: "Anfrage zum Entfernen der zweistufigen Anmeldung",
    recoveryText: (date) =>
      `Jemand hat angegeben, dass Smartphone und Wiederherstellungscodes verloren sind. Ab dem ${date} entfernt ein Passwort-Reset per E-Mail ` +
      "die zweistufige Anmeldung. Falls du das nicht warst, brich den Vorgang ab und ändere dein Passwort.",
    recoveryCancel: "Anfrage abbrechen",
    recoveryCancelled: "Die Anfrage wurde abgebrochen.",
    emailTitle: "E-Mail-Adresse",
    emailChange: "E-Mail-Adresse ändern",
    emailPending: (address) => `${address}: wartet auf den gesendeten Bestätigungscode.`,
    emailUndo: (date) =>
      `Vor Kurzem geändert. Bis zum ${date} macht der an die vorherige Adresse gesendete Code das rückgängig; ` +
      "danach kannst du die Adresse wieder ändern.",
    emailText:
      "Wir senden einen Code an die neue Adresse. Sobald du ihn eingegeben hast, meldest du dich mit dieser Adresse an, " +
      "und deine anderen Geräte werden abgemeldet. Während 7 Tagen kann ein an die jetzige Adresse " +
      "gesendeter Code die Änderung rückgängig machen; das schaltet auch die zweistufige Anmeldung aus, falls sie " +
      "weniger als 7 Tage vor der Änderung oder danach aktiviert wurde.",
    emailNew: "Neue E-Mail-Adresse",
    emailCodeText:
      "Gib den 6-stelligen Code ein, den wir an die neue Adresse gesendet haben. Falls die Adresse nicht verwendet " +
      "werden kann, steht das in der E-Mail dort.",
    emailEnterCode: "Code für die neue Adresse eingeben",
    emailDone: "Deine E-Mail-Adresse wurde geändert. Melde dich ab jetzt mit der neuen an.",
    backupTitle: "Backup-E-Mail",
    backupText:
      "Erhält ebenfalls Sicherheitshinweise und Passwort-Reset-Codes. Sie wird nie zur Anmeldung genutzt und ersetzt nie " +
      "die zweistufige Anmeldung.",
    backupNone: "Noch keine Backup-Adresse.",
    backupPending: (address) => `${address}: wartet auf den gesendeten Bestätigungscode.`,
    backupVerified: (address) => `${address}: bestätigt.`,
    backupAdd: "Backup-E-Mail hinzufügen",
    backupChange: "Ändern",
    backupRemove: "Entfernen",
    backupRemoveButton: "Backup-E-Mail entfernen",
    backupEmail: "Backup-E-Mail-Adresse",
    backupSend: "Code senden",
    backupCodeText: "Gib den 6-stelligen Code ein, den wir an die Backup-Adresse gesendet haben.",
    backupEnterCode: "Code eingeben",
    backupConfirm: "Bestätigen",
    backupDone: "Die Backup-Adresse ist bestätigt.",
    sessionsTitle: "Angemeldete Geräte",
    sessionsText: "Geräte, die in deinem Konto angemeldet bleiben dürfen.",
    sessionsNone: "Keine aktiven Geräte gefunden.",
    sessionWeb: "Webbrowser",
    sessionMobile: "Smartphone-App",
    sessionApp: "Unbekanntes Gerät (ältere Anmeldung)",
    sessionCurrent: "Dieses Gerät",
    sessionSignedIn: (date) => `Angemeldet am ${date}`,
    sessionLogout: "Abmelden",
    sessionsLogoutOthers: "Andere Geräte abmelden",
    sessionRevoked: "Dieses Gerät wurde abgemeldet.",
    sessionsOthersRevoked: "Alle anderen Geräte wurden abgemeldet.",
  },
  settings: {
    title: "Einstellungen",
    lookTitle: "Sprache und Design",
    exportTitle: "Meine Daten herunterladen",
    exportText:
      "Eine ZIP-Datei mit Konto, Profil, Zielen, Check-ins, Schlaf- und Erholungswerten von deinen Geräten, " +
      "Trainings, Gewichten, Ernährungstagebuch, Coach-Gespräch, verbundenen Konten und Einwilligungen (data.json) sowie allen " +
      "Fotos in voller Grösse. Du kannst sie 3-mal pro Stunde herunterladen.",
    exportButton: "Meine Daten herunterladen",
    exporting: "Wird vorbereitet…",
    exportStarted: "Der Download wurde gestartet. Dein Browser zeigt an, sobald er fertig ist.",
    deleteTitle: "Konto löschen",
    deleteText: "Dadurch werden dein Konto und alle darin gespeicherten Daten endgültig gelöscht:",
    deleteItems: [
      "dein Profil und deine Ziele",
      "Check-ins, Trainings und Gewichte",
      "Schlaf- und Erholungswerte von deinen Geräten",
      "dein Ernährungstagebuch",
      "dein Gespräch mit dem Coach",
      "alle Fotos",
      "verbundene Konten (Withings, WHOOP, Polar) und ihr Synchronisierungsverlauf",
    ],
    deleteHint:
      "Das kann nicht rückgängig gemacht werden. Lade deine Daten zuerst herunter, wenn du eine Kopie brauchst. Deine Konten bei Withings, " +
      "WHOOP oder Polar bleiben bestehen; Buddy Coach versucht seinen Zugriff dort zu beenden; du kannst das dort prüfen und entfernen.",
    deleteConfirm: "Ich verstehe, dass mein Konto und meine Daten endgültig gelöscht werden.",
    deleteButton: "Mein Konto löschen",
    deleting: "Wird gelöscht…",
    privacyTitle: "Datenschutz",
    aiLabel: "KI-Coach erlauben",
    aiGiven: (date) => `Erlaubt am ${date}.`,
    aiOff: "Aus: Der Coach antwortet nicht.",
    aiRecipient: (recipient) => `Die Daten des Coachs gehen an: ${recipient}.`,
    photosLabel: "Lebensmittelerkennung auf Mahlzeitenfotos erlauben",
    photosOff: "Aus: Es wird kein Mahlzeitenfoto zur Erkennung gesendet.",
    photosRecipient: (recipient) => `Gewählte Mahlzeitenfotos gehen an: ${recipient}.`,
    healthLabel: "Verarbeitung meiner Gesundheitsdaten erlauben",
    healthOff: "Aus: Nichts wird angezeigt, gespeichert oder synchronisiert und der Coach pausiert. Gespeicherte Daten bleiben, bis du sie löschst.",
    healthConfirm:
      "Einwilligung widerrufen? Buddy Coach stoppt dann die Verarbeitung deiner Gesundheitsdaten: Nichts wird angezeigt, gespeichert " +
      "oder synchronisiert und der Coach pausiert, bis du wieder zustimmst. Gespeicherte Daten bleiben, bis du sie löschst.",
    healthWithdraw: "Einwilligung widerrufen",
    clearCoach: "Gespräch mit dem Coach löschen",
    noticeLink: "Datenschutzerklärung lesen",
  },
  start: {
    notFinished: "Deine Einrichtung ist noch nicht abgeschlossen.",
    goalSaved: (title) => `Dein Hauptziel: ${title}. Du kannst es in der Übersicht ändern.`,
    connectTitle: "Uhr oder Smartphone verbinden",
    connectText: "Dann musst du nicht jedes Training und jedes Gewicht selbst eintragen. Du kannst das auch später unter Verbindungen tun oder ganz lassen.",
    phoneTitle: "Mit der Smartphone-App",
    toOverview: "Zur Übersicht",
  },
  profile: {
    yours: "Dein Profil",
    about: "Über dich",
    intro: "Dein Coach nutzt diese Angaben, um deine Zielwerte zu berechnen. Du kannst sie später ändern.",
    form: "Profil",
    body: "Körper",
    training: "Training",
    birthYear: "Geburtsjahr",
    adultsOnly: (min, max) =>
      `Geburtsjahr: Gib ${min} bis ${max} ein. Buddy Coach ist nur für Erwachsene ab 18 Jahren.`,
    sex: "Geschlecht",
    choose: "Auswählen…",
    male: "Männlich",
    female: "Weiblich",
    height: "Grösse (cm)",
    weight: "Gewicht (kg)",
    experience: "Erfahrung",
    levels: { beginner: "Anfänger", intermediate: "Fortgeschritten", advanced: "Sehr erfahren", elite: "Spitzenniveau" },
    coachStyle: "Coach-Stil",
    styles: { friendly: "Freundlich", strict: "Streng", data_driven: "Datenbasiert" },
    days: "Trainingstage pro Woche",
    minutes: "Minuten pro Einheit",
    save: "Speichern",
    saveContinue: "Speichern und weiter",
  },
  privacy: {
    title: "Datenschutz\u00aderklärung", // a soft hyphen: too long for one line at 320 px
    draft: "Entwurf: Verantwortlicher, Kontakt und Hosting werden vor dem Start ergänzt.",
    whatTitle: "Was verarbeitet wird",
    what: [
      "Dein Konto: E-Mail-Adresse und dein Passwort nur als Hash. Mit zweistufiger Anmeldung auch der Schlüssel " +
        "deiner Authenticator-App (verschlüsselt) und deine Wiederherstellungscodes (nur als Hashes). Bei einer " +
        "Backup-E-Mail-Adresse auch diese: Sie erhält nur Sicherheitshinweise und Passwort-Reset-Codes. Eine neue, " +
        "noch nicht bestätigte E-Mail-Adresse etwa einen Tag; nach einer Änderung während 7 Tagen auch die vorherige, " +
        "damit du sie rückgängig machen kannst. Bei einer " +
        "Anfrage zum Entfernen der zweistufigen Anmeldung nach Verlust des Smartphones die Daten dieser Anfrage.",
      "Dein Profil und deine Ziele: Geburtsjahr, Geschlecht, Grösse, Gewicht, wie viel du dich an einem normalen Tag " +
        "bewegst, Erfahrung, Trainingszeit, Coach-Stil.",
      "Gesundheitsdaten: Körpergewicht, tägliche Check-ins (Schlaf, Muskelkater, Stimmung, Schmerzen, Ruhepuls, " +
        "Herzfrequenzvariabilität), Schlaf- und Pulswerte von Geräten falls eingeschaltet, Trainings, Ernährungstagebuch " +
        "sowie Mahlzeiten-, Fortschritts- und Profilfotos.",
      "Wenn du antwortest, den Gesundheits-Check (zum Beispiel Herzkrankheit, hoher Blutdruck, Schwangerschaft, eine Verletzung und wo " +
        "sie ist sowie ob du ärztlich freigegeben bist), wie du isst, was etwas über deinen Glauben verraten kann, deine Allergien und " +
        "deine Mahlzeiten pro Tag. Jede Frage lässt sich überspringen, und die Antworten kannst du im Profil löschen.",
      "Dein Gespräch mit dem KI-Coach: was du schreibst, die Antworten, wann und in welcher Sprache sowie wann du " +
        "nach einer Warnung fortgefahren bist. Was du schreibst, kann Gesundheitsdaten enthalten.",
      "Deine Einwilligungen und wann du sie erteilt oder widerrufen hast.",
    ],
    purposesTitle: "Zwecke",
    purposes: [
      "Berechnung deiner Ernährungsziele, Bereitschaft und Trainingsbelastung sowie Anzeige deines Fortschritts.",
      "Ein lockerer Trainingsplan, solange ein Punkt des Gesundheits-Checks offen ist, kein Abnehmen während einer Schwangerschaft oder " +
        "nach einer Geburt und eine Erinnerung an deine Allergien dort, wo du Essen einträgst. Lebensmittel werden nie auf Allergene geprüft.",
      "Beantwortung deiner Fragen im KI-Coach und Speicherung deines Gesprächs, nur wenn du es erlaubst.",
      "Erkennung des Essens auf einem Mahlzeitenfoto, nur wenn du es erlaubst und anforderst; du prüfst jedes Ergebnis, " +
        "bevor etwas in dein Tagebuch gelangt.",
    ],
    basisTitle: "Rechtsgrundlage",
    basis:
      "Wir bitten um deine ausdrückliche Einwilligung zur Verarbeitung von Gesundheitsdaten (revDSG Art. 6 Abs. 7; DSGVO Art. 9 Abs. 2 lit. a). " +
      "Du kannst sie jederzeit widerrufen; dies stoppt nur die zukünftige Verarbeitung.",
    basisMore:
      "KI-Coach und Lebensmittelerkennung auf Fotos haben jeweils eine eigene Einwilligung; alle drei kannst du in den Einstellungen " +
      "ausschalten. Ohne Einwilligung zur Verarbeitung von Gesundheitsdaten verarbeitet die App keine: Nichts wird angezeigt, gespeichert " +
      "oder von verbundenen Konten synchronisiert, und der Coach antwortet nicht. Bereits Gespeichertes bleibt, bis du es löschst: Du kannst " +
      "es weiterhin herunterladen, einzelne Einträge und verbundene Konten entfernen oder dein gesamtes Konto löschen. Um deine Daten " +
      "wieder in der App zu sehen, ist erneut deine Einwilligung nötig.",
    recipientsTitle: "Empfänger",
    aiRecipient: (recipient) =>
      `KI-Coach: deine Nachricht, die letzten Nachrichten deines Gesprächs (höchstens 6 Fragen mit Antworten aus den letzten 7 Tagen) ` +
      `und die für die Aufgabe nötigen Daten wie Alter, Geschlecht, Grösse, Gewicht, Erfahrung, Trainingszeit, Ziele, heutiger Check-in ` +
      `und Bereitschaft, Ernährungsziele, Trainingsbelastung, Ernährungssummen, Gewichtstrend und Gesundheitshinweise für Supplement-Beratung ` +
      `(z. B. Schwangerschaft, Medikamente) gehen an: ${recipient}. Die App fügt keinen Namen, keine E-Mail, keine Kennungen und keine ` +
      `Lebensmittelnamen hinzu. Schlaf- und Pulswerte von Geräten werden nicht gesendet, nur die daraus berechnete Bereitschaft. Gewichte ` +
      `aus einem verbundenen Withings-Konto werden ebenfalls nicht gesendet. Deine Angabe zur Alltagsbewegung wird nicht gesendet, nur die daraus berechneten Ziele. ` +
      `Aus dem Gesundheits-Check erhält er nur, ob dein Plan ein sicherer Einstieg ist und dass Supplemente fachlichen Rat brauchen, dazu ` +
      `deine Ernährungsweise und deine Mahlzeiten pro Tag. Deine Gesundheitsangaben, deine Allergien und die Wörter halal und koscher ` +
      `werden nicht gesendet (nur, dass du eigene Regeln beim Essen hast).`,
    aiRecipientUnknown: "den KI-Anbieter, den dieser Server nutzt; die App nennt ihn, bevor du den KI-Coach erlaubst",
    photoRecipient: (recipient) =>
      `Lebensmittelerkennung: das gewählte Mahlzeitenfoto, verkleinert und ohne Standort- oder Kameradaten, geht an: ${recipient}. Sonst wird nichts mitgesendet.`,
    photoRecipientUnknown:
      "das Bildmodell, das dieser Server nutzt, sofern er Lebensmittelerkennung anbietet; die App nennt es, bevor du sie erlaubst",
    openFoodFacts:
      "Open Food Facts: Lebensmittelsuchen und Barcodes gehen direkt von deinem Gerät an Open Food Facts, mit der IP-Adresse " +
      "deines Geräts und dem Suchbegriff, ohne Kontodaten.",
    connected:
      "Verbundene Konten (Withings, WHOOP, Polar): Wenn du sie verbindest, sind sie Datenquellen. Buddy Coach liest dort nur die " +
      "gewählten Datenarten sowie Schlaf, Herzfrequenzvariabilität und Ruhepuls erst nach Aktivierung. Die Smartphone-App tut dasselbe " +
      "mit Apple Health und Health Connect und – nur auf deinen Wunsch – auch im Hintergrund. Konten können sich mehrmals täglich selbst " +
      "synchronisieren, während du die App nutzt (unter Verbindungen steht, wie oft); ob du sie nutzt, wird anhand deiner neuesten " +
      "Anmeldesitzung erkannt. Ist nichts ausgewählt, wird nichts gelesen. Pro Synchronisierung werden nur Zeitpunkt und Anzahl der " +
      "Datensätze, niemals die Werte, für höchstens 90 Tage (neueste 50) gespeichert; beim Trennen wird dieser Verlauf gelöscht. Beim " +
      "Trennen oder Löschen des Kontos versucht Buddy Coach, den Zugriff bei Withings, WHOOP und Polar zu beenden; du kannst das dort in " +
      "deinem Konto prüfen und entfernen. Für Withings und Polar wird dafür deine dortige Benutzer-ID gespeichert; die ID ist in deinem " +
      "Datenexport enthalten.",
    retentionTitle: "Speicherdauer",
    retention:
      "Schlaf- und Pulswerte von Geräten werden nach 30 Tagen gelöscht und sofort, wenn du sie abschaltest oder das Konto trennst; " +
      "was du in einem Check-in gespeichert hast, bleibt erhalten. Fotos werden verschlüsselt und ohne Standortdaten gespeichert. " +
      "Mahlzeitenfotos werden nach 90 Tagen gelöscht. Dein Gespräch mit dem KI-Coach wird verschlüsselt gespeichert; Nachrichten werden " +
      "nach 90 Tagen gelöscht, höchstens die neuesten 500 Fragen bleiben. Wenn du den KI-Coach ausschaltest, bleibt das Gespräch erhalten, " +
      "wird nicht mehr gesendet und nichts wird hinzugefügt; du kannst es jederzeit auf der Coach-Seite oder in den Einstellungen löschen. " +
      "Alles Weitere bleibt bestehen, solange du ein Konto hast, und wird mit ihm gelöscht.",
    logs:
      "Server-Logs werden 14 Tage aufbewahrt. Sie enthalten technische Details (Zeit, genutzter App-Bereich, Fehler, interne Konto-IDs) " +
      "und keine Gesundheitsdaten. App und Webserver führen keine Zugriffsprotokolle mit IP-Adressen.",
    rightsTitle: "Deine Rechte",
    rights:
      "In den Einstellungen kannst du alle deine Daten samt Fotos als eine ZIP-Datei herunterladen und dein Konto mit allen Daten löschen. " +
      "Dein Profil kannst du jederzeit korrigieren.",
    adultsTitle: "Nur für Erwachsene",
    adults: "Buddy Coach ist nur für Erwachsene (ab 18 Jahren).",
    controllerTitle: "Verantwortlicher und Kontakt",
    controller: "Wird vor dem Start ergänzt.",
    back: "Zurück",
  },
  errors: {
    unauthenticated: "Deine Sitzung ist abgelaufen. Melde dich erneut an.",
    ...SHARED_TEXT.de.errors,
  },
};
