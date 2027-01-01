# ADR-0037: Changing the account's e-mail address

- Status: accepted
- Date: 2027-01-01
- Extends: ADR-0011, ADR-0017, ADR-0018, ADR-0031

## Context

The e-mail address is the login name and the way back into the account ("Forgot password"). People
have the right to correct it, and lose mailboxes. But whoever changes it takes the way back with them:
someone at an open session who also knows the password could move the account to their own address.

## Decision

- **Two steps.** `PUT /users/me/email` needs a session, the password and, with two-step login on, a code
  from the app or a recovery code. It mails a 6-digit code to the new address (rules of ADR-0011: HMAC,
  15 minutes, burned after 5 wrong tries; limits as for the backup address). Nothing changes until
  `POST /users/me/email/verify` gets that code. The account's addresses (its own and the confirmed
  backup address) are told when it is asked for and when it is done, with what to do.
- **An address in use is never revealed.** One that belongs to another account, is being signed up or is
  reserved (below) gets the same answer, the same stored row and code, and one mail, which says that it
  cannot be used instead of giving the code. So only its inbox learns it. An address taken between the
  two steps makes the right code `invalid_code`; the unique index decides between two at once.
- **The previous address can undo it for 7 days** (`EMAIL_UNDO_WINDOW`). The notice sent there at the change
  holds a long code (50 bits, written like a recovery code). Entered under "Forgot password" ("I already have
  a code") with the previous address, it sets a new password, brings that address back and ends every session.
  The code is derived from the change with the server's key and stored nowhere; "Forgot password" with the
  previous address sends the same one again. The backup address is told of the change without the code.
- **Nobody can block the undo.** The shape of the typed code alone chooses the limit: a long one counts per
  IP address only and a wrong one burns nothing, because 50 bits cannot be guessed; six digits keep the limits
  of ADR-0011. So junk resets and junk requests for mails change nothing, and the answer tells nothing about
  the address. The second factor of an undo has an attempt limit apart from the one of logins, which
  somebody who knows the password could use up.
- **What the undo takes back.** A backup address added or confirmed less than 7 days before the change, or after
  it, is removed; one that is older stays and is named in the notice. Two-step login is judged as it was at
  the change: on for 7 days or more by then, the second factor is needed as for any reset; otherwise it is
  removed.
- **No second change in those 7 days** (409 `email_changed_recently`): a second one would replace the
  address that can undo the first. The previous address stays reserved: a sign-up with it gets the usual
  answer and a mail that names the date.
- **Every other session ends, this one stays.** It has just proven the password, the second factor and
  the new inbox; a forgotten or stolen session elsewhere has not.
- **An ended session cannot finish it.** An access token outlives its session by up to 15 minutes, so confirming
  checks under the account's lock that the session still has a usable refresh token. So do confirming a backup
  address, turning two-step login on and deleting the account. Turning two-step login on or off, a password reset
  and logging out one or all other devices also drop a change that waits, with its code.
- **What was under way ends.** Done, the change voids reset codes (they are in the previous inbox), waiting
  second-factor steps and an open recovery (asking proved the factor). A finished password reset drops a
  change that waits: that is what the first notice advises.
- **The backup address may become the address.** It is then no second address and is removed.
- **Locks:** every step takes the account's row first (ADR-0031), now also "Forgot password" and
  everything in the settings that checks the password. A sign-up looks for an account first and for a
  reservation second, so it sees a change committed in between.
- **Kept:** one row per account (`identity_email_changes`, migration `0029`): a change that waits for about
  a day, a done one 7 days, then the nightly `purge-attempts` removes it; that
  commits after each table, so it cannot deadlock with a request. It is in the export and goes with
  the account, which frees both addresses. Logs carry the user id only.

## Alternatives considered

- **Changing only after a wait of some days:** safe, but the owner of a lost mailbox waits, and a notice
  sent there helps nobody.
- **A code from the current address too:** impossible for someone who lost that mailbox.
- **A 6-digit undo code, sent when asked for:** it needs a count of wrong tries per address, and a stranger
  could use that count up every day until the 7 days are over. A long code in the notice gives the previous
  inbox nothing it could not ask for anyway.
- **Letting a confirmed change push out an unfinished sign-up:** it would delete another account from
  the identity module; the sign-up is gone after 7 days anyway.

## Consequences

- For 7 days whoever reads the previous mailbox can take the account back, as before the change. They need
  the second factor only if two-step login was on for 7 days at the change. The app says so before it.
- Changing `BUDDY_JWT_SECRET` voids the codes already mailed; "Forgot password" then sends the new one.
- A stranger's change that is noticed after 7 days can only be corrected by hand.
- Someone who passes the second factor and the password counts as the owner; the undo then asks the real
  owner for the second factor too, unless it was replaced after the change.
- An unfinished sign-up with an address blocks it for a change for up to 7 days.
