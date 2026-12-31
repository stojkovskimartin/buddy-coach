# ADR-0008: Direct account connections

- Status: accepted
- Date: 2026-11-19
- Amended by: ADR-0029 (accounts also sync by themselves), ADR-0032 (single-use OAuth state),
  ADR-0034 (webhooks and the job queue)

## Context

Some devices do not reach the phone's health store, and some athletes want their data without
the phone app (ADR-0007). Vendors offer cloud APIs with OAuth 2. Withings (smart scales) is open
to any developer for free, and so is WHOOP (workouts); Strava and Polar follow, Garmin and
Google Health are gated.

## Decision

- Module `integrations` owns one connection per user and provider: OAuth tokens encrypted with
  Fernet (`BUDDY_INTEGRATIONS_KEY`), the provider's "changed since" cursor and the last sync time.
  A provider is offered only when the operator set its client id and secret and the key.
- OAuth returns to the web app (`/connections/callback`), which posts `code` and `state` to the API
  with the athlete's own bearer token. `state` is a signed, 10-minute token naming the user and
  provider, so a code is only ever linked to the account that started the sign-in. The redirect
  URL comes from configuration only; it must be https in production.
- Sync is on demand ("Sync now", and once right after connecting), each kind of data at most every 10 minutes
  (Withings' polling rule). A row lock serialises syncs, so a rotated refresh token is never used
  twice; the claim and any new token are committed before data is fetched, and the cursor is
  saved only after every page was imported. The first sync brings in the last year.
- Data goes through the owning module's service (weights through `body`, workouts through
  `workouts`), with the provider as its source, so imports stay idempotent by (source,
  external_id). Unusable records (guests on the scale, dates in the future, implausible values)
  are left out and counted as skipped, so one bad record never blocks a sync.
- Each provider client (`ProviderClient`: authorize URL, code exchange, refresh, pull) owns its
  paging and the meaning of its cursor: Withings' own "changed since" time; for WHOOP, which has
  none and rescores workouts for a while, the time of our last sync, read again from 7 days
  before it.
- A refused token asks the athlete to connect again (409 `reconnect_required`); since ADR-0015 the
  connection is kept as `needs_reauth` with blanked tokens. Other provider failures are 502
  `provider_error` and change nothing but the sync history.
- A device that also writes to Apple Health or Health Connect would be counted twice; the
  Connections page tells the athlete to use one path per device.
- For development without keys or internet, `BUDDY_FAKE_PROVIDERS` puts a `FakeClient` behind
  every provider without real keys: its consent page is the callback page itself (``state`` is
  still signed and checked), and it pulls deterministic data per day with ids `fake-<day>`. The
  settings refuse it outside development and tests.

## Consequences

- This decision left webhooks, background sync, revoking at the provider on disconnect and
  cross-source duplicates for later; the ADRs above and ADR-0015 say what came since.
- Each provider is a small client next to the module's service; the module grows per provider
  without a plugin framework.
