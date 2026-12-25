# ADR-0032: Single-use OAuth state stored on the server

- Status: accepted
- Date: 2026-12-25
- Amends: ADR-0008 (OAuth state verification)

## Context

Previously, `POST /integrations/{provider}/connect` returned a signed JWT `state` carrying a
random `nonce` with a 10-minute expiry, and the callback verified only the signature, user,
provider, and expiry. Nothing on the server recorded or consumed the `nonce`, so replay protection
rested solely on the provider's one-time authorization code, and disconnecting while a sign-in
was open did not invalidate that pending sign-in.

## Decision

- Store pending OAuth state nonce hashes in `integrations_oauth_states` (migration `0021`, no FK
  to `identity_users` per ADR-0002, covered by `sweep_orphans` and `ConnectionRepository.erase`).
- Key the table by `(user_id, provider)` with upsert on `/connect`: at most one pending sign-in
  exists per account and provider, so repeated `/connect` calls without a rate limit cannot grow
  the table.
- Require `nonce` to be a non-empty string in the JWT claims (otherwise 422 `connection_expired`).
- In `finish()`, verify the JWT, check health-data consent, check provider availability, then
  atomically consume the matching unexpired nonce hash with `DELETE ... RETURNING` and commit
  before calling `client.exchange(code, now)`.
- Delete any pending state for `(user_id, provider)` on `disconnect()`.
- Delete expired rows inside the existing nightly `purge-attempts` maintenance job via
  `integrations.service.purge_expired_states`.

## Consequences

- Each OAuth `state` works at most once, even under concurrent callbacks.
- Starting a second sign-in for the same provider in another tab replaces the first state.
- Disconnecting invalidates any pending sign-in started before the disconnect.
