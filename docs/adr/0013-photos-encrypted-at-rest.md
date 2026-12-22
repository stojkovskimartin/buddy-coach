# ADR-0013: Photos encrypted at rest

- Status: accepted
- Date: 2026-12-03

## Context

Meal, progress and profile photos are health data and the most personal files the server holds.
They lie as JPEGs on a Docker volume that ends up in server snapshots, in the nightly backups
and, later, perhaps in an object store. Disk encryption of the free server is not under our
control. Uploads had no limit per user, so one account could fill the disk or keep the server
busy decoding images.

## Decision

- `EncryptedPhotoStorage` wraps `LocalPhotoStorage` (the `PhotoStorage` protocol stays; the
  services do not change): every file is encrypted with AES-256-GCM (`cryptography`'s `AESGCM`)
  under `BUDDY_MEDIA_KEY`, with associated data `"<user_id>/<photo_id>/<size>"`. File format:
  `BCE1`, a key id byte (`BUDDY_MEDIA_KEY_ID`, ADR-0020), a random 12-byte nonce, ciphertext and tag. Deleting and listing are
  unchanged.
- The key is 32 random bytes in base64url. Development and tests use a fixed key from
  `.env.example`; production and staging refuse to start without their own key. A key is never
  generated at startup and nothing is ever written unencrypted.
- Files from before encryption are plain JPEGs (`FF D8 FF`) and are still read, logged as
  `photo_plaintext_read` with the user id only, while `BUDDY_MEDIA_READ_PLAINTEXT` is on (the
  default); `python -m buddy_coach.maintenance encrypt-photos` (run by every deploy) encrypts
  those whose record exists, through a synced temporary file and `os.replace`, checking the
  record again just before. Once it reports 0 encrypted the owner turns the setting off, and a
  plain file is refused like a file that does not decrypt (500 `photo_unreadable`, logged with
  the user and photo ids). The fallback code goes in a later PR.
- The media key is kept with the age private key (password manager and paper), never next to
  the backups; the restore drill asks for it and decrypts up to five random photos, at least one
  of which must be encrypted. `deploy.sh` refuses to deploy without it in `.env`.
- Uploads are counted from the photo records before the body is read: per day in the user's
  time zone 20 meal, 5 progress and 10 avatar photos, and 2000 photos per account (meal photos
  past the retention period not counted); above that 429 `photo_quota_exceeded` with the limit.
  The count is repeated in the transaction that adds the photo, under a per-user advisory lock
  (`pg_advisory_xact_lock`), so uploads at the same moment cannot pass the limit together.

## Consequences

- A leaked volume, snapshot, backup or object store shows no photos; someone who controls the
  running server still does, because the key is in its `.env` (SECURITY.md).
- Losing the key loses every photo. It can be changed without losing any
  (ADR-0020).
- The limits count the photos kept for a day: a deleted photo, or an avatar replaced by a new
  one, frees its place.
- The photo files are not part of the data export yet (`docs/backlog.md`).
