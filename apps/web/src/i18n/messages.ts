/**
 * Every text of the web app, in English and Macedonian. Shared wording (check-in questions,
 * readiness, meals, summaries) comes from SHARED_TEXT in @buddy/shared. `Messages` is the English
 * shape, so a missing Macedonian text fails the typecheck.
 */
import type { Goal, GoalIn, IntegrationProvider, WorkoutSource } from "@buddy/api-client";
import { SHARED_TEXT, formatNumber, mkCount, mkPlural, rounded, waitText } from "@buddy/shared";

type GoalType = Goal["goal_type"];
type Sport = NonNullable<GoalIn["sport"]>;
type Agent = "head_coach" | "nutrition" | "training" | "recovery" | "progress" | "motivation";

const en = {
  loading: "Loading…",
  tooManyAttempts: SHARED_TEXT.en.tooManyAttempts,
  numberRange: (label: string, min: string, max: string) => `${label}: enter ${min} to ${max}.`,
  /** In place of the browser's own messages, which are in the browser's language. */
  fields: {
    missing: "Fill in this field.",
    unchecked: "Tick this box to go on.",
    unchosen: "Choose one.",
    email: "Enter a full e-mail address, e.g. name@example.com.",
    code: "Enter the 6 digits of the code.",
    tooShort: (n: number) => `Enter at least ${n} characters.`,
    dateMin: (day: string) => `Choose ${day} or later.`,
    dateMax: (day: string) => `Choose ${day} or earlier.`,
    other: "This is not valid.",
  },
  tryAgain: "Try again",
  /** A page that could not be drawn; its title and first words are shared with the phone. */
  broken: {
    hint: "Reload the page; that also helps after an update of Buddy Coach.",
    reload: "Reload",
    overview: "To the overview",
  },
  update: {
    text: "A new version of Buddy Coach is ready. Reload the page to use it; save what you are typing first.",
    later: "Not now",
  },
  unavailable: {
    title: "Can't reach Buddy Coach",
    text: "You may be offline, or the server is not answering right now. Nothing is lost: try again in a moment.",
    checking: "Checking…",
  },
  delete: "Delete",
  close: "Close",
  cancel: "Cancel",
  units: { kg: "kg", g: "g", kcal: "kcal" },
  shell: {
    brandHome: "Buddy Coach, home",
    mainNav: "Main",
    skip: "Skip to content",
    logout: "Log out",
    theme: "Theme",
    themes: { light: "Light", dark: "Dark", system: "System" },
    language: "Language",
    more: "More",
    nav: {
      dashboard: "Overview",
      food: "Food",
      training: "Training",
      races: "Races",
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
    recentUnavailable: "Recent days are not available right now.",
    recentList: "Readiness of the last days",
    noHistory: (n: number) => `No check-ins in the last ${n} days yet.`,
    goalTabs: "Which goals",
    active: "Active",
    done: "Done",
    noDone: "No achieved or abandoned goals yet.",
    achieved: "Achieved",
    abandon: "Abandon",
    reactivate: "Reactivate",
    edit: "Edit",
    markAchieved: (title: string) => `Mark ${title} as achieved`,
    abandonGoal: (title: string) => `Abandon ${title}`,
    editGoal: (title: string) => `Edit ${title}`,
    reactivateGoal: (title: string) => `Reactivate ${title}`,
    status: { achieved: " · achieved", abandoned: " · abandoned" } satisfies Record<
      Exclude<Goal["status"], "active">,
      string
    >,
    confirmMain: (title: string) =>
      `Reactivate ${title} as your main goal? Your current main goal becomes secondary.`,
    makeMain: "Make it the main goal",
  },
  goalTypes: SHARED_TEXT.en.goalTypes satisfies Record<GoalType, string>,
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
    edit: (title: string) => `Edit ${title}`,
    save: "Save changes",
  },
  checkin: {
    form: "Daily check-in",
    optional: "Optional",
    skipped: "Skipped for today. You can still check in whenever you like.",
    checkIn: "Check in",
    notNow: "Not now",
    readiness: (score: number) => `Readiness ${score}/100`,
    change: "Change today's answers",
    forDay: (day: string) => `These answers are for ${day}, the day you began.`,
    sleepHours: "Hours of sleep (optional)",
    hrv: "Heart rate variability (ms)",
    restingHr: "Resting heart rate (beats per minute)",
    prefilled: "Filled in from your devices. Check it and change what is wrong; nothing is saved until you do.",
    from: (device: string) => `From ${device}`,
    someDevice: "a device",
    use: (value: string, device: string) => `Use ${value} from ${device}`,
    hrvError: "Enter 1 to 300 ms.",
    restingHrError: "Enter 25 to 150 beats per minute.",
    save: "Save check-in",
    saving: "Saving…",
  },
  targets: { title: "Today's food targets" },
  today: {
    quickActions: "Quick actions",
    logMeal: "Log a meal",
    logWorkout: "Log a workout",
    logWeight: "Log weight",
    checkIn: "Daily check-in",
    session: "Today's training",
    workouts: "Workouts logged today",
    noWorkout: "No workout logged today yet.",
    training: "Workouts and feedback",
  },
  training: {
    title: "Training",
    week: "This week",
    chartLink: "Fitness and fatigue chart on Progress",
    log: "Log a workout",
    activity: "Activity",
    minutes: "Minutes",
    effort: "Effort",
    effortOption: (n: number) => `Effort ${n} of 10${n === 1 ? " (very easy)" : n === 10 ? " (max)" : ""}`,
    effortLow: "Very easy",
    effortHigh: "Max",
    distance: "Distance (km) – optional",
    avgHr: "Average heart rate – optional",
    date: "Date",
    time: "Time",
    more: "Feeling and pain",
    feeling: { question: "How did it feel?", low: "Awful", high: "Great" },
    pain: "Pain during or after it (not normal muscle soreness)",
    save: "Save workout",
    saving: "Saving…",
    saved: "Workout saved.",
    minutesError: "Enter the minutes (1–1440).",
    minutesEditError: "Enter the minutes (more than 0, at most 1440).",
    future: "A workout cannot start in the future.",
    distanceError: "Enter the distance in km (0–1000).",
    avgHrError: "Enter the average heart rate (30–230).",
    month: "Month",
    previousMonth: "Previous month",
    nextMonth: "Next month",
    list: (month: string) => `Workouts in ${month}`,
    none: "No workouts in this month.",
    duration: (minutes: number) => `${minutes} min`,
    km: (km: string) => `${km} km`,
    load: (load: number) => `load ${load}`,
    painNoted: "pain",
    feedback: "Feedback",
    feedbackFor: (name: string, day: string) => `Feedback for ${name} on ${day}`,
    saveFeedback: "Save feedback",
    edit: "Edit",
    editFor: (name: string, day: string) => `Edit ${name} on ${day}`,
    saveChanges: "Save changes",
    deleteWorkout: (name: string, day: string) => `Delete ${name} on ${day}`,
    confirmDelete: "Delete this workout? A sync from your watch or phone will not bring it back.",
    sources: {
      manual: "Typed in",
      fit_file: "Watch file",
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
    } satisfies Record<WorkoutSource, string>,
  },
  weight: {
    title: "Weight",
    measured: (day: string) => `measured ${day}`,
    trend: (from: string, to: string, unit = "kg") => `Weight trend (7-day average) from ${from} to ${to} ${unit}`,
    deleteEntry: (weight: string, day: string, unit = "kg") => `Delete ${weight} ${unit} from ${day}`,
    form: "Log your weight",
    input: "Weight now (kg)",
    save: "Save weight",
  },
  food: {
    title: "Food",
    day: "Day",
    nothing: "Nothing logged for this day yet.",
    deleteEntry: (name: string) => `Delete ${name}`,
    edit: "Edit",
    editEntry: (name: string) => `Edit ${name}`,
    saveEntry: "Save changes",
    valuesFollow: "The values are for these grams and change with them, until you type your own.",
    entrySaved: "Entry saved.",
    entryDeleted: (name: string) => `${name} deleted.`,
    entriesAdded: (n: number) => (n === 1 ? "1 food added." : `${n} foods added.`),
    entriesAddedOn: (n: number, day: string) => `${n === 1 ? "1 food" : `${n} foods`} added on ${day}.`,
    previousDay: "Previous day",
    nextDay: "Next day",
    today: "Today",
    todaysTargets: "Compared with today's targets; that day's may have been different.",
    notYet: "This day is still to come. Food can be added today and on earlier days.",
    outOfRange: "Food can be added on days up to a year back.",
    sameAsYesterday: "Same as yesterday",
    sameAsDayBefore: "Same as the day before",
    addSame: (label: string, n: number, meal: string) =>
      `${label}: add ${n === 1 ? "1 food" : `${n} foods`} to ${meal.toLowerCase()}`,
    copyToday: "Copy to today",
    copyMealToday: (meal: string) => `Copy to today: ${meal.toLowerCase()}`,
    undo: "Undo",
    undoAdded: (n: number) => (n === 1 ? "Undo: remove the food just added" : `Undo: remove the ${n} foods just added`),
    undone: (n: number) => (n === 1 ? "The food just added is removed." : `The ${n} foods just added are removed.`),
    addOn: (day: string) => `Add food on ${day}`,
    recent: "Recently used",
    addRecent: (name: string, grams: string, meal: string) => `Add ${name}, ${grams} g, to ${meal.toLowerCase()}`,
    common: "Common food",
    tableSource: "Common foods: average values from USDA, Nutritive Value of Foods.",
    mealPhotos: "Meal photos",
    photosNote: "Meal photos are removed after 90 days; what you ate stays.",
    calories: "Calories",
    eatenOf: (eaten: string, target: string, unit: string) => `${eaten} of ${target} ${unit}`,
    above: "Above the target for the day. Days differ, and that is normal.",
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
      `${formatNumber(kcal, "en")} kcal · protein ${rounded(protein)} g · carbs ${rounded(carbs)} g · fat ${rounded(fat)} g`,
    addTo: (meal: string) => `Add to ${meal.toLowerCase()}`,
    typeInstead: "Type in a food instead",
    barcodeError: "A barcode has 6 to 32 digits.",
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
    latest: (weight: string, unit = "kg") => `Latest ${weight} ${unit}`,
    weightChart: (days: number) => `Weight over ${days} days, 7-day trend and measurements`,
    measured: "Measured",
    trend: "7-day trend",
    food: "Food",
    noFood: "No food logged in this period yet.",
    kcalChart: (days: number, target: number | null) =>
      `Calories per logged day over ${days} days${target ? `, line at today's target of ${formatNumber(target, "en")} kcal` : ""}`,
    training: "Training",
    noWorkouts: "No workouts in this period yet.",
    loadChart: (days: number) => `Fitness and fatigue over ${days} days`,
    fitness: "Fitness",
    fatigue: "Fatigue",
    photos: "Progress photos",
    photosNote: "Only you can see them. They are stored encrypted and without location data.",
    kcal: "Calories",
    target: "Target",
    pickDay: "Day",
    readiness: "Readiness",
    noCheckins: "No check-ins in this period yet.",
    readinessChart: "Readiness score per check-in, 0 to 100",
    history: "Check-in history",
    historyList: (from: string, to: string) => `Check-ins from ${from} to ${to}, newest first`,
    historyEmpty: "No check-ins in these days.",
    showMore: "Show more",
    older: "Older check-ins",
    newer: "Newer check-ins",
    sleep: (quality: number, hours: string | null) => `Sleep ${quality}/5${hours ? `, ${hours} h` : ""}`,
    muscles: (n: number) => `Muscles ${n}/5`,
    mood: (n: number) => `Mood ${n}/5`,
    hrv: (value: string) => `HRV ${value} ms`,
    restingHr: (value: string) => `Resting heart rate ${value}`,
    edit: "Edit",
    editDay: (day: string) => `Edit the check-in of ${day}`,
    missing: "No check-in",
    add: "Add",
    addDay: (day: string) => `Add a check-in for ${day}`,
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
    none: "No photos from this day.",
  },
  recognition: {
    recognise: "Recognise",
    recogniseEntry: (n: number) => `Recognise the food on meal photo ${n}`,
    title: "Food on the photo",
    running: "Recognising the food…",
    slow: "This can take up to a minute on a local model.",
    devNote: "Development recogniser: a fixed example, not what is on your photo.",
    start: "Recognise food from a photo",
    startHint: "Take or choose a photo of your meal, then check the foods and grams.",
    intro:
      "Foods and grams are recognised from the photo, and the values are averages for common foods: all of " +
      "it is an estimate. Correct what is wrong. Nothing is added until you add it.",
    estimate: (values: string) => `About ${values}`,
    estimateAs: (food: string, values: string) => `As ${food}: about ${values}`,
    noValues: "No average values for this food. Find it in Open Food Facts or type in the values.",
    total: "All of it",
    addItem: "Add",
    addItemTo: (name: string, meal: string) => `Add ${name} to ${meal.toLowerCase()}`,
    addAll: (n: number, meal: string) =>
      n === 1 ? `Add 1 food to ${meal.toLowerCase()}` : `Add all ${n} to ${meal.toLowerCase()}`,
    skipped: (n: number) => (n === 1 ? "1 food without values is left out." : `${n} foods without values are left out.`),
    name: "Food",
    grams: "Grams (estimate)",
    find: "Find in Open Food Facts",
    findEntry: (name: string) => `Find ${name} in Open Food Facts`,
    type: "Type in values",
    typeEntry: (name: string) => `Type in values for ${name}`,
    failed: "Could not recognise the photo. Try again, or add the food yourself.",
    busy: "A photo is already being recognised (a cancelled one may still be finishing). Try again in a minute.",
    unavailable: "Food recognition is busy right now. Try again in a minute.",
    consentTitle: "Allow food recognition on photos?",
    consentText: (recipient: string) =>
      `To recognise the food, the app sends this meal photo, made smaller and without location or camera ` +
      `data, to: ${recipient}. Nothing else goes with it: no name, e-mail or other data. You can turn this ` +
      `off in Settings.`,
    added: "Added",
    stillOff: "Food recognition stays off until you allow it.",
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
    fitTitle: "Watch files (FIT, GPX, TCX)",
    leftOut: (n: number) =>
      n === 1
        ? "1 activity was left out: it has no start time or lasts only a few seconds."
        : `${n} activities were left out: they have no start time or last only a few seconds.`,
    fitText:
      "Sports watches save activities as .fit, .gpx or .tcx files. On the Garmin Connect website: open the " +
      "activity → ⚙ → Export original (a zip with the .fit file inside) or Export to GPX/TCX; other brands " +
      "offer an export in their app or website. Uploading the same activity again updates it.",
    importing: "Importing…",
    upload: "Upload a .fit, .gpx or .tcx file",
    notFit: "Choose a .fit, .gpx or .tcx file exported from your watch.",
    fitTooBig: "A watch file can be at most 10 MB.",
    manualTitle: "Typed in",
    accountsTitle: "Accounts",
    accountsText:
      "Connect an account directly, without the phone. If that app already sends the same data to Apple " +
      "Health or Health Connect, use only one of the two, or everything shows up twice.",
    what: {
      withings: "weight from Withings smart scales, sleep if you choose it",
      whoop: "workouts from WHOOP, sleep and recovery if you choose it",
      polar: "workouts from Polar watches (uploaded after connecting), sleep and recovery if you choose it",
    } satisfies Record<IntegrationProvider, string>,
    recoveryWhat: {
      withings: "Time asleep fills in your check-in.",
      whoop: "Time asleep, heart rate variability and resting heart rate fill in your check-in.",
      polar: "Time asleep and heart rate variability fill in your check-in.",
    } satisfies Record<IntegrationProvider, string>,
    recoveryToo: (name: string) => `Also bring in sleep and recovery from ${name}`,
    recoveryNote:
      "You can change every value before you save. Kept for 30 days; switching this off deletes them at once.",
    permissionText: (name: string) =>
      `${name} has to allow this too: sign in there once more. Your other choices and the history stay.`,
    connect: (name: string) => `Connect ${name}`,
    reconnect: (name: string) => `Sign in to ${name} again`,
    sync: (name: string) => `Sync ${name} now`,
    disconnect: (name: string) => `Disconnect ${name}`,
    lastSync: (when: string) => `last sync ${when}`,
    notSetUp: "Not set up on this server yet",
    reauthText: "The service refused the connection. Sign in again; your choices and history are kept.",
    imports: (name: string) => `What to import from ${name}`,
    paused: "Nothing chosen: syncing is paused.",
    importsSaved: "Saved. The next sync brings in what is chosen.",
    importsSavedSignIn: (name: string) => `Saved. Sign in to ${name} once more, then sleep and recovery come in.`,
    history: "Sync history",
    noHistory: "No syncs yet.",
    unavailableTitle: "Not available",
    unavailableText: "These cannot be connected directly. Why, and what to use instead:",
    openApp: "Open the Buddy Coach app",
    qrLabel: "QR code that opens the Buddy Coach app on your phone",
    qrText: "Scan it with your phone's camera to open the Buddy Coach app, then go to Today → Watch and scale.",
    workouts: (n: number, when: string) => `${n} ${n === 1 ? "workout" : "workouts"}, latest ${when}`,
    weights: (n: number, when: string) => `${n} ${n === 1 ? "weight" : "weights"}, latest ${when}`,
    nothingYet: "Nothing yet",
    callbackBusy: (name: string) => `Connecting ${name} and bringing in your data…`,
    callbackFailed: "The account was not connected. Try again under Accounts.",
    callbackDone: (name: string, result: string) => `${name} is connected: ${result}.`,
    callbackSyncFailed: (name: string) =>
      `${name} is connected. Bringing in the data failed; use Sync now under Accounts.`,
  },
  coach: {
    title: "Coach",
    agents: SHARED_TEXT.en.agents satisfies Record<Agent, string>,
    suggestions: [
      "How many calories should I eat today?",
      "What should I eat after a hard interval session?",
      "Should I take creatine?",
      "I slept badly – should I still train today?",
    ],
    important: "Important",
    unreachable: "Could not reach your coach",
    limitReached: "Message limit reached",
    thinking: "Coach is thinking…",
    form: "Message the coach",
    message: "Your message",
    placeholder: "Ask about food, training or recovery…",
    send: "Send",
    conversation: "Conversation with your coach",
    newMessages: "New messages",
    notLoaded: "Your conversation could not be loaded.",
    loadEarlier: "Load earlier messages",
    today: "Today",
    yesterday: "Yesterday",
    unanswered: "The coach has not answered this message.",
    pausedDoctor: "The coach pauses until a doctor has checked this.",
    pausedOther: "The coach pauses some topics until this is sorted.",
    pausedCrisis: "The coach pauses some topics while you look after yourself.",
    releaseDoctor: "A doctor has checked this – continue",
    releaseOther: "This is sorted – continue",
    releaseCrisis: "I am safe now – continue",
    releaseConfirm:
      "Continue only if a doctor has really examined you for this. If it comes back, stop and call for help.",
    releaseYes: "Yes, a doctor has examined me",
    emergencyNumbers: "In an emergency call 144 (Switzerland) or 112 (Europe).",
    crisisNumbers:
      "In immediate danger call 144 (Switzerland) or 112 (Europe). To talk to someone at any time: 143 (Switzerland).",
    released: "The coach continues.",
    clear: "Delete the conversation",
    clearConfirm: "Delete the whole conversation with your coach? This cannot be undone.",
    cleared: "The conversation is deleted.",
    disclaimer: "Buddy Coach is not a doctor. For medical questions, see a professional.",
    consentTitle: "Allow the AI coach?",
    consentText: (recipient: string) =>
      `To answer, your coach sends your message, the last few messages of your conversation and the data ` +
      `the task needs, such as age, sex, height, ` +
      `weight, experience, training time, goals, today's check-in and readiness, food targets, ` +
      `training load, food totals, weight trend and health notes for supplement advice (e.g. ` +
      `pregnancy, medication), to: ${recipient}. The app adds no name, e-mail or food names; what you ` +
      `type is sent as written. The conversation is stored encrypted for at most 90 days; you can delete it ` +
      `at any time. You can turn this off in Settings.`,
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
    agreedBefore:
      "You agreed before. The text has changed since then, so we ask again: it now also names a health check " +
      "(for example heart, pregnancy, injuries), how you eat and your allergies, and what the AI coach gets of them.",
    text:
      "Buddy Coach works with health data: your body measurements, food, training, sleep, heart rate values " +
      "and wellbeing, typed in or from the devices and accounts you connect, and, if you answer them, a health check, " +
      "how you eat (which can say something about your beliefs) and your allergies. " +
      "If you answer the health check or how you eat and allow the AI coach, it gets of these answers only: whether your plan is a " +
      "safe start, that supplements need a professional's advice, your diet and your meals per day. " +
      "Buddy Coach needs your explicit consent to process them; without it, nothing is shown, saved or synced and the " +
      "coach is paused.",
    kept:
      "Data already stored stays until you delete it. You can download it or delete your whole account in " +
      "Settings at any time; single entries and connected accounts can be removed too, but the pages that list " +
      "them need your consent again.",
    agree: "I agree",
    agreeing: "Saving…",
    instead: "Don't want to agree? In Settings you can download your data or delete your account.",
    settingsLink: "Open Settings",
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
    sessionExpired: "Your session has ended. Log in again to go on where you were.",
    wrong: "Email or password is incorrect.",
    accountDeleted: "Your account and all its data have been deleted.",
    consent:
      "I agree that Buddy Coach processes my health data (body measurements, food, training, sleep, heart " +
      "rate values and wellbeing; typed in or from the devices and accounts I connect; if I answer them, a health check, " +
      "how I eat, which can say something about my beliefs, and my allergies) to coach me. If I allow the AI coach, it gets " +
      "of these answers only whether my plan is a safe start, that supplements need a professional's advice, my diet and " +
      "my meals per day.",
    noticeLink: "Read the privacy notice",
  },
  verify: {
    title: "Check your inbox",
    sent: (email: string) =>
      `We sent an e-mail to ${email}. Enter the 6-digit code from it to finish. If you already have an ` +
      "account, the e-mail says so: go back and log in.",
    unverified: "Your e-mail address is not confirmed yet. Enter the code we sent, or ask for a new one.",
    form: "Confirm e-mail",
    code: "Code from the e-mail",
    confirm: "Confirm",
    resend: "Send a new code",
    resendIn: (seconds: number) => `Send a new code in ${waitText(seconds, "en")}`,
    resent: "If the address still needs confirming, a new code is on its way.",
    retryIn: (seconds: number) => `Try again in ${waitText(seconds, "en")}`,
    back: "Back to log in",
  },
  reset: {
    link: "Forgot password?",
    title: "Reset your password",
    text: "Enter the e-mail address of your account and we will send you a code to set a new password.",
    requestForm: "Request a code",
    send: "Send code",
    sent: (email: string) =>
      `If ${email} has an account, we sent a 6-digit code to it. Enter it with your new password.`,
    form: "Set a new password",
    newPassword: "New password",
    save: "Set new password",
    resent: "If the address has an account, a new code is on its way.",
    haveCode: "I already have a code",
    haveCodeText: (email: string) => `Enter the code from the e-mail to ${email} with your new password.`,
    done: "Your password is changed and every device was logged out. Log in with the new password.",
  },
  mfa: {
    title: "Two-step login",
    text: "Enter the 6-digit code from your authenticator app.",
    resetText: "Your account has two-step login. Enter the code from your authenticator app to set the new password.",
    recoveryText: "Enter one of your recovery codes. Each one works once.",
    form: "Second step",
    appCode: "Code from the app",
    recoveryCode: "Recovery code",
    useRecovery: "Use a recovery code instead",
    useApp: "Use the code from the app instead",
    confirm: "Continue",
    wrongCode: "The code is wrong. Check that your phone's clock is right, wait for the next code or use a recovery code.",
    expired: "This took too long. Start again.",
    lostLink: "Lost your phone and recovery codes?",
    lostTitle: "Lost your phone and recovery codes",
    lostText:
      "We can remove two-step login after a wait of 7 days. Your e-mail address and your backup address " +
      "are told at once; logging in with the app or a recovery code, or cancelling in Settings, stops it.",
    lostStart: "Start the 7-day wait",
    lostPending: (date: string) =>
      `From ${date}, choose "Forgot password" and set a new password with the e-mailed code: this removes ` +
      "two-step login. We sent the date by e-mail too.",
    lostReady:
      'The wait is over: choose "Forgot password" and set a new password with the e-mailed code. This ' +
      "removes two-step login.",
    lostBack: "Back to the code",
  },
  security: {
    title: "Two-step login",
    nudgeTitle: "Protect your account",
    nudgeText:
      "With two-step login, logging in also asks for a code from an authenticator app on your phone, so a " +
      "stolen password alone is not enough.",
    on: "On: logging in asks for a code from your authenticator app.",
    codesLeft: (n: number) => (n === 1 ? "1 recovery code left." : `${n} recovery codes left.`),
    enable: "Turn on two-step login",
    enableForm: "Set up two-step login",
    passwordFirst: "Enter your password to start.",
    next: "Continue",
    scan: "Scan this QR code with your authenticator app, or enter the key by hand.",
    qrAlt: "QR code for your authenticator app",
    key: "Key",
    confirmText: "Then enter the 6-digit code the app shows.",
    confirm: "Turn on",
    codesTitle: "Your recovery codes",
    codesText:
      "If you lose your phone, each of these codes logs you in once. Save them now in a safe place (a " +
      "password manager or on paper): they are shown only this once.",
    download: "Download as .txt",
    saved: "I have saved my recovery codes",
    wrongAppCode: "That code is not right. Check that your phone's clock is right and enter the code shown now.",
    done: "Done",
    disable: "Turn off two-step login",
    codeOrRecovery: "Code from the app or a recovery code",
    disableButton: "Turn off",
    renew: "New recovery codes",
    renewText: "Makes ten new codes; the old ones stop working.",
    renewButton: "Make new codes",
    busy: "One moment…",
    fileTitle: "Buddy Coach recovery codes",
    fileText: "Each code works once, if you cannot use your authenticator app.",
    loggedOut: "Two-step login was changed and every device was logged out. Log in again.",
    enabledWindow:
      "For the next 7 days a password reset by e-mail still turns two-step login off, so nobody who got " +
      "into your account can lock you out. After that a reset also needs the app or a recovery code.",
    recoveryTitle: "Request to remove two-step login",
    recoveryText: (date: string) =>
      `Someone said the phone and the recovery codes were lost. From ${date} a password reset by e-mail ` +
      "removes two-step login. If this was not you, cancel it and change your password.",
    recoveryCancel: "Cancel the request",
    recoveryCancelled: "The request was cancelled.",
    emailTitle: "E-mail address",
    emailChange: "Change the e-mail address",
    emailPending: (address: string) => `${address}: waiting for the code we sent there.`,
    emailUndo: (date: string) =>
      `Changed a short time ago. Until ${date} the code we sent to the previous address undoes it; after that you ` +
      "can change the address again.",
    emailText:
      "We send a code to the new address. Once you have entered it, you log in with that address and your other " +
      "devices are logged out. For 7 days a code sent to the current address can undo the change; that also turns " +
      "off two-step login if it was turned on less than 7 days before the change, or after it.",
    emailNew: "New e-mail address",
    emailCodeText:
      "Enter the 6-digit code we sent to the new address. If the address cannot be used, the e-mail there says so.",
    emailEnterCode: "Enter the code for the new address",
    emailDone: "Your e-mail address was changed. From now on, log in with the new one.",
    backupTitle: "Backup e-mail",
    backupText:
      "Gets the security notices and password reset codes too. It is never used to log in and never " +
      "replaces two-step login.",
    backupNone: "No backup address yet.",
    backupPending: (address: string) => `${address}: waiting for the code we sent there.`,
    backupVerified: (address: string) => `${address}: confirmed.`,
    backupAdd: "Add a backup e-mail",
    backupChange: "Change",
    backupRemove: "Remove",
    backupRemoveButton: "Remove the backup e-mail",
    backupEmail: "Backup e-mail address",
    backupSend: "Send the code",
    backupCodeText: "Enter the 6-digit code we sent to the backup address.",
    backupEnterCode: "Enter the code",
    backupConfirm: "Confirm",
    backupDone: "The backup address is confirmed.",
    sessionsTitle: "Logged-in devices",
    sessionsText: "Devices that can stay logged in to your account.",
    sessionsNone: "No active devices found.",
    sessionWeb: "Web browser",
    sessionMobile: "Phone app",
    sessionApp: "Unknown device (older login)",
    sessionCurrent: "This device",
    sessionSignedIn: (date: string) => `Signed in ${date}`,
    sessionLogout: "Log out",
    sessionsLogoutOthers: "Log out other devices",
    sessionRevoked: "That device was logged out.",
    sessionsOthersRevoked: "All other devices were logged out.",
  },
  settings: {
    title: "Settings",
    lookTitle: "Language and theme",
    exportTitle: "Download my data",
    exportText:
      "One ZIP file with your account, profile, goals, check-ins, sleep and recovery values from your devices, " +
      "workouts, weights, food diary, coach conversation, connected accounts and consents (data.json) and all your photos at full size. You can " +
      "download it 3 times an hour.",
    exportButton: "Download my data",
    exporting: "Preparing…",
    exportStarted: "The download has started. Your browser shows when it is finished.",
    deleteTitle: "Delete account",
    deleteText: "This deletes your account and everything stored with it, for good:",
    deleteItems: [
      "your profile and goals",
      "check-ins, workouts and weights",
      "sleep and recovery values from your devices",
      "your food diary",
      "your conversation with the coach",
      "all photos",
      "connected accounts (Withings, WHOOP, Polar) and their sync history",
    ],
    deleteHint:
      "This cannot be undone. Download your data first if you want a copy. Your accounts at Withings, " +
      "WHOOP or Polar stay; Buddy Coach tries to end its access there; you can check and remove it in " +
      "your account there.",
    deleteConfirm: "I understand that my account and data are deleted for good.",
    deleteButton: "Delete my account",
    deleting: "Deleting…",
    privacyTitle: "Privacy",
    aiLabel: "Allow the AI coach",
    aiGiven: (date: string) => `Allowed on ${date}.`,
    aiOff: "Off: the coach does not answer.",
    aiRecipient: (recipient: string) => `The coach's data goes to: ${recipient}.`,
    photosLabel: "Allow food recognition on meal photos",
    photosOff: "Off: no meal photo is sent for recognition.",
    photosRecipient: (recipient: string) => `Meal photos you choose go to: ${recipient}.`,
    healthLabel: "Allow processing of my health data",
    healthOff: "Off: nothing is shown, saved or synced and the coach is paused. Stored data stays until you delete it.",
    healthConfirm:
      "Withdraw your consent? Buddy Coach then stops processing your health data: nothing is shown, saved or " +
      "synced and the coach is paused until you agree again. Stored data stays until you delete it.",
    healthWithdraw: "Withdraw consent",
    clearCoach: "Delete the conversation with the coach",
    noticeLink: "Read the privacy notice",
  },
  start: {
    notFinished: "Your setup is not finished yet.",
    goalSaved: (title: string) => `Your main goal: ${title}. You can change it on the overview.`,
    connectTitle: "Connect a watch or your phone",
    connectText: "Then you do not have to type in every workout and weight. You can also do this later under Connections, or not at all.",
    phoneTitle: "With the phone app",
    toOverview: "Go to the overview",
  },
  profile: {
    yours: "Your profile",
    about: "About you",
    intro: "Your coach uses this to calculate your targets. You can change it later.",
    form: "Profile",
    body: "Body",
    training: "Training",
    birthYear: "Birth year",
    adultsOnly: (min: number, max: number) =>
      `Birth year: enter ${min} to ${max}. Buddy Coach is for people aged 18 and over.`,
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
      "Your account: email address, and your password stored only as a hash. With two-step login also " +
        "your authenticator app's key (encrypted) and your recovery codes (only as hashes). If you add a " +
        "backup e-mail address, that address too: it gets only security notices and password reset codes. " +
        "A new e-mail address you have not confirmed for about a day; after a change, the previous one for 7 days, so that you can undo it. " +
        "If you ask to remove two-step login after losing your phone, the dates of that request.",
      "Your profile and goals: birth year, sex, height, weight, how much you move on an ordinary day, " +
        "experience, training time, coach style.",
      "Health data: body weight, daily check-ins (sleep, soreness, mood, pain, resting heart rate, heart " +
        "rate variability), sleep and heart rate values from devices if you switch them on, workouts, your food diary, and meal, progress and profile photos.",
      "If you answer them, the health check (for example a heart condition, high blood pressure, pregnancy, an injury and " +
        "where it is, and whether a doctor has cleared you), how you eat, which can say something about your beliefs, your " +
        "allergies and your meals per day. Every question can be skipped, and you can delete the answers in your profile.",
      "Your conversation with the AI coach: what you write, the answers, when and in which language, and " +
        "when you told it to continue after a warning. What you write can contain health data.",
      "Your consents and when you gave or withdrew them.",
    ],
    purposesTitle: "Purposes",
    purposes: [
      "Calculating your food targets, readiness and training load, and showing your progress.",
      "Keeping your training plan easy while a point of the health check is open, planning no weight loss during a " +
        "pregnancy or after a birth, and reminding you of your allergies where you add food. Foods are never checked for allergens.",
      "Answering your questions in the AI coach and remembering your conversation with it, only if you allow it.",
      "Recognising the food on a meal photo, only if you allow it and ask for it; you check every result " +
        "before anything is added to your diary.",
    ],
    basisTitle: "Legal basis",
    basis:
      "We ask for your explicit consent to process health data (revFADP Art. 6 para. 7; GDPR Art. 9(2)(a)). " +
      "You can withdraw it at any time; this stops future processing only.",
    basisMore:
      "The AI coach and food recognition on photos each have a consent of their own; you can turn all three " +
      "off in Settings. Without the consent to process health data, the app processes none: nothing is shown, " +
      "saved or synced from connected accounts, and the coach does not answer. What is already stored stays " +
      "until you delete it: you can still download it, remove single entries and connected accounts, or delete " +
      "your whole account. Seeing your data in the app again needs your consent.",
    recipientsTitle: "Recipients",
    aiRecipient: (recipient: string) =>
      `AI coach: your message, the last few messages of your conversation (at most 6 questions with their ` +
      `answers, from the last 7 days) and the data the task needs, such as age, sex, height, weight, ` +
      `experience, training time, goals, today's check-in and readiness, food targets, training load, ` +
      `food totals, weight trend and health notes for supplement advice (e.g. pregnancy, medication), ` +
      `go to: ${recipient}. The app adds no name, e-mail, identifiers or food names; what you type is ` +
      `sent as written. Sleep and heart rate values taken from a device are not sent, only the ` +
      `readiness calculated with them. Weights from a connected Withings account are not sent either. Your ` +
      `answer about how much you move on an ordinary day is not sent, only the targets calculated with it. Of the ` +
      `health check it gets only whether your plan is a safe start and that supplements need a professional's advice, and it ` +
      `gets your diet and your meals per day. Your health answers, your allergies and the words halal and kosher are ` +
      `not sent (only that you have food rules of your own).`,
    aiRecipientUnknown: "the AI provider this server uses; the app names it before you allow the AI coach",
    photoRecipient: (recipient: string) =>
      `Food recognition: the meal photo you choose, made smaller and without location or camera data, goes ` +
      `to: ${recipient}. Nothing else is sent with it.`,
    photoRecipientUnknown:
      "the vision model this server uses, if it offers food recognition; the app names it before you allow it",
    openFoodFacts:
      "Open Food Facts: food searches and barcodes go from your device straight to Open Food Facts, with " +
      "your device's IP address and the search term, and no account data.",
    connected:
      "Connected accounts (Withings, WHOOP, Polar): if you connect them, they are sources: Buddy Coach reads " +
      "your weigh-ins or workouts from them, only the kinds you choose, and your sleep, heart rate variability " +
      "and resting heart rate only once you switch that on. The phone app does the same with Apple Health and " +
      "Health Connect and, only if you switch that on, also while the app is closed. Accounts may sync by themselves a few times a day while " +
      "you use the app (Connections shows how often); whether you do is seen from your newest login session. " +
      "With nothing chosen to import, nothing is read. For each sync it keeps the time and how " +
      "many records came in, never the values, for at most 90 days (the newest 50 syncs); disconnecting " +
      "deletes this history. When you disconnect or delete your account, Buddy Coach tries to end its access " +
      "at Withings, WHOOP and Polar; you can check and remove it in your account there. For Withings and " +
      "Polar it keeps your user id there for this; the id is in your data download.",
    retentionTitle: "How long data is kept",
    retention:
      "Sleep and heart rate values from devices are deleted after 30 days, and at once when you switch them " +
      "off or disconnect the account; what you saved in a check-in stays. Photos are stored encrypted and without location data. Meal photos are deleted after 90 days. " +
      "Your conversation with the AI coach is stored encrypted; messages are deleted after 90 days, and only " +
      "the newest 500 questions are kept. If you turn the AI coach off, the conversation stays, is not sent " +
      "any more and nothing is added; you can delete it at any time on the coach page or in Settings. " +
      "Everything else is kept while you have an account and is deleted with it.",
    logs:
      "Server logs are kept for 14 days. They hold technical details (time, the part of the app used, errors, " +
      "internal account IDs) and no health data. The app and web server keep no access logs with IP addresses.",
    rightsTitle: "Your rights",
    rights:
      "In Settings you can download all your data, photos included, as one ZIP file and delete your account " +
      "with all its data. " +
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
    ...SHARED_TEXT.en.errors,
  },
};

export type Messages = typeof en;

const mk: Messages = {
  loading: "Се вчитува…",
  tooManyAttempts: SHARED_TEXT.mk.tooManyAttempts,
  numberRange: (label, min, max) => `${label}: внеси од ${min} до ${max}.`,
  fields: {
    missing: "Пополни го ова поле.",
    unchecked: "Означи го ова поле за да продолжиш.",
    unchosen: "Избери една можност.",
    email: "Внеси целосна адреса за е-пошта, на пр. ime@example.com.",
    code: "Внеси ги 6-те цифри од кодот.",
    tooShort: (n) => `Внеси најмалку ${n} знаци.`,
    dateMin: (day) => `Избери ${day} или подоцна.`,
    dateMax: (day) => `Избери ${day} или порано.`,
    other: "Ова не е важечко.",
  },
  tryAgain: "Обиди се повторно",
  broken: {
    hint: "Вчитај ја страницата повторно; тоа помага и по ажурирање на Buddy Coach.",
    reload: "Вчитај повторно",
    overview: "Кон прегледот",
  },
  update: {
    text: "Има нова верзија на Buddy Coach. Вчитај ја страницата повторно за да ја користиш; прво зачувај го она што го пишуваш.",
    later: "Не сега",
  },
  unavailable: {
    title: "Buddy Coach не е достапен",
    text: "Можеби си офлајн или серверот моментално не одговара. Ништо не е изгубено: обиди се повторно за момент.",
    checking: "Се проверува…",
  },
  delete: "Избриши",
  close: "Затвори",
  cancel: "Откажи",
  units: { kg: "кг", g: "г", kcal: "ккал" },
  shell: {
    brandHome: "Buddy Coach, почетна",
    mainNav: "Главно мени",
    skip: "Прескокни до содржината",
    logout: "Одјави се",
    theme: "Изглед",
    themes: { light: "Светол", dark: "Темен", system: "Според уредот" },
    language: "Јазик",
    more: "Повеќе",
    nav: {
      dashboard: "Преглед",
      food: "Исхрана",
      training: "Тренинг",
      races: "Трки",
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
    recentUnavailable: "Последните денови моментално не се достапни.",
    recentList: "Подготвеност во последните денови",
    noHistory: (n) => `Сè уште нема проверки во последните ${n} дена.`,
    goalTabs: "Кои цели",
    active: "Активни",
    done: "Завршени",
    noDone: "Сè уште нема постигнати или напуштени цели.",
    achieved: "Постигната",
    abandon: "Напушти",
    reactivate: "Врати ја",
    edit: "Измени",
    markAchieved: (title) => `Означи ја „${title}“ како постигната`,
    abandonGoal: (title) => `Напушти ја целта „${title}“`,
    editGoal: (title) => `Измени ја целта „${title}“`,
    reactivateGoal: (title) => `Врати ја целта „${title}“ меѓу активните`,
    status: { achieved: " · постигната", abandoned: " · напуштена" },
    confirmMain: (title) =>
      `Да ја вратиш „${title}“ како главна цел? Сегашната главна цел станува споредна.`,
    makeMain: "Направи ја главна",
  },
  goalTypes: SHARED_TEXT.mk.goalTypes,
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
    edit: (title) => `Измени ја целта „${title}“`,
    save: "Зачувај ги промените",
  },
  checkin: {
    form: "Дневна проверка",
    optional: "По желба",
    skipped: "Прескокнато за денес. Сепак можеш да ја пополниш проверката кога сакаш.",
    checkIn: "Пополни",
    notNow: "Не сега",
    readiness: (score) => `Подготвеност ${score}/100`,
    change: "Промени ги денешните одговори",
    forDay: (day) => `Овие одговори се за ${day}, денот кога почна.`,
    sleepHours: "Часови сон (по желба)",
    hrv: "Варијабилност на срцевиот ритам (ms)",
    restingHr: "Пулс во мирување (отчукувања во минута)",
    prefilled:
      "Пополнето од твоите уреди. Провери и промени што не е точно; ништо не се зачувува додека не зачуваш ти.",
    from: (device) => `Од ${device}`,
    someDevice: "уред",
    use: (value, device) => `Користи ${value} од ${device}`,
    hrvError: "Внеси од 1 до 300 ms.",
    restingHrError: "Внеси од 25 до 150 отчукувања во минута.",
    save: "Зачувај",
    saving: "Се зачувува…",
  },
  targets: { title: "Денешни цели за исхрана" },
  today: {
    quickActions: "Брзи акции",
    logMeal: "Внеси оброк",
    logWorkout: "Внеси тренинг",
    logWeight: "Внеси тежина",
    checkIn: "Дневна проверка",
    session: "Денешен тренинг",
    workouts: "Тренинзи внесени денес",
    noWorkout: "Денес сè уште нема внесен тренинг.",
    training: "Тренинзи и оцени",
  },
  training: {
    title: "Тренинг",
    week: "Оваа недела",
    chartLink: "Графикон за кондиција и замор во Напредок",
    log: "Внеси тренинг",
    activity: "Активност",
    minutes: "Минути",
    effort: "Напор",
    effortOption: (n) => `Напор ${n} од 10${n === 1 ? " (многу лесно)" : n === 10 ? " (максимум)" : ""}`,
    effortLow: "Многу лесно",
    effortHigh: "Максимум",
    distance: "Растојание (км) – по желба",
    avgHr: "Просечен пулс – по желба",
    date: "Датум",
    time: "Време",
    more: "Чувство и болка",
    feeling: { question: "Како се чувствуваше?", low: "Многу лошо", high: "Одлично" },
    pain: "Болка за време или по тренингот (не вообичаената мускулна треска)",
    save: "Зачувај тренинг",
    saving: "Се зачувува…",
    saved: "Тренингот е зачуван.",
    minutesError: "Внеси ги минутите (1–1440).",
    minutesEditError: "Внеси ги минутите (повеќе од 0, најмногу 1440).",
    future: "Тренингот не може да започне во иднина.",
    distanceError: "Внеси го растојанието во км (0–1000).",
    avgHrError: "Внеси го просечниот пулс (30–230).",
    month: "Месец",
    previousMonth: "Претходен месец",
    nextMonth: "Следен месец",
    list: (month) => `Тренинзи во ${month}`,
    none: "Нема тренинзи во овој месец.",
    duration: (minutes) => `${minutes} мин`,
    km: (km) => `${km} км`,
    load: (load) => `оптоварување ${load}`,
    painNoted: "болка",
    feedback: "Оцена",
    feedbackFor: (name, day) => `Оцена за ${name} на ${day}`,
    saveFeedback: "Зачувај оцена",
    edit: "Измени",
    editFor: (name, day) => `Измени ${name} на ${day}`,
    saveChanges: "Зачувај ги промените",
    deleteWorkout: (name, day) => `Избриши ${name} на ${day}`,
    confirmDelete:
      "Да се избрише овој тренинг? Синхронизацијата од часовникот или телефонот нема да го врати.",
    sources: {
      manual: "Рачно внесено",
      fit_file: "Датотека од часовник",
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
    title: "Тежина",
    measured: (day) => `измерено ${day}`,
    trend: (from, to, unit = "кг") => `Тренд на тежината (просек за 7 дена) од ${from} до ${to} ${unit}`,
    deleteEntry: (weight, day, unit = "кг") => `Избриши ${weight} ${unit} од ${day}`,
    form: "Внеси ја тежината",
    input: "Тежина сега (кг)",
    save: "Зачувај тежина",
  },
  food: {
    title: "Исхрана",
    day: "Ден",
    nothing: "Сè уште ништо не е внесено за овој ден.",
    deleteEntry: (name) => `Избриши ${name}`,
    edit: "Измени",
    editEntry: (name) => `Измени ${name}`,
    saveEntry: "Зачувај ги промените",
    valuesFollow: "Вредностите се за овие грамови и се менуваат со нив, освен ако не внесеш свои.",
    entrySaved: "Внесот е зачуван.",
    entryDeleted: (name) => `${name}: избришано.`,
    entriesAdded: (n) => `${mkCount(n, "намирница е додадена", "намирници се додадени")}.`,
    entriesAddedOn: (n, day) => `${mkCount(n, "намирница е додадена", "намирници се додадени")} за ${day}.`,
    previousDay: "Претходен ден",
    nextDay: "Следен ден",
    today: "Денес",
    todaysTargets: "Споредено со денешните цели; за тој ден можеби биле поинакви.",
    notYet: "Овој ден допрва доаѓа. Храна може да се додава за денес и за претходни денови.",
    outOfRange: "Храна може да се додава за денови до една година наназад.",
    sameAsYesterday: "Исто како вчера",
    sameAsDayBefore: "Исто како претходниот ден",
    addSame: (label, n, meal) => `${label}: додади ${mkCount(n, "намирница", "намирници")} во ${meal.toLowerCase()}`,
    copyToday: "Копирај за денес",
    copyMealToday: (meal) => `Копирај за денес: ${meal.toLowerCase()}`,
    undo: "Поништи",
    undoAdded: (n) => `Поништи: отстрани ${mkCount(n, "штотуку додадена намирница", "штотуку додадени намирници")}`,
    undone: (n) =>
      `${mkCount(n, "штотуку додадена намирница е отстранета", "штотуку додадени намирници се отстранети")}.`,
    addOn: (day) => `Додади храна за ${day}`,
    recent: "Неодамна внесено",
    addRecent: (name, grams, meal) => `Додади ${name}, ${grams} г, во ${meal.toLowerCase()}`,
    common: "Вообичаена храна",
    tableSource: "Вообичаена храна: просечни вредности од USDA, Nutritive Value of Foods.",
    mealPhotos: "Фотографии од оброци",
    photosNote: "Фотографиите од оброци се бришат по 90 дена; внесената храна останува.",
    calories: "Калории",
    eatenOf: (eaten, target, unit) => `${eaten} од ${target} ${unit}`,
    above: "Над целта за денот. Деновите се разликуваат и тоа е нормално.",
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
      `${formatNumber(kcal, "mk")} ккал · протеини ${formatNumber(rounded(protein), "mk")} г · јаглехидрати ${formatNumber(
        rounded(carbs),
        "mk",
      )} г · масти ${formatNumber(rounded(fat), "mk")} г`,
    addTo: (meal) => `Додади во ${meal.toLowerCase()}`,
    typeInstead: "Внеси храна рачно",
    barcodeError: "Баркодот има од 6 до 32 цифри.",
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
    latest: (weight, unit = "кг") => `Последно ${weight} ${unit}`,
    weightChart: (days) => `Тежина за ${days} дена, тренд за 7 дена и мерења`,
    measured: "Измерено",
    trend: "Тренд за 7 дена",
    food: "Исхрана",
    noFood: "Сè уште нема внесена храна во овој период.",
    kcalChart: (days, target) =>
      `Калории по внесен ден за ${days} дена${target ? `, линија на денешната цел од ${formatNumber(target, "mk")} ккал` : ""}`,
    training: "Тренинг",
    noWorkouts: "Сè уште нема тренинзи во овој период.",
    loadChart: (days) => `Кондиција и замор за ${days} дена`,
    fitness: "Кондиција",
    fatigue: "Замор",
    photos: "Фотографии за напредокот",
    photosNote: "Само ти можеш да ги видиш. Се чуваат шифрирани и без податоци за локацијата.",
    kcal: "Калории",
    target: "Цел",
    pickDay: "Ден",
    readiness: "Подготвеност",
    noCheckins: "Сè уште нема проверки во овој период.",
    readinessChart: "Подготвеност по проверка, од 0 до 100",
    history: "Историја на проверки",
    historyList: (from, to) => `Проверки од ${from} до ${to}, од најновата`,
    historyEmpty: "Нема проверки во овие денови.",
    showMore: "Прикажи повеќе",
    older: "Постари проверки",
    newer: "Понови проверки",
    sleep: (quality, hours) => `Сон ${quality}/5${hours ? `, ${hours} ч` : ""}`,
    muscles: (n) => `Мускули ${n}/5`,
    mood: (n) => `Расположение ${n}/5`,
    hrv: (value) => `Варијабилност на срцевиот ритам ${value} ms`,
    restingHr: (value) => `Пулс во мирување ${value}`,
    edit: "Измени",
    editDay: (day) => `Измени ја проверката за ${day}`,
    missing: "Нема проверка",
    add: "Додади",
    addDay: (day) => `Додади проверка за ${day}`,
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
    none: "Нема фотографии од овој ден.",
  },
  recognition: {
    recognise: "Препознај",
    recogniseEntry: (n) => `Препознај ја храната на фотографијата од оброк ${n}`,
    title: "Храна на фотографијата",
    running: "Храната се препознава…",
    slow: "Со локален модел ова може да трае до една минута.",
    devNote: "Развојно препознавање: ова е фиксен пример, а не она што е на твојата фотографија.",
    start: "Препознај храна од фотографија",
    startHint: "Фотографирај го оброкот или избери фотографија, па провери ги храната и грамовите.",
    intro:
      "Храната и грамовите се препознаени од фотографијата, а вредностите се просечни за вообичаена храна: " +
      "сè е проценка. Поправи го она што не е точно. Ништо не се внесува додека не го додадеш.",
    estimate: (values) => `Околу ${values}`,
    estimateAs: (food, values) => `Како ${food}: околу ${values}`,
    noValues: "Нема просечни вредности за оваа храна. Најди ја во Open Food Facts или внеси ги вредностите рачно.",
    total: "Вкупно",
    addItem: "Додади",
    addItemTo: (name, meal) => `Додади ${name} во ${meal.toLowerCase()}`,
    addAll: (n, meal) =>
      n === 1 ? `Додади 1 намирница во ${meal.toLowerCase()}` : `Додади ги сите ${n} во ${meal.toLowerCase()}`,
    skipped: (n) => `${mkCount(n, "намирница без вредности се изоставува", "намирници без вредности се изоставуваат")}.`,
    name: "Храна",
    grams: "Грамови (проценка)",
    find: "Најди во Open Food Facts",
    findEntry: (name) => `Најди ${name} во Open Food Facts`,
    type: "Внеси вредности рачно",
    typeEntry: (name) => `Внеси рачно вредности за ${name}`,
    failed: "Фотографијата не можеше да се препознае. Обиди се повторно или внеси ја храната рачно.",
    busy: "Веќе се препознава една фотографија (откажаната можеби сè уште завршува). Обиди се повторно за една минута.",
    unavailable: "Препознавањето храна е зафатено во моментов. Обиди се повторно за една минута.",
    consentTitle: "Да дозволиш препознавање храна од фотографии?",
    consentText: (recipient) =>
      `За да ја препознае храната, апликацијата ја испраќа оваа фотографија од оброкот, намалена и без ` +
      `податоци за локација или камера, до: ${recipient}. Ништо друго не се испраќа со неа: ниту име, ниту ` +
      `е-пошта, ниту други податоци. Ова можеш да го исклучиш во Поставки.`,
    added: "Додадено",
    stillOff: "Препознавањето храна останува исклучено додека не го дозволиш.",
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
    fitTitle: "Датотеки од часовник (FIT, GPX, TCX)",
    leftOut: (n) =>
      mkPlural(n) === "one"
        ? `${n} активност е изоставена: нема време на почеток или трае само неколку секунди.`
        : `${n} активности се изоставени: немаат време на почеток или траат само неколку секунди.`,
    fitText:
      "Спортските часовници ги зачувуваат активностите како .fit, .gpx или .tcx датотеки. На веб-страницата " +
      "Garmin Connect: отвори ја активноста → ⚙ → Export original (zip со .fit датотеката внатре) или Export " +
      "to GPX/TCX; другите брендови нудат извоз во нивната апликација или веб-страница. Ако истата активност " +
      "ја прикачиш повторно, таа се ажурира.",
    importing: "Се внесува…",
    upload: "Прикачи .fit, .gpx или .tcx датотека",
    notFit: "Избери .fit, .gpx или .tcx датотека извезена од часовникот.",
    fitTooBig: "Датотеката од часовникот може да има најмногу 10 MB.",
    manualTitle: "Рачно внесено",
    accountsTitle: "Сметки",
    accountsText:
      "Поврзи сметка директно, без телефонот. Ако таа апликација веќе ги праќа истите податоци во " +
      "Apple Health или Health Connect, користи само едното, инаку сè ќе се појави двапати.",
    what: {
      withings: "тежина од паметните ваги Withings, сон ако го избереш",
      whoop: "тренинзи од WHOOP, сон и закрепнување ако го избереш тоа",
      polar: "тренинзи од часовниците Polar (прикачени по поврзувањето), сон и закрепнување ако го избереш тоа",
    },
    recoveryWhat: {
      withings: "Времето на спиење ја пополнува твојата проверка.",
      whoop:
        "Времето на спиење, варијабилноста на срцевиот ритам и пулсот во мирување ја пополнуваат твојата проверка.",
      polar: "Времето на спиење и варијабилноста на срцевиот ритам ја пополнуваат твојата проверка.",
    },
    recoveryToo: (name) => `Внеси ги и сонот и закрепнувањето од ${name}`,
    recoveryNote:
      "Секоја вредност можеш да ја промениш пред да зачуваш. Се чуваат 30 дена; ако го исклучиш ова, веднаш се бришат.",
    permissionText: (name) =>
      `И ${name} треба да го дозволи ова: најави се таму уште еднаш. Другите избори и историјата остануваат.`,
    connect: (name) => `Поврзи ${name}`,
    reconnect: (name) => `Најави се повторно во ${name}`,
    sync: (name) => `Синхронизирај ${name} сега`,
    disconnect: (name) => `Исклучи ${name}`,
    lastSync: (when) => `последна синхронизација ${when}`,
    notSetUp: "Сè уште не е поставено на овој сервер",
    reauthText:
      "Сервисот ја одби врската. Најави се повторно; твоите избори и историјата остануваат.",
    imports: (name) => `Што да се внесува од ${name}`,
    paused: "Ништо не е избрано: синхронизацијата е паузирана.",
    importsSaved: "Зачувано. Следната синхронизација го внесува избраното.",
    importsSavedSignIn: (name) => `Зачувано. Најави се уште еднаш во ${name}, потоа ќе стигнат сонот и закрепнувањето.`,
    history: "Историја на синхронизации",
    noHistory: "Сè уште нема синхронизации.",
    unavailableTitle: "Не е достапно",
    unavailableText: "Овие не можат да се поврзат директно. Зошто и што да користиш наместо тоа:",
    openApp: "Отвори ја апликацијата Buddy Coach",
    qrLabel: "QR-код што ја отвора апликацијата Buddy Coach на телефонот",
    qrText:
      "Скенирај го со камерата на телефонот за да ја отвориш апликацијата Buddy Coach, потоа оди на " +
      "Денес → Часовник и вага.",
    workouts: (n, when) => `${mkCount(n, "тренинг", "тренинзи")}, последен ${when}`,
    weights: (n, when) => `${mkCount(n, "мерење", "мерења")}, последно ${when}`,
    nothingYet: "Сè уште ништо",
    callbackBusy: (name) => `Се поврзува ${name} и се внесуваат твоите податоци…`,
    callbackFailed: "Сметката не е поврзана. Обиди се повторно во делот „Сметки“.",
    callbackDone: (name, result) => `${name} е поврзано: ${result}.`,
    callbackSyncFailed: (name) =>
      `${name} е поврзано. Внесувањето на податоците не успеа; користи „Синхронизирај сега“ во делот „Сметки“.`,
  },
  coach: {
    title: "Тренер",
    agents: SHARED_TEXT.mk.agents,
    suggestions: [
      "Колку калории треба да јадам денес?",
      "Што да јадам после тежок интервален тренинг?",
      "Дали да земам креатин?",
      "Спиев лошо – дали сепак да тренирам денес?",
    ],
    important: "Важно",
    unreachable: "Тренерот не е достапен",
    limitReached: "Достигнато е ограничувањето за пораки",
    thinking: "Тренерот размислува…",
    form: "Порака до тренерот",
    message: "Твојата порака",
    placeholder: "Прашај за исхрана, тренинг или закрепнување…",
    send: "Испрати",
    conversation: "Разговор со тренерот",
    newMessages: "Нови пораки",
    notLoaded: "Разговорот не може да се вчита.",
    loadEarlier: "Вчитај постари пораки",
    today: "Денес",
    yesterday: "Вчера",
    unanswered: "Тренерот не одговори на оваа порака.",
    pausedDoctor: "Тренерот паузира додека лекар не го провери ова.",
    pausedOther: "Тренерот паузира некои теми додека ова не се реши.",
    pausedCrisis: "Тренерот паузира некои теми додека се грижиш за себе.",
    releaseDoctor: "Лекар го провери ова – продолжи",
    releaseOther: "Ова е решено – продолжи",
    releaseCrisis: "Сега сум на безбедно – продолжи",
    releaseConfirm:
      "Продолжи само ако навистина те прегледа лекар поради ова. Ако се врати, престани и " +
      "повикај помош.",
    releaseYes: "Да, ме прегледа лекар",
    emergencyNumbers:
      "Во итен случај јави се на 112 или 194 (Северна Македонија) или на 144 (Швајцарија).",
    crisisNumbers:
      "Во непосредна опасност јави се на 112 или 194 (Северна Македонија) или на 144 (Швајцарија). " +
      "За разговор во секое време: 143 (Швајцарија).",
    released: "Тренерот продолжува.",
    clear: "Избриши го разговорот",
    clearConfirm: "Да се избрише целиот разговор со тренерот? Ова не може да се поништи.",
    cleared: "Разговорот е избришан.",
    disclaimer: "Buddy Coach не е лекар. За медицински прашања обрати се кај стручно лице.",
    consentTitle: "Да го вклучиш AI-тренерот?",
    consentText: (recipient) =>
      `За да одговори, тренерот ја испраќа твојата порака, последните неколку пораки од разговорот и ` +
      `податоците што се потребни за задачата, ` +
      `како што се возраст, пол, висина, тежина, искуство, време за тренинг, цели, денешната проверка и ` +
      `подготвеност, целите за исхрана, оптоварувањето од тренинзите, збирот на исхраната, трендот на ` +
      `тежината и здравствени напомени за совети за додатоци (на пр. бременост, лекови), до: ` +
      `${recipient}. Апликацијата не додава име, е-пошта или имиња на храна; она што ќе го напишеш се ` +
      `испраќа онака како што е напишано. Разговорот се чува шифриран најмногу 90 дена; можеш да го ` +
      `избришеш во секое време. Ова можеш да го исклучиш во Поставки.`,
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
    agreedBefore:
      "Веќе се согласи порано. Оттогаш текстот е изменет, затоа прашуваме повторно: сега ги наведува и " +
      "здравствената проверка (на пример срце, бременост, повреди), начинот на исхрана и алергиите, и што од нив " +
      "добива AI-тренерот.",
    text:
      "Buddy Coach работи со здравствени податоци: мерења на телото, исхрана, тренинг, сон, вредности на " +
      "пулсот и самочувство, внесени рачно или од уредите и сметките што ќе ги поврзеш, а ако одговориш, и здравствена " +
      "проверка, начинот на исхрана (што може да каже нешто за твоите верувања) и алергиите. " +
      "Ако ги пополниш здравствената проверка или начинот на исхрана и го дозволиш AI-тренерот, од овие одговори тој добива само: " +
      "дали твојот план е безбеден почеток, дека за додатоците е потребен стручен совет, твојот начин на исхрана и " +
      "бројот на оброци дневно. " +
      "За да ги обработува, на Buddy Coach му треба твоја изречна согласност; без неа ништо не се прикажува, не се зачувува " +
      "и не се синхронизира, а тренерот е паузиран.",
    kept:
      "Податоците што се веќе зачувани остануваат додека не ги избришеш. Во Поставки во секое време можеш да " +
      "ги преземеш или да ја избришеш целата сметка; можеш да отстрануваш и поединечни записи и поврзани " +
      "сметки, но страниците што ги прикажуваат повторно бараат твоја согласност.",
    agree: "Се согласувам",
    agreeing: "Се зачувува…",
    instead: "Не сакаш да се согласиш? Во Поставки можеш да ги преземеш податоците или да ја избришеш сметката.",
    settingsLink: "Отвори Поставки",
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
    sessionExpired: "Најавата истече. Најави се повторно за да продолжиш таму каде што беше.",
    wrong: "Е-поштата или лозинката не се точни.",
    accountDeleted: "Твојата сметка и сите нејзини податоци се избришани.",
    consent:
      "Се согласувам Buddy Coach да ги обработува моите здравствени податоци (мерења на телото, исхрана, " +
      "тренинг, сон, вредности на пулсот и самочувство; внесени рачно или од уредите и сметките што ќе ги " +
      "поврзам; ако одговорам, и здравствена проверка, начинот на исхрана, што може да каже нешто за моите верувања, и " +
      "алергиите) за да ме тренира. Ако го дозволам AI-тренерот, од овие одговори тој добива само дали мојот план е безбеден " +
      "почеток, дека за додатоците е потребен стручен совет, мојот начин на исхрана и бројот на оброци дневно.",
    noticeLink: "Прочитај ја политиката за приватност",
  },
  verify: {
    title: "Провери ја поштата",
    sent: (email) =>
      `Испративме порака на ${email}. Внеси го кодот од 6 цифри од неа за да завршиш. Ако веќе имаш ` +
      "сметка, тоа пишува во пораката: врати се назад и најави се.",
    unverified: "Твојата е-пошта уште не е потврдена. Внеси го кодот што ти го испративме или побарај нов.",
    form: "Потврди е-пошта",
    code: "Код од пораката",
    confirm: "Потврди",
    resend: "Испрати нов код",
    resendIn: (seconds) => `Испрати нов код за ${waitText(seconds, "mk")}`,
    resent: "Ако адресата сè уште треба да се потврди, нов код е на пат.",
    retryIn: (seconds) => `Обиди се повторно за ${waitText(seconds, "mk")}`,
    back: "Назад кон најава",
  },
  reset: {
    link: "Ја заборави лозинката?",
    title: "Обнови ја лозинката",
    text: "Внеси ја е-поштата на твојата сметка и ќе ти испратиме код за да поставиш нова лозинка.",
    requestForm: "Побарај код",
    send: "Испрати код",
    sent: (email) =>
      `Ако ${email} има сметка, на неа испративме код од 6 цифри. Внеси го заедно со новата лозинка.`,
    form: "Постави нова лозинка",
    newPassword: "Нова лозинка",
    save: "Постави нова лозинка",
    resent: "Ако адресата има сметка, нов код е на пат.",
    haveCode: "Веќе имам код",
    haveCodeText: (email) => `Внеси го кодот од пораката до ${email} заедно со новата лозинка.`,
    done: "Лозинката е сменета и сите уреди се одјавени. Најави се со новата лозинка.",
  },
  mfa: {
    title: "Најава во два чекора",
    text: "Внеси го кодот од 6 цифри од твојата апликација за автентикација.",
    resetText:
      "Твојата сметка има најава во два чекора. Внеси го кодот од апликацијата за автентикација за да ја " +
      "поставиш новата лозинка.",
    recoveryText: "Внеси еден од твоите кодови за обнова. Секој важи еднаш.",
    form: "Втор чекор",
    appCode: "Код од апликацијата",
    recoveryCode: "Код за обнова",
    useRecovery: "Користи код за обнова",
    useApp: "Користи го кодот од апликацијата",
    confirm: "Продолжи",
    wrongCode:
      "Кодот не е точен. Провери дали часовникот на телефонот е точен, почекај го следниот код или " +
      "користи код за обнова.",
    expired: "Ова траеше предолго. Почни одново.",
    lostLink: "Ги изгуби телефонот и кодовите за обнова?",
    lostTitle: "Изгубени телефон и кодови за обнова",
    lostText:
      "Можеме да ја отстраниме најавата во два чекора по 7 дена чекање. Твојата е-пошта и резервната " +
      "адреса веднаш се известуваат; најава со апликацијата или со код за обнова, или откажување во " +
      "Поставки, го запира тоа.",
    lostStart: "Почни го чекањето од 7 дена",
    lostPending: (date) =>
      `Од ${date} избери „Заборавена лозинка“ и постави нова лозинка со кодот од е-пошта: тоа ја ` +
      "отстранува најавата во два чекора. Датумот го испративме и по е-пошта.",
    lostReady:
      "Чекањето заврши: избери „Заборавена лозинка“ и постави нова лозинка со кодот од е-пошта. Тоа ја " +
      "отстранува најавата во два чекора.",
    lostBack: "Назад кон кодот",
  },
  security: {
    title: "Најава во два чекора",
    nudgeTitle: "Заштити ја сметката",
    nudgeText:
      "Со најава во два чекора, најавата бара и код од апликација за автентикација на телефонот, па " +
      "украдената лозинка сама не е доволна.",
    on: "Вклучено: најавата бара код од твојата апликација за автентикација.",
    codesLeft: (n) => `Преостануваат ${mkCount(n, "код за обнова", "кодови за обнова")}.`,
    enable: "Вклучи најава во два чекора",
    enableForm: "Постави најава во два чекора",
    passwordFirst: "Внеси ја лозинката за да почнеш.",
    next: "Продолжи",
    scan: "Скенирај го овој QR-код со апликацијата за автентикација или внеси го клучот рачно.",
    qrAlt: "QR-код за твојата апликација за автентикација",
    key: "Клуч",
    confirmText: "Потоа внеси го кодот од 6 цифри што го покажува апликацијата.",
    confirm: "Вклучи",
    codesTitle: "Твоите кодови за обнова",
    codesText:
      "Ако го изгубиш телефонот, секој од овие кодови те најавува еднаш. Зачувај ги сега на безбедно место " +
      "(менаџер за лозинки или на хартија): се прикажуваат само овој пат.",
    download: "Преземи како .txt",
    saved: "Ги зачував кодовите за обнова",
    wrongAppCode: "Кодот не е точен. Провери дали часовникот на телефонот е точен и внеси го кодот што се прикажува сега.",
    done: "Готово",
    disable: "Исклучи најава во два чекора",
    codeOrRecovery: "Код од апликацијата или код за обнова",
    disableButton: "Исклучи",
    renew: "Нови кодови за обнова",
    renewText: "Прави десет нови кодови; старите престануваат да важат.",
    renewButton: "Направи нови кодови",
    busy: "Само момент…",
    fileTitle: "Кодови за обнова за Buddy Coach",
    fileText: "Секој код важи еднаш, ако не можеш да ја користиш апликацијата за автентикација.",
    loggedOut: "Најавата во два чекора е променета и сите уреди се одјавени. Најави се повторно.",
    enabledWindow:
      "Следните 7 дена нова лозинка преку е-пошта сè уште ја исклучува најавата во два чекора, па никој " +
      "што влегол во твојата сметка не може да те заклучи надвор. Потоа за нова лозинка е потребна и " +
      "апликацијата или код за обнова.",
    recoveryTitle: "Барање за отстранување на најавата во два чекора",
    recoveryText: (date) =>
      `Некој рече дека телефонот и кодовите за обнова се изгубени. Од ${date} нова лозинка преку е-пошта ` +
      "ја отстранува најавата во два чекора. Ако тоа не беше ти, откажи го и смени ја лозинката.",
    recoveryCancel: "Откажи го барањето",
    recoveryCancelled: "Барањето е откажано.",
    emailTitle: "Е-пошта",
    emailChange: "Смени ја е-поштата",
    emailPending: (address) => `${address}: го чека кодот што го испративме таму.`,
    emailUndo: (date) =>
      `Сменета неодамна. До ${date} кодот испратен на претходната адреса ја поништува промената; ` +
      "потоа повторно можеш да ја смениш.",
    emailText:
      "Испраќаме код на новата адреса. Откако ќе го внесеш, се најавуваш со таа адреса, а другите уреди се " +
      "одјавуваат. 7 дена код испратен на сегашната адреса може да ја поништи промената; тоа ја исклучува и " +
      "најавата во два чекора ако е вклучена помалку од 7 дена пред промената или по неа.",
    emailNew: "Нова е-пошта",
    emailCodeText:
      "Внеси го кодот од 6 цифри што го испративме на новата адреса. Ако адресата не може да се користи, тоа пишува " +
      "во пораката таму.",
    emailEnterCode: "Внеси го кодот за новата адреса",
    emailDone: "Твојата е-пошта е сменета. Отсега најавувај се со новата.",
    backupTitle: "Резервна е-пошта",
    backupText:
      "Добива и безбедносни известувања и кодови за нова лозинка. Со неа никогаш не се најавува и никогаш " +
      "не ја заменува најавата во два чекора.",
    backupNone: "Сè уште нема резервна адреса.",
    backupPending: (address) => `${address}: го чека кодот што го испративме таму.`,
    backupVerified: (address) => `${address}: потврдена.`,
    backupAdd: "Додај резервна е-пошта",
    backupChange: "Промени",
    backupRemove: "Отстрани",
    backupRemoveButton: "Отстрани ја резервната е-пошта",
    backupEmail: "Резервна адреса за е-пошта",
    backupSend: "Испрати го кодот",
    backupCodeText: "Внеси го кодот од 6 цифри што го испративме на резервната адреса.",
    backupEnterCode: "Внеси го кодот",
    backupConfirm: "Потврди",
    backupDone: "Резервната адреса е потврдена.",
    sessionsTitle: "Најавени уреди",
    sessionsText: "Уреди што можат да останат најавени на твојата сметка.",
    sessionsNone: "Нема активни уреди.",
    sessionWeb: "Веб-прелистувач",
    sessionMobile: "Мобилна апликација",
    sessionApp: "Непознат уред (постара најава)",
    sessionCurrent: "Овој уред",
    sessionSignedIn: (date) => `Најавено ${date}`,
    sessionLogout: "Одјави",
    sessionsLogoutOthers: "Одјави ги другите уреди",
    sessionRevoked: "Тој уред е одјавен.",
    sessionsOthersRevoked: "Сите други уреди се одјавени.",
  },
  settings: {
    title: "Поставки",
    lookTitle: "Јазик и изглед",
    exportTitle: "Преземи ги моите податоци",
    exportText:
      "Една ZIP-датотека со твојата сметка, профилот, целите, дневните проверки, вредностите за сон и " +
      "закрепнување од твоите уреди, тренинзите, тежината, дневникот за исхрана, разговорот со тренерот, поврзаните сметки и согласностите (data.json) и сите твои фотографии во полна " +
      "големина. Може да ја преземеш 3 пати на час.",
    exportButton: "Преземи ги моите податоци",
    exporting: "Се подготвува…",
    exportStarted: "Преземањето започна. Прелистувачот покажува кога е завршено.",
    deleteTitle: "Избриши ја сметката",
    deleteText: "Ова трајно ја брише твојата сметка и сè што е зачувано со неа:",
    deleteItems: [
      "профилот и целите",
      "дневните проверки, тренинзите и мерењата на тежина",
      "вредностите за сон и закрепнување од твоите уреди",
      "дневникот за исхрана",
      "разговорот со тренерот",
      "сите фотографии",
      "поврзаните сметки (Withings, WHOOP, Polar) и нивната историја на синхронизации",
    ],
    deleteHint:
      "Ова не може да се поништи. Ако сакаш копија, прво преземи ги податоците. Твоите сметки кај Withings, " +
      "WHOOP или Polar остануваат; Buddy Coach се обидува да го прекине својот пристап таму; можеш да " +
      "го провериш и отстраниш во твојата сметка таму.",
    deleteConfirm: "Разбирам дека сметката и податоците ќе бидат трајно избришани.",
    deleteButton: "Избриши ја мојата сметка",
    deleting: "Се брише…",
    privacyTitle: "Приватност",
    aiLabel: "Дозволи го AI-тренерот",
    aiGiven: (date) => `Дозволено на ${date}.`,
    aiOff: "Исклучено: тренерот не одговара.",
    aiRecipient: (recipient) => `Податоците за тренерот одат до: ${recipient}.`,
    photosLabel: "Дозволи препознавање храна од фотографии од оброци",
    photosOff: "Исклучено: ниедна фотографија од оброк не се испраќа на препознавање.",
    photosRecipient: (recipient) => `Фотографиите од оброци што ќе ги избереш одат до: ${recipient}.`,
    healthLabel: "Дозволи обработка на моите здравствени податоци",
    healthOff:
      "Исклучено: ништо не се прикажува, не се зачувува и не се синхронизира, а тренерот е паузиран. " +
      "Зачуваните податоци остануваат додека не ги избришеш.",
    healthConfirm:
      "Да ја повлечеш согласноста? Тогаш Buddy Coach престанува да ги обработува твоите здравствени податоци: " +
      "ништо не се прикажува, не се зачувува и не се синхронизира, а тренерот е паузиран додека повторно не се " +
      "согласиш. Зачуваните податоци остануваат додека не ги избришеш.",
    healthWithdraw: "Повлечи ја согласноста",
    clearCoach: "Избриши го разговорот со тренерот",
    noticeLink: "Прочитај ја политиката за приватност",
  },
  start: {
    notFinished: "Поставувањето сè уште не е завршено.",
    goalSaved: (title) => `Твојата главна цел: ${title}. Можеш да ја смениш на прегледот.`,
    connectTitle: "Поврзи часовник или телефон",
    connectText:
      "Така не мора рачно да го внесуваш секој тренинг и секоја тежина. Ова можеш да го направиш и подоцна во „Поврзувања“, или воопшто да не го направиш.",
    phoneTitle: "Со апликацијата на телефонот",
    toOverview: "Оди на прегледот",
  },
  profile: {
    yours: "Твојот профил",
    about: "За тебе",
    intro: "Тренерот го користи ова за да ги пресмета твоите цели. Можеш да го промениш подоцна.",
    form: "Профил",
    body: "Тело",
    training: "Тренинг",
    birthYear: "Година на раѓање",
    adultsOnly: (min, max) =>
      `Година на раѓање: внеси од ${min} до ${max}. Buddy Coach е само за полнолетни лица (18+).`,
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
      "Твојата сметка: адреса за е-пошта и лозинката, зачувана само како хеш. Со најава во два чекора и " +
        "клучот на апликацијата за автентикација (шифриран) и кодовите за обнова (само како хеш). Ако " +
        "додадеш резервна е-пошта, и таа адреса: добива само безбедносни известувања и кодови за нова " +
        "лозинка. Нова е-пошта што не си ја потврдил(а) околу еден ден; по промена, 7 дена и претходната, за да можеш да ја поништиш. " +
        "Ако побараш отстранување на најавата во два чекора по изгубен телефон, датумите на тоа барање.",
      "Твојот профил и цели: година на раѓање, пол, висина, тежина, колку се движиш во обичен ден, " +
        "искуство, време за тренинг, стил на тренерот.",
      "Здравствени податоци: телесна тежина, дневни проверки (сон, мускулна болка, расположение, болка, " +
        "пулс во мирување, варијабилност на срцевиот ритам), сон и вредности на пулсот од уреди ако го " +
        "вклучиш тоа, тренинзи, дневникот за исхрана и фотографии од оброци, напредок и профил.",
      "Ако одговориш, здравствената проверка (на пример срцева болест, висок крвен притисок, бременост, повреда и каде е, " +
        "и дали лекар ти дозволил да тренираш), начинот на исхрана, што може да каже нешто за твоите верувања, алергиите и " +
        "бројот на оброци дневно. Секое прашање може да се прескокне, а одговорите можеш да ги избришеш во профилот.",
      "Твојот разговор со AI-тренерот: што пишуваш, одговорите, кога и на кој јазик, и кога си му кажал(а) " +
        "да продолжи по предупредување. Тоа што го пишуваш може да содржи здравствени податоци.",
      "Твоите согласности и кога се дадени или повлечени.",
    ],
    purposesTitle: "Цели на обработката",
    purposes: [
      "Пресметување на целите за исхрана, подготвеноста и оптоварувањето од тренинзите и прикажување на напредокот.",
      "Лесен план за тренинг додека некоја точка од здравствената проверка е отворена, без слабеење за време на бременост или " +
        "по породување, и потсетување на твоите алергии таму каде што додаваш храна. Храната никогаш не се проверува за алергени.",
      "Одговори на твоите прашања од AI-тренерот и паметење на разговорот со него, само ако го дозволиш.",
      "Препознавање на храната на фотографија од оброк, само ако го дозволиш и побараш; секој резултат го " +
        "проверуваш пред нешто да се додаде во дневникот.",
    ],
    basisTitle: "Правна основа",
    basis:
      "Бараме твоја изречна согласност за обработка на здравствени податоци (revFADP чл. 6 ст. 7; GDPR чл. " +
      "9(2)(a)). Можеш да ја повлечеш во секое време; тоа ја запира само идната обработка.",
    basisMore:
      "AI-тренерот и препознавањето храна од фотографии имаат посебна согласност; сите три согласности " +
      "можеш да ги исклучиш во Поставки. Без согласноста за здравствени податоци, апликацијата не обработува " +
      "здравствени податоци: ништо не се прикажува, не се зачувува и не се синхронизира од поврзаните сметки, " +
      "а тренерот не одговара. Она што е веќе зачувано останува додека не го избришеш: и понатаму можеш да го " +
      "преземеш, да отстрануваш поединечни записи и поврзани сметки или да ја избришеш целата сметка. За " +
      "повторно да ги гледаш податоците во апликацијата, потребна е твоја согласност.",
    recipientsTitle: "Примачи",
    aiRecipient: (recipient) =>
      `AI-тренер: твојата порака, последните неколку пораки од разговорот (најмногу 6 прашања со одговорите, од ` +
      `последните 7 дена) и податоците што се потребни за задачата, како што се возраст, пол, висина, ` +
      `тежина, искуство, време за тренинг, цели, денешната проверка и подготвеност, целите за исхрана, ` +
      `оптоварувањето од тренинзите, збирот на исхраната, трендот на тежината и здравствени напомени ` +
      `за совети за додатоци (на пр. бременост, лекови), одат до: ${recipient}. Апликацијата не додава ` +
      `име, е-пошта, идентификатори или имиња на храна; она што ќе го напишеш се испраќа онака како ` +
      `што е напишано. Вредностите за сонот и пулсот преземени од уред не се испраќаат, туку само ` +
      `подготвеноста пресметана со нив. Ни мерењата на тежина од поврзана сметка Withings не се испраќаат. ` +
      `Твојот одговор колку се движиш во обичен ден не се испраќа, туку само целите пресметани со него. Од здравствената ` +
      `проверка добива само дали твојот план е безбеден почеток и дека за додатоците е потребен стручен совет, а ги добива и ` +
      `твојот начин на исхрана и бројот на оброци дневно. Твоите здравствени одговори, алергиите и зборовите халал и кошер ` +
      `не се испраќаат (само дека имаш свои правила за исхрана).`,
    aiRecipientUnknown:
      "давателот на AI што го користи овој сервер; апликацијата го наведува пред да го дозволиш AI-тренерот",
    photoRecipient: (recipient) =>
      `Препознавање храна: фотографијата од оброк што ќе ја избереш, намалена и без податоци за локација ` +
      `или камера, оди до: ${recipient}. Ништо друго не се испраќа со неа.`,
    photoRecipientUnknown:
      "моделот за слики што го користи овој сервер, ако нуди препознавање храна; апликацијата го наведува " +
      "пред да го дозволиш",
    openFoodFacts:
      "Open Food Facts: пребарувањата на храна и баркодовите одат директно од твојот уред до Open Food Facts, " +
      "со IP-адресата на уредот и поимот за пребарување, без податоци од сметката.",
    connected:
      "Поврзани сметки (Withings, WHOOP, Polar): ако ги поврзеш, тие се извори: Buddy Coach ги чита мерењата " +
      "на тежина или тренинзите од нив, само видовите што ќе ги избереш, а сонот, варијабилноста на срцевиот " +
      "ритам и пулсот во мирување само откако ќе го вклучиш тоа. Апликацијата за телефон го прави истото со " +
      "Apple Health и Health Connect, а само ако го вклучиш тоа, и додека е затворена. Сметките може да се синхронизираат и сами " +
      "неколку пати на ден додека ја користиш апликацијата (во „Поврзувања“ пишува колку често); дали ја " +
      "користиш се гледа од твојата последна сесија на најава. Ако не е избрано ништо за внесување, ништо не " +
      "се чита. За секоја синхронизација го чува " +
      "времето и колку записи стигнале, никогаш вредностите, најмногу 90 дена (последните 50 " +
      "синхронизации); исклучувањето ја брише оваа историја. Кога ќе исклучиш или ќе ја избришеш сметката, " +
      "Buddy Coach се обидува да го прекине својот пристап кај Withings, WHOOP и Polar; можеш да го провериш " +
      "и отстраниш во твојата сметка таму. За Withings и Polar за таа цел го чува твојот кориснички ID таму; " +
      "ID-то е во преземањето на твоите податоци.",
    retentionTitle: "Колку долго се чуваат податоците",
    retention:
      "Сонот и вредностите на пулсот од уреди се бришат по 30 дена, а веднаш ако ги исклучиш или ја исклучиш " +
      "сметката; тоа што си го зачувал(а) во проверка останува. Фотографиите се чуваат шифрирани и без податоци за локацијата. Фотографиите од оброци се бришат по 90 дена. " +
      "Разговорот со AI-тренерот се чува шифриран; пораките се бришат по 90 дена и се чуваат само најновите 500 " +
      "прашања. Ако го исклучиш AI-тренерот, разговорот останува, веќе не се испраќа и ништо не се додава; " +
      "можеш да го избришеш во секое време на страницата на тренерот или во Поставки. " +
      "Сè друго се чува додека имаш сметка и се брише заедно со неа.",
    logs:
      "Записите (логовите) на серверот се чуваат 14 дена. Содржат технички податоци (време, делот од апликацијата " +
      "што е користен, грешки, внатрешни броеви на сметки), без здравствени податоци. Апликацијата и веб-серверот " +
      "не водат записи за пристап со IP-адреси.",
    rightsTitle: "Твоите права",
    rights:
      "Во Поставки можеш да ги преземеш сите свои податоци, заедно со фотографиите, како една ZIP-датотека и " +
      "да ја избришеш сметката со сите податоци. Профилот можеш да го поправиш во секое време.",
    adultsTitle: "Само за полнолетни",
    adults: "Buddy Coach е само за полнолетни лица (18 години и повеќе).",
    controllerTitle: "Контролор и контакт",
    controller: "Ќе бидат додадени пред објавувањето.",
    back: "Назад",
  },
  errors: {
    unauthenticated: "Најавата истече. Најави се повторно.",
    ...SHARED_TEXT.mk.errors,
  },
};

import { de } from "./de";

export const MESSAGES = { en, de, mk } as const;
