# ADR-0016: Health-data consent enforced on the server

- Status: accepted
- Date: 2026-12-03
- Changes: ADR-0009 (the health-data consent can be withdrawn; every module enforces it)
- Extended by: ADR-0029, ADR-0030 (syncs in the background check the consent too)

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
  `recognition`, `integrations` (connect, callback, sync, the import choices and the sync
  history; the service also checks the consent itself before a sync).
- **Open on protected routers:** removing what is stored never needs the consent:
  `DELETE` of a weight, a diary entry, a workout, a photo and a connection; and `GET
  /integrations` (which accounts are connected, no health values), so they can be disconnected.
  The dependency lets exactly these (method, route path) pairs through
  (`OPEN_WITHOUT_HEALTH_DATA_CONSENT`, matched on `scope["route"].path`).
- **Open routers:** `identity` (sign-up, sign-in, `/users/me`), `consent` (a user must always be
  able to consent again), `privacy` (the data export and account deletion must always work),
  `health` (probes) and `coach`, which checks `health_data` itself after the input Safety Guard
  (ADR-0009), so a crisis message still gets the guard's fixed reply. Before that check the
  coach reads only the profile's time zone and language (the user's day, the reply's language), no
  health values.
- **One list:** `tests/architecture/test_health_data_consent.py` pins the exact (method, path)
  pairs that work without the consent, for the whole app; a new endpoint is refused without it
  unless it is added there with a reason.
- **Withdrawal.** `PUT /privacy/consents/health_data {granted: false}` is allowed (it was 422).
  From then on nothing is shown, stored, recognised or synced, and the coach does not answer.
  Stored data is kept until the user deletes it (single entries, connections, or the account):
  deleting data the user may want back would be a surprise, and export and deletion stay open,
  so the user controls it. The lists that show single entries need the consent, so in the apps
  removing one entry means consenting first; the API allows it without. The privacy notice says
  so. Language and theme are device settings and keep working while the profile is refused;
  when the consent is given again the apps save the language in use to the profile, so the
  coach follows it.
- **Syncs.** Connected accounts sync only on request (`/callback`, `/sync`), and both are
  refused. A withdrawal during a slow pull from the provider is caught too: the consent is
  checked again right before each batch is stored (each batch commits), and the sync stops with
  403 and releases its claim. There is no background sync; when one is added it must skip users
  without the current consent (the same check, per user).
- **In flight.** A food recognition already waiting for the vision model when the consent is
  withdrawn finishes; its answer is shown, nothing is stored (the user adds items, which needs
  the consent). Checking again after the model would add nothing but a refusal of an answer the
  model already has.
- **Clients.** The API client throws `ConsentRequiredError` (an `ApiError`) for
  `consent_required` and offers `watchHealthConsent(api, onRequired)`, which reports every call
  refused for `health_data`. The web and the phone wrap their client with it and show one
  generic consent screen in place of the page: "I agree" records the consent and remounts the
  screens, so what was refused is loaded again; the web screen links to Settings (download,
  delete, the switch) and the notice, the phone's points to the web app's Settings and offers
  logging out. Web Settings has a switch for the health-data consent next to the AI ones, with a
  confirmation before withdrawing. The consent screen replaces the screens, so their state is
  lost (a half-typed form; on the phone the coach chat); Settings and the notice on the web are
  never remounted.

## Consequences

- A user can withdraw and give the health-data consent again without losing data.
- The phone app has no Settings with export, deletion or the consent switch yet; it relies on
  the web app for those.
