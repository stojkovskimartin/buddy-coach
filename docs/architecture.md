# Architecture overview

The full product and architecture spec lives in the shared doc "Personal Buddy Coach – Product Idea & Architecture"
(https://claude.ai/artifact/SqPXjz5TMEAgVJLkAr3qhj). This file holds the requirements agents need, so the repo is self-contained.

## Product requirements (summary)

- Users: beginners to professionals; goals: lose/gain/maintain weight, endurance events (run, bike, swim, triathlon, Ironman), mountain sports (hiking, ski touring, skiing), strength, general fitness.
- Onboarding: body data, sport history, injuries and health screening, availability, food habits, device connection, coach style.
- Daily loop: morning check-in → readiness and today's plan → meal logging (photo, text, barcode, grams) → workout import + feedback (RPE, feeling, pain) → evening summary.
- Weekly and monthly reviews; adaptive calorie/macro targets; adaptive training plans; motivation (streaks, milestones, nudges).
- Devices: Apple HealthKit and Android Health Connect first, file upload; direct accounts where they are free ([providers.md](providers.md)).
- Clients: iOS, Android and web (no desktop app, ADR-0006).
- Safety: hard limits on deficits, weight-change rate and training ramp; red flags escalate to professionals; adults only at launch.
- Non-functional: secure (health data), reliable, observable, horizontally scalable API, every feature tested.

## Layers

1. **Clients** – web (React) and mobile (Expo). Both use the generated `@buddy/api-client` and `@buddy/shared`.
   The web app's look comes from plain CSS in `apps/web/src/styles/` (tokens, base, layout, components,
   pages): every colour is a `light-dark()` token pair, so one value serves both themes, and a test
   checks their contrast. No `style` attributes in the HTML, so the strict Content Security Policy holds.
   The phone app has the same colours in `apps/mobile/src/theme.ts`: components take their styles from a
   hook made with `themed` (single colours from `useColors`), so all follow the theme; its tests compare
   the values with the web's and refuse a fixed colour elsewhere.
   Navigation (`lib/Navigation.tsx`): a sidebar on wide screens; up to 860 px a small header and a bar
   at the bottom with Overview, Food, Progress, Coach (the phone app's tabs) and More, which opens the
   other sections. A route change sets the title, scrolls to the top and focuses the content.
   New athletes start in six steps on `/onboarding` (`pages/GuidedStart.tsx`, ADR-0027, ADR-0035): the step is
   derived from what is stored, `setup_open` in the profile says whether the start is finished, and the
   browser stores nothing about it. Everyone else gets the profile form there. The phone shows the same steps in
   place of Today (`screens/StartScreen.tsx`); their order and words are in `@buddy/shared` (`start.ts`; health check and food habits with the rules of their forms: `health.ts`).
   Languages: English and Macedonian. Shared wording lives in `@buddy/shared` (`SHARED_TEXT`), each app's
   own texts in its catalog (`apps/web/src/i18n/messages.ts`); the Macedonian catalog must have every
   English key (typecheck). Server errors are translated by their `code`; English shows the server's text.
   Dates, times and numbers on both clients come from `packages/shared/src/format.ts`, written by hand:
   Chrome has no Macedonian locale data and Hermes may lack it, so no display text uses `Intl`.
   English uses the British order (22 Dec 2026) and a 24-hour clock.
   The web app keeps an error or status message on screen as what picks its text (`useMessage`,
   `failure(e)`), not as the text, so it follows a language switch.
2. **API** – FastAPI app in `services/api`, versioned under `/api/v1`, JWT auth, RFC 9457 errors.
3. **Domain modules** – `identity`, `profile`, `checkin`, `nutrition`, `planning` (read-only weekly plan, no tables), `workouts`, `body` (weight, smart scales), `recovery` (sleep, HRV and resting heart rate from devices), `meals` (food diary), `media` (photos), `recognition` (food on meal photos, no tables), `integrations` (directly connected accounts), `coach`, `consent` (consent per purpose), `privacy` (data export, account deletion; no tables), `health` (probes). Planned: `progress`.
4. **Engines** – pure, deterministic science code in `science/`: nutrition targets, micronutrients, recovery nutrition, supplements, training load, readiness.
5. **Coach agent network** – Head Coach + specialists + Safety Guard, acting only through tools (ADR-0003).
6. **Infrastructure** – PostgreSQL (TimescaleDB and pgvector later), Redis, an event bus (in-process now, broker later).

## Module layout

Only the files a module needs:

```
buddy_coach/<module>/
  domain.py      pure logic and value objects, no I/O
  models.py      SQLAlchemy tables owned by this module
  schemas.py     Pydantic request/response models
  repository.py  persistence
  service.py     use cases; the only entry point other modules may call
  events.py      domain events it publishes
  deps.py        FastAPI dependency wiring
  router.py      HTTP endpoints
```

Modules never read each other's tables. A module that needs another one's data depends on a
small `Protocol` and gets a plain value back (e.g. `ProfileService.athlete_snapshot` returns an
`AthleteSnapshot`, and `WorkoutService.sessions` returns `TrainingSession` values to `nutrition`
for the day's targets, ADR-0023). "Today" always comes from the injected clock (`core.deps.get_clock`) and the
athlete's time zone (`core.clock.local_date`).

## Device data flow

```
Watch / app ──► Apple Health (iPhone) or Health Connect (Android) ──► mobile app ──┐  (ADR-0007)
Watch / app ──► vendor cloud API (WHOOP, Garmin, Fitbit, ...) ──► integrations ────┤  (planned)
FIT, GPX, TCX upload ──► POST /workouts/fit (Garmin FIT SDK, streamed XML) ────────┤
                                                                                    ▼
                                                                        POST /workouts/import
Athlete ──► manual log ──► POST /workouts                                           │
                 │                                                                  │
                 └──────────────► one load per workout (session RPE) ◄──────────────┘
                                                │
              GET /training/load: fitness, fatigue, form, ramp (computed when read)
              GET /nutrition/targets/today: the day's training energy (computed when read)
```

A workout logged by hand can be corrected (`PATCH /workouts/{id}`); a synced one keeps its
source's values, because the next sync would overwrite a correction (feedback and delete work for
both).

Photos are files (local disk now, an S3-compatible store later), shrunk and stripped of EXIF/GPS
on upload; the database holds only their records. Every file is encrypted at rest
(`EncryptedPhotoStorage` around `LocalPhotoStorage`, ADR-0013): AES-256-GCM with
`BUDDY_MEDIA_KEY`, a random nonce per file, and the owner, photo and size as associated data, so
a file does not decrypt under another name; the layout is `BCE1`, the media key's id (one byte), the 12-byte
nonce, then ciphertext and tag. Plain JPEGs from before encryption are still read (logged as
`photo_plaintext_read` with the user id) until `BUDDY_MEDIA_READ_PLAINTEXT=false`; a file that
does not decrypt is a 500 `photo_unreadable`, logged with the user and photo ids. Uploads are
limited per user before the file is read: per day (the user's local day) 20 meal, 5 progress and
10 profile photos, and 2000 photos in all (meal photos past retention not counted), counted from
the photo records (429 `photo_quota_exceeded`), and counted again under a per-user advisory lock
in the transaction that adds the photo, so uploads at the same moment cannot pass together. Meal photos expire
after `BUDDY_MEAL_PHOTO_RETENTION_DAYS` (a nightly job, and on the user's next upload); food
entries stay. The coach imports neither `media` nor `recognition`: photos never reach the
coach's model. Only `recognition` sends a meal photo, re-encoded at 768 px without metadata, to
the configured vision model, when the user asks for it and has given the `food_photos_ai` consent
(ADR-0012); the user checks each suggested item and adds it with the average values of the
built-in food table (`foodTable.ts` in `@buddy/shared`, ADR-0022, never the model's numbers),
through the food search or by typing.

Food search and barcodes go from the apps straight to Open Food Facts, so its rate limits apply
per user; the server only stores the diary entries (`meals`), never the food database.

Sleep, HRV and resting heart rate (ADR-0026) go to `recovery`, from connected accounts through
`integrations` or from the phone through `POST /recovery/import` (`apps/mobile/src/health/recovery.ts`
puts the readings together into nights; the server decides the day). `recovery_days` holds one row per
user, day of waking and source (minutes asleep, HRV with its method, resting heart rate) for 30 days.
`checkin` reads a day through its `DeviceValues` protocol to offer values and to note where a saved
value comes from; readiness is computed from saved check-ins only and compares a value only with the
same source and HRV method. The client
sends the source it showed with each value; in doubt a value counts as a device's. Raw device values
never reach the coach, nor do weights from a connected Withings account (`Profile.weight_source`).

The phone syncs when the app opens or comes back and, once switched on, while it is closed (ADR-0030):
`health/waking.ts` lets the system wake the app, `health/background.ts` checks the switch, the phone's
lock or permission, the session and the consent, and then runs the same `HealthSync`. Both share one turn
and one token store, so there is never a second sync or a second refresh of the same token.

Reminders (the morning check-in, the evening wrap-up) are scheduled by the phone alone (ADR-0036,
`lib/reminders.ts` in the phone app): no server, no push token. The choices, their times and the day of the
last check-in stay on the phone and are deleted with the session.

Smart scales take the same phone path to `POST /body/weights/import`, or come straight from a
connected Withings account (`integrations`, ADR-0008); the newest weight becomes the profile's
weight, so targets and the coach always use it.

The Connections hub (ADR-0015) shows per account its status (connected, last sync failed, sign in
again), the last sync, what to import and the sync history. `integrations_sync_runs` keeps per
sync only the time, trigger, outcome, counts and an error code (the newest 50 per connection,
none older than 90 days; deleted with the connection); the switched-off data kinds live on the
connection and gate what a sync passes to `body` and `workouts`; sleep and recovery are the other way
round, off until switched on (`opted_in_kinds`; before connecting, the signed OAuth `state` carries the choice), and need a sign-in that covers them
(`recovery_granted`). A refused connection is kept with
blanked tokens (`needs_reauth`) until the athlete signs in again. Polar is a provider like
Withings and WHOOP (workouts; deregistered on disconnect); Garmin, Strava and Oura are listed as
not available with the reason; Apple Health and Health Connect stay on the phone (the web shows a
QR code that opens the phone app).

Where the owner turned it on, accounts also sync by themselves (ADR-0029): `integrations/auto_sync.py`, started hourly as the
maintenance command `sync-accounts`, goes through the usable connections one after the other behind a
Postgres advisory lock and calls `IntegrationsService.sync_if_due`, which checks the consent, the
choice, the last use of the app (`IdentityService.last_seen`) and the interval or the wait after
errors, then runs the same sync as "Sync now".

A provider's webhook (ADR-0034) only checks the signature and queues `integrations.sync_account` in
`background_jobs` (`core/jobs.py`), one waiting job per account, due when the 10-minute rule allows it.
`worker.py`, started every 5 minutes, claims due jobs with `FOR UPDATE SKIP LOCKED` and runs
`IntegrationsService.sync_from_webhook` under the rules of the automatic sync. The number of `attempts`
names a claim: a result is saved only while the job is running under the same claim, so a worker that
took too long and lost its job changes nothing.

Imports are idempotent by (source, external_id); the athlete's own rating is never overwritten
by a re-sync. Phone sync (ADR-0007), FIT upload and direct accounts (ADR-0008) bring data in.

## The conversation with the coach

`coach_turns` (ADR-0021) holds one row per exchange, the texts sealed under a key derived from
`BUDDY_MEDIA_KEY`. `CoachChat.send` (`coach/service.py`): consents → the answer, if the
message already has one → the last day and the newest exchanges → Safety Guard on the message and
the red flags in force (`follow_up.py`) → message limit → store the message → model (no transaction open) → output guard → the red flags once more → consents again → store the answer
if there is none yet. `domain.context_turns` chooses what the model sees again (at most 6 answered
exchanges, 7 days, 4,000 characters). Kept 90 days (`purge-coach`, nightly) and 500 exchanges per
user.

`ConversationService.food_numbers_paused` is the one place that says whether the app hides food and
body-weight numbers. The nutrition service asks it for the targets, the goal, meal and weight
endpoints through `FoodNumbersPausedDep` (`nutrition/deps.py`), the coach's tools through their context.

## Accounts and e-mail

Accounts v2 (ADR-0011) lives in `identity`:

- Sign-up answers 202 `check_email` whether or not the address has an account; a new account
  gets a 6-digit code (`identity_email_codes`: one active code per user and purpose, `verify` or
  `reset`, upserted, stored as an HMAC-SHA256 with a key derived from `BUDDY_JWT_SECRET`; 15
  minutes, 5 tries, a new one at most once a minute). Signing up again with an unverified address
  replaces its password and consent. `POST /auth/verify` needs the code and that password, confirms
  the address (`identity_users.email_verified_at`) and logs in. Login refuses an unconfirmed address with 403
  `email_not_verified`, only after a correct password. A password reset works the same way with a
  `reset` code and revokes every refresh token.
- Web sessions (ADR-0014): `/auth/web/*` in `identity/router.py` put the refresh token into the
  httpOnly cookie `buddy_refresh` (path `/api/v1/auth/web`; a new login revokes the previous one) and answer only the access
  token; `identity.deps` holds the cookie helpers and the `Origin` check against
  `BUDDY_CORS_ORIGINS`, and `POST /account/delete` (privacy) clears the cookie through them. The
  phone app's bearer endpoints are unchanged; both use the same service (rotation, grace, theft
  detection). The web client keeps the access token in memory and restores the session on load
  with a silent refresh, one tab at a time (Web Locks). Only a rejected refresh (401) means signed
  out; when the server cannot be reached, fails or does not answer in 15 s, the app says so with "Try again" instead of
  showing the login page.
- Login sessions (ADR-0031): `identity_refresh_tokens` has one row per token; `session_id` is the
  same for every token that came from one login. It is the access token's `sid`, the id in the
  device list and what "log out this device" and "log out others" end. Whoever makes or ends
  sessions (login, second step, verify, refresh, logout, remote logout, reset, two-step login on or off,
  theft, account deletion) locks the account's `identity_users` row first
  (`IdentityRepository.lock_user`), so a login or refresh in flight cannot slip past an ending.
  Tokens from before migration `0023` carry its time and the kind `app`, which no login stores: the
  kind counts as not known, and the time comes from the token's expiry.
- Two-step login (ADR-0017): `identity/totp.py` is RFC 6238 (and RFC 4226) as pure functions,
  plus recovery codes. `identity_totp` holds the user's secret sealed with AES-256-GCM
  (`core/security.py` `seal`/`unseal`, the user id as associated data) under an HKDF sub-key of
  `BUDDY_MEDIA_KEY` (`buddy-coach/totp/v1`), `confirmed_at` (2FA is on) and `last_used_step`
  (replay protection, read `FOR UPDATE`); `identity_recovery_codes` one HMAC per unused code
  (sub-key `buddy-coach/recovery-codes/v1`) with its `key_id`; `core/security.py` `Keyring` holds
  the current and, during a rotation, the previous media key by id (ADR-0020); `identity_mfa_challenges` a login or reset waiting
  for its second factor, keyed by `sha256(jti)` of a 5-minute JWT of type `mfa`, with purpose,
  attempts (burned at 5) and, for a reset, the new password's hash. `IdentityService.login` and
  `reset_password` return tokens or a challenge; the routers map that to `status: "ok"` or
  `"mfa_required"` for the phone and the web, and `/auth/mfa`, `/auth/web/mfa` and
  `/auth/password/reset/mfa` finish it. `/users/me/mfa/*` turns it on and off (both revoke every
  refresh token). Lock order per account: the account's row (paths that make or end sessions), the TOTP row, then challenges, then recovery codes
  (comment in `identity/service.py`). The daily `mfa` limit counts only wrong codes
  (`AttemptLimiter.record_failure`). `core/middleware.py` adds `Cache-Control: no-store` to
  every answer under `/api/` that does not set its own.
- Backup address and recovery (ADR-0018): `identity_backup_emails` (one per account, confirmed with
  a `backup` e-mail code, unconfirmed again when two-step login is turned on) gets every security
  notice (`IdentityService._notify`) and a `reset_bk` reset code of its own, whose challenge
  (purpose `reset_bk`) only the second factor finishes;
  `identity_mfa_recoveries` holds recoveries after a lost phone (`eligible_at` 7 days after the
  start, one open per account by a partial unique index, closed ones kept for the export).
  `reset_password` removes the second factor once the open recovery is eligible; a login with
  the second factor, turning it off or the owner cancels it. Both follow the TOTP row in the lock
  order. The service reads the time from `core.clock.utcnow` (frozen in tests).
- Change of the address (ADR-0037): `identity_email_changes` (one row per account) holds the new address
  while it waits for its `email` code, then the previous one for 7 days. `forgot_password` looks
  there when no account has the address, `reset_password` when the code is long: the long undo code
  (derived from the row, never stored; challenge purpose `undo` with two-step login) sets the password and
  brings the address back. `register` treats it as reserved. All of it
  under the account's lock; the clean-up takes only rows that no longer count, one table per transaction.
  `_lock_with_live_session` refuses steps that need no password from a session that has ended.
- Attempt limits (`identity/limits.py`, numbers in `identity/domain.py`): per IP address and per
  account (reset also per day), counted in `identity_rate_limits` (an HMAC of the action and key, a fixed window start,
  a count; upserted atomically, committed before the action runs so failures count). Over the
  limit: 429 `too_many_attempts` with `Retry-After`. The IP address is `request.client.host`; in
  production uvicorn takes it from forwarded headers sent by Caddy's fixed address only.
  `POST /account/delete` (privacy) uses the same limiter through `identity.deps`.
- Mail (`core/mail.py`): a `Mailer` port with `SmtpMailer` (aiosmtplib; `BUDDY_SMTP_*`, TLS
  `none`, `starttls` or `ssl`), `FileMailer` (JSON files, development and the end-to-end tests
  only) and `CapturingMailer` (tests). Services put mails in an `Outbox` after their commit; they
  are sent as FastAPI background tasks after the response. A failed send is logged by its error
  type only; addresses, codes and bodies are never logged. Templates are plain text in English and
  Macedonian (`identity/mails.py`), chosen by the request's `locale` or `Accept-Language`.
- Nightly: `python -m buddy_coach.maintenance purge-unverified` deletes accounts unconfirmed for
  7 days (only if still unconfirmed at the delete; then their consent records too; they never had
  a token, so they hold nothing else) and
  `purge-attempts` deletes expired codes, second-factor challenges, ended windows and refresh
  tokens expired for a day. A revoked token's row stays until then: it is what recognises a stolen
  token (ADR-0024).
  `purge-jobs` deletes background jobs finished more than 14 days ago.
  `sweep-orphans` deletes rows whose account no longer exists (see Data export and account
  deletion).

## Consent

The `consent` module keeps every decision in an append-only table, `consent_records` (user,
purpose, granted, purpose version, time); the newest row per purpose is the state (ADR-0009).
Purposes are `health_data` and `ai_coach`; their current versions live in `consent/domain.py`,
and a consent counts only for the current version, so raising one asks everyone again.

- Sign-up (`POST /auth/register`, served by the consent router so `identity` never imports
  `consent`) needs `health_data_consent: true` and stores that consent in a new account's
  transaction (a sign-up with a taken address stores nothing). It can be withdrawn in Settings.
- The health check and the food habits (ADR-0035) are columns of the profile. `profile/domain.py`
  (`HealthCheck`) decides whether the plan is a safe start; `planning`, `workouts`, `nutrition` and the
  coach ask it and never read the points, apart from the injured areas that the plan names.
- Every router that processes health data (profile, check-in, nutrition, workouts, body, meals,
  media, recognition, recovery, integrations) gets `require_health_data_consent` in the app factory: 403
  `consent_required` with `purpose: "health_data"` without the current consent. Identity,
  consent, privacy (export, deletion), the probes, the `DELETE` endpoints of single entries,
  photos and connections and `GET /integrations` stay open; the coach checks it itself after
  the Safety Guard. Stored data stays until the user deletes it (ADR-0016). The web and the
  phone show one consent screen whenever a call is refused for it.
- The Head Coach checks `health_data` and `ai_coach` after the input Safety Guard and before routing or any model
  call (`docs/agents.md`).
- `GET /privacy/consents` also names who receives the coach's task context (`ai_recipient`,
  from the LLM settings), which the apps show before asking.
- The privacy notice is a public page of the web app (`/privacy`).

## When something goes wrong in the web app

- A page that fails while it is drawn is replaced by a message with "Reload" and a link to the
  overview (`lib/ErrorBoundary.tsx`): one boundary around the pages keeps the navigation, one
  around the app is the last resort. Opening a page, logging in or out draws it afresh. The error
  is neither shown nor sent; in production the console gets only its type.
- The app is one script, so an open tab never loads parts of another version. When a tab is shown
  again it asks (at most every 15 minutes) for the start page without cache and offers "Reload" if
  that names another script (`lib/UpdateNotice.tsx`). Nothing ever reloads by itself.
- The phone app has the same message with "Try again" per tab (`components/ErrorBoundary.tsx`).

## Data export and account deletion

The `privacy` module owns no tables and nothing imports it (an architecture test checks this).
Every module with user data offers `export_user(user_id)` or `export_stream(user_id)` (its own rows
as plain data) and `erase_user(user_id)` (one bulk delete per table); all use the request's session
and never commit. Workouts the athlete deleted stay as rows with `deleted_at` (so a device sync
cannot bring them back) until the account is erased; the export includes them.

`export_stream` is for the lists that grow with every day of use (check-ins, workouts, weights and
meals): records read 500 at a time through a cursor (`stream_rows`).

`GET /privacy/export.zip` (ADR-0019, ADR-0025) reads the lists that stay small from the database
and ends that transaction before the response starts, then streams a ZIP: each photo read through
`PhotoService.export_file` (the storage only, original size, decrypted), one at a time, then
`data.json`, written record by record, with `export_errors` for photos that could not be read.
`zipfile` writes to a write-only buffer emptied after every piece, so memory stays at about one
photo or one batch of rows and nothing decrypted touches the disk. `ExportGate` (`privacy/gate.py`,
in the process) lets one export run per user and two in total; a dependency frees the place when
the response ends, and a receiver that stalls for two minutes or needs over an hour is cut off. The web app gets a
single-use ticket in an httpOnly cookie (`POST /privacy/export/ticket`) and opens
`GET /privacy/export/download`, so the browser saves the file itself.

`POST /account/delete` runs in two transactions with the provider calls between them:

1. Check the password, mark the account inactive, revoke every refresh token; commit. From now on
   access tokens are refused (`authenticate_access_token` checks `is_active`) and no refresh works.
2. Connected accounts are ended at the providers (`IntegrationsService.revoke_user`: Polar
   deregisters the user, Withings revokes the grant, WHOOP revokes the access token after
   refreshing an expired one; best effort, no transaction held open). Any failure there is logged
   by its type only and the deletion goes on; a cancellation unblocks the account.
3. `erase_user` of profile, check-in, recovery, workouts, body, meals, media, integrations, consent and
   identity, in that order (the account last), and the user's `background_jobs` in any state, also one
   being run (its worker finds the claim gone and saves nothing); commit. A webhook queues a sync only
   while it holds the connection's row (`FOR KEY SHARE`), so it cannot leave a job behind. Then the user's photo folder is removed
   (`PhotoStorage.delete_user`; a failure is logged with the user id only).

A request authenticated just before step 1 committed can still write after step 3 (for example a
meal saved or a photo file written in the same second). The window is a single request long;
the rows it leaves have no account and no way to be read. Two nightly jobs remove them:
`sweep-orphans` deletes, in batches of 1000 per transaction, the rows of every table with a
`user_id` column (taken from the models, so a new table is covered; a test compares it with the
migrated database) whose account no longer exists, and `sweep-photo-folders` removes photo
folders without an account. It is the one job that deletes from every module's tables directly;
a blocked account (a deletion in progress) still exists and is left alone. If step 3 fails, it is rolled back and the account
is marked active again (refresh tokens stay revoked): the user logs in again and retries.

## Decisions

See `docs/adr/`.
