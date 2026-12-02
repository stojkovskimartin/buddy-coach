# API

Base path `/api/v1`. The live, always-current reference is the OpenAPI page at
http://localhost:8000/docs (disabled in production, as is `/openapi.json`). The apps use a
committed snapshot of the contract, `packages/api-client/openapi.json`.

## Authentication

1. `POST /auth/register` `{email, password, health_data_consent: true}` → the account (password
   10–128 characters). Without `health_data_consent: true` it is 422 and no account is created;
   the consent is stored with the account in one transaction. A server with
   `BUDDY_REGISTRATION_OPEN=false` answers 403 `registration_closed` and creates nothing.
2. `POST /auth/login` `{email, password}` → `{access_token, refresh_token, expires_in}`.
3. Send `Authorization: Bearer <access_token>` on every other call. Access tokens live 15 minutes.
4. On a 401, call `POST /auth/refresh` `{refresh_token}` → a new pair. The old refresh token is
   revoked. Reusing it later revokes all of the user's sessions (theft detection); reuse within
   10 seconds is tolerated for parallel refreshes from mobile apps.
5. `POST /auth/logout` `{refresh_token}` revokes the session.

The shared TypeScript client (`@buddy/api-client`) does steps 3–4 automatically.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/auth/register` | Create an account; needs `health_data_consent: true` |
| POST | `/auth/login` | Get tokens |
| POST | `/auth/refresh` | Rotate tokens |
| POST | `/auth/logout` | Revoke a refresh token |
| GET | `/users/me` | The current account |
| GET | `/profile` | Body data and preferences (404 before onboarding) |
| PUT | `/profile` | Create or replace the profile (adults only) |
| GET | `/goals?status=active` | Goals, newest first |
| POST | `/goals` | Create a goal; a new primary goal demotes the old one |
| PATCH | `/goals/{id}` | Change a goal's status |
| PUT | `/checkins/today` | Create (201) or replace (200) today's check-in; the server picks the day in the athlete's time zone |
| PUT | `/checkins/{day}` | Same for a given day (today or up to 7 days late) |
| GET | `/checkins/today`, `/checkins/{day}` | One check-in with its readiness (404 until entered) |
| GET | `/checkins?from=&to=` | Check-ins, newest first (default 14 days, max 92) |
| GET | `/nutrition/targets/today` | Today's calories and macros from profile and main goal; training energy estimated from available time (404 before onboarding) |
| POST | `/workouts/import` | Sync up to 500 workouts from a device or app; idempotent by (source, external_id); a workout the athlete deleted is skipped, never brought back; returns created / updated / skipped |
| POST | `/workouts/fit` | Import a FIT activity file from a watch (raw body, max 10 MB, 413 above); one workout per session, uploading it again updates it; a workout deleted earlier is restored (an upload is on purpose, unlike a background sync) and counted as created |
| GET | `/workouts/sources` | Where workouts come from: per source the count and the latest start |
| POST | `/workouts` | Log a workout by hand (201) |
| GET | `/workouts?from=&to=` | Workouts, newest first (default 28 days, max 366) |
| PATCH | `/workouts/{id}/feedback` | Effort (RPE 1-10), feeling (1-5), pain; recomputes the load |
| DELETE | `/workouts/{id}` | Delete a workout (204; 404 if already deleted). Soft delete: the row keeps `deleted_at`, so a later `/workouts/import` of the same (source, external_id) skips it (a FIT upload restores it); it is left out of lists, `/workouts/sources`, the training load and feedback, appears in the data export with `deleted_at`, and is erased with the account |
| GET | `/training/load?days=42` | Fitness, fatigue, form per day, acute:chronic ratio, weekly ramp check (7-366 days) |
| POST | `/body/weights` | Log a weight by hand (201); the newest weight becomes the profile's weight |
| POST | `/body/weights/import` | Sync up to 500 smart-scale weights from Apple Health or Health Connect; idempotent by (source, external_id); readings outside 30-300 kg are skipped; returns created / updated / skipped |
| GET | `/body/weights?from=&to=` | Weights (newest first) and a 7-day trend of the morning weights (default 90 days, max 366) |
| GET | `/body/weights/sources` | Where weights come from: per source the count and the latest measurement |
| GET | `/integrations` | Accounts that can be connected directly: per provider `available` (set up on this server), `connected`, `last_sync_at` |
| POST | `/integrations/{provider}/connect` | `authorize_url` of the provider's sign-in page; it returns to the web app's `/connections/callback` |
| POST | `/integrations/{provider}/callback` | Finish connecting with `code` and `state` (only the user who started it; 422 if late or foreign), then the first sync (last year) |
| POST | `/integrations/{provider}/sync` | Bring in new data (`withings`: weights, `whoop`: workouts); within 10 minutes of the last sync returns `synced: false`; 409 `reconnect_required` if the provider refused the connection, 502 `provider_error` if it failed |
| DELETE | `/integrations/{provider}` | Disconnect (204); data already brought in stays |
| DELETE | `/body/weights/{id}` | Delete a weight (204); the profile keeps the newest one left. `PUT /profile` still sets the weight directly; the next measurement replaces it |
| POST | `/meals/entries` | Add a food with the nutrients of the portion (201); the day is the athlete's; plausibility checked (macros ≤ weight, kcal ≤ 9 per gram) |
| GET | `/meals/entries?day=` | One day of the food diary (default today) in the order eaten, with totals |
| DELETE | `/meals/entries/{id}` | Delete a diary entry (204) |
| GET | `/meals/daily?from=&to=` | Calories and macros per day with entries, oldest first (default 28 days, max 366) |
| POST | `/photos?kind=meal\|progress\|avatar` | Upload a photo as the raw JPEG, PNG or WebP body (max 10 MB, 413 above); stored shrunk to 1280 px with a 320 px thumbnail, without EXIF/GPS; a new avatar replaces the old one (201) |
| GET | `/photos?kind=&from=&to=` | Photos, newest first (default 90 days, max 366); `kind=avatar` without dates gives the current profile picture |
| GET | `/photos/{id}/image?size=full\|thumb` | The JPEG (never cached) |
| DELETE | `/photos/{id}` | Delete a photo and its files (204) |
| POST | `/photos/{id}/recognition` | The food on one of your meal photos: `{dish, items: [{name, grams}], provider}` (1-8 items; generic English names; grams are the model's estimate, 1-2000, rounded to 5; `provider` `dev` means a fixed development result). Needs the `health_data` and `food_photos_ai` consents (403 `consent_required`). The photo goes to the configured vision model shrunk to 768 px and re-encoded without metadata, with only a fixed prompt; nothing is stored or logged, the user adds the items they confirm through `POST /meals/entries`. 404 when recognition is off or the photo is not your meal photo, 429 `recognition_busy` while your previous request runs (a cancelled one may still be finishing), 503 `recognition_unavailable` when the model stays taken by others for 90 s, 502 `provider_error` ("Could not recognise the photo") when the model fails, answers unusably, answers with more than 64 KiB or takes longer than 90 s in all |
| GET | `/food-recognition/status` | `{enabled, provider_label}`: whether this server recognises food on meal photos, and who receives the photos (same labels as `ai_recipient`; null when off) |
| POST | `/coach/chat` | Ask the coach (single message, max 2000 characters). Without the current `health_data` or `ai_coach` consent: 403 `consent_required` with the missing `purpose` (`health_data` first), and no model is called; red-flag messages still get the Safety Guard's fixed reply |
| GET | `/privacy/consents` | Per purpose (`health_data`, `ai_coach`, `food_photos_ai`) `{purpose, granted, current, changed_at}` (`current`: granted for the purpose's current version; `changed_at` null when never decided), and `ai_recipient`: who receives the coach's task context (`none: answers come from the app itself`, `none: a model on this server`, `Anthropic (USA)`, the host name of an OpenAI-compatible server, or `the AI provider this server uses` when its URL has none; never the URL itself) |
| PUT | `/privacy/consents/{purpose}` | `{granted}` → the purpose's new state. Withdrawing `health_data` is 422 `validation_failed` (delete the account instead); giving it is allowed (accounts from before consents existed) |
| GET | `/privacy/export` | Everything stored about the account as one JSON file (`Content-Disposition: attachment; filename="buddy-coach-export-<date>.json"`): `account` (email, created_at), `profile` (with `locale`), `goals`, `checkins`, `workouts` (deleted ones too, with `deleted_at`), `weights`, `meals`, `photos` (metadata only: id, kind, day, width, height), `connections` (provider, created_at, last_sync_at), `consents` (every decision: purpose, granted, version, changed_at). Never the password hash, refresh tokens or a connection's tokens and sync cursor |
| POST | `/account/delete` | `{password}` → 204: the account and all its rows, photo files and connections are deleted for good. A wrong password is 403 `invalid_password` (not 401, so the client does not refresh) and changes nothing |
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
| `validation_failed` | 422 | A business rule failed (e.g. under 18, target weight in the wrong direction) |
| `unauthenticated` | 401 | Missing, invalid or expired token |
| `forbidden` | 403 | Authenticated but not allowed (reserved; not used yet) |
| `invalid_password` | 403 | The password confirming a sensitive action (account deletion) is wrong |
| `registration_closed` | 403 | This server takes no new accounts (`BUDDY_REGISTRATION_OPEN=false`); logins still work |
| `consent_required` | 403 | The user has not given the consent this needs; `purpose` names it (e.g. `ai_coach`) |
| `not_found` | 404 | Missing, or not yours |
| `payload_too_large` | 413 | Upload larger than the endpoint accepts (photos and FIT files: 10 MB) |
| `recognition_busy` | 429 | Your previous photo is still being recognised |
| `recognition_unavailable` | 503 | Food recognition is busy with other photos; try again in a minute |
| `provider_error` | 502 | A connected service or the vision model failed or answered unusably; trying again later may work |
| `conflict` | 409 | Duplicate (e.g. email already registered) |
| `internal_error` | 500 | Unexpected; details are only in the server logs (by `X-Request-ID`) |

Every response carries `X-Request-ID`; send your own to correlate client and server logs.
