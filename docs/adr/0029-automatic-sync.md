# ADR-0029: Connected accounts sync by themselves

- Status: accepted
- Date: 2026-12-25
- Extends: ADR-0008, ADR-0015 (connected accounts), ADR-0010 (hosting), ADR-0026 (sleep and recovery)
- Amended by: ADR-0034 (webhooks queue a sync under the same rules)

## Context

Last night's sleep is wanted in the morning's check-in, and nobody likes to press "Sync now" first.
The server is one small free machine with one API process; its jobs are commands started by systemd
timers. WHOOP allows 100 requests a minute and 10,000 a day per app, Withings 120 a minute. Withings'
terms (13.2) allow calls only for an action of the user or an identified functional need, not
polling without a purpose.

## Decision

- **Job.** `python -m buddy_coach.maintenance sync-accounts`, started every hour by `buddy-sync.timer`.
  An account is due `BUDDY_AUTO_SYNC_HOURS` after its last sync, whoever started it. The default
  is 0, off: the hub tells athletes that accounts sync by themselves, so the owner turns it on (6 is
  meant) together with the timer.
- **Providers.** `BUDDY_AUTO_SYNC_PROVIDERS` names those that may take part: WHOOP and Polar. Withings
  only when the owner adds it, once Withings has answered whether this is a functional need
  (docs/hosting.md, step 14).
- **Who.** Active accounts with the current health-data consent, a connection that works and at least
  one chosen kind that the sign-in covers. All others are not asked, and nothing is recorded for them.
- **Only for athletes who use the app.** Seen in the last 14 days, for Withings in the last 3. The
  purpose is that the check-in, the targets and the coach have current data when the athlete opens
  the app; for somebody who does not open it there is none, and it is data minimisation too. For
  Withings the short limit ties the calls closely to that use.
  "Seen" is the issue time of the newest refresh token (every use of an app renews it), worked out from
  its expiry, so nothing new is stored about the athlete.
- **One at a time.** A run holds a Postgres advisory lock on a connection of its own; a second run ends
  at once, and a crash frees the lock. Accounts follow one another, longest not tried first, with 5
  seconds in between. A provider that answers "too many requests" is left alone until the next run.
- **Limits.** No account is started later than 20 minutes into a run, and each step at a provider
  (token, records, sleep) may take 2 minutes. The next run goes on with the accounts left.
- **Errors.** After a failed sync the next automatic one waits 1 hour, then 2, 4 and so on up to 24. The
  streak is read from the sync history. When only the sleep fails, the rest came in and the usual
  interval stays. An error of one account is recorded there and the next account follows.
- **Same sync as "Sync now".** Row lock, 10-minute rule, token rotation and cursor are those of ADR-0008
  and ADR-0015, so both can meet without reading twice. A sync that was cut off has moved no cursor and
  left no run: it is due again in the next run and starts from the same place.
- **What is shown.** The history names these runs "Automatic" (`auto`); its limits stay (50 runs, 90
  days). `GET /integrations` gives each provider's `auto_sync`, and the hub says how often. The job's log
  holds counts and, for an error on our side, its type; no account and no text.

## Alternatives considered

- *A task inside the API process:* it would compete with requests, and restarts and later a second
  worker would need the same lock anyway.
- *Webhooks:* the better way at Withings and WHOOP, but a public endpoint, signatures and
  subscriptions per account. They come on top of this job (ADR-0034), which stays for what they miss.
- *A column for the last use and one for the next sync:* the login sessions and the history already say
  both.

## Consequences

- The hub's text follows the setting, not the timer: without the timer
  `BUDDY_AUTO_SYNC_HOURS` stays 0.
- The history of an account at the default interval reaches back about 12 days instead of 90.
- "Sync now" within 10 minutes of an automatic sync answers that it has just synced, unless a kind was
  switched on that was not read in these 10 minutes: then that kind alone is read. `recent_kinds` on the
  connection remembers what was read, so switching off and on again never reads a kind twice in that time.
- Changing `BUDDY_REFRESH_TOKEN_TTL_DAYS` shifts "seen" until each athlete's next use. When it is
  shortened, an older session can look more recent than it is by up to the difference.
- If the process dies between a provider's new token and its commit, the athlete signs in again, as
  with "Sync now".
