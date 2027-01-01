# Testing

| Kind | Where | Needs | What it proves |
| --- | --- | --- | --- |
| Unit | `services/api/tests/unit` | nothing | engines, security, config, error handling, domain rules |
| Architecture | `services/api/tests/architecture` | nothing | module boundaries, pure engines |
| Agents | `services/api/tests/agents` | scripted LLM (some need Postgres) | agent limits, tool permissions, safety, routing, provider mapping |
| Integration | `services/api/tests/integration` | Postgres | endpoints, transactions, concurrency, migrations = models |
| Client | `packages/*/src/**/*.test.ts`, `apps/web/src/**/*.test.ts(x)` (Vitest), `apps/mobile/__tests__` (jest-expo) | nothing | API client auth and refresh, web and mobile screens, secure token storage |
| End-to-end | `apps/web/e2e` (Playwright, Chromium) | Postgres, Python 3.13+ + uv, Node 24 + pnpm | every web feature clicked through in a real browser against the real API |

## Principles

- Every new rule gets a test for the allowed and the refused case.
- Safety rules get tests for false alarms as well as for missed red flags.
- LLM behaviour is tested with a scripted provider: tests check which tools were called with
  which arguments and what the engines returned, never the wording of a real model.
- Concurrency bugs are tested with real parallel requests against Postgres.
- A failing test is never weakened or deleted to make a change pass.

## Commands

See [running.md](running.md#3-run-the-tests).

## End-to-end tests (browser)

`pnpm e2e` at the repo root runs one spec per feature in `apps/web/e2e`: sign-up with the
health-data consent, the e-mailed code (a wrong one refused, a new one asked for, login before
confirming) and onboarding (also in Macedonian, and refused under 18), the guided start (all steps with a connected account up to the check-in, left and continued at the first open step, skipped, an injury in the health check that makes the plan a safe start until a doctor clears it, allergies named on the food page, never shown to athletes from before, at 320, 390 and 1280 px in Macedonian), login, the web session
(a reload keeps you signed in, a loading state while the session is restored, logout and a reload
sign you out, an ended session and a link opened while logged out lead back to the page after the login, the httpOnly cookie and no token
visible to the page's scripts or in web storage), a forgotten
password (reset with the e-mailed code, old password refused, unknown address answered alike, wrong
code refused), two-step login (set up in Settings with the QR code and the key, recovery codes
downloaded, a login that needs the app's code, a recovery code that works once, a reset that still
asks for the app's code once it is 8 days old (`e2e/age_second_factor.py`); `totp()` in
`e2e/support.ts` computes the codes, and a step is never used twice), another e-mail address (confirmed
with the code mailed there, then undone with the long code from the notice to the previous address), daily
check-in, check-in history (a missed day filled in and edited), goals (new, achieved, abandoned,
reactivated, a distance with a decimal comma), typed-in food, a food added on a phone (confirmed in view), food on an earlier day, yesterday's meal logged again (once, also after a lost answer), undone and copied to today, meal photos, food recognition on a meal photo (consent,
the development recogniser's estimates, one item typed in; all added after changing the grams, an
entry corrected, eaten against the target, the totals on a 320 px screen in Macedonian), weight, training (log a workout,
feedback, delete), the day's targets (a logged workout changes the number and its reason on the
overview, the number on the food page and in the coach's answer; deleted, the estimate is back; two workouts typed in one after the
other both count), progress charts and periods, the coach (AI consent, the conversation after a reload, a red flag over two messages, a crisis that gets help instead of coaching (also with a symptom, released step by step, in sight on small phones; every topic pauses until "I am safe now"), signs of an eating disorder (no food number on the overview, the food and the progress page, food logged without them, back after the release), the numbers to call without the server and without the consent, deleting it, the development coach's
answer, consent withdrawn in Settings), connections (fake Withings, WHOOP and Polar: connect,
callback, what to import, sync, sync history, disconnect; Garmin, Strava and Oura listed as not available), sleep and recovery (chosen for the fake WHOOP before connecting, in one sign-in; chosen after it, a second sign-in, the check-in filled in, one value changed, saved, the sources in the history), settings (language, theme, download my data (saved by the browser, its address works once), delete account), the health-data consent (withdrawn
in Settings, the consent screen, given again), a page that cannot be drawn (the menu stays, Reload), an old tab after an update, the menu on a phone (bottom bar, More, a page starts at its top) and the public privacy notice. Food search and barcodes need Open Food Facts on the internet and are left out.

`apps/web/playwright.config.ts` starts everything itself:

- **API** on port 8100: `e2e/reset_db.py` creates the database if needed, drops and recreates its
  `public` schema and migrates it (an empty database every run; only names like `buddy_e2e` or
  `buddy_e2e_2` are accepted), then uvicorn with `BUDDY_ENVIRONMENT=development`, the development
  coach, the development food recogniser, fake providers, a new integrations key, e-mails written
  as JSON files into the work folder's `mail` folder (`BUDDY_MAIL_BACKEND=file`; `mailedCode` in
  `e2e/support.ts` reads the code) and the attempt limits off (`BUDDY_ATTEMPT_LIMITS=false`: every
  test browser comes from one address). The server refuses both settings outside development and
  tests.
- **Isolated settings:** the API and the demo seed run in a temporary work folder (photos in its
  `media` folder and mails in `mail`, removed after the run), so `services/api/.env` is never read, and `BUDDY_*`
  variables of your shell are dropped: real provider keys or another database never reach the
  tests.
- **Demo athlete** `e2e@example.com` (`python -m buddy_coach.demo`), seeded in `e2e/global-setup.ts`
  for login and the progress charts. Every other test signs up its own new account, so tests never
  depend on each other.
- **Web app**: a production build (with its Content Security Policy) served by `vite preview` on
  port 4180, pointed at the API as `http://localhost:8100` (the same site as the web app, so the
  SameSite=Strict session cookie is kept).

One worker, Chromium only, browser time zone Europe/Zurich. A failure prints the error and an
accessibility snapshot of the page; the trace and screenshot stay in `apps/web/test-results/`
(`pnpm --filter @buddy/web exec playwright show-trace <path>/trace.zip`).

**Once:** `pnpm install` at the root, `cd services/api && uv sync`, then the browser:
`pnpm --filter @buddy/web exec playwright install chromium` (on Linux add `--with-deps` for the
system libraries). Start the Docker database: `docker compose -f infra/docker-compose.yml up -d db`.

**Run** (the default database is `buddy_e2e` on the Docker database at `127.0.0.1:5433`; it is
created on the first run). Stop a running API or web dev server only if they use ports 8100 or 4180.

```bash
pnpm e2e                 # Windows, macOS, Linux
pnpm e2e coach.spec.ts   # one spec
pnpm e2e --headed        # watch the browser
```

| Variable | Default | Use |
| --- | --- | --- |
| `E2E_DATABASE_URL` | `postgresql+asyncpg://buddy:buddy@127.0.0.1:5433/buddy_e2e` | another Postgres; the name must end in `_e2e` (or `_e2e_<suffix>`): it is wiped |
| `E2E_CHROMIUM_PATH` | – | a Chrome or Chromium already installed, when Playwright cannot download its own (local runs only) |
| `E2E_API_PORT`, `E2E_WEB_PORT` | 8100, 4180 | when those ports are taken |

PowerShell: `$env:E2E_DATABASE_URL = "..."; pnpm e2e`. bash / zsh: `E2E_DATABASE_URL=... pnpm e2e`.

## Phone app

`apps/mobile/__tests__` renders the whole app with a fake API (`test/fakeApi.ts`). Late answers are
promises the test settles itself, so nothing depends on timing. Rules shared with the web
(`diary.ts`, `conversation.ts`, `workouts.ts` in `@buddy/shared`) are tested there once.

Tests do not draw anything. Check on a real iPhone and Android phone: the keyboard never covers the
field being typed in (Food, Training, Coach), VoiceOver and TalkBack say what was saved and go on from
there, "Load earlier messages" keeps the place, the numbers to call stay in view
with the keyboard open, and the largest text size in Macedonian.

Sleep and recovery need an installed build, a watch and a real night (Today, "Watch and scale"):

- The first connection does not ask for sleep; switching on "Sleep and recovery" asks for sleep, heart
  rate variability and resting heart rate and nothing else. On Android the "privacy policy" link in
  that question opens the app.
- After a night with the watch, opening the app fills in the check-in without another tap. Compare with
  the Health app or the watch's own app: time asleep (not in bed), the day, resting heart rate; the
  heart rate variability is the average of the night's readings, so it can differ from a single one.
- "Sync now" twice: the second says nothing about sleep. A nap in the afternoon changes nothing.
- Everything refused: iPhone, no values and no error; Android, the switch stays off with the reason.
  Only some allowed on Android: those arrive. Access withdrawn later in the phone's settings: workouts
  still sync.
- Switched off: the check-in no longer offers this phone's values, a saved check-in keeps them. In
  flight mode it stays on with an error.
- Left open over midnight, the morning's form shows the new night; a check-in begun before midnight
  keeps its own.
- Log out and in again: the switch is off.
- VoiceOver and TalkBack read the switch with what it does, and each value with its source.

Sync while the app is closed needs an installed build too, and cannot be tried on the iPhone simulator
(ADR-0030). The system decides when, so allow a day for each point:

- Off at first. Switching it on asks nothing on an iPhone; Android asks for reading in the background, and
  when refused the switch stays off with the reason.
- With the app closed (not swiped away) a workout from the watch and a weigh-in reach the website. On
  the iPhone unlock it now and then; on Android also leave it lying overnight.
- After a night with the watch: is it on the website before the phone app is opened? Note how often.
- A locked iPhone: afterwards the app opens logged in, with the health app still connected.
- Leave the app closed for a day with the switch on, then open it: still logged in, nothing twice.
- Consent withdrawn on the website: nothing new arrives; given again, the switch is off.
- Log out, or "Stop syncing": nothing arrives any more, and after logging in again the switch is off.
- Android: take the background permission away in Health Connect; the card says so when the app is opened anew.
- Swiped away: iPhones stop until the app is opened; note what each Android phone does.
- Battery use of the app after some days, in the phone's settings.

Reminders (Settings; ADR-0036) need an installed build for the real icon and texts:

- Off at first, and nothing is asked before one is switched on. Refused: the switch stays off, the button
  opens the phone's settings, and after allowing it there the hint is gone. Android 13 or newer asks too.
- Two minutes before its time, close the app and lock the phone: the reminder comes (on Android maybe some
  minutes late), with a readable icon and a text that gives nothing away. With the app open nothing comes.
- A tap opens Today at the check-in: app closed, in the background on another tab, and logged out (after the
  login). With Settings open, Settings stays.
- Check in before the time: no check-in reminder that day, the next one tomorrow.
- Another language: the next reminder and Android's "Reminders" category are in it.
- Another time zone set by hand with the app closed: note whether the iPhone follows by itself; Android is
  right after opening the app. Restart the phone: the reminders still come.
- Log out, or let the session end: nothing comes any more, and another account finds both switched off.
- 320 pt with the largest text, light and dark, VoiceOver and TalkBack: the switch, "15 minutes later" and the
  new time are read out.
- After each native build, `aapt2 dump permissions app.apk` (Android SDK) lists no `c2dm`, badge or exact-alarm
  permission, and the iPhone app has no `aps-environment` entitlement.

The guided start, with a new account on the phone (and once in Macedonian at 320 pt with large text):

- Each step begins at its top; VoiceOver and TalkBack go to its heading and read it.
- The keyboard never covers the field typed in (weight, target date), and closes with the next step.
- Android's back button goes one step back with everything still filled in; on the first step it leaves
  the app. With another tab open it does not move the start.
- Connect the health app in the last step: "Sleep and recovery" is off, and only switching it on asks
  for it. The app goes on in the same step after the system's question.
- "Go to Today": "First: how are you today?" is at the top, and its button leads to the check-in.
- Close the app in the second step and open the website: it goes on there; the same the other way
  round. An account from before never sees the start.

Light and dark, on an iPhone and an Android phone with an installed build (Settings, "Theme"):

- "System": switching the phone between light and dark changes the open app. "Dark" on a light phone
  and "Light" on a dark one apply at once; what was typed stays.
- Close the app fully and open it with the theme the phone does not have: the start picture
  follows the phone, the first screen of the app is already in the chosen theme, logged in and out.
- With each choice against the phone's: the signs of the status bar and (Android) of the navigation bar
  are readable, and the keyboard, "Delete?" questions and the text cursor follow the app.
- Coach with a red flag showing, on the smallest phone, in Macedonian with the largest text, keyboard open and closed:
  the numbers to call stay visible, the pause scrolls to its release button (and shows that it scrolls), and dragging the
  conversation closes the keyboard.
- After a message with signs of an eating disorder: Today, Food and Progress show no food or weight number, also in
  flight mode right after it, and "Help and contacts" opens the coach. After its release they are back.
- In dark, in sunlight and at the lowest brightness: the numbers to call and an "Important" answer of the coach stand out at
  once; readiness green, amber and red differ; both lines of the fitness chart can be told apart.
- Switches on, off and disabled; the barcode camera and a photo opened large.

## Connected accounts

Tests use made-up answers of the providers. With the first real accounts, check:

- WHOOP: its API reference asks for the scope `read:profile` for the profile call, which the app does not
  make. A real account confirms that workouts, sleep and disconnecting work with the scopes asked for, and
  whether a workout's `user_id` is the one a webhook names.
- Webhooks of Withings and Polar: a new weigh-in or exercise arrives within about 15 minutes.

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request and every push to `main`:

- **Backend:** ruff, ruff format, mypy and the full pytest suite against Postgres 16, in three
  parallel parts; every test file runs in exactly one of them.
- **Frontend:** `pnpm typecheck` and `pnpm test` for every workspace package.
- **Contract drift:** regenerates the API client and fails if it differs from the commit.
- **End-to-end (browser):** Postgres 16 as a service, `uv sync --locked`, `pnpm install`,
  `playwright install --with-deps chromium`, then `pnpm e2e`. On failure the page snapshots of the
  failed tests are printed to the job log (no report artifact yet, see [backlog.md](backlog.md)).
  The browser is downloaded on every run: `actions/cache` is not pinned in this repo yet.

Actions are pinned to commit SHAs and kept current by Dependabot. CI must be green before a
merge (see [development.md](development.md)); enforcing this with branch protection is in
[backlog.md](backlog.md).
