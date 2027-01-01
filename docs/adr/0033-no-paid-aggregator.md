# ADR-0033: Direct vendor APIs, no paid aggregator

- Status: accepted (2027-01-01)
- Date: 2026-12-31
- Relates to: ADR-0007 (phone health stores), ADR-0008 (direct account connections)

## Context

Watches and scales reach the app through Apple Health and Health Connect (ADR-0007), through
direct accounts at WHOOP, Withings and Polar (ADR-0008) and as FIT, GPX or TCX files. A paid
aggregator (Terra, Thryve, Spike) would add many vendors through one API. Everything in this
project is free so far.

Checked on the web on 2026-12-30 and 31; prices are the vendors' own pages:

| | Entry price | Notes |
| --- | --- | --- |
| Terra | from USD 499 a month, 399 billed yearly | 100,000 credits a month; one connected account costs 200 |
| Thryve | from EUR 499 a month | 500 users included; hosted in Germany |
| Spike | from USD 450 a month | the plan called "Sandbox"; no free plan listed |
| Direct accounts | free | one small client per vendor |

- **Garmin** reopened its developer programme on 2026-10-21. Its page offers "Starter" access to
  organisations of any size, individual developers included: activity, health and training data, push
  only, no history, "limited" users. DC Rainmaker, as cited by several sites, reports it as free up to
  1,000 users.
- Garmin's terms are reported to forbid passing its data to third-party products without written approval, to
  ask for an AI transparency statement in the privacy policy and to forbid training models on the data.
  Read on 2027-01-01: [providers.md](../providers.md) lists the clauses.
- **Terra** is reported to have lost its Garmin access in September 2026 and to have sued Garmin in November.
  An aggregator therefore does not secure Garmin, the vendor we would need it for most.
- Vendors' own rules (Strava, Withings, WHOOP on AI and on passing data on) also apply to data that comes
  through an aggregator.

## Decision

1. No paid aggregator. Phone health stores first, then direct accounts, then files.
2. Garmin next, through a direct "Starter" application. The owner applies, because an organisation or person
   has to sign. Before any code: read the agreement for its rules on AI and on data processors.
3. Until those rules are clear, Garmin data follows the strictest rule we have: it never reaches a model
   (as Withings).
4. COROS, Suunto, Huawei, Oura and Google Health stay with the phone health stores and files. Oura's API data
   may not go to a language model, and Google asks for a paid yearly assessment above 100 users.

## Consequences

- No monthly cost, and no further company that processes health data.
- Each vendor is its own work and its own approval; a vendor without a free programme stays out.
- Garmin's push-only delivery needs the webhook receiver (#139), and a new connection starts with an empty
  history; older workouts come in as files.
- Look at this again when paying users would cover about CHF 500 a month and ask for vendors that reach
  neither a phone health store nor a direct API.
