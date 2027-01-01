# Running Buddy Coach

## 1. Just try it (Docker, any OS)

Needs [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Docker Compose 2.24 or newer).

```bash
git clone https://github.com/stojkovskimartin/buddy-coach.git   # or: git pull
cd buddy-coach
docker compose -f infra/docker-compose.yml up --build
```

| What | Where |
| --- | --- |
| Interactive API page | http://localhost:8000/docs |
| Health check | http://localhost:8000/health/ready |
| PostgreSQL (from your machine) | `127.0.0.1:5433`, user `buddy`, password `buddy`, database `buddy` |
| Test mailbox (Mailpit): sign-up and password-reset codes | http://localhost:8025; SMTP on `127.0.0.1:1025` (from other containers `mail:1025`) |

Walkthrough: README → "Try it in 5 minutes".

**Real AI answers.** By default the coach runs in development mode (real tools and engines,
no AI sentences). Put the settings of one option below in `infra/.env` for Docker, or in
`services/api/.env` for section 2 (both are git-ignored), then restart the API.

**Stop / reset.** `Ctrl+C` stops it. `docker compose -f infra/docker-compose.yml down -v`
also deletes the local database.

## 2. Develop the backend

Needs Python 3.13 or newer (CI and Docker use 3.15) and [uv](https://docs.astral.sh/uv/getting-started/installation/).

Works the same in PowerShell, bash and zsh (one command per line):

```bash
docker compose -f infra/docker-compose.yml up -d db mail
cd services/api
uv sync
cp .env.example .env
uv run --env-file .env alembic upgrade head
uv run --env-file .env uvicorn buddy_coach.main:app --reload
```

`uv sync` creates `.venv` with all dependencies. `.env.example` already points at the Docker
database on `127.0.0.1:5433`; set your own `BUDDY_JWT_SECRET` in `.env`. `--env-file` is needed
because neither uv nor Alembic reads `.env` by itself. Use `127.0.0.1`, not `localhost`, for the
database: on Windows `localhost` tries IPv6 first and every new connection waits about 2 seconds.
The API runs on http://localhost:8000/docs.

**E-mail.** A sign-up is finished with a 6-digit code sent by e-mail (also the password reset).
In development every mail goes to Mailpit (`mail` above): open http://localhost:8025 to read the
code. Without Mailpit running, sending fails (the log shows `mail_send_failed`) and the account
stays unconfirmed; `python -m buddy_coach.demo` needs no mail.

PyCharm: open the repo root, set the interpreter to `services/api/.venv`, mark
`services/api/src` as Sources Root and `services/api/tests` as Test Sources Root.

## Real AI answers

| Option | Cost | Your data |
| --- | --- | --- |
| Ollama or LM Studio on your computer | free | stays on your computer |
| Groq, Google Gemini or OpenRouter free tier | free, with rate limits | sent to the provider; free tiers may use it, check their terms |
| Anthropic | paid per use | sent to Anthropic |

**Free and local: Ollama.** Install it from https://ollama.com, then download a model that can
call tools (about 5 GB):

```bash
ollama pull qwen3:8b
```

```
BUDDY_LLM_PROVIDER=openai_compatible
BUDDY_LLM_BASE_URL=http://localhost:11434/v1
BUDDY_LLM_MODEL=qwen3:8b
```

When the API runs in Docker, use `http://host.docker.internal:11434/v1` as the URL; on Linux,
also start Ollama with `OLLAMA_HOST=0.0.0.0` so the container can reach it. On a computer with
less memory, `qwen3:4b` is smaller and faster but gives weaker answers.
LM Studio works the same way with `http://localhost:1234/v1` and the model name it shows.

**Free in the cloud.** Create a key in the provider's console and set:

| Provider | `BUDDY_LLM_BASE_URL` | `BUDDY_LLM_MODEL` (example) |
| --- | --- | --- |
| Groq (console.groq.com) | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` |
| Google Gemini (aistudio.google.com) | `https://generativelanguage.googleapis.com/v1beta/openai` | a Gemini Flash model from its model list |
| OpenRouter (openrouter.ai) | `https://openrouter.ai/api/v1` | a model whose name ends in `:free` |

```
BUDDY_LLM_PROVIDER=openai_compatible
BUDDY_LLM_BASE_URL=https://api.groq.com/openai/v1
BUDDY_LLM_MODEL=llama-3.3-70b-versatile
BUDDY_LLM_API_KEY=your-key
```

**Paid: Anthropic.**

```
BUDDY_LLM_PROVIDER=anthropic
BUDDY_ANTHROPIC_API_KEY=sk-ant-...
```

Small local models follow the coach's rules less reliably than large hosted ones; the safety
checks and the tools behave the same with every provider.

## Recognise food from photos

Off by default. With it on, each meal photo on the Food page (web and phone) gets "Recognise", and a
photo taken with "Recognise food from a photo" is recognised at once: a vision model names the dish and
the foods with estimated grams, common foods get average values, and you add them one by one or all
at once (others: found in Open Food Facts or typed in). The first time, the app asks for your consent and names
where the photo goes.

**Free and local: Ollama.** Download a vision model (about 6 GB):

```bash
ollama pull qwen2.5vl:7b
```

```
BUDDY_VISION_PROVIDER=openai_compatible
BUDDY_VISION_BASE_URL=http://localhost:11434/v1
BUDDY_VISION_MODEL=qwen2.5vl:7b
```

When the API runs in Docker, use `http://host.docker.internal:11434/v1` (on Linux, start Ollama
with `OLLAMA_HOST=0.0.0.0`). The first photo is slow while Ollama loads the model (up to a minute
on a laptop); later ones take a few seconds. Any OpenAI-compatible server with a vision model
works the same way (LM Studio, or a hosted one with `BUDDY_VISION_API_KEY`); a hosted one
receives the photos.

**Without a model:** `BUDDY_VISION_PROVIDER=dev` returns the same pasta dish for every photo, to
click through the flow (development and tests only).

## Demo data

To try every screen by clicking, create a demo athlete with four months of check-ins, workouts,
weigh-ins and meals (development only; the command refuses in production):

```bash
cd services/api
uv run --env-file .env python -m buddy_coach.demo
```

With Docker: `docker compose -f infra/docker-compose.yml exec api python -m buddy_coach.demo`.
Then log in with `demo@example.com` / `demo-password-2026`. Running it again leaves the existing
demo athlete as it is; `--email` creates another one (also the way out if a run stopped
halfway). Nothing is dated after the moment you run it.

## Clean-up and photo jobs

The server runs `encrypt-photos` on every deploy and the others every night, `sync-accounts` every hour
(docs/hosting.md); locally they run by hand in `services/api`
(`uv run --env-file .env python -m buddy_coach.maintenance ...`):

- `purge-photos` removes meal photos past `BUDDY_MEAL_PHOTO_RETENTION_DAYS` for every user
  (the API also removes a user's expired meal photos on their next upload).
- `purge-coach` removes messages to the coach and their answers past
  `BUDDY_COACH_RETENTION_DAYS` for every user.
- `purge-recovery` removes sleep and recovery values from devices older than 30 days for every user;
  saved check-ins stay.
- `sweep-photo-folders` removes photo folders whose account no longer exists.
- `sweep-orphans` deletes rows of every table with a `user_id` column whose account no longer
  exists (a request still running while the account was deleted); it prints the count per table.
- `purge-unverified` deletes accounts whose e-mail address was not confirmed within 7 days.
- `purge-attempts` deletes expired e-mail codes, second-factor challenges and login sessions (a day
  after they expired, ADR-0024) and attempt counts whose window has ended.
- `purge-jobs` deletes background jobs that were done or failed more than 14 days ago.
- `sync-accounts` syncs the connected accounts that are due (ADR-0029; on the server every hour). It
  prints how many accounts were `synced`, `not_due` (or not allowed: consent, choice, not seen lately),
  `left` for the next run, and how many failed per error code; exits with 1 on `internal_error`, whose type is on stderr.
- `encrypt-photos` encrypts photo files stored as plain JPEGs before encryption at rest and
  re-encrypts those of the previous media key, for photos that still have a record (files without one are left to the jobs above). Each file is
  written encrypted to a temporary file, synced and swapped in. Safe to repeat; it prints counts
  (`encrypted`, `reencrypted`, `already`, `skipped`, `unreadable`) and exits with 1 when a file is
  unreadable.
- `rotate-media-key` does the same, re-seals the authenticator secrets with the current media key
  and says whether anything still needs the previous one; exits with 1 when something opens with
  no configured key or the current id is wrong. Safe to repeat. Both name an unreadable photo file
  on stderr (`photo_unreadable`, user and photo ids).
- `drop-old-recovery-codes` deletes the recovery codes made with the previous media key, to finish
  a rotation; accounts whose authenticator secret is not under the current key yet are skipped,
  and it exits with 1 then.

Photos are encrypted with `BUDDY_MEDIA_KEY`. Development and tests use the fixed key in
`.env.example`; production and staging refuse it and refuse to start without their own key.
Change the key of a server only as in docs/hosting.md, "Changing the media key" (ADR-0020):
with a new id and the old key as the previous one, or photos and two-step login stop working.

## Connect a Withings account

Withings scales can send weights straight to Buddy Coach, without the phone app. The server needs
its own (free) Withings developer app:

1. Sign in at https://developer.withings.com, open the Developer Dashboard and create an
   application of type Public API. Callback URL: `http://localhost:5173/connections/callback`.
2. Generate the encryption key for the stored tokens:
   `uv run python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`
3. Add to `services/api/.env` (keep these values private; `.env` is never committed):
   ```
   BUDDY_INTEGRATIONS_KEY=<the key from step 2>
   BUDDY_WITHINGS_CLIENT_ID=<client id from the dashboard>
   BUDDY_WITHINGS_CLIENT_SECRET=<client secret from the dashboard>
   ```
4. Restart the API. In the web app, Connections → Accounts → Connect Withings.

Time asleep comes in too when sleep and recovery are chosen: before connecting, then the sign-in also
asks for the `user.activity` permission, or later in the hub, then Withings asks for it in a second
sign-in.

**WHOOP** works the same way for workouts: create an app at https://developer-dashboard.whoop.com
with the redirect URL `http://localhost:5173/connections/callback` and the scopes `read:workout`,
`offline`, `read:sleep` and `read:recovery` (the last two are asked for only when an athlete switches
on "Sleep and recovery"), then add `BUDDY_WHOOP_CLIENT_ID` and `BUDDY_WHOOP_CLIENT_SECRET` (the key from
step 2 is shared). WHOOP needs an active WHOOP membership on the account being connected.

**Polar** (workouts from Polar watches): sign in with a Polar Flow account at
https://admin.polaraccesslink.com, create an API client (free) with the redirect URL
`http://localhost:5173/connections/callback`, then add `BUDDY_POLAR_CLIENT_ID` and
`BUDDY_POLAR_CLIENT_SECRET`. Polar lists only exercises uploaded after connecting (its API's
rule), so the first sync brings in nothing older; sleep and HRV cover its last 28 days without another
sign-in; disconnecting deregisters the user at Polar.

Changing the key later disconnects every account; they connect again with one click. If the
Withings app already sends weights to Apple Health or Health Connect, use one of the two paths,
or each weigh-in appears twice.

### Webhooks and the background worker

A webhook (docs/api.md) only queues a sync; the worker runs it (ADR-0034). Locally no worker runs by
itself: queued syncs wait, one per account, until you start one in `services/api` with
`uv run --env-file .env python -m buddy_coach.worker` (Ctrl+C ends it after the job at work; `--once`
runs what is due and exits). Webhooks queue nothing while `BUDDY_AUTO_SYNC_HOURS` is 0. "Sync now" needs
no worker.

### Without keys: fake providers

To click through Connect and Sync without any developer app or internet, set in `.env`:

```env
BUDDY_INTEGRATIONS_KEY=<a key from step 2 above>
BUDDY_FAKE_PROVIDERS=true
```

and restart the API. Withings, WHOOP and Polar are then offered; "Connect" returns at once without
a provider page, and the first sync brings 30 days of made-up weigh-ins (Withings) or a run or ride
every other day (WHOOP, Polar). With "Sleep and recovery" switched on they also bring the last 14
nights; switched on only after connecting, WHOOP and Withings ask for a second sign-in first, like the real ones. Syncing again the same day updates those records. The API refuses to
start with this on unless `BUDDY_ENVIRONMENT` is `development` or `test`. Real keys, when set, win over the fake.

Fake data counts like real data (weight trend, targets, training load), so use the demo athlete
or a throwaway account. Its records have ids starting with `fake-`; to remove them:

```sql
DELETE FROM body_weights WHERE source = 'withings' AND external_id LIKE 'fake-%';
DELETE FROM workouts_sessions WHERE source = 'whoop' AND external_id LIKE 'fake-%';
-- nights: switch "Sleep and recovery" off, or disconnect the account
```

## Update after `git pull`

New code often brings new libraries and database tables, and a running API keeps the old code
until it is restarted. After every pull:

```bash
cd services/api
uv sync
uv run --env-file .env alembic upgrade head
uv run --env-file .env uvicorn buddy_coach.main:app --reload
```

and, for the web app, `pnpm install` in the repo root. With Docker:
`docker compose -f infra/docker-compose.yml up --build` (the `--build` matters).

If the app says "This needs a newer server", the API that runs is older than the app: do the
steps above. Reload web pages that were open during the update: they still run the old app.

## 3. Run the tests

Unit and architecture tests need no database:

```bash
cd services/api
uv run pytest
```

All tests, with the Docker database running. PowerShell:

```powershell
$env:BUDDY_TEST_DATABASE_URL = "postgresql+asyncpg://buddy:buddy@127.0.0.1:5433/buddy_test"
uv run pytest   # without --env-file: the tests bring their own settings
```

bash / zsh:

```bash
BUDDY_TEST_DATABASE_URL=postgresql+asyncpg://buddy:buddy@127.0.0.1:5433/buddy_test uv run pytest
```

Code quality (one per line):

```bash
uv run ruff check .
uv run ruff format --check .
uv run mypy
```

The test database is created and migrated automatically.

Frontend: `pnpm install` once at the repo root (Node 24 + pnpm 12; `corepack enable` picks the
pnpm version from `package.json`), then `pnpm test` for all
frontend tests (API client, web, mobile).

Browser end-to-end tests (API, web app and Chromium, started by the tests themselves, with the
Docker database running): `pnpm e2e`. Setup and options: [testing.md](testing.md#end-to-end-tests-browser).

## 4. Web and mobile apps

- **Web:** `pnpm --filter @buddy/web dev`, then open http://localhost:5173 (with the API running).
  The session is an httpOnly cookie for the API, so open the web app on `localhost` like the API
  (`VITE_API_BASE_URL`, default `http://localhost:8000`): `127.0.0.1` against `localhost` is another
  site, and the browser drops the cookie (you are logged out after each reload).
- **Mobile (iOS and Android), with the API running:** install Expo Go on your phone,
  `cp apps/mobile/.env.example apps/mobile/.env` and set `EXPO_PUBLIC_API_BASE_URL` there to
  your computer's Wi-Fi address (e.g. `http://192.168.1.20:8000`), then run
  `pnpm --filter @buddy/mobile start` and scan the QR code. Details: [apps/mobile/README.md](../apps/mobile/README.md).
  Health sync, also while the app is closed (ADR-0030), needs an installed build instead of Expo Go, built
  again after its native modules change. So do the reminders (ADR-0036), with their real icon and texts.

## Versions

The versions in use. An upgrade changes this table in the same branch.

| Part | Version | Set in |
| --- | --- | --- |
| Python | 3.15 in CI and the API image; the code supports 3.13 or newer (ruff and mypy check 3.13) | `.github/workflows/ci.yml`, `services/api/Dockerfile`, `requires-python` in `services/api/pyproject.toml` |
| uv | 0.13 in the API image; CI installs the newest | `services/api/Dockerfile` |
| FastAPI, Pydantic, SQLAlchemy, Alembic, uvicorn | 0.168, 2.14, 2.1, 1.20, 0.57 (all Python packages locked in `uv.lock`) | `services/api/pyproject.toml` |
| Node.js | 24 (LTS) | `.nvmrc`, `engines` in `package.json`, `infra/production/web.Dockerfile` |
| pnpm | 12.29 | `packageManager` in `package.json`; settings in `pnpm-workspace.yaml` |
| TypeScript | 5.9 (web, packages); 6.0 in the mobile app (Expo SDK 58) | each `package.json` |
| React | 19.3.0, one version for web and mobile, the one Expo SDK 58 expects | `overrides` in `pnpm-workspace.yaml` |
| Vite, Vitest, React Router, Playwright | 8.4, 5.1, 7.18, 1.66 | `apps/web/package.json` |
| Expo SDK (mobile) | 58 (React Native 0.88); align with `pnpm --filter @buddy/mobile exec expo install --fix` | `apps/mobile/package.json` |
| PostgreSQL | 16 | `infra/docker-compose.yml`, `infra/production/compose.prod.yml`, CI |
| Caddy (production web server) | 2.11 | `infra/production/web.Dockerfile` |
| Mailpit (development mail), Ollama (optional) | 1.35.1, 0.40.22 | `infra/docker-compose.yml`, `infra/production/compose.prod.yml` |

Upgrades not done yet, with the reasons: [backlog.md](backlog.md).

## Configuration reference

All backend settings are environment variables with the prefix `BUDDY_`
(see `services/api/src/buddy_coach/core/config.py`).

| Variable | Default | Notes |
| --- | --- | --- |
| `BUDDY_ENVIRONMENT` | `development` | `production` disables `/docs` and `/openapi.json` and refuses the dev LLM, the development database password, the development photo key and non-https CORS origins (the production compose file sets it, docs/hosting.md) |
| `BUDDY_DATABASE_URL` | `postgresql+asyncpg://buddy:buddy@localhost:5432/buddy` | the Docker database is on port 5433 (set in `.env.example`) |
| `BUDDY_JWT_SECRET` | – (required) | at least 32 characters |
| `BUDDY_ACCESS_TOKEN_TTL_MINUTES` | 15 | |
| `BUDDY_REFRESH_TOKEN_TTL_DAYS` | 30 | |
| `BUDDY_CORS_ORIGINS` | `http://localhost:5173` | comma-separated (a JSON list works too); the web app's origins, also when it is served from the API's own origin (production): web logins and the session cookie are refused from any other `Origin`. `*` is refused |
| `BUDDY_LLM_PROVIDER` | `dev` | `dev`, `anthropic` or `openai_compatible` (see "Real AI answers") |
| `BUDDY_ANTHROPIC_API_KEY` | – | required for `anthropic` |
| `BUDDY_LLM_MODEL` | `claude-sonnet-5-5` | required for `openai_compatible` |
| `BUDDY_LLM_BASE_URL` | – | required for `openai_compatible`, e.g. `http://localhost:11434/v1`; in production https unless the model is on this machine or a private network (e.g. `http://ollama:11434/v1`) |
| `BUDDY_LLM_API_KEY` | – | for `openai_compatible` providers that need a key |
| `BUDDY_VISION_PROVIDER` | `off` | `off`, `dev` (fixed result; development and tests only) or `openai_compatible` (see "Recognise food from photos") |
| `BUDDY_VISION_BASE_URL` | – | required for `openai_compatible`, e.g. `http://localhost:11434/v1`; in production https unless the model is on this machine or a private network |
| `BUDDY_VISION_MODEL` | – | required for `openai_compatible`, e.g. `qwen2.5vl:7b` |
| `BUDDY_VISION_API_KEY` | – | for vision servers that need a key |
| `BUDDY_MEDIA_DIR` | `./media` | where photos are stored, relative to the API's folder (Docker: the `media` volume at `/app/media`) |
| `BUDDY_MEDIA_KEY` | the development key | 32 random bytes in base64url that encrypt every photo file (AES-256-GCM); required in production and staging, which refuse the development key. Generate: `uv run python -c "import base64, os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())"`. Losing it loses every photo |
| `BUDDY_MEDIA_KEY_ID` | 1 | the id (1 to 255) stored with everything encrypted with `BUDDY_MEDIA_KEY`; a new key gets a new id |
| `BUDDY_MEDIA_KEY_PREVIOUS`, `BUDDY_MEDIA_KEY_PREVIOUS_ID` | – | the key before a rotation and its id, only read; set together, until `rotate-media-key` says nothing needs it |
| `BUDDY_MEDIA_READ_PLAINTEXT` | `true` | read photo files stored as plain JPEGs before encryption; set `false` once `encrypt-photos` reports `0 encrypted` (a plain file is then refused, 500 `photo_unreadable`) |
| `BUDDY_MEAL_PHOTO_RETENTION_DAYS` | 90 | meal photos older than this are removed; food entries stay |
| `BUDDY_COACH_RETENTION_DAYS` | 90 | messages to the coach and their answers older than this are hidden and deleted; the privacy notice says 90 days, so change both |
| `BUDDY_INTEGRATIONS_KEY` | – | Fernet key that encrypts connected accounts' tokens; needed for any direct account (see "Connect a Withings account") |
| `BUDDY_OAUTH_REDIRECT_URL` | `http://localhost:5173/connections/callback` | where providers send the browser back; https in production |
| `BUDDY_WITHINGS_CLIENT_ID`, `BUDDY_WITHINGS_CLIENT_SECRET` | – | from your Withings developer app |
| `BUDDY_WHOOP_CLIENT_ID`, `BUDDY_WHOOP_CLIENT_SECRET` | – | from your WHOOP developer app |
| `BUDDY_POLAR_CLIENT_ID`, `BUDDY_POLAR_CLIENT_SECRET` | – | from your Polar AccessLink API client |
| `BUDDY_POLAR_WEBHOOK_SECRET`, `BUDDY_WITHINGS_WEBHOOK_SECRET` | – | check the providers' webhooks: Polar's signature secret, and a random token of your own that ends the Withings callback address (`?token=...`). WHOOP uses its client secret. Unset: 503 |
| `BUDDY_AUTO_SYNC_HOURS` | 0 | off; 1 to 24: connected accounts sync by themselves about this often and the hub says so. 0 also ignores webhooks. Set it only where `sync-accounts` runs every hour (6 on the server, docs/hosting.md, step 12). "Sync now" always works |
| `BUDDY_AUTO_SYNC_PROVIDERS` | `whoop,polar` | the providers that may sync by themselves; the others sync only on request. `withings` only after Withings agreed (docs/hosting.md, step 14) |
| `BUDDY_FAKE_PROVIDERS` | `false` | stand-ins for Withings, WHOOP and Polar without keys or internet; development and tests only, needs `BUDDY_INTEGRATIONS_KEY` (see "Without keys: fake providers") |
| `BUDDY_REGISTRATION_OPEN` | `true` | `false` refuses new accounts (403 `registration_closed`); `true` in staging and production needs the SMTP settings below with a real provider and TLS |
| `BUDDY_SMTP_HOST`, `BUDDY_SMTP_PORT` | `localhost`, `1025` | the mail server; Mailpit in development (Docker: `mail`) |
| `BUDDY_SMTP_USER`, `BUDDY_SMTP_PASSWORD` | – | the provider's SMTP login |
| `BUDDY_SMTP_FROM` | `Buddy Coach <no-reply@buddy-coach.localhost>` | the sender; production needs a real address |
| `BUDDY_SMTP_TLS` | `none` | `none` (Mailpit only, refused in staging and production with open registration), `starttls` (587) or `ssl` (465) |
| `BUDDY_MAIL_BACKEND`, `BUDDY_MAIL_DIR` | `smtp`, `./mail` | `file` writes each mail as JSON into the folder instead (development and the end-to-end tests only) |
| `BUDDY_ATTEMPT_LIMITS` | `true` | `false` turns off the attempt limits (development and the end-to-end tests only) |
| `BUDDY_LOG_LEVEL` | `INFO` | logs are JSON lines |

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `port is already allocated` | Another app uses 8000 or 5433: stop it, or change the left port in `infra/docker-compose.yml` |
| `/health/ready` says database down | The `db` container is still starting; wait a few seconds |
| `jwt_secret must be at least 32 characters` | Set a longer `BUDDY_JWT_SECRET` |
| Pages or tests very slow on Windows | The database URL says `localhost`: use `127.0.0.1:5433` |
| "This needs a newer server" although the API was restarted | An older API container also listens on 8000 and the browser reaches it: `docker stop buddy-coach-api-1` |
| "This needs a newer server" on a page | The API runs older code: see "Update after `git pull`" |
| Coach answers "I cannot reach my coaching brain right now" with `openai_compatible` | The model server is not running: start Ollama (or LM Studio), or switch back to `dev` |
| Coach answers start with "(development coach)" | Expected without an API key; see "Real AI answers" |
| Integration tests are skipped | Set `BUDDY_TEST_DATABASE_URL` |
| Accounts says "Not set up on this server yet" | Set that provider's variables and the key, then restart the API (see "Connect a Withings account") |
