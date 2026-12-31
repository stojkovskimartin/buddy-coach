# ADR-0034: Webhooks queue a sync, a worker runs it

- Status: accepted
- Date: 2026-12-31
- Amends: ADR-0029 (accounts sync by themselves)

## Context

Withings, WHOOP and Polar can tell the server that an account has new data. The provider waits for
a quick answer, may send many notifications at once and may send one again. A sync takes seconds to
minutes and may run at most once every 10 minutes per account. Done inside the request, slow syncs
hold database connections that the app needs, and a notification within the 10 minutes is lost.

## Decision

- **The request only queues.** `POST /integrations/{provider}/webhook` checks the signature or token,
  finds the connections by the provider's user id, adds one job `integrations.sync_account` per
  connection to `background_jobs` and answers 200, whether the account exists or not. The job holds
  our user id and the provider's name, never what the provider sent.
- **When.** Now, or 10 minutes after the account's last sync. If another sync came first when the job
  runs, it is queued again for the end of those 10 minutes.
- **One waiting job per account** (dedupe key). A job gives up its key when it starts, so a
  notification that arrives while it runs gets a job of its own.
- **The rules of ADR-0029 apply**, checked when the job runs: the consent, a usable connection with a
  chosen kind, the last use of the app, `BUDDY_AUTO_SYNC_PROVIDERS`, and the wait after failures. Only
  the interval does not apply. `BUDDY_AUTO_SYNC_HOURS=0` means off for webhooks too: ADR-0029 calls 0
  "off" because the hub tells athletes whether accounts sync by themselves. Nothing is queued then.
- **Failures.** A failed sync is in the account's history and is left to the hourly run, with its
  growing waits; the job does not try again by itself.
- **Worker.** `python -m buddy_coach.worker --once`, started every 5 minutes by `buddy-worker.timer`
  inside the API container, so the small server needs no further container. Results are fenced: a
  worker that took longer than 15 minutes and lost its job to another one changes nothing.

## Replays

WHOOP signs a timestamp, and notifications older than 5 minutes are refused. Polar's signature covers
the body only and Withings has only our token in the address, so an old notification of theirs can be
sent again at any time. It carries no data into the app; the waiting job and the 10-minute rule limit
the damage to one sync per account every 10 minutes.

## Alternatives considered

- *Background tasks of the API process:* they hold the request's database connection until they end, and
  are lost on a restart.
- *Redis or another queue:* one more service on a server with 1 GB; Postgres is there.
- *A resident worker container:* faster than 5 minutes, but memory the small server does not have.

## Consequences

- New data arrives within about 5 minutes instead of within `BUDDY_AUTO_SYNC_HOURS`, at the latest 10
  minutes after the previous sync plus that.
- Without a worker (development, or the timer not enabled) jobs wait, one per account; the hourly run
  and "Sync now" work as before.
- WHOOP notifications do not start a sync: we do not know WHOOP's user id of a connection. Its profile
  call needs the scope `read:profile` (name and e-mail), which we do not ask for. WHOOP accounts sync
  hourly when due.
- The worker does not pause between accounts as the hourly run does. With many accounts at one provider
  its limit per minute can be reached; those accounts then wait as after any failure.
