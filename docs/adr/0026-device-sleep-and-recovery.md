# ADR-0026: Sleep and recovery from devices

- Status: accepted
- Date: 2026-12-24
- Extends: ADR-0007 (phone health stores), ADR-0008 and ADR-0015 (connected accounts), ADR-0009 (consent)

## Context

Readiness can use heart rate variability (HRV) and resting heart rate, but nobody types them in,
although a watch measures them every night. The numbers are easy to get wrong: HRV is computed in
two ways that give different values for the same night, every device has its own idea of "resting",
a night crosses midnight, naps look like nights, and providers correct a night for days.

What the providers offer, read on 2026-12-24 (page texts were read through a fetch tool that
summarises, so check a wording at the source before relying on it):

| Source | Sleep | HRV | Resting heart rate | Permission |
| --- | --- | --- | --- | --- |
| WHOOP (developer.whoop.com/api, v1 to v2 migration guide) | light, slow-wave and REM time of a scored sleep; naps are marked | `hrv_rmssd_milli` (RMSSD) | `resting_heart_rate` | new scopes `read:sleep`, `read:recovery` |
| Withings (openapi.yaml, Sleep v2 Getsummary; authorization URL guide) | `total_sleep_time`, `asleepduration` | not read: only averages at the start and the end of the night | not offered (average and lowest heart rate of the night only) | new scope `user.activity` |
| Polar (AccessLink v3, Sleep and Nightly Recharge, last 28 days) | light, deep, REM and unrecognised stages | `heart_rate_variability_avg`, documented as RMSSD | not offered (`heart_rate_avg` is the average of 4 hours asleep) | none: `accesslink.read_all` covers it |
| Apple Health (HealthKit documentation) | by the phone app | SDNN | by the phone app | on the phone |
| Health Connect (record type names) | by the phone app | RMSSD | by the phone app | on the phone |

Terms, read the same day: WHOOP forbids permanent copies of its data and using it to train or
improve language models. Withings forbids feeding an AI model through its API without its
agreement and asks that only needed data is requested. Oura, Garmin and Strava stay as in ADR-0015.

## Decision

**Storage.** A module `recovery` owns `recovery_days`: one row per user, day and source with
minutes asleep, HRV with its method, and resting heart rate. No night times, stages, scores or
samples. Rows older than 30 days are deleted nightly (`purge-recovery`), because only the check-in
uses them and it can be entered at most 7 days late. Switching the choice off or disconnecting
deletes that source's rows at once.

**One night per day.** A night belongs to the day of waking in the profile's time zone. Sleeps that
overlap or go on within 2 hours are one night; of two recordings of the same time the longer one
counts; the day's night is its longest, so a nap never counts. A night has 1 to 16 hours, HRV 5 to
300 ms, resting heart rate 25 to 120; anything else is left out, never corrected.

**Several sources.** Each value comes from the first source that has it: WHOOP, Polar, Withings,
Apple Health, Health Connect. Accounts come first because the phone's stores may hold copies.
Values are never averaged over sources.

**Corrections.** Every sync reads the last 15 days again and replaces the source's days in that
window, so corrected and deleted nights are followed; there is no cursor, and choosing sleep never
reads weights or workouts again. The oldest day may be cut off and is ignored. The phone's endpoint
replaces only the values it is given.

**The phone.** The app reads both stores only after "Sleep and recovery" was switched on, with a
permission of its own, and sends the last 8 days (a check-in can be at most 7 days late) with every
foreground sync. Asleep is what the store calls asleep: on iPhones core, deep, REM and unspecified
sleep, not "in bed"; on Android the light, deep, REM and sleeping stages, not "unknown", and a
session without stages as a whole. HRV is the average of the readings during the night, from one app:
the one that recorded the sleep, else the one with the most readings; HRV measured while awake is
left out, so without sleep there is none. Resting heart rate goes as a measurement of its own day.
Switching off, or stopping the sync, calls `DELETE /recovery/{source}`, which needs no consent. The
choice is kept on the phone and ends with the session.

**The check-in stays the athlete's.** `GET /checkins/device-values` offers values; nothing is saved
until the athlete saves the check-in. What they send is stored as it is. The server only works out
where each value comes from: equal to the device's, it names the device; equal to the stored
check-in, it keeps its source; anything else is their own. A later correction by the provider
changes the offer, never a saved check-in. HRV and resting heart rate left out of a request keep
what is stored, because older phone apps do not know these fields; null clears them.

**Readiness** is still computed only from saved check-ins, by the same engine. A value is compared
only with earlier values from the same source, and HRV only with the same method. After a change of
watch, HRV counts again after 7 check-ins and resting heart rate after 3.

**Choice and permission.** `recovery` is a data kind of its own, off until the athlete switches it
on, stored as an opt-in (`opted_in_kinds`), so a missing entry means off. The sign-in asks for the
wider permission only then. WHOOP and Withings therefore need a second sign-in, which the hub says
(`needs_permission`); until then the provider is not asked for sleep. A provider that refuses only
sleep does not break the rest of the connection. Signing in again with the same provider account
goes on from the cursor, so weigh-ins deleted in the app do not come back.

**Consent.** The first health-data text named sleep but no heart rate values and no connected
accounts. It now names both, so `health_data` is version 2 and everyone is asked once more.

**The coach** gets no raw device value: values taken from a device are left out of
`get_today_readiness`; the score, the level and the limiting factors stay, under the `ai_coach`
consent. Values the athlete typed go as before. Withings gives only sleep hours, which readiness
does not use, so none of its sleep data reaches the model in any form.

## Alternatives considered

- *Saving the check-in automatically:* how the athlete feels is most of the score, and a wrong night
  would count unseen.
- *Readiness straight from the device days:* a second source of truth beside the check-in, and the
  athlete's correction would not win.
- *Converting SDNN to RMSSD:* there is no fixed factor.
- *Comparing within one method across devices:* they measure at different times of the night, so a
  new watch would look like a good or bad day.
- *Withings' and Polar's average heart rate asleep as resting heart rate:* another quantity under
  the same name.
- *A separate consent for device data:* the switch in the hub is already a choice of its own, and
  the general text had to change anyway.

## Consequences

- The first HRV baseline takes 7 check-ins, although a provider has older nights.
- If a provider corrects a value between filling in and saving, the saved value counts as typed in.
- Accounts still sync only on request, so the athlete presses "Sync now" for last night's values.
  An automatic sync is the next step (backlog).
- WHOOP's rule on permanent copies and Withings' rule on AI are open questions for the owner
  (`docs/PROGRESS.md`): saved check-ins keep the values taken over, workouts and weights are kept as
  before, and the weight trend, which Withings may have measured, goes to the coach.
