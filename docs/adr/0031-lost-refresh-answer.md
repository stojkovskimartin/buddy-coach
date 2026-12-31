# ADR-0031: Recover once from a lost token-refresh answer

- Status: accepted
- Date: 2026-12-25
- Extends: ADR-0014, ADR-0024, ADR-0030

## Context

Refresh tokens rotate on every use, and a rotated token used again after the 10-second
parallel-refresh grace (`REFRESH_REUSE_GRACE`) revokes every session of the account as likely
theft. On mobile (especially background sync, ADR-0030) or flaky networks, the server can commit
the new token `T2` and mark `T1` as `rotated`, then the connection drops or the OS kills the app
before `T2` is written to Keychain. When the client later retries `T1`, every device is logged out
even though `T2` was never used.

## Decision

- **Link successors to their parent.** `identity_refresh_tokens` gets a nullable, indexed
  `parent_id` pointing to the rotated token it replaced (`ON DELETE SET NULL`, migration `0020`).
  No raw token or response is stored on the server.
- **One recovery while every successor is still unused.** When `T1` has `revoked_reason = "rotated"`
  and comes back within `REFRESH_RECOVERY_WINDOW` (48 hours of `T1.revoked_at`), its children are
  locked in id order (`SELECT ... FOR UPDATE`). If there is at least one child and every child is
  still active (`revoked_at IS NULL`), the unused children are marked `revoked_reason = "superseded"`,
  a new token `T3` is issued with `parent_id = T1.id`, and `refresh_token_recovered` is logged
  (user id only). `T1.revoked_at` is unchanged, so the 48-hour window never resets.
- **Parallel grace stays safe.** Within `REFRESH_REUSE_GRACE` (10 s) of `T1.revoked_at` (with all
  children active) or of a `superseded` child's `revoked_at` (with all other children active), a
  second concurrent tab receives a sibling token without revoking the family. If any child was
  revoked for another reason (`logout`, `reset`, `mfa_changed`, `deleted`, `reuse`), even inside
  the 10-second grace, recovery is refused.
- **Theft detection remains strict.** Using a `superseded` token, retrying `T1` a second time
  after recovery grace, retrying after 48 hours, or retrying after any successor was rotated
  releases the row locks (`ROLLBACK`, preventing deadlocks with concurrent account-wide revocations),
  revokes every active session of the account, logs `refresh_token_reuse`, and answers 401.
- **A session has an id of its own.** `session_id` (migration `0027`) is the id of the login's first
  token and is copied to every successor, siblings from the parallel grace and the recovered
  token included. The access token's `sid`, the device list and remote logout use it: a session is listed
  once and ends as a whole, and a tab whose access token is from before another tab's refresh
  still means its own session. An access token from before the migration names a token's row; it is
  looked up to its session.
- **The account's row is locked first.** An ending that only locks the tokens it can see misses the
  successor a refresh in flight has not committed. So every path that makes or ends sessions
  first locks the `identity_users` row (`FOR NO KEY UPDATE`), then reads the password, the
  account's state, two-step login and the tokens. A login that overlaps a password reset either is ended by it
  or is checked against the new password. The nightly clean-up takes no account row; that is why theft
  detection still releases its token rows before it revokes.
- **Logout propagates to unused successors.** Logging out with a `rotated` token also revokes any
  still-active children with `revoked_reason = "logout"`.

## Alternatives considered

- **Caching `T2` under an idempotency key:** requires storing raw or encrypted refresh tokens on
  the server and changes the client/API contract. Refused.
- **Allowing more than one recovery retry or no time window:** delays theft detection if an
  attacker steals `T1` and replays it on an idle device. Refused.
- **Only `replaced_by_id`:** cannot represent multiple children created by parallel-tab grace.

- **Taking the session from the parent chain on every request** instead of a column: a recursive
  query over up to 3,000 rows, and the chain breaks where the nightly clean-up removed a parent.
- **Repeating the revocation until it finds nothing:** a login or refresh can still commit after
  the last look.

## Consequences

- Requests that log in, refresh or end sessions for one account run one after another; a login
  holds the lock while the password is checked. Other requests are not affected.

- A single lost refresh response no longer logs out every device.
- If an attacker steals `T1` after the victim already rotated `T1 -> T2` (with `T2` unused), the
  attacker can obtain one `T3` within 48 hours; the victim's next refresh with `T2` hits
  `superseded`, detects theft, and revokes every session.
- Pre-migration rotated tokens and rows whose children were purged fail closed (no recovery).
