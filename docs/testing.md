# Testing

| Kind | Where | Needs | What it proves |
| --- | --- | --- | --- |
| Unit | `services/api/tests/unit` | nothing | engines, security, config, error handling, domain rules |
| Architecture | `services/api/tests/architecture` | nothing | module boundaries, pure engines |
| Agents | `services/api/tests/agents` | scripted LLM (some need Postgres) | agent limits, tool permissions, safety, routing, provider mapping |
| Integration | `services/api/tests/integration` | Postgres | endpoints, transactions, concurrency, migrations = models |
| Client | `packages/*/src/**/*.test.ts`, `apps/web/src/**/*.test.ts(x)` (Vitest), `apps/mobile/__tests__` (jest-expo) | nothing | API client auth and refresh, web and mobile screens, secure token storage |
| End-to-end | `apps/web/e2e` (Playwright, Chromium) | Postgres, Python 3.13 + uv, Node 22 + pnpm | every web feature clicked through in a real browser against the real API |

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
health-data consent and onboarding, login, daily check-in, goals, typed-in food, meal photos,
weight, progress charts and periods, the coach (AI consent, then the development coach's answer),
connections (fake Withings: connect, callback, sync, disconnect), settings (language, theme,
download my data, delete account) and the public privacy notice. Food search and barcodes need
Open Food Facts on the internet and are left out.

`apps/web/playwright.config.ts` starts everything itself:

- **API** on port 8100: `e2e/reset_db.py` creates the database if needed and migrates it down and
  up again (an empty database every run; it refuses a name without `e2e`), then uvicorn with
  `BUDDY_ENVIRONMENT=development`, the development coach, fake providers, a new integrations key
  and a temporary photo folder.
- **Demo athlete** `e2e@example.com` (`python -m buddy_coach.demo`), seeded in `e2e/global-setup.ts`
  for login and the progress charts. Every other test signs up its own new account, so tests never
  depend on each other.
- **Web app**: a production build (with its Content Security Policy) served by `vite preview` on
  port 4180, pointed at the API.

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
| `E2E_DATABASE_URL` | `postgresql+asyncpg://buddy:buddy@127.0.0.1:5433/buddy_e2e` | another Postgres; the name must contain `e2e` (it is wiped) |
| `E2E_CHROMIUM_PATH` | – | a Chrome or Chromium already installed, when Playwright cannot download its own (local runs only) |
| `E2E_API_PORT`, `E2E_WEB_PORT` | 8100, 4180 | when those ports are taken |

PowerShell: `$env:E2E_DATABASE_URL = "..."; pnpm e2e`. bash / zsh: `E2E_DATABASE_URL=... pnpm e2e`.

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request and every push to `main`:

- **Backend:** ruff, ruff format, mypy and the full pytest suite against Postgres 16.
- **Frontend:** `pnpm typecheck` and `pnpm test` for every workspace package.
- **Contract drift:** regenerates the API client and fails if it differs from the commit.
- **End-to-end (browser):** Postgres 16 as a service, `uv sync --locked`, `pnpm install`,
  `playwright install --with-deps chromium`, then `pnpm e2e`. On failure the page snapshots of the
  failed tests are printed to the job log (no report artifact yet, see [backlog.md](backlog.md)).

Actions are pinned to commit SHAs and kept current by Dependabot. CI must be green before a
merge (see [development.md](development.md)); enforcing this with branch protection is in
[backlog.md](backlog.md).
