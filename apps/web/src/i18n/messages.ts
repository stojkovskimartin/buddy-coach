/**
 * Every text of the web app, in English and Macedonian. Shared wording (check-in questions,
 * readiness, meals, summaries) comes from SHARED_TEXT in @buddy/shared. `Messages` is the English
 * shape, so a missing Macedonian text fails the typecheck.
 */
import type { Goal, GoalIn } from "@buddy/api-client";
import { mkCount, mkNumber } from "@buddy/shared";

type GoalType = Goal["goal_type"];
type Sport = NonNullable<GoalIn["sport"]>;
type Agent = "head_coach" | "nutrition" | "training" | "recovery" | "progress" | "motivation";

const en = {
  dateLocale: "en-GB",
  loading: "Loading…",
  tryAgain: "Try again",
  delete: "Delete",
  close: "Close",
  units: { kg: "kg", g: "g", kcal: "kcal" },
  shell: {
    brandHome: "Buddy Coach, home",
    mainNav: "Main",
    skip: "Skip to content",
    logout: "Log out",
    theme: "Theme",
    themes: { light: "Light", dark: "Dark", system: "System" },
    language: "Language",
    nav: {
      dashboard: "Dashboard",
      food: "Food",
      progress: "Progress",
      coach: "Coach",
      connections: "Connections",
      profile: "Profile",
      settings: "Settings",
    },
    profilePicture: "Profile picture",
  },
  greeting: { morning: "Good morning", afternoon: "Good afternoon", evening: "Good evening" },
  checkinPrompt: {
    morning: "How do you feel this morning?",
    afternoon: "How is your day going?",
    evening: "How was your day?",
  },
  dashboard: {
    askCoach: "Ask your coach",
    goals: "Your goals",
    newGoal: "New goal",
    noGoal: "No active goal yet. Add one to get targets and plans that fit.",
    mainGoal: " · main goal",
    daysToGo: (n: number) => ` · ${n} days to go`,
    recentDays: "Recent days",
    recentList: "Readiness of the last days",
    noHistory: (n: number) => `No check-ins in the last ${n} days yet.`,
  },
  goalTypes: {
    lose_weight: "Lose weight",
    gain_weight: "Gain weight",
    maintain_weight: "Maintain weight",
    recomposition: "Recomposition",
    endurance_event: "Endurance event",
    mountain_sport: "Mountain sport",
    strength: "Strength",
    general_fitness: "General fitness",
  } satisfies Record<GoalType, string>,
  sports: {
    running: "Running",
    cycling: "Cycling",
    swimming: "Swimming",
    triathlon: "Triathlon",
    hiking: "Hiking",
    ski_touring: "Ski touring",
    alpine_skiing: "Alpine skiing",
    climbing: "Climbing",
  } satisfies Partial<Record<Sport, string>>,
  goalForm: {
    title: "New goal",
    type: "Type",
    name: "Title",
    sport: "Sport",
    distance: "Distance (km)",
    targetWeight: "Target weight (kg)",
    targetDate: "Target date",
    optional: " – optional",
    makeMain: "Make this my main goal",
    mainReplaced: " (your current main goal becomes secondary)",
    add: "Add goal",
  },
  checkin: {
    form: "Daily check-in",
    optional: "Optional",
    skipped: "Skipped for today. You can still check in whenever you like.",
    checkIn: "Check in",
    notNow: "Not now",
    readiness: (score: number) => `Readiness ${score}/100`,
    change: "Change today's answers",
    sleepHours: "Hours of sleep (optional)",
    save: "Save check-in",
    saving: "Saving…",
  },
  targets: { title: "Today's food targets" },
  weight: {
    title: "Weight",
    measured: (day: string) => `measured ${day}`,
    trend: (from: string, to: string) => `Weight trend (7-day average) from ${from} to ${to} kg`,
    deleteEntry: (kg: string, day: string) => `Delete ${kg} kg from ${day}`,
    form: "Log your weight",
    input: "Weight now (kg)",
    save: "Save weight",
  },
  food: {
    title: "Food",
    day: "Day",
    nothing: "Nothing logged for this day yet.",
    deleteEntry: (name: string) => `Delete ${name}`,
    mealPhotos: "Meal photos",
    photosNote: "Meal photos are removed after 90 days; what you ate stays.",
    calories: "Calories",
    eatenOfTarget: (label: string) => `${label} eaten of target`,
    add: "Add food",
    meal: "Meal",
    searchForm: "Food search",
    search: "Search food",
    placeholder: "e.g. oat flakes",
    searchButton: "Search",
    barcodeForm: "Find by barcode",
    barcode: "Barcode",
    find: "Find",
    results: "Search results",
    noMatch: "No match. Try other words or type it in.",
    per100g: "kcal / 100 g",
    choose: "Choose",
    chooseEntry: (name: string) => `Choose ${name}`,
    portion: "Portion",
    gramsEaten: "Grams eaten",
    preview: (kcal: number, protein: number, carbs: number, fat: number) =>
      `${kcal} kcal · protein ${protein} g · carbs ${carbs} g · fat ${fat} g`,
    addTo: (meal: string) => `Add to ${meal.toLowerCase()}`,
    typeInstead: "Type in a food instead",
    noBarcode: "No food with this barcode in Open Food Facts. Search by name or type it in.",
    gramsError: "Enter the grams eaten (1-5000).",
    manualForm: "Type in a food",
    manualError: "Enter a name, the grams (1-5000) and the calories; protein, carbs and fat are optional.",
    foodName: "Food",
    forPortion: "For the portion eaten:",
    kcalField: "Calories (kcal)",
    proteinField: "Protein (g)",
    carbsField: "Carbs (g)",
    fatField: "Fat (g)",
    back: "Back to search",
    searchUnavailable: "Food search is not available right now. Try again in a minute.",
  },
  progress: {
    title: "Progress",
    period: "Period",
    weight: "Weight",
    noWeights: "No weights in this period yet.",
    latest: (kg: string) => `Latest ${kg} kg`,
    weightChart: (days: number) => `Weight over ${days} days, 7-day trend and measurements`,
    measured: "Measured",
    trend: "7-day trend",
    food: "Food",
    noFood: "No food logged in this period yet.",
    kcalChart: (days: number, target: number | null) =>
      `Calories per logged day over ${days} days${target ? `, line at today's target of ${target} kcal` : ""}`,
    training: "Training",
    noWorkouts: "No workouts in this period yet.",
    loadChart: (days: number) => `Fitness and fatigue over ${days} days`,
    fitness: "Fitness",
    fatigue: "Fatigue",
    photos: "Progress photos",
    photosNote: "Only you can see them. They are stored without location data.",
    readiness: "Readiness",
    noCheckins: "No check-ins in this period yet.",
    readinessChart: "Readiness score per check-in, 0 to 100",
  },
  photos: {
    loadingState: "loading",
    failedState: "could not be loaded",
    wrongType: "Choose a JPEG, PNG or WebP photo.",
    tooBig: "A photo can be at most 10 MB.",
    open: (title: string, day: string) => `Open ${title.toLowerCase()} from ${day}`,
    alt: (title: string, day: string) => `${title} from ${day}`,
    delete: "Delete photo",
    uploading: "Uploading…",
    chooseAvatar: "Choose a profile picture",
    add: "Add a photo",
  },
  connections: {
    title: "Connections",
    intro: "Bring in workouts from your watch and weight from your scale. Everything else is calculated from them.",
    phoneTitle: "Phone health app (watches and smart scales)",
    phoneText:
      "Watches, fitness apps and smart scales that write to Apple Health on iPhone or Health Connect on " +
      "Android are included: Apple Watch, Garmin, WHOOP, Withings and many more on iPhone; Samsung, Google " +
      "and Fitbit, Xiaomi, Garmin and many more on Android. Connect it once in the Buddy Coach phone app " +
      "(Today → Watch and scale); it syncs when you open the app.",
    fitTitle: "Watch files (FIT)",
    fitText:
      "Sports watches save activities as .fit files. On the Garmin Connect website: open the activity → ⚙ → " +
      "Export original (a zip with the .fit file inside); other brands offer an export in their app or " +
      "website. Uploading the same activity again updates it.",
    importing: "Importing…",
    upload: "Upload a .fit file",
    notFit: "Choose a .fit file exported from your watch.",
    fitTooBig: "A FIT file can be at most 10 MB.",
    manualTitle: "Typed in",
    accountsTitle: "Accounts",
    accountsText:
      "Connect an account directly, without the phone. If that app already sends the same data to Apple " +
      "Health or Health Connect, use only one of the two, or everything shows up twice. Strava and Polar " +
      "come next.",
    what: { withings: "weight from Withings smart scales", whoop: "workouts from WHOOP" },
    connect: (name: string) => `Connect ${name}`,
    sync: (name: string) => `Sync ${name} now`,
    disconnect: (name: string) => `Disconnect ${name}`,
    connected: "Connected",
    connectedSynced: (when: string) => `Connected, last sync ${when}`,
    notConnected: "Not connected",
    notSetUp: "Not set up on this server yet",
    workouts: (n: number, when: string) => `${n} ${n === 1 ? "workout" : "workouts"}, latest ${when}`,
    weights: (n: number, when: string) => `${n} ${n === 1 ? "weight" : "weights"}, latest ${when}`,
    nothingYet: "Nothing yet",
    callbackTitle: "Connecting your account",
    callbackBusy: "Bringing in your data…",
    callbackFailed: "The account was not connected. Try again from Connections.",
    callbackDone: (name: string, result: string) => `${name} is connected: ${result}.`,
    callbackSyncFailed: (name: string) =>
      `${name} is connected. Bringing in the data failed; use Sync now in Connections.`,
    back: "Back to Connections",
  },
  coach: {
    title: "Your coach",
    agents: {
      head_coach: "Head Coach",
      nutrition: "Nutrition",
      training: "Training",
      recovery: "Recovery",
      progress: "Progress",
      motivation: "Motivation",
    } satisfies Record<Agent, string>,
    suggestions: [
      "How many calories should I eat today?",
      "What should I eat after a hard interval session?",
      "Should I take creatine?",
      "I slept badly – should I still train today?",
    ],
    important: "Important",
    unreachable: "Could not reach your coach",
    thinking: "Coach is thinking…",
    form: "Message the coach",
    message: "Your message",
    placeholder: "Ask about food, training or recovery…",
    send: "Send",
    disclaimer: "Buddy Coach is not a doctor. For medical questions, see a professional.",
    consentTitle: "Allow the AI coach?",
    consentText: (recipient: string) =>
      `To answer, your coach sends your message and the data the task needs, such as age, sex, height, ` +
      `weight, experience, training time, goals, today's check-in and readiness, food targets, ` +
      `training load, food totals, weight trend and health notes for supplement advice (e.g. ` +
      `pregnancy, medication), to: ${recipient}. The app adds no name, e-mail or food names; what you ` +
      `type is sent as written. You can turn this off in Settings.`,
    allow: "Allow",
    allowing: "Saving…",
    notNow: "Not now",
    stillOff: "The coach stays off until you allow it.",
  },
  /** Who receives the coach's data; the server's fixed values, translated. */
  recipients: {
    dev: "no one: answers come from the app itself",
    local: "no one: a model on this server",
    anthropic: "Anthropic (USA)",
    unknown: "the AI provider this server uses",
  },
  consentGate: {
    title: "Your consent is needed",
    text:
      "Buddy Coach works with health data: your body measurements, food, training, sleep and wellbeing. " +
      "It needs your explicit consent to process them; without it, the app cannot be used.",
    agree: "I agree",
    agreeing: "Saving…",
    instead: "Don't want to agree? You can delete your account and all its data instead.",
    deleteLink: "Delete my account",
  },
  login: {
    tagline: "Your coach for nutrition, training and recovery.",
    welcome: "Welcome back",
    welcomeText: "Log in to see today's plan and how you are doing.",
    create: "Create your account",
    createText: "Free, and your data stays yours.",
    account: "Account",
    haveAccount: "I have an account",
    newAccount: "Create an account",
    email: "Email",
    password: "Password",
    showPassword: "Show password",
    passwordHint: (n: number) => `At least ${n} characters.`,
    busy: "One moment…",
    logIn: "Log in",
    createButton: "Create account",
    accountDeleted: "Your account and all its data have been deleted.",
    consent:
      "I agree that Buddy Coach processes my health data (body measurements, food, training, sleep and " +
      "wellbeing) to coach me.",
    noticeLink: "Read the privacy notice",
  },
  settings: {
    title: "Settings",
    lookTitle: "Language and theme",
    exportTitle: "Download my data",
    exportText:
      "One JSON file with your account, profile, goals, check-ins, workouts, weights, food diary, photo " +
      "details, connected accounts and consents. The photos themselves are not included.",
    exportButton: "Download my data",
    exporting: "Preparing…",
    deleteTitle: "Delete account",
    deleteText: "This deletes your account and everything stored with it, for good:",
    deleteItems: [
      "your profile and goals",
      "check-ins, workouts and weights",
      "your food diary",
      "all photos",
      "connected accounts (Withings, WHOOP)",
    ],
    deleteHint:
      "This cannot be undone. Download your data first if you want a copy. Your accounts at Withings " +
      "or WHOOP stay; you can remove Buddy Coach's access there.",
    deleteConfirm: "I understand that my account and data are deleted for good.",
    deleteButton: "Delete my account",
    deleting: "Deleting…",
    privacyTitle: "Privacy",
    aiLabel: "Allow the AI coach",
    aiGiven: (date: string) => `Allowed on ${date}.`,
    aiOff: "Off: the coach does not answer.",
    aiRecipient: (recipient: string) => `The coach's data goes to: ${recipient}.`,
    healthLine: "Processing of health data: needed to use the app — withdraw by deleting your account.",
    noticeLink: "Read the privacy notice",
  },
  profile: {
    yours: "Your profile",
    about: "About you",
    intro: "Your coach uses this to calculate your targets. You can change it later.",
    form: "Profile",
    body: "Body",
    training: "Training",
    birthYear: "Birth year",
    sex: "Sex",
    choose: "Choose…",
    male: "Male",
    female: "Female",
    height: "Height (cm)",
    weight: "Weight (kg)",
    experience: "Experience",
    levels: { beginner: "Beginner", intermediate: "Intermediate", advanced: "Advanced", elite: "Elite" },
    coachStyle: "Coach style",
    styles: { friendly: "Friendly", strict: "Strict", data_driven: "Data-driven" },
    days: "Training days per week",
    minutes: "Minutes per session",
    save: "Save",
    saveContinue: "Save and continue",
  },
  privacy: {
    title: "Privacy notice",
    draft: "Draft: the controller, contact and hosting are to be added before launch.",
    whatTitle: "What is processed",
    what: [
      "Your account: email address, and your password stored only as a hash.",
      "Your profile and goals: birth year, sex, height, weight, experience, training time, coach style.",
      "Health data: body weight, daily check-ins (sleep, soreness, mood, pain, heart rate values), " +
        "workouts, your food diary, and meal, progress and profile photos.",
      "Your consents and when you gave or withdrew them.",
    ],
    purposesTitle: "Purposes",
    purposes: [
      "Calculating your food targets, readiness and training load, and showing your progress.",
      "Answering your questions in the AI coach, only if you allow it.",
    ],
    basisTitle: "Legal basis",
    basis:
      "We ask for your explicit consent to process health data (revFADP Art. 6 para. 7; GDPR Art. 9(2)(a)). " +
      "You can withdraw it at any time; this stops future processing only.",
    basisMore:
      "The AI coach has a consent of its own, which you can turn off in Settings. Withdrawing the consent to " +
      "process health data means deleting your account, because the app cannot work without it.",
    recipientsTitle: "Recipients",
    aiRecipient: (recipient: string) =>
      `AI coach: your message and the data the task needs, such as age, sex, height, weight, ` +
      `experience, training time, goals, today's check-in and readiness, food targets, training load, ` +
      `food totals, weight trend and health notes for supplement advice (e.g. pregnancy, medication), ` +
      `go to: ${recipient}. The app adds no name, e-mail, identifiers or food names; what you type is ` +
      `sent as written.`,
    aiRecipientUnknown: "the AI provider this server uses; the app names it before you allow the AI coach",
    openFoodFacts:
      "Open Food Facts: food searches and barcodes go from your device straight to Open Food Facts, with " +
      "your device's IP address and the search term, and no account data.",
    connected:
      "Connected accounts (Withings, WHOOP): if you connect them, they are sources: Buddy Coach reads your " +
      "weigh-ins or workouts from them.",
    retentionTitle: "How long data is kept",
    retention:
      "Meal photos are deleted after 90 days. Everything else is kept while you have an account and is " +
      "deleted with it.",
    rightsTitle: "Your rights",
    rights:
      "In Settings you can download all your data as one file and delete your account with all its data. " +
      "You can correct your profile at any time.",
    adultsTitle: "Adults only",
    adults: "Buddy Coach is for adults (18 and over).",
    controllerTitle: "Controller and contact",
    controller: "To be added before launch.",
    back: "Back",
  },
  /** Only used in Macedonian: English shows the server's own text. */
  errors: {
    unauthenticated: "",
    conflict: "",
    validation_failed: "",
    not_found: "",
    payload_too_large: "",
    forbidden: "",
    invalid_password: "",
    consent_required: "",
    provider_error: "",
    reconnect_required: "",
    server_outdated: "",
    network: "",
    unknown: "Something went wrong. Please try again.",
  },
};

export type Messages = typeof en;

const mk: Messages = {
  dateLocale: "mk-MK",
  loading: "Се вчитува…",
  tryAgain: "Обиди се повторно",
  delete: "Избриши",
  close: "Затвори",
  units: { kg: "кг", g: "г", kcal: "ккал" },
  shell: {
    brandHome: "Buddy Coach, почетна",
    mainNav: "Главно мени",
    skip: "Прескокни до содржината",
    logout: "Одјави се",
    theme: "Изглед",
    themes: { light: "Светол", dark: "Темен", system: "Според уредот" },
    language: "Јазик",
    nav: {
      dashboard: "Преглед",
      food: "Исхрана",
      progress: "Напредок",
      coach: "Тренер",
      connections: "Поврзувања",
      profile: "Профил",
      settings: "Поставки",
    },
    profilePicture: "Профилна слика",
  },
  greeting: { morning: "Добро утро", afternoon: "Добар ден", evening: "Добра вечер" },
  checkinPrompt: {
    morning: "Како се чувствуваш ова утро?",
    afternoon: "Како ти поминува денот?",
    evening: "Како ти помина денот?",
  },
  dashboard: {
    askCoach: "Прашај го тренерот",
    goals: "Твоите цели",
    newGoal: "Нова цел",
    noGoal: "Сè уште немаш активна цел. Додади една за да добиеш цели и планови што ти одговараат.",
    mainGoal: " · главна цел",
    daysToGo: (n) => ` · уште ${mkCount(n, "ден", "дена")}`,
    recentDays: "Последните денови",
    recentList: "Подготвеност во последните денови",
    noHistory: (n) => `Сè уште нема проверки во последните ${n} дена.`,
  },
  goalTypes: {
    lose_weight: "Слабеење",
    gain_weight: "Зголемување на тежината",
    maintain_weight: "Одржување на тежината",
    recomposition: "Рекомпозиција на телото",
    endurance_event: "Издржливост (трка)",
    mountain_sport: "Планински спорт",
    strength: "Сила",
    general_fitness: "Општа кондиција",
  },
  sports: {
    running: "Трчање",
    cycling: "Велосипедизам",
    swimming: "Пливање",
    triathlon: "Триатлон",
    hiking: "Планинарење",
    ski_touring: "Ски-тура",
    alpine_skiing: "Алпско скијање",
    climbing: "Качување",
  },
  goalForm: {
    title: "Нова цел",
    type: "Вид",
    name: "Наслов",
    sport: "Спорт",
    distance: "Растојание (км)",
    targetWeight: "Целна тежина (кг)",
    targetDate: "Целен датум",
    optional: " – по желба",
    makeMain: "Направи ја оваа цел главна",
    mainReplaced: " (сегашната главна цел станува споредна)",
    add: "Додади цел",
  },
  checkin: {
    form: "Дневна проверка",
    optional: "По желба",
    skipped: "Прескокнато за денес. Сепак можеш да ја пополниш проверката кога сакаш.",
    checkIn: "Пополни",
    notNow: "Не сега",
    readiness: (score) => `Подготвеност ${score}/100`,
    change: "Промени ги денешните одговори",
    sleepHours: "Часови сон (по желба)",
    save: "Зачувај",
    saving: "Се зачувува…",
  },
  targets: { title: "Денешни цели за исхрана" },
  weight: {
    title: "Тежина",
    measured: (day) => `измерено ${day}`,
    trend: (from, to) => `Тренд на тежината (просек за 7 дена) од ${from} до ${to} кг`,
    deleteEntry: (kg, day) => `Избриши ${kg} кг од ${day}`,
    form: "Внеси ја тежината",
    input: "Тежина сега (кг)",
    save: "Зачувај тежина",
  },
  food: {
    title: "Исхрана",
    day: "Ден",
    nothing: "Сè уште ништо не е внесено за овој ден.",
    deleteEntry: (name) => `Избриши ${name}`,
    mealPhotos: "Фотографии од оброци",
    photosNote: "Фотографиите од оброци се бришат по 90 дена; внесената храна останува.",
    calories: "Калории",
    eatenOfTarget: (label) => `${label}: изедено од целта`,
    add: "Додади храна",
    meal: "Оброк",
    searchForm: "Пребарување храна",
    search: "Пребарај храна",
    placeholder: "на пр. овесни снегулки",
    searchButton: "Пребарај",
    barcodeForm: "Најди по баркод",
    barcode: "Баркод",
    find: "Најди",
    results: "Резултати од пребарувањето",
    noMatch: "Нема совпаѓање. Пробај со други зборови или внеси ја рачно.",
    per100g: "ккал / 100 г",
    choose: "Избери",
    chooseEntry: (name) => `Избери ${name}`,
    portion: "Порција",
    gramsEaten: "Изедени грамови",
    preview: (kcal, protein, carbs, fat) =>
      `${kcal} ккал · протеини ${mkNumber(protein)} г · јаглехидрати ${mkNumber(carbs)} г · масти ${mkNumber(
        fat,
      )} г`,
    addTo: (meal) => `Додади во ${meal.toLowerCase()}`,
    typeInstead: "Внеси храна рачно",
    noBarcode: "Нема храна со овој баркод во Open Food Facts. Пребарај по име или внеси ја рачно.",
    gramsError: "Внеси ги изедените грамови (1–5000).",
    manualForm: "Рачно внесување храна",
    manualError: "Внеси име, грамови (1–5000) и калории; протеините, јаглехидратите и мастите се по желба.",
    foodName: "Храна",
    forPortion: "За изедената порција:",
    kcalField: "Калории (ккал)",
    proteinField: "Протеини (г)",
    carbsField: "Јаглехидрати (г)",
    fatField: "Масти (г)",
    back: "Назад кон пребарувањето",
    searchUnavailable: "Пребарувањето храна моментално не работи. Обиди се повторно за една минута.",
  },
  progress: {
    title: "Напредок",
    period: "Период",
    weight: "Тежина",
    noWeights: "Сè уште нема мерења во овој период.",
    latest: (kg) => `Последно ${kg} кг`,
    weightChart: (days) => `Тежина за ${days} дена, тренд за 7 дена и мерења`,
    measured: "Измерено",
    trend: "Тренд за 7 дена",
    food: "Исхрана",
    noFood: "Сè уште нема внесена храна во овој период.",
    kcalChart: (days, target) =>
      `Калории по внесен ден за ${days} дена${target ? `, линија на денешната цел од ${target} ккал` : ""}`,
    training: "Тренинг",
    noWorkouts: "Сè уште нема тренинзи во овој период.",
    loadChart: (days) => `Кондиција и замор за ${days} дена`,
    fitness: "Кондиција",
    fatigue: "Замор",
    photos: "Фотографии за напредокот",
    photosNote: "Само ти можеш да ги видиш. Се чуваат без податоци за локацијата.",
    readiness: "Подготвеност",
    noCheckins: "Сè уште нема проверки во овој период.",
    readinessChart: "Подготвеност по проверка, од 0 до 100",
  },
  photos: {
    loadingState: "се вчитува",
    failedState: "не може да се вчита",
    wrongType: "Избери фотографија JPEG, PNG или WebP.",
    tooBig: "Фотографијата може да има најмногу 10 MB.",
    open: (title, day) => `Отвори: ${title} од ${day}`,
    alt: (title, day) => `${title} од ${day}`,
    delete: "Избриши фотографија",
    uploading: "Се прикачува…",
    chooseAvatar: "Избери профилна слика",
    add: "Додади фотографија",
  },
  connections: {
    title: "Поврзувања",
    intro:
      "Внеси ги тренинзите од часовникот и тежината од вагата. Сè друго се пресметува од нив.",
    phoneTitle: "Здравствена апликација на телефонот (часовници и паметни ваги)",
    phoneText:
      "Вклучени се часовниците, фитнес апликациите и паметните ваги што запишуваат во Apple Health на " +
      "iPhone или во Health Connect на Android: Apple Watch, Garmin, WHOOP, Withings и многу други на " +
      "iPhone; Samsung, Google и Fitbit, Xiaomi, Garmin и многу други на Android. Поврзи еднаш во " +
      "апликацијата Buddy Coach на телефонот (Денес → Часовник и вага); се синхронизира кога ќе ја отвориш.",
    fitTitle: "Датотеки од часовник (FIT)",
    fitText:
      "Спортските часовници ги зачувуваат активностите како .fit датотеки. На веб-страницата Garmin " +
      "Connect: отвори ја активноста → ⚙ → Export original (zip со .fit датотеката внатре); другите " +
      "брендови нудат извоз во нивната апликација или веб-страница. Ако истата активност ја прикачиш " +
      "повторно, таа се ажурира.",
    importing: "Се внесува…",
    upload: "Прикачи .fit датотека",
    notFit: "Избери .fit датотека извезена од часовникот.",
    fitTooBig: "FIT датотеката може да има најмногу 10 MB.",
    manualTitle: "Рачно внесено",
    accountsTitle: "Сметки",
    accountsText:
      "Поврзи сметка директно, без телефонот. Ако таа апликација веќе ги праќа истите податоци во " +
      "Apple Health или Health Connect, користи само едното, инаку сè ќе се појави двапати. Strava и " +
      "Polar доаѓаат следно.",
    what: { withings: "тежина од паметните ваги Withings", whoop: "тренинзи од WHOOP" },
    connect: (name) => `Поврзи ${name}`,
    sync: (name) => `Синхронизирај ${name} сега`,
    disconnect: (name) => `Исклучи ${name}`,
    connected: "Поврзано",
    connectedSynced: (when) => `Поврзано, последна синхронизација ${when}`,
    notConnected: "Не е поврзано",
    notSetUp: "Сè уште не е поставено на овој сервер",
    workouts: (n, when) => `${mkCount(n, "тренинг", "тренинзи")}, последен ${when}`,
    weights: (n, when) => `${mkCount(n, "мерење", "мерења")}, последно ${when}`,
    nothingYet: "Сè уште ништо",
    callbackTitle: "Поврзување на сметката",
    callbackBusy: "Се внесуваат твоите податоци…",
    callbackFailed: "Сметката не е поврзана. Обиди се повторно од Поврзувања.",
    callbackDone: (name, result) => `${name} е поврзано: ${result}.`,
    callbackSyncFailed: (name) =>
      `${name} е поврзано. Внесувањето на податоците не успеа; користи „Синхронизирај сега“ во Поврзувања.`,
    back: "Назад кон Поврзувања",
  },
  coach: {
    title: "Твојот тренер",
    agents: {
      head_coach: "Главен тренер",
      nutrition: "Исхрана",
      training: "Тренинг",
      recovery: "Закрепнување",
      progress: "Напредок",
      motivation: "Мотивација",
    },
    suggestions: [
      "Колку калории треба да јадам денес?",
      "Што да јадам после тежок интервален тренинг?",
      "Дали да земам креатин?",
      "Спиев лошо – дали сепак да тренирам денес?",
    ],
    important: "Важно",
    unreachable: "Тренерот не е достапен",
    thinking: "Тренерот размислува…",
    form: "Порака до тренерот",
    message: "Твојата порака",
    placeholder: "Прашај за исхрана, тренинг или закрепнување…",
    send: "Испрати",
    disclaimer: "Buddy Coach не е лекар. За медицински прашања обрати се кај стручно лице.",
    consentTitle: "Да го вклучиш AI-тренерот?",
    consentText: (recipient) =>
      `За да одговори, тренерот ја испраќа твојата порака и податоците што се потребни за задачата, ` +
      `како што се возраст, пол, висина, тежина, искуство, време за тренинг, цели, денешната проверка и ` +
      `подготвеност, целите за исхрана, оптоварувањето од тренинзите, збирот на исхраната, трендот на ` +
      `тежината и здравствени напомени за совети за додатоци (на пр. бременост, лекови), до: ` +
      `${recipient}. Апликацијата не додава име, е-пошта или имиња на храна; она што ќе го напишеш се ` +
      `испраќа онака како што е напишано. Ова можеш да го исклучиш во Поставки.`,
    allow: "Дозволи",
    allowing: "Се зачувува…",
    notNow: "Не сега",
    stillOff: "Тренерот останува исклучен додека не дозволиш.",
  },
  recipients: {
    dev: "никој: одговорите ги дава самата апликација",
    local: "никој: модел на овој сервер",
    anthropic: "Anthropic (САД)",
    unknown: "давателот на AI што го користи овој сервер",
  },
  consentGate: {
    title: "Потребна е твоја согласност",
    text:
      "Buddy Coach работи со здравствени податоци: мерења на телото, исхрана, тренинг, сон и самочувство. " +
      "За да ги обработува, му треба твоја изречна согласност; без неа апликацијата не може да се користи.",
    agree: "Се согласувам",
    agreeing: "Се зачувува…",
    instead: "Не сакаш да се согласиш? Наместо тоа, можеш да ја избришеш сметката и сите нејзини податоци.",
    deleteLink: "Избриши ја мојата сметка",
  },
  login: {
    tagline: "Твојот тренер за исхрана, тренинг и закрепнување.",
    welcome: "Добредојде повторно",
    welcomeText: "Најави се за да го видиш денешниот план и како напредуваш.",
    create: "Направи сметка",
    createText: "Бесплатно, а твоите податоци остануваат твои.",
    account: "Сметка",
    haveAccount: "Имам сметка",
    newAccount: "Направи нова сметка",
    email: "Е-пошта",
    password: "Лозинка",
    showPassword: "Прикажи лозинка",
    passwordHint: (n) => `Најмалку ${n} знаци.`,
    busy: "Само момент…",
    logIn: "Најави се",
    createButton: "Направи сметка",
    accountDeleted: "Твојата сметка и сите нејзини податоци се избришани.",
    consent:
      "Се согласувам Buddy Coach да ги обработува моите здравствени податоци (мерења на телото, исхрана, " +
      "тренинг, сон и самочувство) за да ме тренира.",
    noticeLink: "Прочитај ја политиката за приватност",
  },
  settings: {
    title: "Поставки",
    lookTitle: "Јазик и изглед",
    exportTitle: "Преземи ги моите податоци",
    exportText:
      "Една JSON-датотека со твојата сметка, профилот, целите, дневните проверки, тренинзите, тежината, " +
      "дневникот за исхрана, податоците за фотографиите, поврзаните сметки и согласностите. Самите фотографии " +
      "не се вклучени.",
    exportButton: "Преземи ги моите податоци",
    exporting: "Се подготвува…",
    deleteTitle: "Избриши ја сметката",
    deleteText: "Ова трајно ја брише твојата сметка и сè што е зачувано со неа:",
    deleteItems: [
      "профилот и целите",
      "дневните проверки, тренинзите и мерењата на тежина",
      "дневникот за исхрана",
      "сите фотографии",
      "поврзаните сметки (Withings, WHOOP)",
    ],
    deleteHint:
      "Ова не може да се поништи. Ако сакаш копија, прво преземи ги податоците. Твоите сметки кај Withings " +
      "или WHOOP остануваат; таму можеш да му го одземеш пристапот на Buddy Coach.",
    deleteConfirm: "Разбирам дека сметката и податоците ќе бидат трајно избришани.",
    deleteButton: "Избриши ја мојата сметка",
    deleting: "Се брише…",
    privacyTitle: "Приватност",
    aiLabel: "Дозволи го AI-тренерот",
    aiGiven: (date) => `Дозволено на ${date}.`,
    aiOff: "Исклучено: тренерот не одговара.",
    aiRecipient: (recipient) => `Податоците за тренерот одат до: ${recipient}.`,
    healthLine:
      "Обработка на здравствени податоци: потребна за користење на апликацијата — се повлекува со бришење " +
      "на сметката.",
    noticeLink: "Прочитај ја политиката за приватност",
  },
  profile: {
    yours: "Твојот профил",
    about: "За тебе",
    intro: "Тренерот го користи ова за да ги пресмета твоите цели. Можеш да го промениш подоцна.",
    form: "Профил",
    body: "Тело",
    training: "Тренинг",
    birthYear: "Година на раѓање",
    sex: "Пол",
    choose: "Избери…",
    male: "Машки",
    female: "Женски",
    height: "Висина (см)",
    weight: "Тежина (кг)",
    experience: "Искуство",
    levels: {
      beginner: "Почетно ниво",
      intermediate: "Средно ниво",
      advanced: "Напредно ниво",
      elite: "Елитно ниво",
    },
    coachStyle: "Стил на тренерот",
    styles: { friendly: "Пријателски", strict: "Строг", data_driven: "Според бројки" },
    days: "Денови за тренинг неделно",
    minutes: "Минути по тренинг",
    save: "Зачувај",
    saveContinue: "Зачувај и продолжи",
  },
  privacy: {
    title: "Политика за приватност",
    draft: "Нацрт: контролорот, контактот и хостингот ќе бидат додадени пред објавувањето.",
    whatTitle: "Што се обработува",
    what: [
      "Твојата сметка: адреса за е-пошта и лозинката, зачувана само како хеш.",
      "Твојот профил и цели: година на раѓање, пол, висина, тежина, искуство, време за тренинг, стил на тренерот.",
      "Здравствени податоци: телесна тежина, дневни проверки (сон, мускулна болка, расположение, болка, " +
        "вредности на пулсот), тренинзи, дневникот за исхрана и фотографии од оброци, напредок и профил.",
      "Твоите согласности и кога се дадени или повлечени.",
    ],
    purposesTitle: "Цели на обработката",
    purposes: [
      "Пресметување на целите за исхрана, подготвеноста и оптоварувањето од тренинзите и прикажување на напредокот.",
      "Одговори на твоите прашања од AI-тренерот, само ако го дозволиш.",
    ],
    basisTitle: "Правна основа",
    basis:
      "Бараме твоја изречна согласност за обработка на здравствени податоци (revFADP чл. 6 ст. 7; GDPR чл. " +
      "9(2)(a)). Можеш да ја повлечеш во секое време; тоа ја запира само идната обработка.",
    basisMore:
      "AI-тренерот има посебна согласност, која можеш да ја исклучиш во Поставки. Повлекувањето на " +
      "согласноста за здравствени податоци значи бришење на сметката, бидејќи апликацијата не може да работи без неа.",
    recipientsTitle: "Примачи",
    aiRecipient: (recipient) =>
      `AI-тренер: твојата порака и податоците што се потребни за задачата, како што се возраст, пол, висина, ` +
      `тежина, искуство, време за тренинг, цели, денешната проверка и подготвеност, целите за исхрана, ` +
      `оптоварувањето од тренинзите, збирот на исхраната, трендот на тежината и здравствени напомени ` +
      `за совети за додатоци (на пр. бременост, лекови), одат до: ${recipient}. Апликацијата не додава ` +
      `име, е-пошта, идентификатори или имиња на храна; она што ќе го напишеш се испраќа онака како ` +
      `што е напишано.`,
    aiRecipientUnknown:
      "давателот на AI што го користи овој сервер; апликацијата го наведува пред да го дозволиш AI-тренерот",
    openFoodFacts:
      "Open Food Facts: пребарувањата на храна и баркодовите одат директно од твојот уред до Open Food Facts, " +
      "со IP-адресата на уредот и поимот за пребарување, без податоци од сметката.",
    connected:
      "Поврзани сметки (Withings, WHOOP): ако ги поврзеш, тие се извори: Buddy Coach ги чита мерењата на " +
      "тежина или тренинзите од нив.",
    retentionTitle: "Колку долго се чуваат податоците",
    retention:
      "Фотографиите од оброци се бришат по 90 дена. Сè друго се чува додека имаш сметка и се брише заедно со неа.",
    rightsTitle: "Твоите права",
    rights:
      "Во Поставки можеш да ги преземеш сите свои податоци како една датотека и да ја избришеш сметката со " +
      "сите податоци. Профилот можеш да го поправиш во секое време.",
    adultsTitle: "Само за полнолетни",
    adults: "Buddy Coach е само за полнолетни лица (18 години и повеќе).",
    controllerTitle: "Контролор и контакт",
    controller: "Ќе бидат додадени пред објавувањето.",
    back: "Назад",
  },
  errors: {
    unauthenticated: "Е-поштата или лозинката не се точни, или најавата истече. Најави се повторно.",
    conflict: "Ова веќе постои, на пример сметка со оваа е-пошта.",
    validation_failed: "Некои податоци не се точни. Провери ги и обиди се повторно.",
    not_found: "Не е пронајдено.",
    payload_too_large: "Датотеката е преголема.",
    forbidden: "Немаш дозвола за ова.",
    invalid_password: "Лозинката не е точна.",
    consent_required: "За ова е потребна твоја согласност.",
    provider_error: "Поврзаната услуга не одговори како што треба. Обиди се подоцна.",
    reconnect_required: "Поврзи ја сметката повторно.",
    server_outdated:
      "Ова бара понова верзија на серверот. Рестартирај го API-то со најновиот код (docs/running.md).",
    network: "Серверот не е достапен. Провери ја врската и обиди се повторно.",
    unknown: "Нешто тргна наопаку. Обиди се повторно.",
  },
};

export const MESSAGES = { en, mk } as const;
