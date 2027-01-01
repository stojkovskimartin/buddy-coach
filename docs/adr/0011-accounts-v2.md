# ADR-0011: Accounts v2 – e-mail verification, password reset by code, attempt limits

- Status: accepted
- Date: 2026-12-02
- Supersedes: ADR-0004

## Context

Sign-up answered 409 for a taken address (anyone could test whether an e-mail has an account),
there was no way to recover a forgotten password, and nothing limited password guessing on login
or account deletion. The public server therefore ran with `BUDDY_REGISTRATION_OPEN=false`
(ADR-0010). The phone app has no deep links, so a link in an e-mail cannot open it.

## Decision

- **Codes, not links:** 6-digit codes typed into the app, for verification and password reset.
  One active code per user and purpose (`identity_email_codes`, replaced by an upsert so parallel
  requests cannot collide), valid 15 minutes, burned after 5 wrong tries, a new one at most once a
  minute. Stored as HMAC-SHA256 of user, purpose and code. The code is only in the mail's body;
  subjects are neutral (lock screens show them).
- **Key:** derived from `BUDDY_JWT_SECRET` with a separate label (HMAC of the secret with
  `buddy-coach/email-codes/v1`, and `.../attempt-limits/v1` for the limiter), not a new setting:
  one secret less for the owner to generate and keep. Rotating the JWT secret only invalidates
  codes of the last 15 minutes and resets the attempt counts, which is acceptable.
- **Uniform sign-up:** `POST /auth/register` answers 202 `{status: "check_email"}` for new and
  taken addresses alike, with a password hash computed either way for equal timing. A taken
  verified address gets an "account already exists – reset your password?" mail and nothing
  changes. An **unverified** account takes the new sign-up's password and consent and gets a code:
  otherwise someone could sign up first with another person's address and, once the owner
  confirms it, log in with the password they chose (pre-registration takeover). For the same
  reason `POST /auth/verify` needs `{email, code, password}`: the code proves the inbox, the
  password the newest sign-up; any mismatch is the same 400 `invalid_code`. The apps keep the
  password typed into the sign-up or login form in memory for this step. `registration_closed`
  (403) is unchanged.
- **Login blocked until verified:** 403 `email_not_verified`, given only after a correct
  password, so it reveals nothing to someone without the password. `POST /auth/verify` returns
  tokens, so clients go straight in. Existing accounts were marked verified by the migration.
- **Password reset:** `forgot` always answers 202; `reset` sets the password, marks the address
  verified (the code reached it) and revokes every refresh token; access tokens already issued
  stay valid until they expire (15 minutes at most). It returns `{status: "ok"}`, an object so
  that 12.9 can answer `mfa_required` instead.
- **Attempt limits in PostgreSQL:** per IP address and per account for login, register, verify,
  resend, forgot, reset and account deletion (reset also has a daily cap of 20 per account), in
  fixed windows (`identity_rate_limits`: HMAC'd
  key, window start, count, upserted atomically). Never raw IP addresses or e-mails. Over the
  limit: 429 `too_many_attempts` with `Retry-After` until the window ends; no lockout. The IP
  address is `request.client.host`; uvicorn trusts forwarded headers from Caddy's fixed address
  only, and Caddy sets them itself. No Redis: one server, few users, and the table needs no new
  service.
- **No third-party CAPTCHA:** it would send visitors' data to Google or Cloudflare. A self-hosted
  proof-of-work challenge is possible later (backlog) if sign-up spam appears.
- **Mail:** a `Mailer` port in `core`: SMTP (aiosmtplib, STARTTLS or TLS), Mailpit in development,
  a file mailer for the end-to-end tests and a capturing one for tests. Mails are sent after the
  commit as background tasks, plain text in English or Macedonian. Production refuses to start
  with open registration and no real provider (Mailpit, localhost, no TLS or a localhost sender).
  Staging is held to the same rule. The provider is the owner's decision: an EU provider with a data processing agreement (for
  example Infomaniak or Brevo), not Gmail.
- **Clean-up:** accounts unverified for 7 days are deleted nightly (`purge-unverified`, with their
  consent records; they never had a token, so they hold nothing else). The delete repeats the
  condition (`... AND email_verified_at IS NULL RETURNING id`), and the consent goes only when a row
  came back, so an account confirmed while the job runs stays whole, and expired codes and
  ended windows go too (`purge-attempts`).
- **Web cookies** (tokens out of `localStorage`) come in a later PR (C, ADR-0014), the forgot and
  reset screens in PR B; this one adds the code step to sign-up on the web and the phone.

## Consequences

- An attacker can delay a victim's login by failing it 10 times per 15 minutes (the price of no
  lockout); the per-IP limit caps how many accounts one address can do that to.
- About 40 code guesses an hour reach one account (1 in 25,000 for a 6-digit code); for reset
  codes at most 20 a day.
- Timing: every register, verify, resend, forgot and reset path hashes or verifies a password where
  a real account would, and reads a code row (a random id for an unknown address). What remains is
  the difference between writing a code (with its commit) and only reading: about 5 ms as measured in the
  security review of #158, which many requests can tell apart. On "forgot" and "resend" nothing larger
  hides it, as they hash no password; the limits (5 an hour per address, 10 per IP address) make that
  slow. Accepted for now (backlog).
- Whoever signed up last with an unverified address sets its password, so a stranger can make the
  owner's first code fail (the owner signs up again); the stranger never gets in without the inbox.
- Sign-ups need a working mail provider; until the owner picks one, the public server keeps
  registration closed.
- The end-to-end tests turn the limits off (`BUDDY_ATTEMPT_LIMITS=false`; every browser comes from
  one address) and read codes from files; both settings are refused outside development and tests.
