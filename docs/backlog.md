# Backlog of deferred review findings

Tracked here until GitHub issues are available; each item names the PR that deferred it.

| Item | From | Target |
| --- | --- | --- |
| CI workflow running every PR on a clean checkout | PR #1, #2 review | PR #6 |
| LLM-based safety classifier in addition to the pattern floor; more languages (FR, IT) | PR #4 review | Milestone 3 |
| Low-kcal output check: snack words after the number can mask daily limits ("eat only 800 kcal, drink water") | PR #4 re-review | Next coach PR |
| Safety Guard dose-pattern edge cases: dose after a semicolon ("Take vitamin D; 5000 IU daily"), alternatives ("5000 or 10000 IU"), space-grouped numbers read as one ("Session 3 200 mg" = 3200 mg, safe side). Replace with the AI safety classifier | #7 re-review round 4 | Milestone 3 |
| Mobile: check `EXPO_PUBLIC_API_BASE_URL` is https at build time (app.config.ts or CI), so a wrong value never crashes a release app on launch | #13 re-review | Before app store builds |
| Mobile: verify keyboard layout on a real Android device (edge-to-edge) | #13 re-review | Before beta |
| Branch protection on `main` requiring the CI checks (needs repository admin settings) | docs review | Before beta |
| Nutrition targets: adaptive maintenance (the engine has it, the targets do not use it yet) | #20 review | With the target engine's next change |
| Workout import: skip invalid workouts and return `rejected` instead of failing the whole batch; store `rpe_source` (athlete or device) | #21 review | With phone sync |
| Workouts: resting HR from the check-in baseline; database checks for HR, distance, kcal | #21 review | Next workouts PR |
| Walking, alpine skiing and yoga are left out of the training-load summary – product owner to confirm | #21 review | Product decision |
| Store review for health data: App Store privacy policy and health-data consent (guidelines 5.1.2(i), 5.1.3); Google Play Health Connect data declaration and rationale screen | ADR-0007 | Before store builds |
| Transactional outbox and a background worker for domain events; events are published after commit and nothing subscribes yet | expert review | With the first event subscriber |
| WHOOP: edits to workouts older than 7 days and deleted workouts are not mirrored (no "changed since" in the API) | #44 | With webhooks |
| Webhooks of Withings and WHOOP instead of asking every few hours: a public endpoint with checked signatures and a subscription per account | #95 (ADR-0029) | When there are many users |
| Phone: read sleep, HRV (SDNN on iPhone, RMSSD on Android) and resting heart rate from Apple Health and Health Connect (new read permissions, asked for as a choice of their own, off by default), send whole nights to `POST /recovery/import`, and offer `GET /checkins/device-values` in the phone's check-in with the source, as on the web | #92 (ADR-0026) | Next phone task |
| Check-in card on the web: a night synced while the form is open shows only after a reload; a tab left visible overnight shows last night's values until the form is touched (they are never saved for the new day) | #92 review | With the automatic sync |
| WHOOP: whether a missing scope answers 401 or 403 is not documented; check with a real account | #92 review | With the first real WHOOP account |
| Sleep and recovery: ask for the permission in the first sign-in when the athlete chooses it before connecting (today: connect, choose, sign in again) | #92 | With the hub's next change |
| Coach: an answer stored before #92 that names a Withings weight is still sent as context for up to 7 days | #92 review | Before the first real Withings account is connected on a server that ran an older version |
| Profile: a weight taken from Withings counts as typed in if Withings was disconnected and its weigh-ins deleted before migration 0017 | #92 review | Same as above |
| Connections hub: the phone opens via `buddycoach://` from the web's QR code only in an installed build (not Expo Go); a universal link / app store link once the app is published | #68 | Before store builds |
| Oura: only through Oura's MCP server for AI use (API terms, 8 Jun 2026), and the API may become paid; revisit if the terms change | ADR-0015 | When Oura's terms change |
| Direct accounts: webhooks, detecting the same weigh-in from Withings and a phone health store, a key rotation path (MultiFernet) | ADR-0008 | With WHOOP / Strava |
| Photos: S3-compatible storage with pre-signed URLs, one avatar per user enforced in the database (the per-user quota is done: #65) | #36 | Before beta |
| Tests: `BUDDY_*` variables set in the shell (or `uv run --env-file .env pytest`) still reach `Settings` in tests; only the `.env` file is shut out | #50 review | When it bites |
| Macedonian: texts that still reach the apps in English: the coach's "I could not finish thinking this through…" (`LIMIT_FALLBACK`) on web and phone, the development coach's notice and data list (development only), and the names a vision model gives to recognised foods. Product names from Open Food Facts stay as the database has them | #55, #87 | Next coach PR |
| Shared web/mobile wording (goal types, coach agents, errors) into @buddy/shared | #56 review | Next i18n change |
| Units (imperial) in Settings | #57 review | With Settings |
| Privacy notice: controller, contact, hosting and a legal + native-MK review before beta | #58 | Before beta |
| Refuse hosted free LLM tiers without a DPA in production or name them in the notice (an open decision before the first deploy, `PROGRESS.md`) | #58 | Before the first deploy |
| A background sync of connected accounts, when added, must skip users without the current health-data consent | #71 (ADR-0016) | With background sync |
| Food recognition: stop a model call already running when the browser cancels (it is finished, so the user's next try gets 429 `recognition_busy` until then; a request still waiting for the model is dropped); limits across several API workers | #64 review | With a second API worker |
| Goals: "Achieved" / "Abandon" act at once on the web (Reactivate undoes them); the phone asks first by design (no Done list there yet) | #60 review | When the phone gets Done goals |
| Hosting: uptime monitoring with an alert (left out of docs/hosting.md) | #61 | Before beta |
| E2E: upload the Playwright traces and report as a CI artifact once `actions/upload-artifact` is pinned by SHA (the failure snapshots go to the log meanwhile) | #62 | Next CI change |
| Sign-up spam: a self-hosted proof-of-work challenge on register (no third-party CAPTCHA), if spam appears | #63 (ADR-0011) | When it bites |
| Photos: remove the read fallback for plain JPEGs (`photo_plaintext_read`, `BUDDY_MEDIA_READ_PLAINTEXT`) once the server runs with it off | #65 | Next media change |
| Photos: the daily limits count the photos kept for that day, so deleting one frees its place, and the avatar limit (10) never binds because a new avatar replaces the old one; count uploads (a small table per user and day) if this is abused | #65 | When it bites |
| Passkeys (WebAuthn) as a second factor on the web; on the phone they need a paid Apple developer account | #72, ADR-0017 | Next 12.9 PR |
| Device list (active sessions with "log out this device") – waits for an owner decision | #72 | Product decision |
| Second factor: pending (unconfirmed) authenticator secrets stay until the next setup or account deletion; purge them nightly after a day | #72 | When it bites |
| Phone app: two-step login screens use the light theme only, like the rest of the app (no dark mode on the phone yet) | #72 | With the phone's dark mode |
| Second factor: a refresh token revoked with reason `mfa_changed` (or `reset`) and used again is logged as `refresh_token_reuse`; log those reasons as a plain "session ended" instead | #72 review | When it bites |
| Node.js 26 (Active LTS since 28 Oct 2026): Node 24 is used because Node 26 could not be run where #75 was tested, and Node 25+ no longer ships Corepack, which `infra/production/web.Dockerfile` uses (`corepack enable`), so the image needs another way to get pnpm; `@types/node` follows the Node version | #75 | Next stack update |
| TypeScript 7 (native compiler): `openapi-typescript` 7.13 needs `typescript` ^5 (it uses the compiler's JavaScript API, which TypeScript 7 does not offer) and Expo SDK 58 expects TypeScript 6.0 in the mobile app; web and packages stay on 5.9 | #75 | When openapi-typescript supports TypeScript 7 |
| Expo SDK 59 (React Native 0.89): only a preview on 14 Dec 2026 (npm tag `next`), so the app stays on SDK 58 with aligned patches; with SDK 59 come React Native 0.89, `@react-native/jest-preset` 0.89, `react-native-health-connect` 6 (needs React Native 0.89), the async-storage and React versions SDK 59 pins, and a check of the config plugins `expo install` adds (`expo-secure-store`, `expo-status-bar`; left out in #75 to keep the native build unchanged). Needs a test on real iOS and Android devices | #75 | When SDK 59 is stable |
| PostgreSQL 17/18: the production database stays on 16; a major version needs a dump and restore of the `pgdata` volume (and the 18 image keeps its data in another folder), tried with `restore.sh` first | #75 | Own task before beta |
| Phone: "Download my data" shares the JSON as text through the share menu, and an export over 400,000 characters points to the web app's Settings; save a real file with `expo-file-system` + `expo-sharing` (new native modules, so with the next native build), then the ZIP with the photos like the web (`GET /privacy/export.zip`, ADR-0019) | #77, #76 | With the next native build |
| Phone: choosing a day of the food diary from a calendar, as on the web; the phone goes back day by day (up to 365), because a date picker is a new native module | #91 | With the next native build |
| Phone: a photo whose upload fails has to be taken again; keep it in memory with "Try again" | #91 | Next phone task |
| Phone: the numbers to call on the coach's screen start a call when tapped (`tel:`) | #91 review | Next phone task |
| Phone: with a workout's edit or feedback form open, Android's back button can close the whole Training screen after another tab was shown in between; it should close the form first | #91 review | Next phone task |
| Phone: "Next day" in the food diary, pressed while the new day is still loading in the morning, goes by the day before's "today" and can skip a day | #91 review | Next phone task |
| Web and phone: whether a screen left open is of another day is told by the device's date; when the profile's time zone differs, targets and readiness can stay a few hours of the old day until the next load, and a check-in begun around the profile's midnight goes to the day it is saved. Compare with `todayIn(profile.timezone)` | #91 review | Next web and phone task |
| Account deletion asks for the password only, also with two-step login on (the API takes no code); asking for a second-factor code too is an owner decision | #77 | Product decision |
| Data export as JSON (`GET /privacy/export`, the phone's "Download my data"): built in the server's memory and without a limit; stream it like `data.json` in the ZIP, or let the phone save the ZIP | #90 (ADR-0025) | With the phone's file download |
| ZIP exports: the places and download tickets are in the memory of the one API process; a second worker needs them in one shared place | #90 (ADR-0025) | With a second API worker |
| Coach: a second tab keeps showing a red flag that was released in another one, until it is used or loaded again | website check for #90 | When it bites |
| Web: a page opened during the seconds of a deploy can name a script that is gone and stays empty until it is loaded again (nothing of the app runs yet) | #90 | When it bites |
| Phone: an error while drawing a screen is written by React to the phone's own log with its text, which can hold what was entered (it is sent nowhere; the web writes only its type in production) | #90 | With the next native build |
| API: the answer to an unexpected error (500) carries no `no-store`, `nosniff`, CORS or request-id header, and a cut-off export logs a whole traceback instead of one line | #90 review | With the next core change |
| Orphan sweep: a connection left without an account (connected in the same second the account was deleted) loses only our tokens; the grant at the provider stays until the athlete removes it there | #78 | When it bites |
| Web: date and time fields (`<input type="date">`) show the browser's own language and order, not the app's (e.g. 12/22/2026 in an English-US browser); an own date field would change that | #84 | When it bites |
| Macedonian: the short month and weekday names (`format.ts`: "сеп", "ное", "вто") are plain three-letter forms; a native speaker confirms them or prefers "септ.", "ноем." | #84 review | With the native review |
| Coach: a native speaker reviews the Macedonian safety patterns and replies and the router keywords; keywords for Macedonian in Latin letters ("kolku proteini") | #54 review, #85 | Before beta |
| Coach: a message sent again from another tab while the first request still runs asks the model twice (one answer is stored); a reload during an answer shows "not answered" until the next load | #85 | When it bites |
| Coach: the message limits use fixed windows, so in a night over midnight up to twice the daily limit fits; with many new red flags on top, more than the 500 exchanges kept could push a flag in force out (it is a user's own flag, and each of those messages raises a new one) | #85 review | When it bites |
| Coach: chest pain and breathlessness in words no pattern knows (the patterns cover the common ones, also "an elephant on my chest", "Ich bekomme keine Luft"); the AI classifier above is the real answer | #85 review | Milestone 3 |
| Coach: "my daughter has chest pain" pauses the coach for the user too until the button is used (only "My mother fainted yesterday." with nothing more, in English, raises no flag) | #85 review | When it bites |
| Coach: the newest 30 messages without an answer are checked again with every message (up to about 0.3 s of CPU for 30 of 2,000 characters); store the guard's verdict with the message | #85 review, #88 | When it bites |
| Food table: replace the 2002 values with FoodData Central (CC0) or the Swiss Food Composition Database once their terms and download are checked; 23 of the 180 rows were not compared with the source by the reviewer; add кашкавал, ham (its row was left out: the values of the lean one were not read) and dishes of the region (ajvar, burek, tavche gravche) from an open source; a native speaker checks the Macedonian names | #86, #86 review (ADR-0022) | With the nutritionist's review |
| Food diary: an entry logged as a tiny portion can hold 0 g of a macro (values are rounded to 0.1 when added), and correcting it to a large portion keeps the 0; keep values per 100 g, or send unrounded ones | #86 review | When it bites |
| Food diary: an id made by the client for each added food, so trying again after a lost answer cannot store it twice (the page loads the diary again after a failure, so the entry is seen) | #86 review | When it bites |
| Food table: names that find nothing although the value would fit ("canned sardines", "tinned tuna", "100 g rice", "frozen peas", "canned corn", "milk 3.5%", "whole apple", "roasted leg of lamb"); "boiled peanuts" gives the dry-roasted value; "milk 1.5" without the % sign gives whole milk; "свеж кромид" may mean spring onion | #86 review | With the new source of the values |
| Food diary: the page is shorter for a moment while another day loads | #86 review | With the accessibility pass |
| Numbers typed with one separator and three digits ("1,250" km) are read as a decimal (1.25), because 42,195 km is a real distance; ask back when such a value is unusual for the field | #89 | When it bites |
| Coach: "I can't catch my breath after sprints" counts as a red flag; whether breathlessness right after hard effort should is the owner's decision | #85 review | Product decision |
| Coach: false alarms of the chest and breathing patterns: "air in my bike tyre", "weight on my chest" in a training question, and the arm and jaw pattern reaching over commas and full stops into another sentence | #85 review | Next coach PR |
| Food diary and progress: earlier days are compared with today's targets (said on the page), which depend on today's training; store each day's targets to compare with its own | #86, #87 | With the target engine's next change |
| Training load: a workout recorded by two sources counts twice, while the targets count it once (`same_workout` in `nutrition/domain.py`); use one rule for both | #87 (ADR-0023) | Next workouts PR |
| Targets: walks, alpine skiing at 3 MET, rest days without training energy and device calories below a quarter of our estimate as unusable – product owner and nutritionist to confirm | #87 (ADR-0023) | Product decision |
| Targets: a recording left running overnight swallows a matching workout typed in today (the card says that nothing is logged and that two entries look the same) | #87 review | When it bites |
| Targets: a session with less energy than the plan counts as the plan (a 5 × 60 min strength week: about 1,110 kcal in the targets, 778 trained) – product owner and nutritionist to confirm | #87 review | Product decision |
| Targets: days without training keep the estimate until the planned training days are done, so a week with 4 of 5 planned runs holds about 2,734 kcal of training where 2,065 were trained – product owner and nutritionist to confirm | #87 review | Product decision |
| Web: the tip on a chart covers much of the chart at 320 px in Macedonian | #84 review | When it bites |
| Coach: a crisis in words no pattern knows (`crisis.py`): hints ("I'm at the end of my rope", "nothing will ever get better", "Ich bin am Ende"), "I cut myself last night" (also an accident), irony, other languages, most Swiss German, words written letter by letter or with look-alike letters of another alphabet; in rounds of new phrasings the patterns had not seen, about half of the indirect ones were missed before they were added. The AI classifier above is the real answer, with a list of phrases from a crisis service | #88 | Before beta |
| Coach: statements that only name a method, or medicines taken in excess, raise no crisis; recognise them in the patterns (never in a reply), reviewed by a professional | #88 | Before beta |
| Coach: a native speaker and a mental-health professional review the crisis and eating-disorder patterns, replies and button texts in English, German, Swiss German and Macedonian (also in Latin letters) | #88 | Before beta |
| Coach: false alarms accepted in the crisis rules: "kill me with this workout", "so full I can't eat any more", "selbst weh getan beim Heben", "Го земам животот полека", "I'd rather die than run", "killing myself in the gym", "I can't do this anymore" about a workout, "Ich kann nicht mehr.", "suicide sprints" and "Не сакам да се повредам" (flagged since #54), "my child throws up after eating", "I hate my life on leg day"; "my friend wants to die" pauses some topics for the user too | #88 | With the AI classifier |
| Coach: signs still not flagged: chewing and spitting, "only an apple in three days", very low calories a day in a question, guilt after eating, a numb arm alone | #88 | Product decision |
| Coach: whether every topic should pause after a crisis (training and food go on, as after #85) | #88 | Product decision |
| Coach: the food filter during an eating-disorder flag knows most words, not every food, and also replaces an answer with barbell weights in kg | #88 review | With the AI classifier |
| Overview and Food page show calorie targets also while an eating-disorder flag counts in the coach | #88 | Product decision |
| Web: the address of the last page (never what was typed) stays in the browser's history after logging out, so Back and a full reload of the login page lead to it after the next login, also of another user | #89 review | When it bites |
| Food search: "water" lists tuna in water and "ham" the hamburger; "tea", "чај" and "риба" find nothing in the built-in table; Macedonian in Latin letters ("jajce") is not matched | #89 review | With the new source of the values |
