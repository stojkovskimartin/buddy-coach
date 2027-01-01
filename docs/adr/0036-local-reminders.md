# ADR-0036: Reminders are scheduled on the phone

- Status: accepted
- Date: 2027-01-01
- Extends: ADR-0016 (consent), ADR-0030 (what ends with a session)

## Context

Athletes want to be reminded of the morning check-in and the evening wrap-up. A reminder appears on the
lock screen, where anybody can read it, and "this person uses a health app" is itself worth protecting.
The facts below come from the documentation and the source of `expo-notifications` 58.1.12 (Expo SDK 58),
read on 1 January 2027.

## Decision

- **Local, not remote.** The phone shows the reminders by itself. No push server, no push token, no
  account at Apple's or Google's push service, no cost; nothing about a reminder leaves the phone.
- **Two reminders, off at first,** in Settings, each with its own time in steps of 15 minutes: check-in
  04:00 to 11:45, evening 18:00 (when Today turns to the evening) to 23:00. The system's permission is
  asked only when one is switched on. Refused, the switch stays off and the card leads to the phone's
  settings.
- **Neutral texts,** the same every day: a greeting and that the check-in or the day's summary is there.
  No number, no sport, goal, food, weight or sleep, no streak and no pressure; a test reads them for such
  words in every language.
- **The next 7 days, one by one,** scheduled anew whenever the app is opened, the language or a choice
  changes, or the check-in is done. A daily repetition cannot leave out a single day. It also means that
  reminders end 7 days after the app was last opened, which suits somebody who has stopped.
- **Quiet when there is nothing to say:** no check-in reminder on a day whose check-in this phone knows of
  (the phone keeps only that day, until logout); nothing while the app is open; opening the app takes
  away reminders still shown.
- **One person's:** switched off and deleted at logout, an ended session, account deletion and when the
  health-data consent is missing. They do not come back by themselves, and the next account starts without.
- **A tap** opens Today at the check-in, or at its top in the evening, after the login if there is none. An
  open form stays open on top, so nothing typed is lost.
- **Only what is needed:** `enableRemoteNotifications: false` keeps the push entitlement out of the iPhone
  app, and no background mode is added. Android gets `POST_NOTIFICATIONS` and `RECEIVE_BOOT_COMPLETED` (the
  schedule after a restart) and one channel, "Reminders". The library also brings Google's push library
  and one for numbers on app icons; `blockedPermissions` in `app.json` removes their permissions. Without
  a Firebase configuration the push library does not start and gets no token. No exact alarms: they need
  a permission meant for alarm clocks. No critical alerts.

## What it cannot do

- The phone does not know of a check-in made on the website or another phone until the app is opened,
  nor of a session ended from elsewhere (at most 7 days of reminders follow).
- Android may show a reminder some minutes late, and some makers stop apps that were swiped away.
- Time zones: an iPhone is given the time on the clock and is expected to follow a new zone by itself;
  Android is given the moment, so the time is right again once the app was opened in the new zone. Changes
  between summer and winter time are counted in on both.
- A build without the module has the switches disabled, with the reason.

## Alternatives considered

- *Remote push:* would know about check-ins on the website, could be sent by events (a connection that
  needs attention, a finished review) and would follow the plan. It needs a token per phone on our server,
  Apple and Google as recipients named in the privacy notice, a paid Apple account, a sender job with time
  zones, and deletion of tokens with the session. It can come later next to the local reminders.
- *Today's planned session:* the plan is made on the server and changes with readiness, pain and
  workouts. The phone would announce a session that may have become a rest day, and could not say which
  without naming the sport.
- *A repeating daily reminder:* see above; it would also never end for somebody who left.
- *Waking the app in the background to ask the server:* the system decides when (ADR-0030), so it
  would mostly be too late.

## Consequences

- It needs a new native build.
- The permissions of the built Android app are checked once per native build (docs/testing.md), because
  libraries can add new ones.
