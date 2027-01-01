/**
 * Every text of the phone app, in English and Macedonian. Shared wording (check-in questions,
 * readiness, meals, weight, summaries) comes from SHARED_TEXT in @buddy/shared. `Messages` is the
 * English shape, so a missing Macedonian text fails the typecheck.
 */
import type { ChatReply, Goal, GoalIn, IntegrationProvider, WorkoutSource } from "@buddy/api-client";
import { SHARED_TEXT, mkCount, mkPlural, waitText } from "@buddy/shared";

const en = {
  loading: "Loading…",
  tooManyAttempts: SHARED_TEXT.en.tooManyAttempts,
  tryAgain: "Try again",
  delete: "Delete",
  cancel: "Cancel",
  close: "Close",
  units: { kg: "kg", g: "g", kcal: "kcal" },
  language: "Language",
  theme: "Theme",
  themes: { light: "Light", dark: "Dark", system: "System" },
  tabs: { home: "Today", food: "Food", progress: "Progress", coach: "Coach", connections: "Connect" },
  login: {
    welcome: "Welcome back",
    create: "Create your account",
    expired: "Your session expired. Please log in again.",
    email: "Email",
    password: "Password",
    passwordHint: (n: number) => `At least ${n} characters.`,
    logIn: "Log in",
    createButton: "Create account",
    haveAccount: "I have an account",
    newAccount: "Create an account",
    consent:
      "I agree that Buddy Coach processes my health data (body measurements, food, training, sleep, heart " +
      "rate values and wellbeing; typed in or from the devices and accounts I connect; if I answer them, a health check, " +
      "how I eat, which can say something about my beliefs, and my allergies) to coach me. If I allow the AI coach, it gets " +
      "of these answers only whether my plan is a safe start, that supplements need a professional's advice, my diet and " +
      "my meals per day. The privacy notice is in the web app.",
  },
  consentScreen: {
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
      "Buddy Coach needs your explicit consent to process them; without it, nothing is shown, saved or synced and the coach " +
      "is paused.",
    kept:
      "Data already stored stays until you delete it. Single entries and connected accounts can be removed, but " +
      "the screens that list them need your consent again; the whole account can be deleted in Settings.",
    agree: "I agree",
    instead:
      "Don't want to agree? In Settings you can download your data, delete your account or read the privacy " +
      "notice.",
    settings: "Open Settings",
    logOut: "Log out",
  },
  verify: {
    title: "Check your inbox",
    sent: (email: string) =>
      `We sent an e-mail to ${email}. Enter the 6-digit code from it to finish. If you already have an ` +
      "account, the e-mail says so: go back and log in.",
    unverified: "Your e-mail address is not confirmed yet. Enter the code we sent, or ask for a new one.",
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
    send: "Send code",
    sent: (email: string) =>
      `If ${email} has an account, we sent a 6-digit code to it. Enter it with your new password.`,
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
      "are told at once; logging in with the app or a recovery code, or cancelling under Security, stops it.",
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
    title: "Security",
    twoStep: "Two-step login",
    nudgeTitle: "Protect your account",
    nudgeText:
      "With two-step login, logging in also asks for a code from an authenticator app, so a stolen password " +
      "alone is not enough.",
    on: "On: logging in asks for a code from your authenticator app.",
    codesLeft: (n: number) => (n === 1 ? "1 recovery code left." : `${n} recovery codes left.`),
    enable: "Turn on two-step login",
    passwordFirst: "Enter your password to start.",
    next: "Continue",
    addKey: "Add this key to your authenticator app, or open the app with the button.",
    key: "Key",
    openApp: "Open in authenticator app",
    noApp: "No authenticator app opened. Enter the key in your app by hand.",
    confirmText: "Then enter the 6-digit code the app shows.",
    confirm: "Turn on",
    codesTitle: "Your recovery codes",
    codesText:
      "If you lose your phone, each of these codes logs you in once. Save them now in a safe place (a " +
      "password manager or on paper): they are shown only this once.",
    share: "Share or save the codes",
    saved: "I have saved my recovery codes",
    done: "Done",
    disable: "Turn off two-step login",
    codeOrRecovery: "Code from the app or a recovery code",
    disableButton: "Turn off",
    renew: "New recovery codes",
    renewText: "Makes ten new codes; the old ones stop working.",
    renewButton: "Make new codes",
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
      "replaces two-step login. It is stored with your account and in your data download.",
    backupNone: "No backup address yet.",
    backupPending: (address: string) => `${address}: waiting for the code we sent there.`,
    backupVerified: (address: string) => `${address}: confirmed.`,
    backupAdd: "Add a backup e-mail",
    backupChange: "Change the backup e-mail",
    backupRemove: "Remove the backup e-mail",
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
  home: {
    title: "Today",
    goalTypes: SHARED_TEXT.en.goalTypes satisfies Record<Goal["goal_type"], string>,
    editProfile: "Edit profile",
    mainGoal: "Main goal",
    otherGoal: "Other goal",
    noGoal: "No active goal yet. Add one to get targets and plans that fit.",
    profilePicture: "Profile picture",
    onePicture: "profile picture",
    askCoach: "Ask your coach",
    logout: "Log out",
    daysToGo: (n: number) => `${n} days to go`,
    tomorrow: "Tomorrow",
    dayIsHere: "Today is the day",
    datePassed: "Date passed",
  },
  profile: {
    yours: "Your profile",
    about: "About you",
    intro: "Your coach uses this to calculate your targets. You can change it later.",
    body: "Body",
    training: "Training",
    birthYear: "Birth year",
    sex: "Sex",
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
    chooseSex: "Choose your sex.",
    range: (label: string, min: string, max: string) => `${label}: enter ${min} to ${max}.`,
    adultsOnly: (min: number, max: number) =>
      `Birth year: enter ${min} to ${max}. Buddy Coach is for people aged 18 and over.`,
  },
  start: {
    chooseDay: "Choose what fits best, or skip this step.",
    goalSaved: (title: string) => `Your main goal: ${title}. You can add others later on Today.`,
    connectTitle: "Connect your health app",
    connectText:
      "Then you do not have to type in every workout and weight. You can also do this later on Today, or not at all.",
    toToday: "Go to Today",
  },
  goals: {
    newGoal: "New goal",
    achieved: "Achieved",
    abandon: "Abandon",
    markAchieved: (title: string) => `Mark ${title} as achieved`,
    abandonGoal: (title: string) => `Abandon ${title}`,
    confirmAchieved: (title: string) => `Mark ${title} as achieved?`,
    confirmAbandon: (title: string) => `Abandon ${title}?`,
    leavesActive: "It will no longer be shown as an active goal.",
  },
  sports: {
    running: "Running",
    cycling: "Cycling",
    swimming: "Swimming",
    triathlon: "Triathlon",
    hiking: "Hiking",
    ski_touring: "Ski touring",
    alpine_skiing: "Alpine skiing",
    climbing: "Climbing",
  } satisfies Partial<Record<NonNullable<GoalIn["sport"]>, string>>,
  goalForm: {
    title: "New goal",
    type: "Type",
    name: "Title",
    sport: "Sport",
    distance: "Distance (km)",
    targetWeight: "Target weight (kg)",
    targetDate: "Target date",
    optional: " – optional",
    dateFormat: "YYYY-MM-DD",
    makeMain: "Make this my main goal",
    mainReplaced: "Your current main goal becomes secondary.",
    add: "Add goal",
    nameMissing: "Enter a title.",
    loseBelow: "For losing weight, the target must be below your current weight.",
    gainAbove: "For gaining weight, the target must be above your current weight.",
    dateRange: (label: string, min: string, max: string) =>
      `${label}: enter a date from ${min} to ${max} (YYYY-MM-DD).`,
  },
  checkin: {
    title: "Daily check-in",
    readiness: (score: number) => `Readiness ${score}/100`,
    announce: (score: number, text: string) => `Readiness ${score} of 100. ${text}`,
    change: "Change today's answers",
    forDay: (day: string) => `These answers are for ${day}, the day you began.`,
    startToday: "Start today's instead",
    savedFor: (day: string, score: number) => `Check-in for ${day} saved: readiness ${score} of 100 on that day.`,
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
  },
  health: {
    title: "Watch and scale",
    yourApp: "your health app",
    skipped: (n: number) => `${n} skipped (incomplete or invalid data)`,
    deleted: (n: number) => `${n} not brought back (deleted earlier)`,
    newWeights: (n: number) => (n === 1 ? "1 new weight" : `${n} new weights`),
    unavailable: (store: string) => `Syncing needs the installed Buddy Coach app (not Expo Go) on a phone with ${store}.`,
    updateRequired: "Update Health Connect in Google Play, then come back.",
    intro: (store: string) =>
      `Buddy Coach reads your workouts, heart rate and body weight from ${store} (read only) to calculate ` +
      "your training load and keep your weight up to date. Garmin, Fitbit, Samsung, Xiaomi, WHOOP and smart " +
      "scales (Withings, Eufy, Renpho and others) that write there are included.",
    connect: (store: string) => `Connect ${store}`,
    notGranted: (store: string) => `${store} access was not granted.`,
    lastSynced: (when: string) => `Last synced ${when}`,
    notSynced: "Not synced yet",
    appleHint: ". No workouts or weights? Check that Buddy Coach may read them in the Health app.",
    needsWeight: (store: string) =>
      `Keep your weight up to date from a smart scale: allow Buddy Coach to read body weight from ${store}.`,
    allowWeight: "Allow weight",
    recoveryText: (store: string) =>
      `Fills in your morning check-in with sleep, heart rate variability and resting heart rate from ${store}. ` +
      "Switched off, what this phone sent is deleted from the server; saved check-ins stay.",
    recoveryHint: (store: string) =>
      `Nothing in your check-in? Wear your watch at night and check what Buddy Coach may read in ${store}.`,
    recoveryRefused: (store: string) =>
      `Nothing is read: access was not allowed. You can allow it for Buddy Coach in ${store}, then switch this on again.`,
    recoveryUpdated: "Sleep and recovery updated.",
    recoveryFailed: "Sleep and recovery could not be synced this time.",
    background: "Sync while the app is closed",
    backgroundText: (store: string) =>
      `Buddy Coach then also reads new data from ${store} while it is closed, only what you chose here. The ` +
      "phone decides when, so there is no fixed time and it may not happen before you open the app. " +
      "Opening the app always syncs.",
    backgroundHintApple:
      "Your iPhone must be unlocked for it. If you swipe the app away, it stops until you open the app again.",
    backgroundHintAndroid:
      "Some phones stop it to save battery or when you swipe the app away, until you open the app again.",
    backgroundRefused: (store: string) =>
      `Nothing is read while the app is closed: ${store} did not allow it. Update ${store}, allow Buddy Coach to ` +
      "read in the background there, then switch this on again.",
    syncNow: "Sync now",
    stop: (store: string) => `Stop syncing ${store}`,
  },
  today: {
    quickActions: "Quick actions",
    fileNotShared: "The file could not be shared from this phone. Download it on the overview of the web app.",
    checkIn: "Check in",
    mealPhoto: "Meal photo",
    searchFood: "Search food",
    scanBarcode: "Scan barcode",
    logWeight: "Log weight",
    logWorkout: "Log a workout",
    session: "Today's training",
    workouts: "Workouts today",
    noWorkout: "No workout today yet.",
    fromHealth: "Workouts synced from your health app show up here.",
    workout: (name: string, minutes: number, load: number) =>
      load > 0 ? `${name} · ${minutes} min · load ${load}` : `${name} · ${minutes} min`,
  },
  targets: { title: "Today's food targets", grams: (label: string, g: string) => `${label} ${g} grams` },
  training: {
    title: "Training",
    back: "Back to Today",
    log: "Log a workout",
    activity: "Activity",
    minutes: "Minutes",
    effort: "Effort",
    effortOption: (n: number) => `Effort ${n} of 10${n === 1 ? " (very easy)" : n === 10 ? " (max)" : ""}`,
    effortLow: "Very easy",
    effortHigh: "Max",
    distance: "Distance (km) – optional",
    avgHr: "Average heart rate – optional",
    date: "Date (YYYY-MM-DD)",
    time: "Time (HH:MM)",
    more: "Feeling and pain",
    feeling: { question: "How did it feel?", low: "Awful", high: "Great" },
    pain: "Pain during or after it (not normal muscle soreness)",
    save: "Save workout",
    saved: "Workout saved.",
    minutesError: "Enter the minutes (1–1440).",
    minutesEditError: "Enter the minutes (more than 0, at most 1440).",
    future: "A workout cannot start in the future.",
    dateError: "Enter the date as YYYY-MM-DD.",
    timeError: "Enter the time as HH:MM.",
    distanceError: "Enter the distance in km (0–1000).",
    avgHrError: "Enter the average heart rate (30–230).",
    recent: "Last 4 weeks",
    none: "No workouts in the last 4 weeks.",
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
    measured: (day: string) => `Measured ${day}`,
    trend: (from: string, to: string, unit = "kg") => `Weight trend (7-day average) from ${from} to ${to} ${unit}`,
    deleteEntry: (weight: string, day: string, unit = "kg") => `Delete ${weight} ${unit} from ${day}`,
    input: "Weight now (kg)",
    save: "Save weight",
  },
  scanner: {
    title: "Scan a barcode",
    camera: "Camera. Point it at the barcode on the package.",
    cameraOff: "Camera access is off for Buddy Coach. Turn it on in the phone's settings, or search the food by name.",
    cameraNeeded: "Buddy Coach needs the camera to read the barcode. Nothing is recorded.",
    allow: "Allow camera",
    settings: "Open settings",
  },
  photos: {
    loadingState: "loading",
    failedState: "could not be loaded",
    failed: "The photo could not be loaded.",
    label: (title: string, day: string) => `${title} from ${day}`,
    open: (one: string, day: string) => `Open ${one} from ${day}`,
    confirmDelete: "Delete this photo?",
    takeAvatar: "Take a profile picture",
    take: "Take a photo",
    chooseAvatar: "Choose a profile picture",
    choose: "Choose from photos",
    delete: "Delete photo",
    cameraOff: "Camera access is off for Buddy Coach. Turn it on in the phone's settings.",
    libraryOff: "Photo access is off for Buddy Coach. Turn it on in the phone's settings.",
    none: "No photos from this day.",
    ofAnotherDay: "The photo that was not uploaded is of another day, so it was dropped.",
  },
  food: {
    title: "Food",
    previous: "Previous day",
    next: "Next day",
    today: "Today",
    pickDayHint: "Opens calendar",
    calendarTitle: "Choose a day",
    previousMonth: "Previous month",
    nextMonth: "Next month",
    todaysTargets: "Compared with today's targets; that day's may have been different.",
    above: "Above the target for the day. Days differ, and that is normal.",
    edit: "Edit",
    editEntry: (name: string) => `Edit ${name}`,
    saveEntry: "Save changes",
    valuesFollow: "The values are for these grams and change with them, until you type your own.",
    entrySaved: "Entry saved.",
    entryDeleted: (name: string) => `${name} deleted.`,
    entriesAdded: (n: number) => (n === 1 ? "1 food added." : `${n} foods added.`),
    entriesAddedOn: (n: number, day: string) => `${n === 1 ? "1 food" : `${n} foods`} added on ${day}.`,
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
    searchUnavailable: "Food search is not available right now. Try again in a minute.",
    deleteEntry: (name: string) => `Delete ${name}`,
    confirmDelete: (name: string) => `Delete ${name}?`,
    nothing: "Nothing logged for this day yet.",
    mealPhotos: "Meal photos",
    oneMealPhoto: "meal photo",
    photosNote: "Meal photos are removed after 90 days; what you ate stays.",
    calories: "Calories",
    ofTarget: (eaten: string, target: string, unit: string) => `${eaten} of ${target} ${unit}`,
    add: "Add food",
    meal: "Meal",
    search: "Search food",
    placeholder: "e.g. oat flakes",
    searchButton: "Search",
    scan: "Scan a barcode",
    noMatch: "No match. Try other words or type it in.",
    per100g: "kcal / 100 g",
    chooseEntry: (name: string) => `Choose ${name}`,
    choose: "Choose",
    gramsEaten: "Grams eaten",
    preview: (kcal: string, protein: string, carbs: string, fat: string) =>
      `${kcal} kcal · protein ${protein} g · carbs ${carbs} g · fat ${fat} g`,
    addTo: (meal: string) => `Add to ${meal.toLowerCase()}`,
    typeInstead: "Type in a food instead",
    noBarcode: "No food with this barcode in Open Food Facts. Search by name or type it in.",
    gramsError: "Enter the grams eaten (1-5000).",
    manualError: "Enter a name, the grams (1-5000) and the calories; protein, carbs and fat are optional.",
    foodName: "Food",
    forPortion: "For the portion eaten:",
    kcalField: "Calories (kcal)",
    proteinField: "Protein (g)",
    carbsField: "Carbs (g)",
    fatField: "Fat (g)",
    back: "Back to search",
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
    added: "Added",
    name: "Food",
    grams: "Grams (estimate — check it)",
    nameOf: (n: number) => `Food ${n}`,
    gramsOf: (n: number) => `Grams of food ${n} (estimate — check it)`,
    find: "Find in Open Food Facts",
    findEntry: (name: string) => `Find ${name} in Open Food Facts`,
    type: "Type in values",
    typeEntry: (name: string) => `Type in values for ${name}`,
    failed: "Could not recognise the photo. Try again, or add the food yourself.",
    busy: "A photo is already being recognised (a cancelled one may still be finishing). Try again in a minute.",
    unavailable: "Food recognition is busy right now. Try again in a minute.",
    offline: "The server cannot be reached. Check your connection and try again.",
    consentTitle: "Allow food recognition on photos?",
    consentText: (recipient: string) =>
      `To recognise the food, the app sends this meal photo, made smaller and without location or camera ` +
      `data, to: ${recipient}. Nothing else goes with it: no name, e-mail or other data. You can turn this ` +
      `off in Settings (Today → Settings).`,
    recipientUnknown: "the vision model this server uses",
    allow: "Allow",
    allowing: "Saving…",
    notNow: "Not now",
    stillOff: "Food recognition stays off until you allow it.",
  },
  /** Settings: language, consents, security, data download, account deletion. */
  settings: {
    clearCoach: "Delete the conversation with the coach",
    title: "Settings",
    open: "Settings",
    back: "Back",
    privacyTitle: "Privacy",
    healthLabel: "Allow processing of my health data",
    healthOff:
      "Off: nothing is shown, saved or synced and the coach is paused. Stored data stays until you delete it.",
    healthConfirm:
      "Withdraw your consent? Buddy Coach then stops processing your health data: nothing is shown, saved or " +
      "synced and the coach is paused until you agree again. Stored data stays until you delete it.",
    healthWithdraw: "Withdraw consent",
    given: (date: string) => `Allowed on ${date}.`,
    aiLabel: "Allow the AI coach",
    aiOff: "Off: the coach does not answer.",
    aiRecipient: (recipient: string) => `The coach's data goes to: ${recipient}.`,
    photosLabel: "Allow food recognition on meal photos",
    photosOff: "Off: no meal photo is sent for recognition.",
    photosRecipient: (recipient: string) => `Meal photos you choose go to: ${recipient}.`,
    noticeLink: "Read the privacy notice",
    opensBrowser: "Opens in the browser",
    linkFailed: (url: string) => `The browser could not be opened. The page is at ${url}`,
    exportTitle: "Download my data",
    exportText:
      "One ZIP file with your account, profile, goals, check-ins, sleep and recovery values from your devices, " +
      "workouts, weights, food diary, coach conversation, connected accounts and consents (data.json) and all " +
      "your photos at full size. You can download it 3 times an hour. The app you choose in the share menu " +
      "receives your health data: pick one you trust, such as Files or your mail, not a chat.",
    exportButton: "Download my data",
    exporting: "Preparing…",
    exportUnavailable:
      "The file could not be shared from this phone. Download it in the web app's Settings.",
    openWebSettings: "Open Settings in the web app",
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
    deletePassword: "Password to delete the account",
    deleteConfirm: "I understand that my account and data are deleted for good.",
    deleteButton: "Delete my account",
    deleting: "Deleting…",
    accountDeleted: "Your account and all its data have been deleted.",
    deleteFailed:
      "Deleting the account did not finish because of a server error, so you were logged out. Log in to " +
      "check: if the account is still there, delete it again in Settings.",
  },
  reminders: {
    title: "Reminders",
    text:
      "Buddy Coach can remind you on this phone. The phone does it by itself: nothing is sent to us or anyone " +
      "else. The time may shift by a few minutes. If you don't open the app for 7 days, the reminders pause " +
      "until you do.",
    labels: { checkin: "Morning check-in", evening: "Evening wrap-up" },
    earlier: (label: string) => `${label}: 15 minutes earlier`,
    later: (label: string) => `${label}: 15 minutes later`,
    missing: "Reminders need the newest version of the installed app. Everything else works as before.",
    refused:
      "Your phone does not let Buddy Coach show notifications. You can allow them in the phone's settings, " +
      "under Buddy Coach and Notifications.",
    openSettings: "Open the phone's settings",
    failed: "The reminder could not be set. Please try again.",
    /** On the lock screen, where anybody can read it: nothing about health, food, sport or goals. */
    notification: {
      checkin: { title: "Good morning", body: "Your check-in is ready whenever you are." },
      evening: { title: "Good evening", body: "Your day is summed up in the app if you'd like a look." },
    },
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
      `Calories per logged day over ${days} days${target ? `, line at today's target of ${target} kcal` : ""}`,
    training: "Training",
    noWorkouts: "No workouts in this period yet.",
    loadChart: (days: number) => `Fitness and fatigue over ${days} days`,
    fitness: "Fitness",
    fatigue: "Fatigue",
    photos: "Progress photos",
    onePhoto: "progress photo",
    photosNote: "Only you can see them. They are stored encrypted and without location data.",
    readiness: "Readiness",
    noCheckins: "No check-ins in this period yet.",
    readinessChart: "Readiness score per check-in, 0 to 100",
  },
  coach: {
    agents: SHARED_TEXT.en.agents satisfies Record<ChatReply["agent"], string>,
    suggestions: [
      "How many calories should I eat today?",
      "What should I eat after a hard interval session?",
      "Should I take creatine?",
      "I slept badly – should I still train today?",
    ],
    intro: "Ask your coach anything, for example:",
    thinking: "Coach is thinking…",
    message: "Your message",
    placeholder: "Ask about food, training or recovery…",
    send: "Send",
    disclaimer: "Buddy Coach is not a doctor. For medical questions, see a professional.",
    important: "Important",
    pausedDoctor: "The coach pauses until a doctor has checked this.",
    pausedOther: "The coach pauses some topics until this is sorted.",
    pausedCrisis: "The coach pauses some topics while you look after yourself.",
    releaseDoctor: "A doctor has checked this – continue",
    releaseOther: "This is sorted – continue",
    releaseCrisis: "I am safe now – continue",
    releaseConfirm:
      "Continue only if a doctor has really examined you for this. If it comes back, stop and call for help.",
    releaseYes: "Yes, a doctor has examined me",
    released: "The coach continues.",
    call: "Call",
    unreachable: "Could not reach your coach",
    notLoaded: "Your earlier conversation could not be loaded.",
    loadEarlier: "Load earlier messages",
    today: "Today",
    yesterday: "Yesterday",
    limitReached: "Message limit reached",
    unanswered: "The coach has not answered this message.",
    clear: "Delete the conversation",
    clearConfirm: "Delete the whole conversation with your coach? This cannot be undone.",
    cleared: "The conversation is deleted.",
    consentTitle: "Allow the AI coach?",
    consentText: (recipient: string) =>
      `To answer, your coach sends your message, the last few messages of your conversation and the data ` +
      `the task needs, such as age, sex, height, ` +
      `weight, experience, training time, goals, today's check-in and readiness, food targets, ` +
      `training load, food totals, weight trend and health notes for supplement advice (e.g. ` +
      `pregnancy, medication), to: ${recipient}. The app adds no name, e-mail or food names; what you ` +
      `type is sent as written. The conversation is stored encrypted for at most 90 days; you can delete it ` +
      `at any time.`,
    recipientUnknown: "the AI provider this server uses",
    allow: "Allow",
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
  connections: {
    title: "Connections",
    what: {
      withings: "weight from Withings smart scales",
      whoop: "workouts from WHOOP",
      polar: "workouts from Polar watches (uploaded after connecting)",
    } satisfies Record<IntegrationProvider, string>,
    watchFiles: "Watch files",
    confirmDisconnect: (name: string) => `Disconnect ${name}?`,
    dataStays: "Data already brought in stays; the sync history is deleted.",
    disconnectButton: "Disconnect",
    workouts: (n: number, when: string) => `${n} ${n === 1 ? "workout" : "workouts"}, latest ${when}`,
    weights: (n: number, when: string) => `${n} ${n === 1 ? "weight" : "weights"}, latest ${when}`,
    accounts: "Accounts",
    accountsText:
      "Connecting an account opens its sign-in page, so it is done once in the Buddy Coach web app in a " +
      "browser (Connections → Accounts). Here you can sync it, choose what it brings in, see its history or " +
      "disconnect it. If that app already sends the same data to Apple Health or Health Connect, use one of " +
      "the two, or everything shows up twice. For Withings and Polar, your user id there is kept to end " +
      "the access there when you disconnect or delete your account.",
    lastSync: (when: string) => `last sync ${when}`,
    notSetUp: "Not set up on this server yet",
    reauthText: "The service refused the connection. Sign in again in the web app (Connections); your choices and history are kept.",
    permissionText: (name: string) =>
      `${name} has to allow sleep and recovery too: sign in there once more in the web app (Connections).`,
    importKind: (kind: string, name: string) => `Import ${kind.toLowerCase()} from ${name}`,
    paused: "Nothing chosen: syncing is paused.",
    importsSaved: "Saved. The next sync brings in what is chosen.",
    showHistory: (name: string) => `Sync history of ${name}`,
    hideHistory: (name: string) => `Hide the sync history of ${name}`,
    noHistory: "No syncs yet.",
    unavailable: "Not available",
    sync: (name: string) => `Sync ${name} now`,
    disconnect: (name: string) => `Disconnect ${name}`,
    dataSoFar: "Data so far",
    nothingYet: "Nothing yet. Connect your watch or scale on Today, or an account above.",
    footer:
      "Watches and smart scales sync through the phone's health app on Today. Watch files (.fit) are " +
      "uploaded in the web app.",
  },

  /**
   * Only used in Macedonian. English shows the server's own message, which is already English, so
   * these stay empty; only `unknown` (no message at all) needs a text.
   */
  errors: {
    unauthenticated: "",
    ...SHARED_TEXT.en.errors,
  },
};

export type Messages = typeof en;

const mk: Messages = {
  loading: "Се вчитува…",
  tooManyAttempts: SHARED_TEXT.mk.tooManyAttempts,
  tryAgain: "Обиди се повторно",
  delete: "Избриши",
  cancel: "Откажи",
  close: "Затвори",
  units: { kg: "кг", g: "г", kcal: "ккал" },
  language: "Јазик",
  theme: "Изглед",
  themes: { light: "Светол", dark: "Темен", system: "Според уредот" },
  tabs: { home: "Денес", food: "Исхрана", progress: "Напредок", coach: "Тренер", connections: "Поврзувања" },
  login: {
    welcome: "Добредојде повторно",
    create: "Направи сметка",
    expired: "Најавата истече. Најави се повторно.",
    email: "Е-пошта",
    password: "Лозинка",
    passwordHint: (n) => `Најмалку ${n} знаци.`,
    logIn: "Најави се",
    createButton: "Направи сметка",
    haveAccount: "Имам сметка",
    newAccount: "Направи нова сметка",
    consent:
      "Се согласувам Buddy Coach да ги обработува моите здравствени податоци (мерења на телото, исхрана, " +
      "тренинг, сон, вредности на пулсот и самочувство; внесени рачно или од уредите и сметките што ќе ги " +
      "поврзам; ако одговорам, и здравствена проверка, начинот на исхрана, што може да каже нешто за моите верувања, и " +
      "алергиите) за да ме тренира. Ако го дозволам AI-тренерот, од овие одговори тој добива само дали мојот план е безбеден " +
      "почеток, дека за додатоците е потребен стручен совет, мојот начин на исхрана и бројот на оброци дневно. Политиката за приватност е во веб-апликацијата.",
  },
  consentScreen: {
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
      "За да ги обработува, на Buddy Coach му треба твоја изречна согласност; без неа ништо не се прикажува, не се зачувува и не " +
      "се синхронизира, а тренерот е паузиран.",
    kept:
      "Податоците што се веќе зачувани остануваат додека не ги избришеш. Поединечни записи и поврзани сметки " +
      "можеш да ги отстраниш, но екраните што ги прикажуваат повторно бараат твоја согласност; целата сметка " +
      "можеш да ја избришеш во Поставки.",
    agree: "Се согласувам",
    instead:
      "Не сакаш да се согласиш? Во Поставки можеш да ги преземеш податоците, да ја избришеш сметката или да " +
      "ја прочиташ политиката за приватност.",
    settings: "Отвори ги Поставките",
    logOut: "Одјави се",
  },
  verify: {
    title: "Провери ја поштата",
    sent: (email) =>
      `Испративме порака на ${email}. Внеси го кодот од 6 цифри од неа за да завршиш. Ако веќе имаш ` +
      "сметка, тоа пишува во пораката: врати се назад и најави се.",
    unverified: "Твојата е-пошта уште не е потврдена. Внеси го кодот што ти го испративме или побарај нов.",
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
    send: "Испрати код",
    sent: (email) =>
      `Ако ${email} има сметка, на неа испративме код од 6 цифри. Внеси го заедно со новата лозинка.`,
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
      "адреса веднаш се известуваат; најава со апликацијата или со код за обнова, или откажување под " +
      "Безбедност, го запира тоа.",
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
    title: "Безбедност",
    twoStep: "Најава во два чекора",
    nudgeTitle: "Заштити ја сметката",
    nudgeText:
      "Со најава во два чекора, најавата бара и код од апликација за автентикација, па украдената лозинка " +
      "сама не е доволна.",
    on: "Вклучено: најавата бара код од твојата апликација за автентикација.",
    codesLeft: (n) => `Преостануваат ${mkCount(n, "код за обнова", "кодови за обнова")}.`,
    enable: "Вклучи најава во два чекора",
    passwordFirst: "Внеси ја лозинката за да почнеш.",
    next: "Продолжи",
    addKey: "Додај го овој клуч во апликацијата за автентикација или отвори ја апликацијата со копчето.",
    key: "Клуч",
    openApp: "Отвори во апликацијата за автентикација",
    noApp: "Не се отвори апликација за автентикација. Внеси го клучот рачно.",
    confirmText: "Потоа внеси го кодот од 6 цифри што го покажува апликацијата.",
    confirm: "Вклучи",
    codesTitle: "Твоите кодови за обнова",
    codesText:
      "Ако го изгубиш телефонот, секој од овие кодови те најавува еднаш. Зачувај ги сега на безбедно место " +
      "(менаџер за лозинки или на хартија): се прикажуваат само овој пат.",
    share: "Сподели или зачувај ги кодовите",
    saved: "Ги зачував кодовите за обнова",
    done: "Готово",
    disable: "Исклучи најава во два чекора",
    codeOrRecovery: "Код од апликацијата или код за обнова",
    disableButton: "Исклучи",
    renew: "Нови кодови за обнова",
    renewText: "Прави десет нови кодови; старите престануваат да важат.",
    renewButton: "Направи нови кодови",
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
      "не ја заменува најавата во два чекора. Се чува со сметката и е во преземањето на твоите податоци.",
    backupNone: "Сè уште нема резервна адреса.",
    backupPending: (address) => `${address}: го чека кодот што го испративме таму.`,
    backupVerified: (address) => `${address}: потврдена.`,
    backupAdd: "Додај резервна е-пошта",
    backupChange: "Промени ја резервната е-пошта",
    backupRemove: "Отстрани ја резервната е-пошта",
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
  home: {
    title: "Денес",
    goalTypes: SHARED_TEXT.mk.goalTypes,
    editProfile: "Уреди го профилот",
    mainGoal: "Главна цел",
    otherGoal: "Друга цел",
    noGoal: "Сè уште немаш активна цел. Додади една за да добиеш цели и планови што ти одговараат.",
    profilePicture: "Профилна слика",
    onePicture: "профилна слика",
    askCoach: "Прашај го тренерот",
    logout: "Одјави се",
    daysToGo: (n) => `Уште ${mkCount(n, "ден", "дена")}`,
    tomorrow: "Утре",
    dayIsHere: "Денес е денот",
    datePassed: "Датумот помина",
  },
  profile: {
    yours: "Твојот профил",
    about: "За тебе",
    intro: "Тренерот го користи ова за да ги пресмета твоите цели. Можеш да го промениш подоцна.",
    body: "Тело",
    training: "Тренинг",
    birthYear: "Година на раѓање",
    sex: "Пол",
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
    chooseSex: "Избери пол.",
    range: (label, min, max) => `${label}: внеси од ${min} до ${max}.`,
    adultsOnly: (min, max) =>
      `Година на раѓање: внеси од ${min} до ${max}. Buddy Coach е само за полнолетни лица (18+).`,
  },
  start: {
    chooseDay: "Избери што најмногу одговара или прескокни го чекорот.",
    goalSaved: (title) => `Твојата главна цел: ${title}. Други можеш да додадеш подоцна во „Денес“.`,
    connectTitle: "Поврзи ја здравствената апликација",
    connectText:
      "Така не мора рачно да го внесуваш секој тренинг и секоја тежина. Ова можеш да го направиш и подоцна во " +
      "„Денес“, или воопшто да не го направиш.",
    toToday: "Оди на Денес",
  },
  goals: {
    newGoal: "Нова цел",
    achieved: "Постигната",
    abandon: "Напушти",
    markAchieved: (title) => `Означи ја „${title}“ како постигната`,
    abandonGoal: (title) => `Напушти ја целта „${title}“`,
    confirmAchieved: (title) => `Да ја означам „${title}“ како постигната?`,
    confirmAbandon: (title) => `Да ја напуштиш целта „${title}“?`,
    leavesActive: "Повеќе нема да се прикажува како активна цел.",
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
    dateFormat: "ГГГГ-ММ-ДД",
    makeMain: "Направи ја оваа цел главна",
    mainReplaced: "Сегашната главна цел станува споредна.",
    add: "Додади цел",
    nameMissing: "Внеси наслов.",
    loseBelow: "За слабеење, целната тежина мора да е под сегашната.",
    gainAbove: "За зголемување, целната тежина мора да е над сегашната.",
    dateRange: (label, min, max) => `${label}: внеси датум од ${min} до ${max} (ГГГГ-ММ-ДД).`,
  },
  checkin: {
    title: "Дневна проверка",
    readiness: (score) => `Подготвеност ${score}/100`,
    announce: (score, text) => `Подготвеност ${score} од 100. ${text}`,
    change: "Промени ги денешните одговори",
    forDay: (day) => `Овие одговори се за ${day}, денот кога почна.`,
    startToday: "Почни ја денешната наместо оваа",
    savedFor: (day, score) => `Проверката за ${day} е зачувана: подготвеност ${score} од 100 на тој ден.`,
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
  },
  health: {
    title: "Часовник и вага",
    yourApp: "твојата здравствена апликација",
    skipped: (n) => `${mkCount(n, "прескокнат", "прескокнати")} (нецелосни или неважечки податоци)`,
    deleted: (n) =>
      mkPlural(n) === "one" ? `${n} не е вратен (претходно избришан)` : `${n} не се вратени (претходно избришани)`,
    newWeights: (n) => mkCount(n, "ново мерење", "нови мерења"),
    unavailable: (store) =>
      `За синхронизација е потребна инсталираната апликација Buddy Coach (не Expo Go) на телефон со ${store}.`,
    updateRequired: "Ажурирај го Health Connect во Google Play, па врати се.",
    intro: (store) =>
      `Buddy Coach ги чита твоите тренинзи, пулсот и телесната тежина од ${store} (само читање) за да го ` +
      "пресмета тренажното оптоварување и тежината да ти биде секогаш ажурна. Вклучени се Garmin, Fitbit, " +
      "Samsung, Xiaomi, WHOOP и паметните ваги (Withings, Eufy, Renpho и други) што запишуваат таму.",
    connect: (store) => `Поврзи ${store}`,
    notGranted: (store) => `Пристапот до ${store} не е дозволен.`,
    lastSynced: (when) => `Последна синхронизација ${when}`,
    notSynced: "Сè уште не е синхронизирано",
    appleHint: ". Нема тренинзи или мерења? Провери во апликацијата Health дали Buddy Coach смее да ги чита.",
    needsWeight: (store) =>
      `Тежината од паметна вага нека ти биде секогаш ажурна: дозволи му на Buddy Coach да ја чита ` +
      `телесната тежина од ${store}.`,
    allowWeight: "Дозволи читање на тежината",
    recoveryText: (store) =>
      `Ја пополнува утринската проверка со сон, варијабилност на срцевиот ритам и пулс во мирување од ${store}. ` +
      "Кога ќе го исклучиш, испратеното од овој телефон се брише од серверот; зачуваните проверки остануваат.",
    recoveryHint: (store) =>
      `Нема ништо во проверката? Носи го часовникот ноќе и провери во ${store} што смее да чита Buddy Coach.`,
    recoveryRefused: (store) =>
      `Ништо не се чита: пристапот не е дозволен. Можеш да му го дозволиш на Buddy Coach во ${store}, па повторно вклучи.`,
    recoveryUpdated: "Сонот и закрепнувањето се ажурирани.",
    recoveryFailed: "Сонот и закрепнувањето не можеа да се синхронизираат овојпат.",
    background: "Синхронизирај и кога апликацијата е затворена",
    backgroundText: (store) =>
      `Buddy Coach тогаш чита нови податоци од ${store} и додека е затворен, само од видовите избрани тука. ` +
      "Телефонот одлучува кога, па нема точно време и може да не се случи пред да ја отвориш апликацијата. " +
      "Кога ќе ја отвориш, секогаш се синхронизира.",
    backgroundHintApple:
      "Твојот iPhone мора да биде отклучен за тоа. Ако ја тргнеш апликацијата со повлекување, запира додека " +
      "повторно не ја отвориш.",
    backgroundHintAndroid:
      "Некои телефони ја запираат за да штедат батерија или кога ќе ја тргнеш апликацијата со повлекување, " +
      "додека повторно не ја отвориш.",
    backgroundRefused: (store) =>
      `Ништо не се чита додека апликацијата е затворена: ${store} не го дозволи тоа. Ажурирај го ${store}, ` +
      "дозволи му таму на Buddy Coach да чита во заднина, па повторно вклучи.",
    syncNow: "Синхронизирај сега",
    stop: (store) => `Прекини ја синхронизацијата со ${store}`,
  },
  today: {
    quickActions: "Брзи акции",
    fileNotShared: "Датотеката не можеше да се сподели од овој телефон. Преземи ја од прегледот на веб-апликацијата.",
    checkIn: "Пополни проверка",
    mealPhoto: "Фото од оброк",
    searchFood: "Пребарај храна",
    scanBarcode: "Скенирај баркод",
    logWeight: "Внеси тежина",
    logWorkout: "Внеси тренинг",
    session: "Денешен тренинг",
    workouts: "Денешни тренинзи",
    noWorkout: "Денес сè уште нема тренинг.",
    fromHealth: "Тренинзите синхронизирани од здравствената апликација се појавуваат тука.",
    workout: (name, minutes, load) =>
      load > 0 ? `${name} · ${minutes} мин · оптоварување ${load}` : `${name} · ${minutes} мин`,
  },
  targets: { title: "Денешни цели за исхрана", grams: (label, g) => `${label} ${g} грама` },
  training: {
    title: "Тренинг",
    back: "Назад кон Денес",
    log: "Внеси тренинг",
    activity: "Активност",
    minutes: "Минути",
    effort: "Напор",
    effortOption: (n) => `Напор ${n} од 10${n === 1 ? " (многу лесно)" : n === 10 ? " (максимум)" : ""}`,
    effortLow: "Многу лесно",
    effortHigh: "Максимум",
    distance: "Растојание (км) – по желба",
    avgHr: "Просечен пулс – по желба",
    date: "Датум (ГГГГ-ММ-ДД)",
    time: "Време (ЧЧ:ММ)",
    more: "Чувство и болка",
    feeling: { question: "Како се чувствуваше?", low: "Многу лошо", high: "Одлично" },
    pain: "Болка за време или по тренингот (не вообичаената мускулна треска)",
    save: "Зачувај тренинг",
    saved: "Тренингот е зачуван.",
    minutesError: "Внеси ги минутите (1–1440).",
    minutesEditError: "Внеси ги минутите (повеќе од 0, најмногу 1440).",
    future: "Тренингот не може да започне во иднина.",
    dateError: "Внеси го датумот како ГГГГ-ММ-ДД.",
    timeError: "Внеси го времето како ЧЧ:ММ.",
    distanceError: "Внеси го растојанието во км (0–1000).",
    avgHrError: "Внеси го просечниот пулс (30–230).",
    recent: "Последните 4 недели",
    none: "Нема тренинзи во последните 4 недели.",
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
    measured: (day) => `Измерено ${day}`,
    trend: (from, to, unit = "кг") => `Тренд на тежината (просек за 7 дена) од ${from} до ${to} ${unit}`,
    deleteEntry: (weight, day, unit = "кг") => `Избриши ${weight} ${unit} од ${day}`,
    input: "Тежина сега (кг)",
    save: "Зачувај тежина",
  },
  scanner: {
    title: "Скенирај баркод",
    camera: "Камера. Насочи ја кон баркодот на пакувањето.",
    cameraOff:
      "Пристапот до камерата е исклучен за Buddy Coach. Вклучи го во поставките на телефонот или пребарај " +
      "ја храната по име.",
    cameraNeeded: "На Buddy Coach му треба камерата за да го прочита баркодот. Ништо не се снима.",
    allow: "Дозволи камера",
    settings: "Отвори поставки",
  },
  photos: {
    loadingState: "се вчитува",
    failedState: "не може да се вчита",
    failed: "Фотографијата не може да се вчита.",
    label: (title, day) => `${title} од ${day}`,
    open: (one, day) => `Отвори: ${one} од ${day}`,
    confirmDelete: "Да се избрише фотографијава?",
    takeAvatar: "Фотографирај профилна слика",
    take: "Фотографирај",
    chooseAvatar: "Избери профилна слика",
    choose: "Избери од фотографиите",
    delete: "Избриши фотографија",
    cameraOff: "Пристапот до камерата е исклучен за Buddy Coach. Вклучи го во поставките на телефонот.",
    libraryOff: "Пристапот до фотографиите е исклучен за Buddy Coach. Вклучи го во поставките на телефонот.",
    none: "Нема фотографии од овој ден.",
    ofAnotherDay: "Фотографијата што не се прикачи е од друг ден, па е отстранета.",
  },
  food: {
    title: "Исхрана",
    previous: "Претходен ден",
    next: "Следен ден",
    today: "Денес",
    pickDayHint: "Отвора календар",
    calendarTitle: "Избери ден",
    previousMonth: "Претходен месец",
    nextMonth: "Следен месец",
    todaysTargets: "Споредено со денешните цели; за тој ден можеби биле поинакви.",
    above: "Над целта за денот. Деновите се разликуваат и тоа е нормално.",
    edit: "Измени",
    editEntry: (name) => `Измени ${name}`,
    saveEntry: "Зачувај ги промените",
    valuesFollow: "Вредностите се за овие грамови и се менуваат со нив, освен ако не внесеш свои.",
    entrySaved: "Внесот е зачуван.",
    entryDeleted: (name) => `${name}: избришано.`,
    entriesAdded: (n) => `${mkCount(n, "намирница е додадена", "намирници се додадени")}.`,
    entriesAddedOn: (n, day) => `${mkCount(n, "намирница е додадена", "намирници се додадени")} за ${day}.`,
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
    searchUnavailable: "Пребарувањето храна моментално не работи. Обиди се повторно за една минута.",
    deleteEntry: (name) => `Избриши ${name}`,
    confirmDelete: (name) => `Да се избрише ${name}?`,
    nothing: "Сè уште ништо не е внесено за овој ден.",
    mealPhotos: "Фотографии од оброци",
    oneMealPhoto: "фотографија од оброк",
    photosNote: "Фотографиите од оброци се бришат по 90 дена; внесената храна останува.",
    calories: "Калории",
    ofTarget: (eaten, target, unit) => `${eaten} од ${target} ${unit}`,
    add: "Додади храна",
    meal: "Оброк",
    search: "Пребарај храна",
    placeholder: "на пр. овесни снегулки",
    searchButton: "Пребарај",
    scan: "Скенирај баркод",
    noMatch: "Нема совпаѓање. Пробај со други зборови или внеси ја рачно.",
    per100g: "ккал / 100 г",
    chooseEntry: (name) => `Избери ${name}`,
    choose: "Избери",
    gramsEaten: "Изедени грамови",
    preview: (kcal, protein, carbs, fat) =>
      `${kcal} ккал · протеини ${protein} г · јаглехидрати ${carbs} г · масти ${fat} г`,
    addTo: (meal) => `Додади во ${meal.toLowerCase()}`,
    typeInstead: "Внеси храна рачно",
    noBarcode: "Нема храна со овој баркод во Open Food Facts. Пребарај по име или внеси ја рачно.",
    gramsError: "Внеси ги изедените грамови (1–5000).",
    manualError: "Внеси име, грамови (1–5000) и калории; протеините, јаглехидратите и мастите се по желба.",
    foodName: "Храна",
    forPortion: "За изедената порција:",
    kcalField: "Калории (ккал)",
    proteinField: "Протеини (г)",
    carbsField: "Јаглехидрати (г)",
    fatField: "Масти (г)",
    back: "Назад кон пребарувањето",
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
    added: "Додадено",
    name: "Храна",
    grams: "Грамови (проценка — провери)",
    nameOf: (n) => `Храна ${n}`,
    gramsOf: (n) => `Грамови за храна ${n} (проценка — провери)`,
    find: "Најди во Open Food Facts",
    findEntry: (name) => `Најди ${name} во Open Food Facts`,
    type: "Внеси вредности рачно",
    typeEntry: (name) => `Внеси рачно вредности за ${name}`,
    failed: "Фотографијата не можеше да се препознае. Обиди се повторно или внеси ја храната рачно.",
    busy: "Веќе се препознава една фотографија (откажаната можеби сè уште завршува). Обиди се повторно за една минута.",
    unavailable: "Препознавањето храна е зафатено во моментов. Обиди се повторно за една минута.",
    offline: "Серверот не е достапен. Провери ја врската и обиди се повторно.",
    consentTitle: "Да дозволиш препознавање храна од фотографии?",
    consentText: (recipient) =>
      `За да ја препознае храната, апликацијата ја испраќа оваа фотографија од оброкот, намалена и без ` +
      `податоци за локација или камера, до: ${recipient}. Ништо друго не се испраќа со неа: ниту име, ниту ` +
      `е-пошта, ниту други податоци. Ова можеш да го исклучиш во Поставки (Денес → Поставки).`,
    recipientUnknown: "моделот за слики што го користи овој сервер",
    allow: "Дозволи",
    allowing: "Се зачувува…",
    notNow: "Не сега",
    stillOff: "Препознавањето храна останува исклучено додека не го дозволиш.",
  },
  settings: {
    clearCoach: "Избриши го разговорот со тренерот",
    title: "Поставки",
    open: "Поставки",
    back: "Назад",
    privacyTitle: "Приватност",
    healthLabel: "Дозволи обработка на моите здравствени податоци",
    healthOff:
      "Исклучено: ништо не се прикажува, не се зачувува и не се синхронизира, а тренерот е паузиран. " +
      "Зачуваните податоци остануваат додека не ги избришеш.",
    healthConfirm:
      "Да ја повлечеш согласноста? Тогаш Buddy Coach престанува да ги обработува твоите здравствени податоци: " +
      "ништо не се прикажува, не се зачувува и не се синхронизира, а тренерот е паузиран додека повторно не се " +
      "согласиш. Зачуваните податоци остануваат додека не ги избришеш.",
    healthWithdraw: "Повлечи ја согласноста",
    given: (date) => `Дозволено на ${date}.`,
    aiLabel: "Дозволи го AI-тренерот",
    aiOff: "Исклучено: тренерот не одговара.",
    aiRecipient: (recipient) => `Податоците за тренерот одат до: ${recipient}.`,
    photosLabel: "Дозволи препознавање храна од фотографии од оброци",
    photosOff: "Исклучено: ниедна фотографија од оброк не се испраќа на препознавање.",
    photosRecipient: (recipient) => `Фотографиите од оброци што ќе ги избереш одат до: ${recipient}.`,
    noticeLink: "Прочитај ја политиката за приватност",
    opensBrowser: "Се отвора во прелистувачот",
    linkFailed: (url) => `Прелистувачот не можеше да се отвори. Страницата е на ${url}`,
    exportTitle: "Преземи ги моите податоци",
    exportText:
      "Една ZIP-датотека со твојата сметка, профилот, целите, дневните проверки, вредностите за сон и " +
      "закрепнување од твоите уреди, тренинзите, тежината, дневникот за исхрана, разговорот со тренерот, " +
      "поврзаните сметки и согласностите (data.json) и сите твои фотографии во полна големина. Може да ја " +
      "преземеш 3 пати на час. Апликацијата што ќе ја избереш во менито за споделување ги добива твоите " +
      "здравствени податоци: избери една на која ѝ веруваш, на пример Датотеки или е-пошта, а не некој разговор.",
    exportButton: "Преземи ги моите податоци",
    exporting: "Се подготвува…",
    exportUnavailable:
      "Датотеката не можеше да се сподели од овој телефон. Преземи ја во Поставки на веб-апликацијата.",
    openWebSettings: "Отвори ги Поставките во веб-апликацијата",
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
    deletePassword: "Лозинка за бришење на сметката",
    deleteConfirm: "Разбирам дека сметката и податоците ќе бидат трајно избришани.",
    deleteButton: "Избриши ја мојата сметка",
    deleting: "Се брише…",
    accountDeleted: "Твојата сметка и сите нејзини податоци се избришани.",
    deleteFailed:
      "Бришењето на сметката не заврши поради грешка на серверот, па те одјавивме. Најави се за да " +
      "провериш: ако сметката сè уште постои, избриши ја повторно во Поставки.",
  },
  reminders: {
    title: "Потсетници",
    text:
      "Buddy Coach може да те потсетува на овој телефон. Тоа го прави самиот телефон: ништо не се испраќа ни до " +
      "нас ни до други. Времето може да се помести за неколку минути. Ако 7 дена не ја отвориш апликацијата, " +
      "потсетниците паузираат додека не ја отвориш.",
    labels: { checkin: "Утринска проверка", evening: "Вечерен преглед" },
    earlier: (label) => `${label}: 15 минути порано`,
    later: (label) => `${label}: 15 минути подоцна`,
    missing: "За потсетници е потребна најновата верзија на инсталираната апликација. Сè друго работи како и досега.",
    refused:
      "Телефонот не му дозволува на Buddy Coach да прикажува известувања. Можеш да ги дозволиш во поставките на " +
      "телефонот, под Buddy Coach и Известувања.",
    openSettings: "Отвори ги поставките на телефонот",
    failed: "Потсетникот не можеше да се постави. Обиди се повторно.",
    notification: {
      checkin: { title: "Добро утро", body: "Твојата проверка те чека кога ќе сакаш." },
      evening: { title: "Добра вечер", body: "Прегледот на денот е во апликацијата, ако сакаш да погледнеш." },
    },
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
      `Калории по внесен ден за ${days} дена${target ? `, линија на денешната цел од ${target} ккал` : ""}`,
    training: "Тренинг",
    noWorkouts: "Сè уште нема тренинзи во овој период.",
    loadChart: (days) => `Кондиција и замор за ${days} дена`,
    fitness: "Кондиција",
    fatigue: "Замор",
    photos: "Фотографии за напредокот",
    onePhoto: "фотографија за напредокот",
    photosNote: "Само ти можеш да ги видиш. Се чуваат шифрирани и без податоци за локацијата.",
    readiness: "Подготвеност",
    noCheckins: "Сè уште нема проверки во овој период.",
    readinessChart: "Подготвеност по проверка, од 0 до 100",
  },
  coach: {
    agents: SHARED_TEXT.mk.agents,
    suggestions: [
      "Колку калории треба да јадам денес?",
      "Што да јадам после тежок интервален тренинг?",
      "Дали да земам креатин?",
      "Спиев лошо – дали сепак да тренирам денес?",
    ],
    intro: "Прашај го тренерот што сакаш, на пример:",
    thinking: "Тренерот размислува…",
    message: "Твојата порака",
    placeholder: "Прашај за исхрана, тренинг или закрепнување…",
    send: "Испрати",
    disclaimer: "Buddy Coach не е лекар. За медицински прашања обрати се кај стручно лице.",
    important: "Важно",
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
    released: "Тренерот продолжува.",
    call: "Повикај",
    unreachable: "Тренерот не е достапен",
    notLoaded: "Претходниот разговор не може да се вчита.",
    loadEarlier: "Вчитај постари пораки",
    today: "Денес",
    yesterday: "Вчера",
    limitReached: "Достигнато е ограничувањето за пораки",
    unanswered: "Тренерот не одговори на оваа порака.",
    clear: "Избриши го разговорот",
    clearConfirm: "Да се избрише целиот разговор со тренерот? Ова не може да се поништи.",
    cleared: "Разговорот е избришан.",
    consentTitle: "Да го вклучиш AI-тренерот?",
    consentText: (recipient) =>
      `За да одговори, тренерот ја испраќа твојата порака, последните неколку пораки од разговорот и ` +
      `податоците што се потребни за задачата, ` +
      `како што се возраст, пол, висина, тежина, искуство, време за тренинг, цели, денешната проверка и ` +
      `подготвеност, целите за исхрана, оптоварувањето од тренинзите, збирот на исхраната, трендот на ` +
      `тежината и здравствени напомени за совети за додатоци (на пр. бременост, лекови), до: ` +
      `${recipient}. Апликацијата не додава име, е-пошта или имиња на храна; она што ќе го напишеш се ` +
      `испраќа онака како што е напишано. Разговорот се чува шифриран најмногу 90 дена; можеш да го ` +
      `избришеш во секое време.`,
    recipientUnknown: "давателот на AI што го користи овој сервер",
    allow: "Дозволи",
    notNow: "Не сега",
    stillOff: "Тренерот останува исклучен додека не дозволиш.",
  },
  recipients: {
    dev: "никој: одговорите ги дава самата апликација",
    local: "никој: модел на овој сервер",
    anthropic: "Anthropic (САД)",
    unknown: "давателот на AI што го користи овој сервер",
  },
  connections: {
    title: "Поврзувања",
    what: {
      withings: "тежина од паметните ваги Withings",
      whoop: "тренинзи од WHOOP",
      polar: "тренинзи од часовниците Polar (прикачени по поврзувањето)",
    },
    watchFiles: "Датотеки од часовник",
    confirmDisconnect: (name) => `Да се исклучи ${name}?`,
    dataStays: "Веќе внесените податоци остануваат; историјата на синхронизации се брише.",
    disconnectButton: "Исклучи",
    workouts: (n, when) => `${mkCount(n, "тренинг", "тренинзи")}, последен ${when}`,
    weights: (n, when) => `${mkCount(n, "мерење", "мерења")}, последно ${when}`,
    accounts: "Сметки",
    accountsText:
      "Поврзувањето сметка ја отвора нејзината страница за најава, па се прави еднаш во веб-апликацијата " +
      "Buddy Coach во прелистувач (Поврзувања → Сметки). Овде можеш да ја синхронизираш, да избереш што " +
      "внесува, да ја видиш историјата или да ја исклучиш. Ако таа апликација веќе ги праќа истите податоци " +
      "во Apple Health или Health Connect, користи само едното, инаку сè ќе се појави двапати. За Withings " +
      "и Polar се чува твојот кориснички ID таму, за да се прекине пристапот таму кога ќе исклучиш или ќе " +
      "ја избришеш сметката.",
    lastSync: (when) => `последна синхронизација ${when}`,
    notSetUp: "Сè уште не е поставено на овој сервер",
    reauthText:
      "Сервисот ја одби врската. Најави се повторно во веб-апликацијата (Поврзувања); твоите избори и " +
      "историјата остануваат.",
    permissionText: (name) =>
      `И ${name} треба да ги дозволи сонот и закрепнувањето: најави се таму уште еднаш во веб-апликацијата ` +
      `(Поврзувања).`,
    importKind: (kind, name) => `Внесувај ${kind.toLowerCase()} од ${name}`,
    paused: "Ништо не е избрано: синхронизацијата е паузирана.",
    importsSaved: "Зачувано. Следната синхронизација го внесува избраното.",
    showHistory: (name) => `Историја на синхронизации на ${name}`,
    hideHistory: (name) => `Скриј ја историјата на синхронизации на ${name}`,
    noHistory: "Сè уште нема синхронизации.",
    unavailable: "Не е достапно",
    sync: (name) => `Синхронизирај ${name} сега`,
    disconnect: (name) => `Исклучи ${name}`,
    dataSoFar: "Досегашни податоци",
    nothingYet: "Сè уште ништо. Поврзи го часовникот или вагата на екранот Денес, или сметка погоре.",
    footer:
      "Часовниците и паметните ваги се синхронизираат преку здравствената апликација на телефонот, на екранот Денес. " +
      "Датотеките од часовник (.fit) се прикачуваат во веб-апликацијата.",
  },

  errors: {
    unauthenticated: "Е-поштата или лозинката не се точни, или најавата истече. Најави се повторно.",
    ...SHARED_TEXT.mk.errors,
  },
};

import { de } from "./de";

export const MESSAGES = { en, de, mk } as const;
