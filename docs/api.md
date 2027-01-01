# API

Base path `/api/v1`. The live, always-current reference is the OpenAPI page at
http://localhost:8000/docs (disabled in production, as is `/openapi.json`). The apps use a
committed snapshot of the contract, `packages/api-client/openapi.json`.

## Authentication

1. `POST /auth/register` `{email, password, health_data_consent: true, health_data_consent_version, locale?}` → 202
   `{status: "check_email"}` (password 10–128 characters). The answer is the same whether or not
   the address has an account; only the inbox tells: a new account gets a 6-digit code, an existing
   (verified) one an "account already exists, reset your password?" mail and its password stays;
   an unconfirmed one takes the new password and consent and gets a code (at most once a minute). Without `health_data_consent: true` it is 422 and no account is created; the
   consent is stored with a new account in one transaction. A server with
   `BUDDY_REGISTRATION_OPEN=false` answers 403 `registration_closed` and creates nothing.
2. `POST /auth/verify` `{email, code, password}` → `{access_token, refresh_token, expires_in}`:
   the address is confirmed and the user is logged in. `password` is the one of the newest sign-up
   (the apps keep it from the form); another password is the same 400 `invalid_code`. A code is valid 15 minutes, works once and is burned
   after 5 wrong tries; wrong, expired and unknown all answer 400 `invalid_code`.
   `POST /auth/verify/resend` `{email, locale?}` → always 202; a new code goes out only to an
   unconfirmed account and at most once a minute.
3. `POST /auth/login` `{email, password}` → `{status: "ok", access_token, refresh_token,
   expires_in}`. With the right password but an unconfirmed address: 403 `email_not_verified` (the
   client shows the code step). A wrong password or unknown address is 401 with the same message.
   With two-step login (ADR-0017) the answer is `{status: "mfa_required", mfa_token, methods:
   ["totp", "recovery_code"], expires_in: 300}` and no tokens: then `POST /auth/mfa` `{mfa_token,
   method: "totp" | "recovery_code", code}` → the token pair. A wrong code is 400 `invalid_code`
   (after 5 the step is burned); an expired, used or burned `mfa_token` is 401 `mfa_expired`
   (start again with the password). Keep `mfa_token` in memory only. Phone and recovery codes
   lost (ADR-0018): `POST /auth/mfa/recovery` `{mfa_token}` (login or reset step) → 202
   `{status: "recovery_pending", eligible_at}` and uses the step up; from `eligible_at` (7 days) a
   password reset (step 7) with the code sent to the account's address alone removes two-step
   login. An open recovery answers its own date; any proof of the second factor or
   `POST /users/me/mfa/recovery/cancel` cancels it. A reset step proven with the backup address's
   code is 403 `recovery_needs_account_address`.
4. Send `Authorization: Bearer <access_token>` on every other call. Access tokens live 15 minutes.
5. On a 401, call `POST /auth/refresh` `{refresh_token}` → a new pair. The old refresh token is
   revoked. Reusing it later revokes all of the user's sessions (theft detection); reuse within
   10 seconds is tolerated for parallel refreshes from mobile apps. Never send one refresh token from
   two places at once: the phone's screens and its background sync share one refresh (ADR-0030).
   The access token's `sid` claim names the login session; it stays the same across refreshes.
6. `POST /auth/logout` `{refresh_token}` revokes the session.
7. Forgotten password: `POST /auth/password/forgot` `{email, locale?}` → always 202 (a code goes
   out only if the address has an account, at most once a minute); then
   `POST /auth/password/reset` `{email, code, new_password}` → `{status: "ok"}`: the password is
   set, the address counts as confirmed and every refresh token is revoked (log in again; access
   tokens already issued run out within 15 minutes). With two-step login turned on at least 7
   days ago the e-mailed code is used up but the answer is `mfa_required` (as in step 3) and
   nothing changes until `POST /auth/password/reset/mfa` `{mfa_token, method, code}` →
   `{status: "ok"}`; turned on more recently, or once an open recovery's `eligible_at` has passed,
   the reset removes two-step login instead. A confirmed backup address gets a code of its own;
   with two-step login on, that code always answers `mfa_required`.
8. Another e-mail address (ADR-0037): `PUT /users/me/email` `{email, password, code?}` → 202
   `{status: "check_email"}`, the same for an address in use (its inbox tells); then
   `POST /users/me/email/verify` `{code}` → 204. Every other session ends. For 7 days
   `POST /auth/password/reset` with the previous address and the long code (`abcde-fghij`) from the notice sent
   there also brings that address back (two-step login that was on for 7 days at the change answers
   `mfa_required`); `POST /auth/password/forgot` with it sends the code again. Meanwhile the address cannot be changed again (409 `email_changed_recently`).

Mails are plain text in English, German or Macedonian: the `locale` field (`en`, `de` or `mk`), else the
request's `Accept-Language`, else English.

**Attempt limits** (per IP address and per account, in fixed windows): login 30 / 10 per 15 min,
register 10 / 5 per hour, verify 30 / 10 per 15 min, resend 10 / 5 per hour, forgot 10 / 5 per
hour, reset 30 / 10 per 15 min and 20 per account per day (a long code counts per IP address only), `POST /account/delete` 10 / 5 per 15 min,
second-factor codes (`/auth/mfa`, `/auth/web/mfa`, `/auth/password/reset/mfa`) 30 / 10 per 15 min
and 20 wrong codes per account per day, managing two-step login (`POST /users/me/mfa/*`) 10 / 5 per 15 min,
the backup address (`/users/me/backup-email*`) 10 / 5 per 15 min, the account's address (`/users/me/email*`) 10 / 5 per 15 min, starting a recovery 10 / 3 per hour,
the ZIP export (`/privacy/export.zip`) 10 / 3 per hour, messages to the coach (`/coach/chat`) 120 / 30 per 15 min and 200
per account per day (red flags have their own, 400 / 100 and 200, and are answered beyond it, and stored only when they raise a new flag). Over a limit: 429
`too_many_attempts` with `Retry-After` (seconds) and `retry_after` in the body, until the window
ends; there is no lockout.

The shared TypeScript client (`@buddy/api-client`) does steps 4–5 automatically. Every
answer under `/api/` carries `Cache-Control: no-store` (health data, tokens, codes); photo files
`private, no-store`.

**Web sessions** (ADR-0014): the web app uses `/auth/web/*` instead of steps 2, 3, 5 and 6, so the
refresh token never reaches the page.

- `POST /auth/web/login` and `POST /auth/web/verify` take the same bodies, limits and errors as
  `/auth/login` and `/auth/verify` and answer `{access_token, token_type, expires_in}` (login
  adds `status: "ok"`, or answers `mfa_required` without a cookie; `POST /auth/web/mfa` then
  takes the body of `/auth/mfa` and answers like `/auth/web/verify`); the
  refresh token comes as the cookie `buddy_refresh` (`HttpOnly; SameSite=Strict;
  Path=/api/v1/auth/web`, `Secure` in staging and production, 30 days). If the browser already
  sends a session cookie, its token is revoked first (an invalid one is ignored).
- `POST /auth/web/session/refresh` (no body) rotates the cookie and answers a new access token;
  401 without a valid cookie, and the answer clears it. Rotation, the 10-second grace and theft detection are those of step 5.
- `POST /auth/web/session/logout` (no body) revokes the cookie's token and clears it; 204.
- Every `/auth/web/*` request needs an `Origin` listed in `BUDDY_CORS_ORIGINS`, else 403
  `origin_not_allowed`. Cross-origin calls (development) send `credentials: "include"`.
- `POST /auth/password/reset` and `POST /account/delete` also clear the cookie.
- The access token is sent as in step 4 and kept in memory only; after a reload the app calls the
  refresh endpoint.

## Health-data consent

Without the current `health_data` consent (withdrawn, never given, or given for an older
version) every endpoint under `/profile`, `/goals`, `/checkins`, `/nutrition`, `/workouts`,
`/training`, `/body`, `/meals`, `/photos`, `/food-recognition`, `/recovery` and `/integrations`,
`GET /coach/conversation` and `POST /coach/turns/{id}/release` answers 403
`consent_required` with `"purpose": "health_data"`, reads included, and stores nothing (ADR-0016).
Open without it: `/auth/*`, `/users/me`, `/privacy/consents` (to consent again),
`/privacy/export`, `/privacy/export.zip`, `/account/delete`, `/health/*`, removing what is stored (`DELETE` of
`/body/weights/{id}`, `/meals/entries/{id}`, `/workouts/{id}`, `/photos/{id}`,
`/integrations/{provider}`, `/recovery/{source}` and `/coach/conversation`) and `GET /integrations` (connection status). `/coach/chat` checks it
itself after the Safety Guard, so a crisis message is still answered. A sync stops with 403 if
the consent is withdrawn while it runs. Stored data stays until the user deletes it. The TypeScript client throws `ConsentRequiredError`; `watchHealthConsent` reports every
such refusal so the apps can show their consent screen.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/auth/register` | Start a sign-up (202, a code by e-mail); needs `health_data_consent: true` and `health_data_consent_version`, the version of the text shown (else 409 `consent_text_outdated`) |
| POST | `/auth/verify` | Confirm the address with the code; get tokens |
| POST | `/auth/verify/resend` | A new verification code (202) |
| POST | `/auth/login` | Get tokens (403 `email_not_verified` before confirming) |
| POST | `/auth/password/forgot` | A password-reset code by e-mail (202) |
| POST | `/auth/password/reset` | Set a new password with the code; logs out every device (or `mfa_required`) |
| POST | `/auth/password/reset/mfa` | Finish a reset with the second factor |
| POST | `/auth/mfa` | Finish a login with the second factor; get tokens |
| POST | `/auth/mfa/recovery` | Phone and recovery codes lost: start the 7-day recovery from a waiting step (`{mfa_token}` → 202 `{eligible_at}`) |
| POST | `/auth/refresh` | Rotate tokens |
| POST | `/auth/logout` | Revoke a refresh token |
| POST | `/auth/web/login` | Web login: the access token, the refresh token as an httpOnly cookie |
| POST | `/auth/web/verify` | Web: confirm the address with the code; same answer and cookie |
| POST | `/auth/web/mfa` | Web: finish a login with the second factor; same answer and cookie |
| POST | `/auth/web/session/refresh` | Web: rotate the session cookie, get a new access token |
| POST | `/auth/web/session/logout` | Web: revoke the session and clear the cookie |
| GET | `/users/me` | The current account; `email_change` (`{new_address, undo_until}`, the address masked) while a change waits for its code (`undo_until` null) or can be undone |
| PUT | `/users/me/email` | Ask for another address (`{email, password, code?}`, the code while two-step login is on; 202, a code goes to it; 409 `email_changed_recently`, 422 `email_same`) |
| POST | `/users/me/email/verify` | Change it with the mailed code (`{code}`; 204); every other session ends. 401 from a session that has ended |
| GET | `/users/me/sessions` | The account's login sessions, newest first: `{id, client_kind, created_at, expires_at, is_current}`. `id` stays the same while the session's tokens rotate, so `is_current` also holds for a token issued before another tab's refresh; `created_at` is the last login or refresh; `client_kind` is `web`, `mobile`, or `app` for a login from before the kind was stored (not known) |
| DELETE | `/users/me/sessions/{id}` | Log out one session (204; 404 when it is unknown, expired, ended or another account's) |
| DELETE | `/users/me/sessions` | Log out every session but the caller's (204), one just being refreshed or logged in too; 409 for an access token without `sid` |
| GET | `/users/me/mfa` | Two-step login on or off, recovery codes left, the backup address (masked, confirmed or not), an open recovery |
| POST | `/users/me/mfa/recovery/cancel` | Cancel an open recovery (204, also when none is open) |
| PUT | `/users/me/backup-email` | Add or replace the backup address (`{email, password, code?}`, the code while two-step login is on; 202, a code goes to it; 422 `backup_email_same`) |
| POST | `/users/me/backup-email/verify` | Confirm it with the mailed code (`{code}`; 204) |
| POST | `/users/me/backup-email/remove` | Remove it (`{password, code?}`; 204) |
| POST | `/users/me/mfa/totp` | Start setting up an authenticator app (`{password}` → `{secret, otpauth_uri}`; 409 `mfa_already_enabled`) |
| POST | `/users/me/mfa/totp/confirm` | Turn it on with the app's first code (`{code}` → ten recovery codes, shown once); ends every session |
| POST | `/users/me/mfa/totp/disable` | Turn it off (`{password, code}`, a code from the app or a recovery code; 204); ends every session |
| POST | `/users/me/mfa/recovery-codes` | Ten new recovery codes (`{password, code}`; the old ones stop working) |
| GET | `/profile` | Body data and preferences (404 before onboarding). `daily_movement`: an ordinary day outside training (`mostly_sitting`, `partly_on_feet`, `mostly_on_feet`, `physical_work`; null: not answered). `setup_open`: true while the guided start (web and phone) is not finished. Health check and food habits (ADR-0035), null: not asked, empty list: nothing applies: `health_points`, `injury_areas` (only with the point `injury`), `cleared_points` (by a doctor; only given points, never `supervised_only`), `diet_type`, `allergies`, `meals_per_day` (1–8) |
| PATCH | `/profile` | Change only the fields sent, with the limits of `PUT` (404 before onboarding, 422 for no field or a null; `daily_movement`, the health check and the food habits are cleared with null). Lists are stored once each and in order; a cleared point or an injured area goes with its point. Changes of other fields at the same time stay; an unchanged weight keeps its source. The apps use it for every change |
| PUT | `/profile` | Create or replace the profile (adults only); the apps create it with this, older phone apps also change it. `daily_movement`, `setup_open`, the health check and the food habits keep the stored value when left out (installed phone apps do not know them); `daily_movement: null` clears it (ADR-0027) |
| GET | `/goals?status=active` | Goals, newest first. While food numbers are paused (ADR-0021) every answer with a goal has `target_weight_kg` null, a weight goal `target_date` null too, and goals about the body `numbers_paused` true (the title may name a weight: show the kind of goal); what is stored stays |
| POST | `/goals` | Create a goal; a new primary goal demotes the old one. No `lose_weight` goal with the health point `pregnancy_birth` (422 `no_weight_loss_now`) |
| PATCH | `/goals/{id}` | Change a goal's status (a reactivated primary goal becomes the only one; `active` on an active goal changes nothing), and/or correct an active goal's `title`, `sport`, `target_weight_kg`, `event_distance_km`, `target_date`: only the fields sent change, null clears an optional target, an empty body is 422. The rules of a new goal apply to the result, except that a target date or target weight not sent is not checked again against today or the current weight (a goal whose date has passed can still be renamed). Type and priority are not editable. Fields of an achieved or abandoned goal: 409 `goal_not_active` (checked against the stored status, so reactivate first); another user's goal: 404 |
| PUT | `/checkins/today` | Create (201) or replace (200) today's check-in; the server picks the day in the athlete's time zone |
| PUT | `/checkins/{day}` | Same for a given day (today or up to 7 days late). `hrv_ms` and `resting_hr` left out keep what is stored, null clears them. Send `sleep_hours_source`, `hrv_source` and `resting_hr_source` with the source shown for each value (null: typed in); a source the athlete never had is stored as `device`, and so is a value without one when the athlete has devices |
| GET | `/checkins/today`, `/checkins/{day}` | One check-in with its readiness (404 until entered). `sleep_hours_source`, `hrv_source` and `resting_hr_source` name the device a value was taken from (null: typed in; `device`: one whose name is not known), `hrv_method` is `rmssd` or `sdnn`, `new_baseline_values` names the heart values (`hrv_ms`, `resting_hr`) that come from another source for the first time, `new_baseline` is true when there are any |
| GET | `/checkins/device-values?day=` | Sleep hours, HRV and resting heart rate the athlete's devices have for a day (default today, at most 7 days back), each `{value, source}` or null, to prefill the form. Saves nothing |
| GET | `/checkins?from=&to=` | Check-ins, newest first (default 14 days, max 92) |
| GET | `/nutrition/targets/today` | Today's calories and macros from profile (body data and daily movement), main goal and workouts (404 before onboarding). `training_kcal_estimated`: true while the training energy is planned, false once today's workouts hold more energy than the plan (ADR-0023) or with `measured_maintenance`, where `training_logged` is only the energy beyond a usual training day. `reasons`: codes with numbers, `{code, kcal, minutes}`: `training_planned` (`minutes` a day on average), `training_plan_done` (the six days before today hold the planned number of training days, nothing added), `training_logged` and `training_below_plan` (less energy logged than planned, the estimate stays; both with the `minutes` logged today), `walking_included`, one of `movement_assumed` (not answered in the profile), `movement_mostly_sitting`, `movement_partly_on_feet`, `movement_mostly_on_feet`, `movement_physical_work` (left out for the coach), `same_workout`, `workout_kcal_capped`, `maintenance_capped`, `safe_minimum`, `rate_capped`, `measured_maintenance`, `no_weight_loss_now` (the health point `pregnancy_birth`: no deficit, `goal` is not `lose`, maintenance is not measured; left out for the coach); `kcal` is the training energy the target includes, after the 75% and the 6,000 kcal limit, null where it does not apply. 404 `targets_paused` while signs of an eating disorder count in the coach: the app shows no food numbers then (ADR-0021) |
| GET | `/nutrition/micronutrients` | Adult (19–65) D-A-CH daily reference intakes and EFSA upper limits for the athlete's sex as codes only (`nutrient`, `daily_reference`, `unit`, `upper_limit`, `upper_limit_scope`: `all_sources` \| `supplements_only` \| `null`); female iron assumes before menopause. Inherits `HEALTH_DATA_CONSENT`; 404 before onboarding |
| GET | `/planning/week` | This week's periodised training plan (Monday-based) adapted to today's check-in readiness, pain flag (also from today's logged workouts) and missed earlier days (404 before onboarding; 403 `consent_required` without `health_data` consent). The phase follows the calendar (a race goal: from the week it was set to the race; else a four-week cycle) and the load is compared with whole calendar weeks, so the plan is the same from Monday to Sunday apart from these adaptations. Race day is `rest`, the 7 days after it hold nothing hard. `safe_start`: a point of the health check is open, so only `easy` and `recovery` sessions of at most 30 minutes and at most 5% more a week; `spare_areas`: the injured areas (never given to the coach, ADR-0035) |
| GET | `/planning/week/export.ics` | Download this week's active planned sessions as an RFC 5545 `.ics` calendar (`text/calendar`, `Cache-Control: no-store`, stable day-only UIDs; omits `goal`, `adapted_for_readiness`, `pain_reported`, `safe_start`, `spare_areas` and rest days). Inherits `HEALTH_DATA_CONSENT`; 404 before onboarding |
| GET | `/planning/days/{day}/export.zwo` | Download one active planned day of this week as structured `.zwo` workout XML (`application/xml`, `Cache-Control: no-store`, exact `duration_min * 60` seconds; relative threshold proxy derived from RPE, no guessed `sportType`). Inherits `HEALTH_DATA_CONSENT`; 404 before onboarding or outside this week; 422 `rest_day` on rest days |
| POST | `/workouts/import` | Sync up to 500 workouts from a device or app; idempotent by (source, external_id); a workout the athlete deleted is skipped, never brought back; returns created / updated / skipped |
| POST | `/workouts/fit` | Import a FIT, GPX or TCX activity file from a watch (raw body, max 10 MB, 413 above); one workout per session, track or activity. One upload at a time per account (429 `upload_running`) and four on the server (503 `uploads_busy`), refused before the body is read; the file has 180 s to arrive (408 `upload_too_slow`). Uploading the activity again, also as a new export, updates it (GPX and TCX: the same start, sport and place in the file); a workout deleted earlier is restored (an upload is on purpose, unlike a background sync) and counted as created. GPX and TCX times without a zone are read in the profile's time zone. An impossible heart rate counts as not measured. Sessions without a start (`started_at: missing`) or that round to 0 minutes (`duration_min: too_short`) are left out and listed in `rejected` with their `index` in the file |
| GET | `/workouts/sources` | Where workouts come from: per source the count and the latest start |
| POST | `/workouts` | Log a workout by hand (201) |
| GET | `/workouts?from=&to=` | Workouts, newest first (default 28 days, max 366) |
| PATCH | `/workouts/{id}` | Correct a workout logged by hand: `activity`, `started_at` (with offset), `duration_min`, `distance_km`, `avg_hr`; only the fields sent change, null clears distance or heart rate, an empty body is 422. The rules of `POST /workouts` apply (ranges, at most 1 h in the future, average heart rate not above a stored maximum); a new start sets the day again in the profile's time zone; the load is recomputed and the training load from the earlier of the old and new day. Feedback stays. Edit, feedback and delete lock the workout's row, so they run one after the other (an edit after a deletion is 404). A synced workout (any source but `manual`): 409 `workout_synced`, since its next sync would overwrite the change; another user's or a deleted workout: 404 |
| PATCH | `/workouts/{id}/feedback` | Effort (RPE 1-10), feeling (1-5), pain; recomputes the load |
| DELETE | `/workouts/{id}` | Delete a workout (204; 404 if already deleted). Soft delete: the row keeps `deleted_at`, so a later `/workouts/import` of the same (source, external_id) skips it (a FIT upload restores it); it is left out of lists, `/workouts/sources`, the training load and feedback, appears in the data export with `deleted_at`, and is erased with the account |
| GET | `/training/load?days=42` | Fitness, fatigue, form per day, acute:chronic ratio, weekly ramp check (7-366 days) |
| POST | `/body/weights` | Log a weight by hand (201); the newest weight becomes the profile's weight |
| POST | `/body/weights/import` | Sync up to 500 smart-scale weights from Apple Health or Health Connect; idempotent by (source, external_id); readings outside 30-300 kg are skipped; returns created / updated / skipped |
| GET | `/body/weights?from=&to=` | Weights (newest first) and a 7-day trend of the morning weights (default 90 days, max 366). `numbers_paused`: the app shows no body-weight numbers now (ADR-0021) |
| GET | `/body/weights/sources` | Where weights come from: per source the count and the latest measurement |
| POST | `/recovery/import` | Nights from the phone's health store: `{source, nights: [{ended_at, started_at?, sleep_min?, hrv_ms?, hrv_method?, resting_hr?}]}` (`apple_health` or `health_connect`, at most 100) → `created`, `updated`, `skipped`. `hrv_method` goes with `hrv_ms`: `sdnn` for Apple Health, `rmssd` for Health Connect, else 422. Send all parts of a night together; a value sent replaces the day's stored one, a missing one keeps it. Safe to repeat |
| DELETE | `/recovery/{source}` | Delete what one phone health store brought (`apple_health` or `health_connect`, 204, safe to repeat): "Sleep and recovery" switched off on the phone. Saved check-ins stay. Connected accounts: `PUT /integrations/{provider}/imports` |
| GET | `/integrations` | Accounts that can be connected directly (`withings`, `whoop`, `polar`): per provider `available` (set up on this server), `status` (`not_connected`, `connected`, `error`: the newest sync failed, `needs_reauth`: the provider refused the connection), `connected` (usable: connected or error), `last_sync_at`, `last_error` (code of the failed newest sync), `kinds` (what it can bring in: `weights` or `workouts`, and `recovery`: sleep, HRV and resting heart rate as far as the provider has them), `imports` (the kinds chosen; `recovery` is off until chosen) and `needs_permission` (chosen kinds the sign-in does not cover: connect again) |
| POST | `/integrations/{provider}/connect` | `authorize_url` of the provider's sign-in page; it returns to the web app's `/connections/callback`. The optional body `{recovery: true}` chooses sleep and recovery for an account not connected yet; an account already connected keeps its stored choice, whatever is sent. Asks for sleep and recovery only when they are chosen. The choice travels in the signed `state`. Needs the `health_data` consent (403 `consent_required`) |
| POST | `/integrations/{provider}/callback` | Finish connecting with `code` and `state` (only the user who started it; 422 if late or foreign), then the first sync (Withings and WHOOP: last year; Polar: exercises uploaded since connecting). A new account starts with `recovery` in `imports` if the sign-in was started with it, with `needs_permission` when the provider did not allow it. Connecting again clears `needs_reauth` and keeps the import choices and history. Needs `health_data` |
| POST | `/integrations/{provider}/sync` | Bring in new data of the chosen kinds (none chosen: the provider is not asked); each kind at most once every 10 minutes, so one just switched on is read at once and alone; with nothing left to read returns `synced: false` (not recorded as a run); 409 `reconnect_required` if the provider refused the connection (then `needs_reauth`, tokens blanked, no call to the provider until connected again), 502 `provider_error` if it failed. `missing` lists chosen kinds that did not come in although the rest did (`recovery`; the run is `failed` with `recovery_failed`). Needs `health_data` |
| PUT | `/integrations/{provider}/imports` | `{imports: [kinds]}` → the provider as listed; an empty list pauses the account (the provider is not asked); a kind it cannot bring in is 422; 404 when not connected. A kind switched on again while another kind of the provider stayed on is read from the start of the provider's window on the next sync; after a full pause syncing continues where it stopped. Switching `recovery` off deletes the device values of that account |
| GET | `/integrations/{provider}/runs` | Sync history, newest first: `started_at`, `trigger` (`connect`, `manual`, `auto`), `outcome` (`ok`, `failed`, `reauth`), `created`, `updated`, `skipped`, `error_code`; counts and codes only, never values. The newest 50 runs, none older than 90 days; empty when not connected |
| DELETE | `/integrations/{provider}` | Disconnect (204): access ended at the provider where it offers that (Polar deregisters the user; a failure there is logged by type and the connection still goes), tokens, sync history and device sleep and recovery values deleted; weights, workouts and saved check-ins stay |
| POST | `/integrations/{provider}/webhook` | Public webhook receiver (no user session; outside `HEALTH_DATA_CONSENT`) for `whoop` (`X-WHOOP-Signature` + `X-WHOOP-Signature-Timestamp`, 5-minute replay window), `polar` (`Polar-Webhook-Signature` hex HMAC-SHA256), and `withings` (`?token=...` matching `BUDDY_WITHINGS_WEBHOOK_SECRET`). 503 `webhook_not_configured` when the provider's secret is unset, 413 above 64 KiB, 401 on an invalid or stale signature, else 200 `{"received": true}`, whether the account exists or not (Polar `PING` does nothing). Queues a sync of the account for the background worker, at the earliest 10 minutes after its last sync, only where automatic sync is on for the provider and under its rules (ADR-0029, ADR-0034). WHOOP notifications are checked and answered but start no sync: the server does not know WHOOP's user id of a connection |
| DELETE | `/body/weights/{id}` | Delete a weight (204); the profile keeps the newest one left. `PUT /profile` still sets the weight directly; the next measurement replaces it |
| POST | `/meals/entries` | Add a food with the nutrients of the portion (201), eaten now, at `eaten_at`, or on `day` (one of the two; stored at noon when it is an earlier day); today or up to 365 days back in the profile's time zone, never later (422); 0.1 to 5000 g; plausibility checked (macros ≤ weight, kcal ≤ 9 per gram and ≤ 10,000; the refusal's `reason` says which). `source`: `manual`, `open_food_facts` or `food_table` (the apps' table of common foods, ADR-0022). With an `id` made by the client, the same request sent again adds nothing and answers the entry stored the first time (ADR-0028) |
| POST | `/meals/copies` | Add foods of one meal to the same meal of another day (201, the new entries): `{id, entries, day, only_if_empty}`. `entries` are 1 to 50 diary entries of one meal of one day; the server copies the values stored for them, all or none. `day`: today (default) or up to 365 days back. The same `id` sent again adds nothing and answers what was stored. 404 when an entry is not yours or gone; 422 with a `reason`: `meal_not_empty` (`only_if_empty` and the meal has food), `foods_already_there` (the meal holds all of these foods), or a rule of adding (ADR-0028) |
| PATCH | `/meals/entries/{id}` | Correct an entry of any day: `meal`, `grams` (the nutrients follow in proportion, except those sent along) and, for a typed-in food only, `name`, `kcal`, `protein_g`, `carbs_g`, `fat_g`. Only the fields sent change; the rules of adding apply to the result (422); 404 when it is not yours |
| GET | `/meals/recent` | The last different foods of the past 60 days (at most 8, one per name), each as it was last added, newest first |
| GET | `/meals/entries?day=` | One day of the food diary (default today) in the order eaten, with totals. `numbers_paused`: the app shows the foods without their numbers now, and the totals are null (ADR-0021) |
| DELETE | `/meals/entries/{id}` | Delete a diary entry (204) |
| DELETE | `/meals/entries?id=&id=` | Delete 1 to 50 diary entries together (204), to undo a copied meal; those gone or not yours are passed over. Needs the health-data consent, unlike deleting a single entry |
| GET | `/meals/daily?from=&to=` | Calories and macros per day with entries, oldest first (default 28 days, max 366). Empty while food numbers are paused (ADR-0021) |
| POST | `/photos?kind=meal\|progress\|avatar&id=` | Upload a photo as the raw JPEG, PNG or WebP body (max 10 MB, 413 above); stored shrunk to 1280 px with a 320 px thumbnail, without EXIF/GPS, encrypted at rest; a new avatar replaces the old one (201). Optional `id` (UUID) makes retries idempotent (returns the existing photo before quota or body checks, 409 `conflict` if reused for another `kind`; ADR-0028). Per day (the profile's time zone) at most 20 meal, 5 progress and 10 avatar photos, and 2000 photos per account (meal photos past retention not counted): 429 `photo_quota_exceeded` with `limit`, checked before the body is read and again when the photo is added |
| GET | `/photos?kind=&from=&to=` | Photos, newest first (default 90 days, max 366); `kind=avatar` without dates gives the current profile picture |
| GET | `/photos/{id}/image?size=full\|thumb` | The JPEG (never cached) |
| DELETE | `/photos/{id}` | Delete a photo and its files (204) |
| POST | `/photos/{id}/recognition` | The food on one of your meal photos: `{dish, items: [{name, grams}], provider}` (1-8 items; generic English names; grams are the model's estimate, 1-2000, rounded to 5; `provider` `dev` means a fixed development result). Needs the `health_data` and `food_photos_ai` consents (403 `consent_required`). The photo goes to the configured vision model shrunk to 768 px and re-encoded without metadata, with only a fixed prompt; nothing is stored or logged, the user adds the items they confirm through `POST /meals/entries`. 404 when recognition is off or the photo is not your meal photo, 429 `recognition_busy` while your previous request runs (a cancelled one may still be finishing), 503 `recognition_unavailable` when the model stays taken by others for 90 s, 502 `provider_error` ("Could not recognise the photo") when the model fails, answers unusably, answers with more than 64 KiB or takes longer than 90 s in all |
| GET | `/food-recognition/status` | `{enabled, provider_label}`: whether this server recognises food on meal photos, and who receives the photos (same labels as `ai_recipient`; null when off) |
| POST | `/coach/chat` | Ask the coach: `{message, id?}` (max 2000 characters; `id` a UUID the client chooses) → the answer with its `language`, `turn_id` (the stored exchange, null when nothing was stored) and the fields from before. The message and the answer are stored and the newest exchanges go to the model as context (ADR-0021). `degraded: true`: the AI was unavailable, the message is stored without an answer; send it again with its `id` (`turn_id`) and it is answered without appearing twice. An `id` already answered returns its answer (the fixed reply when a red flag holds it back by now), with another text 409 `conflict`. `flag`: the most serious red flag in force (`{turn_id, safety_category, also}` or null; `also`: the less serious kinds in force besides it), because of which the coach answers later messages with the fixed reply too, for a day or until it is released. Without the current `health_data` or `ai_coach` consent: 403 `consent_required` with the missing `purpose` (`health_data` first), and no model is called; red-flag messages still get the Safety Guard's fixed reply |
| GET | `/coach/conversation?limit=&before=` | The stored conversation, newest last: `{turns: [{id, message, language, asked_at, reply}], has_more, flag}`; `reply` is `{text, agent, language, replied_at, safety_category, escalated, released_at}` or null when the coach could not answer. `limit` 1-50 (default 20), `before` an exchange's id for older ones. Needs `health_data`, not `ai_coach` |
| POST | `/coach/turns/{id}/release` | `{safety_category}`, the red flag the user was shown on this exchange: it is dealt with; earlier flags of its kind go with it, later ones and other kinds of the same message do not. 409 `red_flag_changed` when the exchange carries another one. Repeating it changes nothing. Answers `{flag}`: the next one in force or null. 404 for an exchange without a flag or of another user. Needs `health_data` |
| DELETE | `/coach/conversation` | Delete the whole conversation (204); needs no consent |
| GET | `/privacy/consents` | Per purpose (`health_data`, `ai_coach`, `food_photos_ai`) `{purpose, granted, current, changed_at}` (`current`: granted for the purpose's current version; `changed_at` null when never decided), and `ai_recipient`: who receives the coach's task context (`none: answers come from the app itself`, `none: a model on this server`, `Anthropic (USA)`, the host name of an OpenAI-compatible server, or `the AI provider this server uses` when its URL has none; never the URL itself) |
| PUT | `/privacy/consents/{purpose}` | `{granted, version?}` → the purpose's new state. Giving consent needs the `version` of the text the user was shown; missing or not the current one: 409 `consent_text_outdated`, nothing is recorded. Every purpose can be given and withdrawn; without `health_data` the endpoints listed under "Health-data consent" answer 403 |
| GET | `/privacy/export` | Everything stored about the account as one JSON file (`Content-Disposition: attachment; filename="buddy-coach-export-<date>.json"`): `account` (email, created_at, email_verified_at, two_factor, backup_email, email_change, mfa_recoveries, and `sessions`: every login session still stored, ended ones too, with client_kind, first_used_at, last_used_at, expires_at, ended_at), `profile` (with `locale` and `weight_source`), `goals`, `checkins` (with the source of each device value), `recovery` (device values per day and source), `workouts` (deleted ones too, with `deleted_at`), `weights`, `meals`, `coach` (the conversation, as in `GET /coach/conversation`), `photos` (metadata only: id, kind, day, width, height), `connections` (provider, created_at, last_sync_at, needs_reauth, provider_user_id, imports, runs), `consents` (every decision: purpose, granted, version, changed_at). Never the password hash, refresh tokens or a connection's tokens and sync cursor |
| GET | `/privacy/export.zip` | The same export with the photos, as one ZIP streamed in pieces (`Content-Type: application/zip`, `Content-Disposition: attachment; filename="buddy-coach-export-<date>.zip"`, `Cache-Control: no-store`): `photos/<kind>/<photo_id>.jpg` for every photo at its original size (1280 px), decrypted, and `data.json` (the JSON export above plus `export_errors`: `[{photo_id}]` for photos whose file is missing or does not decrypt; they are left out). At most 3 per account and 10 per IP address an hour (429 `too_many_attempts`), one at a time per account (429 `export_running`) and two on the server (503 `export_unavailable`). A failure after the first bytes breaks the transfer off. Open without the health-data consent (ADR-0019, ADR-0025) |
| POST | `/privacy/export/ticket` | For a browser: 204 with a single-use ticket for the ZIP as the cookie `buddy_export` (`HttpOnly; SameSite=Strict; Path=/api/v1/privacy/export/download`, 30 seconds). Same limits and refusals as `/privacy/export.zip`, and counts as one export (ADR-0025) |
| GET | `/privacy/export/download` | The same ZIP for the browser that has the ticket, without an `Authorization` header; open it as a page, so the browser saves it to disk. The ticket is used up; without a valid one 410 `export_ticket_expired` |
| POST | `/account/delete` | `{password}` → 204 (clears the web session cookie): the account and all its rows, photo files and connections are deleted for good; connected Polar accounts are deregistered at Polar first (best effort). A wrong password is 403 `invalid_password` (not 401, so the client does not refresh) and changes nothing; attempt limits apply |
| GET | `/health/live`, `/health/ready` | Probes for load balancers (no `/api/v1` prefix) |

## Errors

All errors are [RFC 9457 problem details](https://www.rfc-editor.org/rfc/rfc9457) with
`Content-Type: application/problem+json`:

```json
{"type": "https://errors.buddy-coach.app/not_found", "title": "Resource not found",
 "status": 404, "detail": "Goal not found.", "code": "not_found"}
```

| `code` | Status | Meaning |
| --- | --- | --- |
| `invalid_request` | 422 | Body or parameters fail validation; `errors` lists the fields |
| `validation_failed` | 422 | A business rule failed; `reason`, when present, names the rule (below) |
| `target_not_below_weight`, `target_not_above_weight` | 422 | The target of a weight-loss (weight-gain) goal is not below (above) the current weight |
| `fit_unreadable` | 422 | The upload is not a FIT, GPX or TCX file, a damaged one, or XML in an encoding or of a shape that no watch writes |
| `fit_no_activity` | 422 | A readable file without an activity (e.g. a course) |
| `unauthenticated` | 401 | Missing, invalid or expired token |
| `forbidden` | 403 | Authenticated but not allowed (reserved; not used yet) |
| `origin_not_allowed` | 403 | A `/auth/web/*` request without the `Origin` of a configured web app |
| `invalid_password` | 403 | The password confirming a sensitive action (account deletion, two-step login settings) is wrong |
| `mfa_expired` | 401 | The `mfa_token` of a login or reset is expired, used, burned or for the other step: start again |
| `mfa_already_enabled` | 409 | Two-step login is already on (turn it off to set up another app) |
| `mfa_not_enabled` | 409 | Two-step login is off: nothing to turn off or renew |
| `backup_email_same` | 422 | The backup address is the account's own address |
| `email_same` | 422 | The new address is the account's address already |
| `email_changed_recently` | 409 | The address was changed less than 7 days ago and can still be changed back |
| `workout_synced` | 409 | A workout from a device or app cannot be edited (feedback and delete still work) |
| `goal_not_active` | 409 | An achieved or abandoned goal's fields cannot be changed: reactivate it first |
| `recovery_needs_account_address` | 403 | A reset step proven with the backup address's code cannot start a recovery |
| `email_not_verified` | 403 | Correct password, but the address is not confirmed yet: enter the e-mailed code |
| `registration_closed` | 403 | This server takes no new accounts (`BUDDY_REGISTRATION_OPEN=false`); logins still work |
| `consent_required` | 403 | The user has not given the consent this needs; `purpose` names it (`health_data` on every endpoint that processes health data, `ai_coach`, `food_photos_ai`) |
| `invalid_code` | 400 | The e-mailed code is wrong, expired, used or burned; ask for a new one |
| `not_found` | 404 | Missing, or not yours |
| `payload_too_large` | 413 | Upload larger than the endpoint accepts (photos and FIT files: 10 MB) |
| `photo_quota_exceeded` | 429 | A photo limit is reached: the day's limit of this kind (20 meal, 5 progress, 10 avatar photos) or 2000 photos per account; `limit` is the number reached |
| `recognition_busy` | 429 | Your previous photo is still being recognised |
| `photo_unreadable` | 500 | A stored photo file cannot be read (does not decrypt, or is a plain file the server no longer accepts); logged on the server with ids only |
| `recognition_unavailable` | 503 | Food recognition is busy with other photos; try again in a minute |
| `provider_error` | 502 | A connected service or the vision model failed or answered unusably; trying again later may work |
| `conflict` | 409 | Duplicate |
| `too_many_attempts` | 429 | Too many attempts; wait `Retry-After` seconds (also `retry_after` in the body) |
| `upload_running` | 429 | Your previous activity file is still being read (`Retry-After`; the `reason` is the same) |
| `uploads_busy` | 503 | Other activity files take every place; try again in a minute (`Retry-After`, `reason`) |
| `upload_too_slow` | 408 | The activity file did not arrive within 180 seconds (`reason`) |
| `export_running` | 429 | Your previous ZIP export is still being sent |
| `export_unavailable` | 503 | Two ZIP exports run already; try again in a few minutes |
| `export_ticket_expired` | 410 | The download's ticket is missing, used or older than 30 seconds: ask for a new one |
| `internal_error` | 500 | Unexpected; details are only in the server logs (by `X-Request-ID`) |

**Reasons** of `validation_failed`, for the rules a user can break in the apps. An app shows its own
text for a `reason` it knows and its general text for the code otherwise, so a new reason never
breaks an installed app; that is why a new rule gets a reason, not a new code. The Macedonian texts
are in `packages/shared/src/refusals.ts`; English shows `detail`.

| `reason` | Rule |
| --- | --- |
| `macros_over_portion`, `energy_over_portion`, `energy_over_limit` | A food's macros weigh more than the portion; more energy than pure fat (kJ typed as kcal?); more than 10,000 kcal |
| `food_in_future`, `food_too_old` | Food for a later day, or more than 365 days back |
| `under_age` | The birth year is under 18 |
| `goal_date_past`, `goal_date_far` | A target date not in the future, or more than 3 years ahead |
| `goal_date_reached` | A new date for an event goal (endurance event, mountain sport) whose day has come in the profile's time zone; the next event is a new goal |
| `no_weight_loss_now` | A goal to lose weight is added, reactivated or gets another target weight while the health check says pregnancy or a birth in the last 6 months |
| `checkin_in_future`, `checkin_too_late` | A check-in for a later day, or more than 7 days late |
| `workout_in_future` | A workout that has not started yet |
| `rest_day` | A rest day has no workout to export as `.zwo` |
| `strength_session` | A strength session is not a cycling workout (`.zwo`) |
| `fit_too_many_sessions`, `fit_implausible` | An activity file with more than 500 sessions, or with impossible values |
| `fit_too_large` | An activity file that takes more than 20 s of processor time to read, or a FIT file with more than 500,000 messages, 500 files in a chain or 1,000 messages about itself: export the activity alone |
| `photo_format`, `photo_too_many_pixels` | A photo that cannot be read (damaged, another format), or is too large |
| `connection_expired` | The sign-in at a provider took too long or is not valid |

Every response carries `X-Request-ID`; send your own to correlate client and server logs.
