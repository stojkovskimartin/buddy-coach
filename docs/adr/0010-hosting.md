# ADR-0010: Free hosting on one server

- Status: accepted
- Date: 2026-12-02

## Context

The owner wants Buddy Coach on the internet for himself and a few testers, with no budget. It
handles health data, so whatever runs must use HTTPS, keep secrets out of the repository, keep
logs short and without IP addresses, and have encrypted off-site backups that are known to
restore. The owner is a beginner: one machine and a written guide beat a managed platform he
would have to learn. Free platforms that sleep, cap databases at days, or host outside Switzerland
or the EU were left out.

## Decision

- **One server:** Oracle Cloud Always Free in `eu-zurich-1` (home region), an Ampere A1 VM with
  Ubuntu; fallback the 1 GB E2.1.Micro with 2 GB swap and the web image built on the laptop.
  The guide lists the facts to check at sign-up (limits, idle reclaim, card, capacity).
- **Docker Compose** (`infra/production/compose.prod.yml`) with three services: Caddy (the only
  one publishing 80/443; automatic Let's Encrypt certificates; serves the web app built into its
  image; passes `/api/*` unchanged), the API (one uvicorn worker, forwarded headers trusted from
  Caddy's fixed address only, no uvicorn access log), PostgreSQL 16 on an internal network.
  Memory limits per service; logs to journald, kept 14 days (daily journal files, nothing
  forwarded to syslog). An optional `ollama` profile (a pinned
  image version) runs a free model on the server.
- **Domain:** a free DuckDNS name. The domain is baked into the web build (API URL, CSP) and
  derives CORS and the OAuth callback, so a change means editing `.env` and redeploying.
- **Headers:** Caddy sends HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy` and the web
  app's CSP plus `frame-ancestors 'none'`; a web test keeps the header and `apps/web/src/csp.ts`
  identical.
- **Production refuses development setups:** besides the dev LLM, `BUDDY_ENVIRONMENT=production`
  refuses the development database password and non-https CORS origins. The compose file sets
  `production` itself.
- **Registration switch:** `BUDDY_REGISTRATION_OPEN` (default `true`); the server runs with
  `false` until Accounts v2 (12.8) brings e-mail verification and login limits. Registration then
  answers 403 `registration_closed`; existing accounts log in as before.
- **Backups:** nightly `pg_dump` plus a tar of the photos, encrypted with `age` to a public key
  (the private key lives only in the owner's password manager and on paper), uploaded with
  `rclone` to Backblaze B2 under a new name each time, with an application key that cannot
  delete. A key without delete can still upload over a name or hide a file, after which the
  lifecycle rules would delete it, so the bucket must have Object Lock with a default retention
  of at least 15 days (Compliance mode): no one can remove a backup in its first 15 days.
  Retention by the bucket's lifecycle rules: `daily/` 14 days, `weekly/` (Sundays, copied inside
  B2 from `daily/`) 8 weeks. If backups stop, the old ones still expire; the owner checks the
  bucket monthly. `deploy.sh` also dumps the
  database before every update, because migrations run when the API starts.
- **Restore drill:** `restore.sh` on the laptop downloads, decrypts and restores into a throwaway
  PostgreSQL container and checks rows per table and a file for every photo record.
- **Nightly jobs** (systemd timers): `python -m buddy_coach.maintenance purge-photos` (meal
  photos past retention, for every user), `purge-coach` (messages to the coach past retention,
  ADR-0021) and `sweep-photo-folders` (folders whose account no
  longer exists), then the backup.

## Consequences

- No high availability: a server or region outage means downtime until it is back or restored
  elsewhere from the backup. Oracle may reclaim idle free instances; the backup is the answer.
- Not included: e-mail sending, uptime monitoring and alerts (`docs/backlog.md`). The owner
  checks the timers and the restore drill by hand.
- Before the first deploy the owner chooses the AI provider (open decision in `PROGRESS.md`).
- Moving to a paid host later changes only the server steps: the compose stack, scripts and
  backups stay the same.
