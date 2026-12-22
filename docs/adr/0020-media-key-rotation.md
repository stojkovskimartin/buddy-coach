# ADR-0020: Changing the media key

- Status: accepted
- Date: 2026-12-22
- Amends: ADR-0013 (photos encrypted at rest), ADR-0017 (second factor)

## Context

`BUDDY_MEDIA_KEY` encrypts the photo files and, through derived keys, the authenticator secrets
and the recovery codes' HMACs. Nothing else uses it: e-mail codes and attempt limits are under
`BUDDY_JWT_SECRET`, account connections under `BUDDY_INTEGRATIONS_KEY`. If it leaks, or its
holder changes, it must be replaceable without losing photos or locking users out.

## Decision

- **Two keys, each with an id:** `BUDDY_MEDIA_KEY` with `BUDDY_MEDIA_KEY_ID` (1 to 255, default 1)
  is used for every write. `BUDDY_MEDIA_KEY_PREVIOUS` with `BUDDY_MEDIA_KEY_PREVIOUS_ID` is only
  read and only set during a rotation. The API refuses to start with a previous key without its
  id (or the reverse), the same id or the same key twice, or, in production and staging, the
  development key as either. An empty previous setting means none.
- **Photo files** already carry a key id byte (1 so far). Reading picks the key by it.
- **Authenticator secrets** start with a byte that was a format version, always 1, and is part of
  the authenticated data. That byte is the key id: stored secrets open unchanged with id 1, no
  migration.
- **Recovery codes** cannot be hashed again without the codes. `identity_recovery_codes.key_id`
  (migration `0014`, 1 for existing rows) names the key, and a code is checked with that key. The
  old key is needed until every old code is used or renewed, or the owner deletes the rest with
  `drop-old-recovery-codes`; those users keep the app and can make new codes in the settings.
- **The job:** `python -m buddy_coach.maintenance rotate-media-key` re-encrypts photo files (a
  synced temporary file, the record checked again, `os.replace`, as for `encrypt-photos`) and
  re-seals the secrets, one account per transaction with its row locked. It runs next to the
  live API and can be repeated or interrupted. It opens everything, also what is already under
  the current key, prints counts, and ends by saying whether the previous key is still needed.
- **A missing key is never a wrong code:** when a photo, secret or recovery code needs a key that
  is not configured, or the key was changed without a new id, the answer is a 500 and an error in
  the log (`photo_unreadable`, `totp_secret_unreadable`, `recovery_codes_unreadable`), and the
  job reports a problem and exits with 1. Nothing is overwritten: putting the key back repairs it.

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
- One file that is damaged, not just under another key, also makes the job exit with 1.
