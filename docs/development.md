# How work is done

The full rules are in [../CONTRIBUTING.md](../CONTRIBUTING.md) and [../AGENTS.md](../AGENTS.md).
This is the short version.

## Flow of every change

1. Branch from `main`: `feat/…`, `fix/…`, `chore/…`, `docs/…`, `refactor/…`.
2. Small commits with [Conventional Commits](https://www.conventionalcommits.org) messages,
   pushed to GitHub after every finished step (nothing is lost if a session ends).
3. Lint, types and all tests green locally, and the CI run on GitHub green.
   CI also checks the production deploy setup (scripts, Caddyfile, compose file, both images;
   docs/hosting.md, step 12).
4. An independent reviewer agent (`.claude/agents/reviewer.md`) reviews the diff; findings are fixed
   or tracked in `docs/backlog.md`. It records its verdict on the commit it read
   (`scripts/ship.sh review`), shown on the pull request as the status `review/agent`.
5. Merge into `main` with `scripts/ship.sh merge`, never by hand. It refuses unless, for the exact
   last commit, the branch contains the newest `main`, every CI check succeeded and the reviewer
   approved. A new commit starts from zero, so a feature reaches `main` only as it was tested
   together with the features already there.
6. `docs/PROGRESS.md` is updated with the merge.

## Code layout of a backend module

```
buddy_coach/<module>/
  domain.py      pure rules, no framework imports (checked by architecture tests)
  models.py      tables owned by this module (prefixed <module>_)
  schemas.py     request/response models
  repository.py  persistence (private to the module)
  service.py     use cases; the only entry point for other modules
  deps.py        FastAPI dependencies
  router.py      endpoints
  events.py      events the module publishes
```

Architecture tests (`tests/architecture`) fail the build if a module imports another module's
models or repository, or if domain or science code imports a framework.

## Adding a database change

```bash
cd services/api
uv run --env-file .env alembic revision --autogenerate -m "short description"
uv run --env-file .env alembic upgrade head
```

A test (`test_migrations_match_models`) fails if models and migrations drift apart.

## Updating the API client after a backend change

```bash
pnpm api:generate
```

This exports `openapi.json` (needs Python 3.13 or newer and uv, with `uv sync` done in `services/api`)
and regenerates the typed client. Commit both; TypeScript then
shows every app that needs updating, and CI fails if they were forgotten.
