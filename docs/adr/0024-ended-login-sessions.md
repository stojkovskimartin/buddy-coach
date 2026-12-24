# ADR-0024: Rows of ended login sessions go when their token has expired

- Status: accepted
- Date: 2026-12-23
- Extends: ADR-0011, ADR-0014

## Context

Every login and every refresh (about each 15 minutes of use) stores a row in
`identity_refresh_tokens`: the hash of the token's id, when it expires and when and why it was
revoked. Nothing removed them before the account was deleted. The other short-lived rows of the
identity module (e-mailed codes, second-factor challenges, attempt windows, unconfirmed backup
addresses, closed recoveries) already go with the nightly `purge-attempts`; a used code or
challenge is deleted at once.

A revoked row is not useless: it is how a stolen token is noticed. A rotated token used again
after the 10-second grace finds its row, and every session of the account ends. Without the row
the server could only answer "not recognised", and the thief's newer session would live on.

## Decision

- `purge-attempts` also deletes refresh tokens whose `expires_at` is more than one day past,
  whatever their `revoked_at` and reason say. Being revoked alone is never a reason to delete.
- An expired token is refused by its signed expiry before its row is read, so a row past that
  moment can decide nothing any more: theft detection stays exactly as it was. The extra day
  covers a server clock that was set back.
- No own command, setting or timer, and no index: one more delete in a nightly job.

## Alternatives considered

- **Delete revoked rows after some days:** smaller tables, but a token stolen and used after
  those days would no longer end the family. Refused.
- **Delete by the reason (logout, reset):** used again, such a token ends the sessions today, too;
  a second rule would save few rows.

## Consequences

- A row lives at most the refresh lifetime (30 days, `BUDDY_REFRESH_TOKEN_TTL_DAYS`) plus a day
  and a night. An app open around the clock keeps about 3,000 small rows.
- The first run after the update deletes everything older at once.
