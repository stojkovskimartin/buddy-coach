# ADR-0015: Connections hub

- Status: accepted
- Date: 2026-12-03
- Extends: ADR-0008 (direct account connections), ADR-0007 (phone health stores)
- Amended by: ADR-0026 (sleep and recovery: a kind that is off until chosen), ADR-0029 (trigger `auto`)

## Context

The athlete wants one place per data source: is it connected, did the last sync work, what came
in recently, and what should be imported. Direct accounts (ADR-0008) only had "connected" and the
last sync time; a refused token deleted the connection, so the app could not say "sign in again".
Polar, Oura, Garmin and Strava were asked for.

Provider terms, read on 2026-12-03:

- **Polar AccessLink** (API Limited License Agreement, 22 Aug 2025): free of charge "at the
  moment", OAuth 2 for any Polar Flow user, no clause on AI. Data may go to "external sources"
  only with the member's explicit permission (3.1.1), which the `ai_coach` consent is; on the
  member's request the token must be revoked and deleted (3.3). Tokens do not expire and come
  without a refresh token; a user is registered after the sign-in (`POST /v3/users`) and
  deregistered with `DELETE /v3/users/{id}`, which revokes the token. `GET /v3/exercises`
  lists the exercises uploaded in the last 30 days after registration.
- **Oura** (API and MCP Agreement, 8 Jun 2026): data used with a large language model may be
  processed only through Oura's MCP server, not the API (4(d)); Oura may charge for the API at any
  time (3(h)); no API data may be stored or cached by aggregators. An AI coach cannot use it.
- **Strava**: the API agreement forbids using Strava data in AI models (open decision since #43).
- **Garmin**: the Connect Developer Program is for approved business partners only.

## Decision

- **Status per connection**: `not_connected` (no row), `connected`, `error` (the newest sync run
  failed), `needs_reauth` (the provider refused the connection). A refused token no longer
  deletes the connection: it is marked `needs_reauth` and its stored tokens are blanked, so the
  history and the import choices stay; a sync answers 409 `reconnect_required` without calling the
  provider until the athlete connects again. `connected` in the API stays "usable" (connected or
  error).
- **Import choices**: each provider declares the data kinds it can import (`weights` for Withings,
  `workouts` for WHOOP and Polar). The connection stores the kinds the athlete switched off
  (`excluded_kinds`, empty = everything; future kinds of a provider are on by default). A sync
  never asks the provider when every kind is off (data minimisation) and drops the records of an
  excluded kind before they reach `body` or `workouts`. Switching a kind back on resets the
  cursor only when another kind of the provider stayed on (the cursor moved past the switched-off
  kind's records); after a full pause nothing was skipped, and reading again would bring back
  records the athlete deleted in the app. Sleep and
  HRV are not imported: no module stores them from devices yet (backlog).
- **Sync history**: `integrations_sync_runs` (connection, start time, trigger `connect` or
  `manual`, outcome `ok` / `failed` / `reauth`, created / updated / skipped counts, error code).
  Counts and codes only, never values, messages or provider responses. Recorded in the
  transaction that saves the cursor or releases the claim; a call refused by the 10-minute rule is
  not a run. Retention: the newest 50 runs per connection and none older than 90 days, pruned
  whenever a run is recorded; the runs go with the connection (foreign key, cascade) on disconnect
  and with the account (`erase_user`). The data export lists them per provider.
- **Endpoints**: `GET /integrations` (per provider: status, last sync, data kinds, imports, last
  error code), `PUT /integrations/{provider}/imports`, `GET /integrations/{provider}/runs`; connect,
  callback, sync and disconnect as before. Connect, callback and sync need the `health_data`
  consent (403 `consent_required`). "Sync now" keeps the 10-minute claim.
- **Revoking**: `ProviderClient.revoke` is called on disconnect, before an account is erased
  (`revoke_user`, after the account is blocked and outside the erase transaction) and, when a
  sign-in names another provider account than the stored one, for the old one (Withings and Polar,
  which name the account in the token answer). Polar deregisters
  the user, as its terms require. Withings revokes the grant (`POST /v2/oauth2`, `action=revoke`
  with the Withings `userid`, a nonce from `POST /v2/signature` `action=getnonce` and HMAC-SHA256
  signatures keyed with the client secret); the `userid` from the token answer is stored as
  `provider_user_id` (a sync's token refresh fills it in for connections made before); it needs no
  access token, so it runs even when the tokens were refused. WHOOP revokes the access token
  (`DELETE /developer/v2/user/access` with it; 204, or 401 when it is already invalid); an expired
  one is refreshed first, and if that fails the revoke is skipped and logged, never sent with an
  expired token. A client says which kind it is (`revoke_needs_token`).
  Revoking ends the provider user's grant to our client, so the same provider account connected to
  two Buddy Coach accounts loses both. It is best effort:
  a failure is logged by its type only and the connection is still deleted. The call runs with no
  row lock held.
- **Concurrent changes**: a sync remembers the token ciphertext it claimed the connection with;
  after fetching, it saves the cursor, releases the claim or marks `needs_reauth` only while the
  connection still holds that token, so a reconnect in between wins. A refresh that fails with a
  passing error is recorded as a failed run (status error) and changes nothing else.
- **Response size**: every provider call goes through `integrations/http.py`, which refuses an
  answer over 5 MB (by `Content-Length` or while streaming) as `provider_error`.
- **Polar** is a `ProviderClient` like the others (workouts only, `polar_client_id` /
  `polar_client_secret`, fake provider in development). The Polar user id from the token answer is
  stored for the deregistration (`provider_user_id`, in the data export and named in the privacy
  notice); the registration sends a random member id, never ours. Its cursor is the newest upload
  time seen (milliseconds), so a sync passes on only exercises uploaded since and does not count
  the whole 30-day window again.
- **Oura, Garmin, Strava** are shown as "not available" with the reason; Apple Health and Health
  Connect stay on the phone (ADR-0007): the web shows a QR code that opens the phone app
  (`buddycoach://`), where Today → Watch and scale connects them.

## Amendment (#78): revoking at Withings and WHOOP

Sources: Withings API reference (`developer.withings.com/openapi.yaml`, operations
`oauth2-revoke` and `signaturev2-getnonce`; "Sign your requests" in the developer guide) and
WHOOP's OAuth guide (`developer.whoop.com/docs/developing/oauth`, "revokeUserOauthAccess") with
WHOOP's published OpenAPI document (`DELETE /v2/user/access`, server
`https://api.prod.whoop.com/developer`). The revoke is described under Revoking above; tests use
scripted transports only.

## Consequences

- Migration 0011 adds three columns to `integrations_connections` and the runs table.
- A provider with several data kinds gets switches for free; a new kind needs only its entry in
  `PROVIDER_KINDS` and the gate in the service.
- Polar shows only exercises uploaded after the connection (its API's rule), so connecting does
  not bring in the past year as Withings and WHOOP do.
