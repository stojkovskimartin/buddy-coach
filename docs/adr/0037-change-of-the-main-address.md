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
- **The previous address can undo it for 7 days** (`EMAIL_UNDO_WINDOW`): "Forgot password" with the
  previous address sends it a code of its own, and that reset sets the password, brings the address
  back and ends every session. No long-lived code or link, no new screen. It also removes a backup address
  added or confirmed since the change was asked for. Two-step login is judged as it was at the change:
  on for 7 days or more by then, the second factor is needed as for any reset; otherwise it is removed.
- **No second change in those 7 days** (409 `email_changed_recently`): a second one would replace the
  address that can undo the first. The previous address stays reserved: a sign-up with it gets the usual
  answer and a mail that names the date.
- **Every other session ends, this one stays.** It has just proven the password, the second factor and
  the new inbox; a forgotten or stolen session elsewhere has not.
- **What was under way ends.** Done, the change voids reset codes (they are in the previous inbox), waiting
  second-factor steps and an open recovery (asking proved the factor). A finished password reset drops a
  change that waits: that is what the first notice advises.
- **The backup address may become the address.** It is then no second address and is removed.
- **Locks:** every step takes the account's row first (ADR-0031), now also "Forgot password" and
  everything in the settings that checks the password. A sign-up looks for an account first and for a
  reservation second, so it sees a change committed in between.
- **Kept:** one row per account (`identity_email_changes`, migration `0029`): a change that waits for about
  a day, a done one 7 days, then the nightly `purge-attempts` removes it. It is in the export and goes with
  the account, which frees both addresses. Logs carry the user id only.

## Alternatives considered

- **Changing only after a wait of some days:** safe, but the owner of a lost mailbox waits, and a notice
  sent there helps nobody.
- **A code from the current address too:** impossible for someone who lost that mailbox.
- **An undo link or code in the notice, valid for days:** a secret that lies in an inbox for a week.
- **Letting a confirmed change push out an unfinished sign-up:** it would delete another account from
  the identity module; the sign-up is gone after 7 days anyway.

## Consequences

- For 7 days whoever reads the previous mailbox can take the account back, as before the change. With
  two-step login they also need the second factor. The app says so before the change.
- A stranger's change that is noticed after 7 days can only be corrected by hand.
- Someone who passes the second factor and the password counts as the owner; the undo then asks the real
  owner for the second factor too, unless it was replaced after the change.
- An unfinished sign-up with an address blocks it for a change for up to 7 days.
