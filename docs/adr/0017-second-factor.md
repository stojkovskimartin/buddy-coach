# ADR-0017: Second factor – authenticator app (TOTP) and recovery codes

- Status: accepted
- Date: 2026-12-03
- Builds on: ADR-0011 (accounts v2), ADR-0013 (media key), ADR-0014 (web sessions)
- Numbering: 0015 is the connections hub, 0016 the enforced health-data consent.

## Context

A password is the only thing between a stranger and an account full of health data. Passwords are
reused and phished; the attempt limits (ADR-0011) slow guessing but do not help once a password
leaks. The owner wants an optional second factor (tracker 12.9), without SMS (costs money, SIM
swaps) and without a third-party service. This is part 1: an authenticator app and recovery codes.

## Decision

- **Optional, with a nudge:** two-step login is off by default. Settings (web) and the Profile
  screen (phone) show a short "Protect your account" card while it is off.
- **Login in two steps:** after a correct password and a confirmed address, an account with a
  confirmed authenticator answers `{status: "mfa_required", mfa_token, methods: ["totp",
  "recovery_code"], expires_in: 300}` instead of tokens; an account without one keeps the token
  answer, now marked `status: "ok"` (backward compatible). `POST /auth/mfa` (phone, tokens in the
  body) or `POST /auth/web/mfa` (web, Origin-checked, under the cookie path, the cookie set only
  here) finishes it with `{mfa_token, method, code}`. The service returns `TokenPair |
  MfaChallengeIssued`; each router maps it for its transport.
- **The challenge:** `mfa_token` is a JWT of type `mfa` (5 minutes, `sub`, `jti`; it is no access
  token) and a row in `identity_mfa_challenges` keyed by `sha256(jti)` with its purpose (`login` or
  `reset`), attempts and expiry. Single use; burned after 5 wrong codes; anything off (signature,
  expiry, used, burned, the other purpose, a blocked account) is 401 `mfa_expired`; a wrong code is
  400 `invalid_code`. Expired rows go with the nightly `purge-attempts`. Clients keep `mfa_token`
  in memory only.
- **Password reset:** with two-step login turned on at least 7 days ago, a correct e-mailed code
  is used up but nothing changes: the answer is `mfa_required`, the new password's Argon2 hash
  waits on a `reset` challenge, and `POST /auth/password/reset/mfa` sets it, confirms the address,
  revokes every refresh token and every waiting challenge, and clears the web cookie. Turned on
  less than 7 days ago (owner decision), the reset with the e-mailed code alone also removes it
  (secret, recovery codes, challenges) and sends the "turned off" mail: someone who took over an
  account and turned two-step login on cannot lock the owner out, and the "turned on" mail tells
  the owner to use "Forgot password" within 7 days. After 7 days the inbox alone is not enough.
- **TOTP (RFC 6238)** in `identity/totp.py`, our own code (about 40 lines; tested against the RFC
  6238 Appendix B and RFC 4226 vectors): SHA-1, 6 digits, 30-second steps, one step of drift either
  way, constant-time comparison of every candidate. Replay protection: the accepted step is stored
  (`last_used_step`, the row locked `FOR UPDATE`) and only a newer step is accepted: the newest
  matching step after `last_used_step` wins, so a code that two steps share is never refused
  because the older one was used. The
  secret is 20 random bytes in base32; the `otpauth://` link carries issuer "Buddy Coach" and the
  address as the label.
- **Storage:** the secret sealed with AES-256-GCM (a version byte, a random nonce, the user id as
  associated data, so a row copied to another user does not open) under a key derived with HKDF
  from `BUDDY_MEDIA_KEY` with the label `buddy-coach/totp/v1`. Recovery codes (10 × `xxxxx-xxxxx`,
  base32, 50 bits each) are stored as HMAC-SHA256 of user and code under a second sub-key
  (`buddy-coach/recovery-codes/v1`), compared in constant time, deleted when used. The media key
  and not `BUDDY_JWT_SECRET`: the media key lives outside the server and its backups (ADR-0013),
  so a leaked database dump reveals neither the authenticator secrets nor the recovery codes,
  even together with the JWT secret. (Whoever has the JWT secret can mint access tokens anyway;
  that is a separate risk this does not change.)
  "Has 2FA" is derived from a confirmed `identity_totp` row; there is no flag to keep in step.
  Migration `0012` (after the connections hub's `0011`) adds `identity_totp`,
  `identity_recovery_codes` and `identity_mfa_challenges`.
- **Managing it** (all with a bearer access token): `GET /users/me/mfa` `{totp,
  recovery_codes_left}`; `POST /users/me/mfa/totp` `{password}` → `{secret, otpauth_uri}` (403
  `invalid_password`, 409 `mfa_already_enabled`; replaces an unconfirmed secret);
  `POST /users/me/mfa/totp/confirm` `{code}` → ten recovery codes, shown once;
  `POST /users/me/mfa/totp/disable` `{password, code}` → 204; `POST /users/me/mfa/recovery-codes`
  `{password, code}` → ten new codes (the old ones stop working). Turning it off and new codes
  take a code from the app or a recovery code (six digits mean the app); 409 `mfa_not_enabled`
  while it is off. A second setup racing a confirmation never replaces a confirmed secret (the
  upsert only updates an unconfirmed row; otherwise 409).
- **Sessions end when it changes:** turning it on (confirm) and off revoke every refresh token of
  the account (reason `mfa_changed`): a session opened before the change cannot outlive it. The
  clients then log out and show "log in again" (web and phone); the access token already issued
  runs out within 15 minutes. This is simpler than handing the current client a new pair on a
  `/users/me` endpoint, which would need a web and a bearer variant each. New recovery codes keep
  the sessions.
- **Lock order:** for one account, always the `identity_totp` row first (`SELECT ... FOR
  UPDATE`), then its challenges, then its recovery codes; deletes follow those locks in the same
  order (challenges, codes, secret). Login, reset, turning off and new codes all take the TOTP
  row first, so two requests for one account never wait on each other in opposite orders, and
  the same app code sent twice at once logs in once.
- **No caching:** every `/api/v1/auth/*` and `/api/v1/users/me/mfa*` answer carries
  `Cache-Control: no-store` (tokens, `mfa_token`, the secret, recovery codes).
- **Limits:** `mfa` 30 per IP and 10 per account per 15 minutes (every attempt) plus 20 wrong codes
  per account per day (only failures count, so someone who logs in often is never shut out for a
  day); the account is the user id in the token; `mfa_manage` 10 / 5 per 15 minutes. Someone who already
  has the password gets about 20 guesses a day, each with three valid codes out of a million:
  about 1 in 16,000 a day.
- **No health-data consent needed:** every `/auth/*` and `/users/me/mfa*` endpoint lives in the
  open identity router (ADR-0016): protecting the account carries no health data, and a user
  who withdrew the consent can still log in and change two-step login. The architecture test
  `test_health_data_consent.py` pins them as open.
- **Defence in depth:** `POST /auth/verify` refuses (400 `invalid_code`) for an account with
  two-step login, so no code path issues tokens without the second factor.
- **Mails** (English and Macedonian, neutral subject "Buddy Coach security notice", never a code
  or secret): two-step login turned on; turned off; a recovery code was used, with how many are
  left. No mail for wrong codes (owner decision).
- **Data rights:** the export's account gains `two_factor: {totp, recovery_codes_left}`, never a
  secret, a code or a hash; account deletion erases the three tables (and still needs only the
  password, owner decision: whoever holds a session and the password may delete).
- **Clients:** the web shows a third login state (reusing the code field, with "Use a recovery
  code instead"), the same step after a reset, and a Settings card: password → QR code drawn in
  the page from `otpauth_uri` (the connections hub's `QrCode` component on `qrcode-generator`,
  an inline SVG with no inline styles, so the CSP is unchanged) and the key as text → first code → the recovery codes once, with
  "Download as .txt" and an "I have saved them" check before closing. The phone shows the same
  login step and a "Security" section on the Profile screen with the key, a button that opens the
  `otpauth://` link in an authenticator app on the phone, and Share for the codes. On Android any
  installed app can register the `otpauth://` scheme and so receive the secret from that button;
  the key shown for typing in is the safer way, and the screen offers both.

## Planned, not in this PR

- **Total loss** (phone and recovery codes gone): decided as e-mail recovery after a 7-day wait,
  with notices to the address during the wait; built in a later PR together with the verified
  backup e-mail. Until then the owner can remove a user's second factor by hand on the server
  (delete the user's rows in `identity_totp` and `identity_recovery_codes`).
- **Passkeys** (WebAuthn) later; passkeys in the phone app need a paid Apple developer account.
- **Device list** waits for an owner decision (backlog).

## Alternatives considered

- **A TOTP library (pyotp):** the algorithm is small and fully specified; our own code with the RFC
  vectors is less surface than a dependency, and replay protection is ours either way.
- **SMS codes:** cost per message, SIM-swap attacks, a phone number as new personal data.
- **Secrets under `BUDDY_JWT_SECRET`** like the e-mail codes: that secret sits in the server's
  `.env` and in every configuration copy; the media key is kept apart.
- **A session cookie for the half-done login on the web** instead of `mfa_token` in the body: the
  token is short-lived, single use and only in memory; a second cookie would need its own CSRF
  handling for no gain.

## Consequences

- Losing or rotating `BUDDY_MEDIA_KEY` disables every second factor: secrets no longer open (a
  500, logged with the user id) and recovery codes no longer match. Those users cannot log in until
  their rows are removed by hand; the key's safekeeping (ADR-0013) now matters for logins too.
- A user without the app and without codes is locked out until the total-loss recovery exists
  (above); the codes screen says so plainly.
- Accepting one step of drift either way gives an attacker three valid codes per 30 seconds;
  the limits above keep guessing impractical.
- For 7 days after turning two-step login on, the inbox alone can still remove it; that is the
  price of not letting an intruder lock the owner out, and the "turned on" mail says so.
- Turning two-step login on or off logs out every device, the current one too.
- Clients must handle `status` on login and reset answers; the old token fields are unchanged, so
  an older phone app keeps working for accounts without two-step login.
