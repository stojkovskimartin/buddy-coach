# ADR-0020: Changing the media key

- Status: accepted
- Date: 2026-12-22
- Amends: ADR-0013 (photos encrypted at rest), ADR-0017 (second factor)

## Context

`BUDDY_MEDIA_KEY` encrypts the photo files and, through derived keys, the authenticator secrets,
the conversations with the coach (ADR-0021) and the recovery codes' HMACs. Nothing else uses it: e-mail codes and attempt limits are under
`BUDDY_JWT_SECRET`, account connections under `BUDDY_INTEGRATIONS_KEY`. If it leaks, or its
holder changes, it must be replaceable without losing photos or locking users out.

## Decision

- **Two keys, each with an id:** `BUDDY_MEDIA_KEY` with `BUDDY_MEDIA_KEY_ID` (1 to 255, default 1)
  is used for every write. `BUDDY_MEDIA_KEY_PREVIOUS` with `BUDDY_MEDIA_KEY_PREVIOUS_ID` is only
  read and only set during a rotation. The API refuses to start with a previous key without its
  id (or the reverse), the same id or the same key twice, or, in production and staging, the
  development key as either. An empty setting means the default (id 1, no previous key). A refused
  setting's value is never printed: it may be a key in the wrong line.
- **The id is a hint, the GCM tag decides:** the named key is tried first, then the other
  configured one. A key changed without a new id labels what it writes with the old id; this way
  that still opens once both keys are configured, and the job corrects the id.
- **A reused id:** when an account's secret names the current id but the previous key opens it, the
  job gives the account's recovery codes the previous key's id too, in the same transaction. They
  carry no proof of their key; left alone they would count as done and later fail as wrong codes.
  When no previous key is configured and a secret names another id than the current key that opens
  it, the id setting is wrong: the job changes no secret and asks for the id back.
- **Photo files** already carry a key id byte (1 so far).
- **Authenticator secrets** start with a byte that was a format version, always 1, and is part of
  the authenticated data. That byte is the key id: stored secrets open unchanged with id 1, no
  migration.
- **Conversations with the coach** (`coach_turns`) are sealed the same way, message and answer each
  with its key id.
- **Recovery codes** cannot be hashed again without the codes. `identity_recovery_codes.key_id`
  (migration `0014`, 1 for existing rows) names the key for the job's counts; a
  code is compared with its HMAC under every configured key. The old key is needed until every
  old code is used or renewed, or the owner deletes the rest with
  `drop-old-recovery-codes`; those users keep the app and can make new codes in the settings. That
  command only deletes codes under the configured previous key, and only for accounts whose
  authenticator secret is already under the current one, so a wrong setting deletes nothing.
- **The job:** `python -m buddy_coach.maintenance rotate-media-key` re-encrypts photo files (a
  synced temporary file, the record checked again, `os.replace`, as for `encrypt-photos`) and
  re-seals the secrets, one account per transaction with its row locked, and the conversations, 100
  exchanges of one account per transaction, locked. It runs next to the
  live API and can be repeated or interrupted. It opens everything; "already" means
  the current id and opened by the current key. It prints counts, and ends by saying whether the
  previous key is still needed.
- **A missing key is never a wrong code:** when a photo, secret, conversation or recovery code needs a key that
  is not configured, the answer is a 500 and an error in
  the log (`photo_unreadable`, `totp_secret_unreadable`, `recovery_codes_unreadable`; an exchange
  with the coach is left out of the conversation and logged as `coach_turn_unreadable`), and the
  job reports a problem and exits with 1, as does `encrypt-photos` (so the deploy) for photos.
  What does not open is never overwritten. It opens again once every key that was in use is
  configured; what was written meanwhile needs the key it was written with, so after a mix-up set
  both keys, never only the old one.

## Alternatives considered

- **An id computed from the key:** no id to set, but files written so far carry 1 whatever their
  key, and two keys can share a one-byte id.
- **Trying each key without an id for the codes:** no migration, but nobody could tell when the
  old key is no longer needed.
- **Deleting old recovery codes in the job:** simplest, but silently removes a user's way back in.

## Consequences

- Backups made before a rotation need the old key: keep it for two months (the weekly backups
  live 57 days, docs/hosting.md, step 10).
- Code from before this ADR writes id 1 whatever the key: after a rotation, never go back to it.
- A rotation does not protect copies made before it: whoever has the old key and an old backup or
  disk can still read what is in it.
- One file that is damaged, not just under another key, also makes the job and every deploy
  exit with 1 (after the new version has started) until it is restored or deleted.
