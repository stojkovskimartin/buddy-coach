# Progress

Living status of the project. Updated with every merge to `main`.
Last update: 2026-12-09, 15:30

## How to run it

**Try the API (Windows, macOS, Linux; needs Docker Desktop):**

```bash
git pull
docker compose -f infra/docker-compose.yml up --build
```

Open http://localhost:8000/docs and follow "Try it in 5 minutes" in the README.
Real AI answers, free with a local model or paid: docs/running.md, "Real AI answers".

**Web app (needs Node 22 + pnpm, with the API running):** `pnpm install`, then
`pnpm --filter @buddy/web dev` and open http://localhost:5173.

**Mobile app on your phone (with the API running):** see
[apps/mobile/README.md](../apps/mobile/README.md) (Expo Go, same Wi-Fi as the computer).

Full guide: [running.md](running.md).

**Run the backend tests (developers, needs Python 3.13 + uv and a Postgres):**

```bash
cd services/api
uv sync
uv run pytest                      # unit tests
BUDDY_TEST_DATABASE_URL=postgresql+asyncpg://buddy:buddy@127.0.0.1:5433/buddy_test uv run pytest
```

(The Docker stack exposes Postgres on 127.0.0.1:5433, user/password `buddy`.)

## Done

The numbers in this table are project labels used in the merge commits. They are not GitHub
pull request numbers.

| PR | What | Tests |
| --- | --- | --- |
| #1 | Monorepo, team rules (AGENTS.md), ADRs 0001–0003, security policy | – |
| #2 | Auth (register, login, refresh rotation, logout), profile, goals | 81 |
| #3 | Nutrition engine (BMR, targets, macros, adaptive TDEE), training engine (load, fitness, ramp, readiness) | +78 |
| #4 | Coach agent network: Head Coach + 5 specialists, tool limits, Safety Guard, Anthropic provider | +99 |
| #5 | One-command local run (Docker Compose), "Try it" guide | smoke-tested |
| #6 | Living progress file (this document) | – |
| #7 | Recovery nutrition: vitamins and minerals (D-A-CH references), recovery meals, protein per meal, evidence-graded supplement catalogue (creatine, caffeine, vitamin D, iron, …), 3 coach tools, dose limits in the Safety Guard (ADR-0005) | +46 |
| #8 | Shared typed API client (generated from OpenAPI) and web app: login, onboarding, goals, coach chat | 30 frontend |
| #9 | Full documentation in `docs/` (running, API, agents, science, development, testing) | – |
| #10 | Post-merge review of #7: magnesium limit for supplements only, recovery meal per hour, vitamin D and iron only via a doctor, Safety Guard catches dose phrasings (vitamin D, iron, caffeine pill counts, decimals, Swiss numbers) without blocking food-first answers or warnings | +78 |
| #11 | CI on GitHub: lint, types, all tests on Postgres, frontend tests, API contract drift on every PR and push to main | runs everything |
| #12 | One React version (19.3.0) for web and mobile | – |
| #13 | Mobile app (iOS + Android, Expo): login, Today with goal countdown, coach chat, secure token storage | 36 mobile |
| #14 | Docs: running the mobile app, CI, API client workflow | – |
| #15 | Daily check-in API: sleep, soreness, mood, optional sleep hours, HRV, resting HR, pain; readiness 0-100 with personal baselines, in the athlete's time zone | +42 |
| #16 | Morning check-in on web and mobile (three taps, readiness traffic light), shared wording package `@buddy/shared` | +32 frontend |
| #17 | Progress and API docs after the check-in | – |
| #18 | Test for invalid check-ins; a midnight-flaky coach test fixed | +1 |
| #19 | Web and mobile only: desktop app removed everywhere (ADR-0006) | – |
| #20 | Today's calorie and macro targets API, training energy estimated from available time | +21, +1 frontend |
| #21 | Workouts from every source (import, manual, feedback) and training load: fitness, fatigue, form, weekly ramp | +40 |
| #22 | Docs in sync after #18-#21 (architecture, API, progress) | – |
| #23 | Workouts from Apple Health and Health Connect on the phone (read only, foreground sync, incremental) – ADR-0007 | +47 frontend (mobile 46, client 1) |
| #25 | Readable offline coach answers that say how to switch on the real AI; web favicon | +2 |
| #26 | The coach reads stored data on the athlete's day: today's targets, check-in readiness and training load (same numbers as the app) | +2 |
| #27 | Free AI for the coach: any OpenAI-compatible model (Ollama or LM Studio on your computer, Groq, Gemini, OpenRouter) | +9 |
| #28 | Today's food targets card on web and mobile: calories, protein, carbs, fat and why | +6 frontend (web 3, mobile 3) |
| #29 | Body weight: manual entries, smart-scale sync API, 7-day trend; the newest weight updates the profile and the targets | +13 |
| #30 | Weight on web and mobile: latest weight, 90-day trend chart, quick entry, delete a wrong reading | +15 frontend (shared 6, client 2, web 4, mobile 3) |
| #31 | Smart scales: the phone reads body weight from Apple Health / Health Connect and keeps it up to date; phones connected earlier get an "Allow weight" step | +10 frontend (client 1, mobile 9) |
| #32 | Food diary API: entries per meal with the portion's nutrients, day totals, daily totals for charts, plausibility checks | +12 |
| #33 | Food page on web: day totals against today's targets, entries per meal, Open Food Facts search and barcode, typed-in food, earlier days | +14 frontend (shared 8, client 1, web 5) |
| #34 | Progress page on web: weight, food against today's target, fitness and fatigue, readiness over 4 weeks, 3 months or a year | +7 frontend (shared 4, client 1, web 2) |
| #35 | The coach knows what you ate and how your weight moves: food today, food over 7 days, weight trend (totals only, no food names) | +2 |
| #36 | Photos API: meal, progress and profile photos, shrunk to 1280 px without EXIF/GPS, private, meal photos expire after 90 days | +13 |
| #37 | Photos on web: meal photos on the food page, progress photos on the progress page, profile picture on the profile page; the current avatar is returned however old | +4 frontend (client 1, web 3) |
| #38 | Watch files and connections API: FIT activity upload (Garmin, Coros, Polar, Suunto, Wahoo), sources of workouts and weights | +8 |
| #39 | Connections page on web: phone health app, watch-file upload, typed-in data, planned direct accounts | +4 frontend (shared 1, client 1, web 2) |
| #40 | Feedback fixes: the app says when the server is older than the app (instead of "Not Found"), profile picture inside the page, long coach answers wrap, the offline coach shows all of its data; update steps in the docs | +1 frontend (client 1) |
| #41 | The API starts with `uv run --env-file .env` on Windows: allowed web origins accept a comma-separated list (the JSON form lost its quotes) | +3 |
| #42 | `CLAUDE.md`: Claude Code in the IDE runs the same cycle (challenger, checks, reviewer, docs, PR, CI, merge) | – |
| #43 | Direct accounts: connect a Withings account on the Connections page (OAuth, tokens encrypted, sign-in bound to the user), the last year of weigh-ins on connect, "Sync now" every 10 minutes, disconnect – ADR-0008 | +20, +7 frontend (shared 1, web 6) |
| #44 | WHOOP account: workouts of the last year on connect, then from a week before the last sync (WHOOP rescores late); unusable records skipped; providers share one client interface | +8, +1 frontend (web 1) |
| #46 | Mobile Food tab: the day's diary against today's targets, earlier days, Open Food Facts search, barcode scan with the camera, typed-in food | +7 frontend (mobile 7) |
| #47 | Mobile Progress tab: weight, food against the target, fitness and fatigue, readiness over 4 weeks, 3 months or a year; summaries shared with the web | +5 frontend (shared 1, mobile 4) |
| #48 | Mobile photos and Connect tab: meal, progress and profile photos taken with the camera or picked (shrunk on the phone, no metadata); data sources and Withings/WHOOP sync and disconnect | +7 frontend (mobile 7) |
| #49 | Demo data: `python -m buddy_coach.demo` creates a demo athlete with 120 days of check-ins, workouts, weigh-ins and meals through the API (development only); the owner's new task list in Next | +2 |
| #50 | Time zones work on Windows: the API ships the `tzdata` package, so `Europe/Zurich` and every other zone load without a system time zone database (the demo data script failed on Windows); tests no longer read a developer's own `.env`; the database is reached at `127.0.0.1` (on Windows `localhost` costs 2 s per connection); running.md explains an old API container that shadows port 8000 | +3 |
| #51 | Fake providers: `BUDDY_FAKE_PROVIDERS` lets Withings and WHOOP be connected and synced without keys or internet (deterministic data, development and tests only); Mailpit in Docker catches e-mails at http://localhost:8025; the sign-in `state` is checked against the app's clock only | +14 |
| #52 | Web design system: colour tokens as light/dark pairs with WCAG AA contrast checked in both themes by a test; light / dark / system theme remembered per device and applied before the first paint; sidebar navigation (top bar on phones) with icons, current page marked, skip link; restyled forms, buttons, cards, charts, chat; loading placeholders | +47 frontend (web 47) |
| #53 | Web dashboard and sign-in: "Dashboard" greets by the time of day; the check-in asks about the day so far after the morning, is optional ("Not now" for the day); goals with a "New goal" panel; the last 7 days' readiness; login and sign-up with a brand panel, account switch and show-password; profile in two groups | +19 frontend (web 19) |
| #54 | Coach safety in Macedonian: the Safety Guard catches red flags in Macedonian (Cyrillic and Latin letters) and blocks unsafe Macedonian answers (diagnoses, very low calories, harmful advice, supplement overdoses); reviewed Macedonian replies with 112 / 194; the reply language follows what the athlete wrote | +107 |
| #55 | Web in English and Macedonian: every screen translated; EN / МК switch in the menu and on the login page, remembered per device, else the browser's language; dates, numbers (decimal comma) and units per language; Macedonian plurals; server errors in Macedonian by their code; shared wording (check-in, readiness, meals, summaries) in both languages for the phone app too | +25 frontend (shared 15, web 10) |
| #56 | Phone app in English and Macedonian: every screen, alert and screen-reader label translated; EN / МК switch on Today and on the login screen, remembered on the phone (nothing shown until the saved choice is read), else the phone's language; dates, numbers (decimal comma) and units per language; Macedonian plurals; server errors in Macedonian by their code; shared wording from #55 reused | +9 frontend (mobile 9) |
| #57 | Settings: language (saved in the profile from every switcher when logged in, so the coach follows), theme, "Download my data" (one JSON file: account, profile, goals, check-ins, workouts, weights, meals, photo details, connections; no secrets) and "Delete account" (password and confirmation; every module erases its rows in one transaction after the account is blocked, unblocked again if that fails; photo files removed; session data cleared from the device, language and theme kept); `privacy` module that nothing imports | +11, +13 frontend (web 10, client 3) |
| #58 | Consent and privacy notice: consent per purpose (health data, AI coach) in an append-only record with versions; sign-up needs the health-data consent (stored with the account), withdrawn only by deleting the account, older accounts see a blocking screen on the web; the coach calls no model without the health-data and AI consents (checked after the Safety Guard, so crisis messages are still answered) and the apps ask for it naming who receives the data; AI switch in Settings; a public privacy notice in English and Macedonian; consents in the data export – ADR-0009 | +47, +17 frontend (client 2, web 11, mobile 4) |
| #59 | Phone: set up and edit the profile and manage goals without the web: profile form on Today with the web's fields, limits and adults-only check (time zone from the phone, language from the app, both kept when editing); EN / МК switch saves the language in the profile when logged in, like the web; "New goal" form whose fields follow the goal type and checks a weight target against the current weight; "Achieved" / "Abandon" per goal after a confirmation; English and Macedonian with the web's words; profile and goal limits shared with the web in `@buddy/shared` | +15 frontend (mobile 14, client 1; 3 web rule tests moved to shared) |
| #60 | Web training page, goals and check-in history: "Training" in the menu logs a workout in a few taps (activity, minutes, effort 1-10, optional distance and average heart rate, date and time up to now; feeling and pain folded away) and lists workouts by calendar month with source, duration, distance and load, feedback and delete after a confirmation; this week's ramp check with a link to the chart on Progress; deleted workouts are kept with `deleted_at`, so a sync never brings them back (counted as skipped, also shown on the web and the phone) while uploading the FIT file again restores one, left out of lists and the load, exported until the account is erased; goals on the Dashboard in "Active" / "Done" with Achieved, Abandon and Reactivate (asks first when a reactivated main goal replaces the current one); check-in history on Progress 92 days at a time, the last 8 days (in the profile's time zone) editable or, when missed, filled in with the dashboard's form (`MAX_LATE_DAYS` shared); English and Macedonian | +4, +35 frontend (shared 3, client 3, web 27, mobile 2) |
| #61 | Free hosting prepared: `infra/production` runs Caddy (automatic HTTPS, the web app, `/api/*` to the API, HSTS and the app's CSP plus `frame-ancestors` as headers, no access logs), the API (one worker, forwarded headers from Caddy only) and PostgreSQL on an internal network, with memory limits and logs in the journal for 14 days; `deploy.sh` (dump before migrations, build, health check), nightly `backup.sh` (database and photos encrypted with age, to Backblaze B2 with a key that cannot delete and Object Lock for 15 days; 14 daily and 8 weekly by lifecycle rules), `restore.sh` drill on the laptop, nightly photo clean-up (`python -m buddy_coach.maintenance`: expired meal photos of every user, folders of deleted accounts); production refuses the development database password and non-https CORS origins; `BUDDY_REGISTRATION_OPEN=false` refuses sign-ups (403 `registration_closed`); privacy notice: logs kept 14 days, the app and web server keep no access logs with IP addresses; beginner guide docs/hosting.md (Oracle Cloud Always Free in Zurich, DuckDNS) – ADR-0010 | +12, +1 frontend (web 1) |
| #62 | Browser end-to-end tests: Playwright clicks through every web feature in Chromium against the real API (development coach, fake Withings and WHOOP, its own database emptied each run, demo athlete seeded, no developer `.env` read): sign-up with consent and onboarding (also in Macedonian, refused under 18), login, check-in and check-in history, goals (achieved, abandoned, reactivated), typed-in food and day switching, meal photo, weight, training (log, feedback, delete), progress charts and periods, coach consent, answer and withdrawal, Withings and WHOOP connect/sync, language, theme, data download, account deletion, privacy notice; `pnpm e2e` and a CI job "End-to-end (browser)"; fix: a new profile takes the app's language (was the browser's, so Macedonian sign-ups got an English coach) | +27 e2e, +1 frontend (web 1) |
| #63 | Food photo recognition: "Recognise" on each of today's meal photos (web) where the server has it on; a module `recognition` sends the photo, shrunk to 768 px and re-encoded without metadata, with a fixed prompt and nothing else to the configured vision model (`BUDDY_VISION_PROVIDER`: off by default, `dev` fixed pasta dish for development and tests, `openai_compatible` e.g. Ollama `qwen2.5vl:7b`; 90 s, no retries); a consent of its own (`food_photos_ai`, asked with the coach's card naming the recipient, a switch in Settings, in the privacy notice); the answer is parsed strictly (1-8 items, plain names, grams 1-2000 rounded to 5) or refused (502), never logged; the dish and editable rows (name, grams "estimate — check it") lead to the Open Food Facts search or the typed-in form, nothing is logged until the user adds an item; a spinner with Cancel; one model call at a time and one request per user (429 `recognition_busy`), no database connection held while waiting, the answer capped at 64 KiB and 90 s in all, at most 90 s in the queue (503 `recognition_unavailable`), a cancelled request does not call the model; in production a model's URL (vision and coach) must be https unless it is local; the coach imports neither `media` nor `recognition` (test); English and Macedonian – ADR-0012 | +116, +16 frontend (client 2, web 14), +1 e2e |
| #64 | Accounts v2 (server): sign-up answers 202 "check your inbox" for new and taken addresses alike (a verified one gets an "account exists" mail and stays untouched; an unverified one takes the newest sign-up's password, so an address registered first by a stranger cannot be taken over); a 6-digit code by e-mail plus the sign-up password confirms the address and logs in (`POST /auth/verify`, valid 15 minutes, burned after 5 wrong tries, a new one at most once a minute, stored as an HMAC, only in the mail's body); login refuses an unconfirmed address with 403 `email_not_verified` only after a correct password; password reset by code (`/auth/password/forgot`, `/reset`: marks the address confirmed, logs out every device); attempt limits per IP address and per account on login, sign-up, codes, reset (also 20 a day) and account deletion in PostgreSQL (HMAC'd keys, 429 `too_many_attempts` with `Retry-After`, no lockout); mail port with SMTP (STARTTLS/SSL), Mailpit in development, plain-text mails in English and Macedonian sent after the commit, nothing logged but the error type; staging and production refuse open registration without a real mail provider; nightly `purge-unverified` (7 days) and `purge-attempts`; web and phone sign-up with the code step (new code, wrong code, login before confirming); end-to-end tests read the code from mail files – ADR-0011 (supersedes ADR-0004) | +53, +8 frontend (client 4, web 2, mobile 2), +1 e2e |
| #65 | Photos hardened: every photo file encrypted at rest with AES-256-GCM (`BUDDY_MEDIA_KEY`, 32 bytes base64url; the owner, photo and size as associated data, so a moved or changed file does not decrypt; production and staging refuse a missing key or the development one) by a storage wrapper, the services unchanged; plain JPEGs from before are still read (logged with the user id) while `BUDDY_MEDIA_READ_PLAINTEXT` is on (off once `encrypt-photos` reports 0: a plain file is then a 500 `photo_unreadable`, logged with ids only) and `python -m buddy_coach.maintenance encrypt-photos`, run by `deploy.sh`, encrypts those with a record (unique temporary file, fsync, atomic swap, record checked again, safe to repeat); `deploy.sh` refuses to deploy without `BUDDY_MEDIA_KEY` in `.env`; the restore drill asks for the media key (never exported) and decrypts up to five random photos, at least one encrypted, else "NOT verified" and a failure; the media key is kept with the age key (password manager and paper, docs/hosting.md) and SECURITY.md says what it protects; upload limits checked before the file is read: per day 20 meal, 5 progress and 10 profile photos (the user's day) and 2000 per account, meal photos past retention not counted (429 `photo_quota_exceeded` with the limit; English and Macedonian), counted again under a per-user advisory lock in the transaction that adds the photo, so uploads at the same moment cannot pass together; the privacy notice and photo screens say photos are stored encrypted and without location data; the photo ZIP export moved to the backlog; fix: production and staging refuse the development media key again (the check had lost its validator) – ADR-0013 | +41, +2 frontend (web 1, mobile 1) |
| #66 | "Forgot password" on web and phone: a link under the login form leads to the e-mail step, which answers alike for every address (never tells whether an account exists), then to the code and a new password under the sign-up rules (10 to 128 characters); a wrong or expired code shows the 400 message and stays on the step; after the reset (the API logs out every device and returns no tokens) the login form comes back with the address filled in and a success message. 429 `too_many_attempts` shows "Try again in …" from the problem's `retry_after` (seconds, minutes or hours) and disables the button until then; "Send a new code" waits a minute after each code, on the reset step and the sign-up code step alike. Code field, resend button, countdown and password field shared by sign-up and reset (web `AuthParts`, phone `codeStep`); the client reads `retry_after`; address, code and password stay in memory, never in a URL or a log; English and Macedonian texts with Macedonian plurals for the wait | +15 frontend (web 7, mobile 8), +3 e2e |
| #67 | Web sessions in httpOnly cookies: the web app logs in at `/auth/web/login` and `/auth/web/verify` and gets only the access token, kept in memory; the refresh token is the cookie `buddy_refresh` (HttpOnly, SameSite=Strict, Secure outside development, path `/api/v1/auth/web`, 30 days), sent only to `/auth/web/*`: `/auth/web/session/refresh` (rotation, 10-second grace and theft detection as before; a 401 also clears the cookie), `/logout`, and login and verify, which revoke the browser's previous session; every `/auth/web/*` request needs an `Origin` from `BUDDY_CORS_ORIGINS` (403 `origin_not_allowed`), CORS allows credentials for those origins only and refuses `*`; logout, password reset and account deletion clear the cookie; the web restores the session on load with a silent refresh (nothing shown until it answers), refreshes once on a 401 (only a 401 from the refresh ends the session, a 403 does not), one tab at a time (Web Locks; the limitation without them is in the ADR), tells other tabs about a logout (BroadcastChannel; they drop their access token), keeps nothing in `localStorage` or `sessionStorage` and removes tokens an older version left there; the phone app's bearer endpoints and secure storage unchanged; end-to-end tests run the API and the web app on `localhost` (same site) – ADR-0014 | +28, +17 frontend (client 12, web 5), +2 e2e |
| #70 | Phone: food photo recognition like the web: take a meal photo with the camera or pick one (shrunk to 1600 px as before), then "Recognise" under each of today's meal photos where the server has it on; the `food_photos_ai` consent asked with the web's wording and recipient before any photo is sent (Allow / Not now), and a switch in the profile (Today → Edit profile) where the server recognises food or while the consent is given; a spinner with Cancel (the request is aborted, the panel closes); the dish and editable rows (name, grams "estimate — check it") lead to the Open Food Facts search or the typed-in form, prefilled, and nothing is logged until the user adds an item; 403 `consent_required` brings the consent card, 429 `recognition_busy`, 503 `recognition_unavailable`, 502 (bad answer) and no connection each get their own text with "Try again"; switching the day closes the panel and drops a handed-over food, so coming back never sends the photo again nor repeats the hand-over; closing the panel (or switching the day) while the consent is being saved sends no photo, on the phone and on the web; a 403 for another consent (e.g. health data) shows the general error, and consents that cannot be loaded leave the decision to the server; handed-over grams that are no amount leave the grams empty; the consent card and the consent loading are shared by the recognition, the profile switch and the coach; iOS announces the consent, the wait and the result; photo content and food names are never logged; English and Macedonian | +25 frontend (mobile 24, web 1) |
| #69 | Today: quick actions and today's training. Web dashboard: "Log a meal", "Log a workout" and "Ask your coach" open Food, Training and Coach; "Daily check-in" opens the form (also after "Not now") with the first answer focused and "Log weight" focuses the weight field. The phone's Today: "Meal photo", "Search food" and "Scan barcode" open the Food tab on today with the camera, the search field (keyboard open) or the barcode scanner, "Ask your coach" opens the Coach tab, "Check in" and "Log weight" scroll to their card and move the screen reader to its heading. Check-in and weight come after the fixed actions and show only once known to be not done on the server's today (from the training load; unknown while loading or after an error, never the device's day; `weighedToday` in `@buddy/shared`). "Today's training" on both lists the workouts logged or synced today (activity, minutes, distance on the web, load) and this week's ramp check; there is no training plan yet, so nothing planned is shown; a failed refresh clears the card rather than showing an old day; the web card reloads when the tab is shown again, the phone's also after a health sync that brought workouts or weights. No new endpoint: the training load (7 days) and the default workout list (28 days, filtered to today) in parallel; check-in and weight state come from the cards' own requests. Activity names and the ramp text moved to `@buddy/shared` for both apps; English and Macedonian | +31 frontend (shared 3, web 13, mobile 15), +1 e2e |
| #68 | Connections hub [12.12]: per account a status (connected, last sync failed, sign in again, not connected), the last sync, what to import (switches per data kind the provider offers; none = paused and the provider is not asked; a kind switched on again is read from the start), "Sync now" (10-minute rule kept), disconnect and the sync history (`integrations_sync_runs`: time, trigger, outcome, counts and an error code only, newest 50 per account and none older than 90 days, deleted with the account or connection, in the data export); a refused connection is kept with blanked tokens until the athlete signs in again (409 `reconnect_required` without calling the provider); connect, callback and sync need the `health_data` consent; Polar AccessLink (free, OAuth 2, workouts uploaded after connecting, only exercises uploaded since the last sync passed on, the user deregistered at Polar on disconnect, before an account is deleted and when another Polar account signs in, as its terms ask, the Polar user id stored for that and in the data export; fake provider for development); a sync changes the connection after fetching only while it holds the tokens it claimed, a failed token refresh is a failed run; provider answers capped at 5 MB; Garmin, Strava and Oura shown as not available with the reason (Oura's API terms allow AI use only through its MCP server); the web shows a QR code and link that open the phone app for Apple Health and Health Connect; phone Connect tab with the same status, switches and history; English and Macedonian; privacy notice updated; migration 0011 – ADR-0015 | +50, +12 frontend (shared 2, client 1, web 6, mobile 3), +1 e2e |

Totals: backend 1067 tests, frontend 542 tests (shared 60, client 56, web 220, mobile 206), e2e 36; CI green (lint, strict types, tests, no API contract drift, browser end-to-end).

## In progress

- Task tracker with every feature and its status: https://claude.ai/artifact/2uRQPCZYqwALLndwByTcHX

## Next

The owner's priorities of 20 Nov 2026, challenged by an agent; one at a time, each challenged
before coding and reviewed after (tracker 12.x):

1. Second factor: authenticator app (TOTP) and passkeys with recovery codes, verified backup
   e-mail, device list; a reset still asks for the second factor. SMS codes left out: they cost
   money [12.9]. Accounts v2 [12.8] is done: the code step (#64), "Forgot password" (#66) and
   web sessions in httpOnly cookies (#67).
2. Connections hub [12.12]: done (#68); sleep and HRV from devices in the backlog.

Quick actions and today's training card done (#69). After that: latest stack versions [4.2.4, 1.2.4].

## Open decisions for the product owner

- Food recognition in production: off until a vision model is chosen: Ollama on the server (free,
  about 6 GB for `qwen2.5vl:7b`, slow on a small server) or a hosted vision model with a data
  processing agreement, which then receives meal photos (ADR-0012).

- AI provider in production: production refuses the dev provider; choose Ollama on the server
  (free, slow) or a paid provider with a data processing agreement before the first deploy
  (docs/hosting.md, "AI coach").
- Strava: its API agreement forbids using Strava data in AI models or similar applications, which
  includes an AI coach. Build it only with Strava's written permission; until then Strava workouts
  arrive through the phone health app or watch files.
- E-mail provider for sign-up and password-reset codes: an EU provider with a data processing
  agreement, e.g. Infomaniak (Swiss) or Brevo (free tier); not Gmail (no DPA, spam). Reliable
  delivery needs a domain of your own, about CHF 10 a year, the only cost in the plan. Until it is
  set up (docs/hosting.md, step 9, "E-mail"), the server keeps registration closed.
- Food recognition: free by default with a model on your computer (Ollama); a hosted model
  (OpenAI, paid; Gemini free tier, which may use the photos for training) only by your choice.
- A Macedonian crisis line for the mental-health reply: published numbers contradict each other, so
  the reply names 112 / 194 and the Swiss 143 / 144 only. Confirm a number to add it.
- App name (shortlist: BuddyCoach, Coachli, FuelStride).
- Repository visibility: currently public.
