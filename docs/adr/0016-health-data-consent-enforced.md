# ADR-0016: Health-data consent enforced on the server

- Status: accepted
- Date: 2026-12-03
- Changes: ADR-0009 (the health-data consent can be withdrawn; every module enforces it)

## Context

ADR-0009 stored the health-data consent at sign-up but only the coach and food recognition
checked it on the server; the other modules trusted the apps to show a blocking screen, and the
consent could be withdrawn only by deleting the account. Consent under revFADP Art. 6 para. 7
and GDPR Art. 9(2)(a) must be as easy to withdraw as to give, and withdrawing must stop the
processing, whatever client calls the API.

## Decision

- **One dependency on whole routers.** `consent.deps.require_health_data_consent` answers 403
  `consent_required` with `purpose: "health_data"` unless the user's newest health-data decision
  grants its current version. The app factory adds it (and the documented 403) when it includes
  a router; the modules themselves do not change. It depends on the current user, so an
  unauthenticated call is still 401 first, and costs one indexed query (`limit 1` on
  `ix_consent_records_user_purpose`); the user and session are FastAPI's per-request cached
  dependencies, so no further caching is needed.
- **Protected** (they process health data, reads included): `profile` (profile with body data,
  goals), `checkin`, `nutrition` (targets from body data), `workouts` (also the training load
  and FIT uploads, refused before the file is read), `body`, `meals`, `media` (photos),
  `recognition`, `integrations` (list, connect, callback, sync, disconnect).
- **Open** (an explicit allow-list in `tests/architecture/test_health_data_consent.py`):
  `identity` (sign-up, sign-in, `/users/me`), `consent` (a user must always be able to consent
  again), `privacy` (the data export and account deletion must always work), `health` (probes)
  and `coach`, which checks `health_data` itself after the input Safety Guard (ADR-0009), so a
  crisis message still gets the guard's fixed reply. Any new router is protected unless it is
  added to the allow-list with a reason.
- **Withdrawal.** `PUT /privacy/consents/health_data {granted: false}` is allowed (it was 422).
  From then on nothing is shown, stored, recognised or synced, and the coach does not answer.
  Stored data is kept until the user deletes the account or consents again: deleting data the
  user may want back would be a surprise, and export and deletion stay open, so the user
  controls it. The privacy notice says so. Language and theme are device settings and keep
  working; the language copy in the profile is saved again once the consent is back.
- **Syncs.** Connected accounts sync only on request (`/callback`, `/sync`), and both are
  refused. There is no background sync; when one is added it must skip users without the
  current consent (the same check, per user).
- **Clients.** The API client throws `ConsentRequiredError` (an `ApiError`) for
  `consent_required` and offers `watchHealthConsent(api, onRequired)`, which reports every call
  refused for `health_data`. The web and the phone wrap their client with it and show one
  generic consent screen in place of the page: "I agree" records the consent and remounts the
  screens, so what was refused is loaded again; the web screen links to Settings (download,
  delete, the switch) and the notice, the phone's points to the web app's Settings and offers
  logging out. Web Settings has a switch for the health-data consent next to the AI ones.

## Consequences

- A user can withdraw and give the health-data consent again without losing data.
- Deleting single entries, photos or a connection needs the consent too (they live on
  protected routers); without it the user deletes everything with the account, or consents
  again first. Open for the product owner (`docs/backlog.md`).
- The phone app has no Settings with export, deletion or the consent switch yet; it relies on
  the web app for those.
