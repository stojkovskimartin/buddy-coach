# ADR-0009: Consent per purpose

- Status: accepted; `health_data` version 3 (ADR-0035); withdrawal and server-side enforcement of `health_data` changed by ADR-0016, `ai_coach` version 2 and the proof of the text shown by ADR-0021
- Date: 2026-11-24

## Context

Buddy Coach processes health data, which the Swiss revFADP and the EU GDPR treat as sensitive.
The product relies on explicit consent (revFADP Art. 6 para. 7; GDPR Art. 9(2)(a)), and sending
task context to an AI provider is a separate purpose the user must be able to refuse on its own.
More purposes follow (food photos to a vision model with 12.11). Consent must be provable (who
agreed to what, when, to which text) and withdrawable.

## Decision

- A module `consent` owns `consent_records`, an append-only table: user, purpose, granted,
  purpose version, time. The newest row per (user, purpose) is the state; the history is the
  proof and is part of the data export. Rows are deleted only with the account. A repeated
  decision adds no row.
- Purposes: `health_data` and `ai_coach`. Each has a current version in `consent/domain.py`;
  consent counts only when the newest row grants the current version, so changing what a
  purpose covers means raising its version and asking again. A new purpose (e.g.
  `food_photos_ai`) is a new enum value and version; the column is a plain string, so no
  migration of existing rows is needed.
- `health_data` is given at sign-up: `POST /auth/register` needs `health_data_consent: true`
  and stores it in the account's transaction (`IdentityService.register` runs a callback before
  its commit). The endpoint is served by the consent router, so `identity` never imports
  `consent`. It cannot be withdrawn through the API (422): withdrawing it means deleting the
  account, since the app has no use without it. Accounts without it see a blocking screen.
- `ai_coach` is asked for in the coach, naming the recipient (`ai_recipient`, derived from the
  LLM settings by a pure function that returns only a host name or a fixed label, never the
  configured URL), and can be turned off in Settings. The Head Coach checks `health_data` and
  `ai_coach` after the input Safety Guard and before routing or any model call, for every
  provider: a missing one raises `ConsentRequiredError` (403 `consent_required` with `purpose`). Crisis messages
  are answered by the guard's fixed reply without consent. The coach depends on a small
  `ConsentCheck` protocol, wired to the consent service in `coach/deps.py`.
- The privacy notice is a public page of the web app, in English and Macedonian. Controller,
  contact and hosting are marked "to be added before launch" until they exist.

## Consequences

- Every future AI or processing feature adds a purpose and checks it where the data leaves the
  server, the same way as the coach.
- The phone app asks for `ai_coach` in its coach screen and for `health_data` at sign-up; it
  has no blocking screen of its own for older accounts yet. Only the coach enforces
  `health_data` on the server; the other modules' endpoints follow before beta
  (`docs/backlog.md`).
- The notice, the purposes' wording and the Macedonian texts need a legal and native-speaker
  review before beta (`docs/backlog.md`).
