# ADR-0019: Data export as a ZIP with the photos

- Status: accepted
- Date: 2026-12-21
- Extended by: ADR-0025 (memory for large accounts, places, the browser's download)

## Context

`GET /privacy/export` gives everything stored about an account as one JSON file, photos as
metadata only. The photos themselves are the user's data too (revFADP / GDPR access and
portability), but they are encrypted at rest (ADR-0013), so the user cannot get them from anyone
but the app. An account can keep up to 2000 photos of up to about a megabyte each, so building
the whole archive in memory or on disk is not an option: memory would grow with the account, and
a temporary file would put decrypted health data on the server's disk.

## Decision

- `GET /privacy/export.zip` (logged in) streams a ZIP: one `photos/<kind>/<photo_id>.jpg` per
  photo at its original size (the stored 1280 px image, not the thumbnail), decrypted through the
  app's own `PhotoStorage`, then `data.json`. `data.json` is exactly the JSON export plus
  `export_errors`: `[{photo_id}]` for photos whose file is missing or does not decrypt (they are
  left out of the ZIP and logged as `photo_not_exported` with the user and photo ids only).
- Entry names are built from the kind and the photo's UUID only, so no entry can point outside
  the folder it is unpacked into. JPEGs are stored (already compressed), `data.json` deflated.
- Python's `zipfile` writes to a write-only object without `tell`/`seek`, so it streams (sizes
  in data descriptors) and the router hands the pieces to a `StreamingResponse`: one piece per
  photo, then `data.json` and the central directory. The database is read and its transaction
  ended before the response starts (no connection idles in a transaction during a long
  download); while streaming only the storage is read, one photo at a time. Memory stays at about
  one photo, nothing decrypted is written to disk, and no new dependency is needed.
- `Content-Disposition: attachment; filename="buddy-coach-export-<date>.zip"`, `Cache-Control:
  no-store`, `Content-Type: application/zip`.
- Attempt limit `export_archive`: 10 per IP address and 3 per account per hour (the existing
  `AttemptLimiter`; 429 `too_many_attempts` with `Retry-After`), because every download decrypts
  all of the account's photos. The JSON export keeps no limit.
- Open without the health-data consent, like the JSON export (ADR-0016): taking one's data out
  must always work. The architecture test lists it.
- The web app's Settings downloads the ZIP in place of the JSON (one button); the phone keeps
  sharing the JSON as text until it can save files (backlog).

## Consequences

- The user gets every photo in a form any system opens, without our key.
- A photo that fails mid-way cannot change headers already sent: an unexpected error after the
  first piece ends the download with a broken ZIP (the browser reports a failed download), and
  the user tries again within the limit; the server logs `export_archive_failed` with the user
  id. A photo file that is missing, cut short or unreadable never ends the download: it is
  listed in `export_errors`, which also lists photos deleted between reading the database and
  sending their file.
- Without `Content-Length` the browser shows no progress percentage.
- A ZIP of the largest account is a few gigabytes; `zipfile` writes ZIP64 records where needed.
- The web app receives the ZIP as one blob before saving it, so the whole archive sits in the
  browser's memory; a very large account can strain a phone browser (backlog: a single-use
  download link the browser saves straight to disk).
- Entries carry data descriptors (streamed); readers that use the central directory (Windows,
  macOS, Info-ZIP, Python) open them, a few purely streaming readers cannot.
