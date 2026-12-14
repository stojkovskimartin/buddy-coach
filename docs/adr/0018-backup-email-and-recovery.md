# ADR-0018: Backup e-mail and recovery after a lost phone

- Status: accepted
- Date: 2026-12-14
- Builds on: ADR-0011 (accounts v2), ADR-0017 (second factor)

## Context

With two-step login (ADR-0017) a user who loses the phone with the authenticator app and the
recovery codes is locked out; until now only the owner could remove the rows by hand on the
server. The owner decided (tracker 12.9, part 2): a verified backup e-mail address, and for total
loss an e-mail recovery after a 7-day wait with warnings to both addresses. The backup address is
for security notices and reset codes only: it never replaces the second factor and is never a
login name. No device list yet.

## Decision

- **Backup address** (`identity_backup_emails`: `user_id` primary key, `email`, `verified_at`,
  `created_at`). `PUT /users/me/backup-email` `{email, password[, code]}` → 202 stores it
  unconfirmed and mails a 6-digit code (`CodePurpose.BACKUP`, the rules of ADR-0011: HMAC, 15
  minutes, burned after 5 wrong tries) to that address; `POST /users/me/backup-email/verify`
  `{code}` → 204 confirms it; `POST /users/me/backup-email/remove` `{password[, code]}` → 204.
  While two-step login is on, adding and removing also need a code from the app or a recovery
  code (an intruder with a session and the password cannot add a mailbox of their own). It must
  differ from the account's address (422 `backup_email_same`); it is not unique (nothing is
  looked up by it, so another account may use it). A new address replaces the old one at once
  and is unconfirmed until its code arrives. Only a confirmed address gets mail.
- **Never a login name, never a factor.** Login and "Forgot password" look up the account's own
  address only; a reset code that reached the backup address leads to the same `mfa_required`
  step as one from the primary address.
- **Notices to both confirmed addresses:** two-step login on and off, a recovery code used, a
  recovery started, cancelled or completed, and every password reset (a new mail, "the password
  was changed"). Adding or replacing the backup address tells the account's address and the old
  confirmed backup address; removing it tells the account's address and the removed one.
  "Forgot password" sends the same reset code to both.
- **Recovery** (`identity_mfa_recoveries`: `id`, `user_id`, `requested_at`, `eligible_at`,
  `cancelled_at`, `completed_at`; a partial unique index keeps at most one open per account).
  The second-factor step (login or reset) offers "Lost your phone and recovery codes?":
  `POST /auth/mfa/recovery` `{mfa_token}` → 202 `{status: "recovery_pending", eligible_at}`.
  It needs a valid waiting step, so only after the password (or a reset code) and a confirmed
  address; anything else is 401 `mfa_expired`, so it tells nothing about accounts. The step stays
  usable. `eligible_at` is 7 days later; both addresses get the date and how to stop it. A second
  start while one is open answers the same date and sends nothing.
- **Cancelled by the owner:** any login or reset finished with the second factor, turning
  two-step login off, or `POST /users/me/mfa/recovery/cancel` (Settings, 204 also when none is
  open) cancels it, with a notice to both addresses.
- **Completed by a reset:** from `eligible_at`, `POST /auth/password/reset` with the e-mailed
  code alone removes the second factor (secret, recovery codes, challenges), sets the password,
  confirms the address, revokes every refresh token and marks the recovery completed; both
  addresses get a notice. Before `eligible_at` the reset answers `mfa_required` as before. The
  7-day "recently turned on" rule of ADR-0017 stays and closes an open recovery too.
- **Limits:** `mfa_recovery` 10 per IP and 3 per account per hour (each start mails both
  addresses); `backup_email` 10 / 5 per 15 minutes for adding, confirming and removing. Cancelling
  has no limit: it needs a session and mails only when a recovery (limited to start) was open.
- **Lock order:** every path that changes a recovery or the backup address takes the account's
  `identity_totp` row first (ADR-0017), so they queue there. Status and export read without
  locks.
- **Clock:** the identity service reads the time from `core.clock.utcnow`, so the tests freeze it
  around the 7-day edge.
- **Clients:** the second-factor step (web and phone) shows the recovery link, a short
  explanation, "Start the 7-day wait" and then the date (or, once it has passed, "choose Forgot
  password"). Settings (web) and Profile → Security (phone) show the backup address (masked,
  `a***@example.com`, in `GET /users/me/mfa` as `backup_email: {address, verified}`) with add,
  confirm, change and remove, and an open recovery (`recovery: {requested_at, eligible_at}`)
  with its date and "Cancel the request". The recovery codes screen after turning two-step login
  on names the 7-day reset window.
- **Data rights:** the export's account gains `backup_email {email, verified_at, created_at}` and
  `mfa_recoveries [{requested_at, eligible_at, cancelled_at, completed_at}]`, never a code;
  account deletion erases both tables. Migration `0013`.
- **No health-data consent needed:** the five endpoints are in the open identity router and in
  the architecture test's list (they protect the account, ADR-0016).

## Alternatives considered

- **Login plus an e-mailed code after the wait** (no new password): a second way to finish the
  same thing. The reset already proves the inbox and sets a password the attacker does not know;
  one path is less to secure and test.
- **Keeping the old backup address until a new one is confirmed:** a pending column and its own
  rules for little gain; the old address is told when it is replaced.
- **A shorter wait, or none with the backup address:** the backup address can receive reset
  codes, so without the wait an attacker with one inbox and the password could remove the second
  factor at once.
- **Starting a recovery from the e-mail address alone (no waiting step):** anyone could make the
  owner's inboxes fill with warnings; the waiting step limits it to someone with the password or
  a reset code.

## Consequences

- Whoever holds the password (or a reset code) and one inbox can remove two-step login after 7
  days if the owner ignores the warnings sent to both addresses for that week. That is the price
  of not locking out a user who lost everything; the warnings and the cancel button are the
  defence.
- A confirmed backup address can receive reset codes, so its inbox is as sensitive as the
  account's own: without two-step login it alone can set a new password (both addresses are
  told).
- The recovery links on the second-factor step are shown to everyone who reached it; they do
  nothing without the 7 days and the e-mailed code.
