# ADR-0030: The phone syncs while the app is closed

- Status: accepted
- Date: 2026-12-25
- Changes: ADR-0007 (sync ran in the foreground only)
- Extends: ADR-0016 (consent), ADR-0026 (sleep and recovery)

## Context

The morning check-in should be filled in before the athlete opens the app. What the systems offer, from
their documentation and the packages' source (Expo SDK 58, `@kingstinct/react-native-healthkit` 16.2,
`react-native-health-connect` 4.1.3), read on 25 December 2026:

- `expo-background-task`: the system starts a task some time after a minimum interval, with a network
  and enough battery, on iPhones often at night. After force-quitting on an iPhone it stops until the app
  is opened; on Android that depends on the maker.
- Apple Health can wake the closed app for new samples, at most once per chosen interval and type, except
  after a force-quit. A locked iPhone encrypts the health store, so a run in the background may read
  nothing. The library confirms each wake-up at once and holds the app for 25 seconds, so a wake-up
  that met a locked phone is not repeated.
- Health Connect wakes nobody and has a permission of its own for reading in the background
  (`READ_HEALTH_DATA_IN_BACKGROUND`), which older versions of it lack.

## Decision

- **A switch, off at first,** "Sync while the app is closed" in "Watch and scale". It adds no kind of
  data. Its text says that the phone decides when and that opening the app always syncs.
- **Two ways to wake.** On both systems a task, at the earliest every 60 minutes. On iPhones also Apple
  Health, at most hourly, for workouts, weights and, when chosen, sleep; never for heart rate, which
  changes all day. The task is also the second try after a wake-up that met a locked phone.
- **The same sync** (`HealthSync`): kinds, limits, ids and cursors are the open app's.
- **Asked in this order before anything is read:** the switch, whether the phone lets it read (iPhone:
  unlocked; Android: permission still there), a stored session, and the current health-data consent from
  the server. The switch is asked again before each request, so nothing reaches another account
  after a logout.
- **Off** at logout, an ended session, a stopped connection and a missing consent. It does not come
  back by itself when the consent is given again.
- **One at a time.** The open app and a background run share one turn. The app waits for a run it meets
  and shows its result; if that run failed, it syncs itself. While the app is open no run starts.
- **One refresh at a time.** Refresh tokens rotate, and a late second use of one ends every session. So
  the API client allows one refresh per token store, and the screens and the background use the same
  store. A refresh that ends after a logout is dropped and its token revoked. New tokens that cannot be
  written because the phone was locked meanwhile stay in memory until they can.
- **Tokens stay readable only while the phone is unlocked** (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`). Health
  data is unreadable on a locked iPhone anyway.
- **An app started by the system shows and loads nothing.** On iPhones the whole app starts; it looks
  for the session only once somebody opens it, since unreadable tokens would look like a logout.
- **Failures are silent:** no message, no log. No cursor moves, so the next run starts from the same place.

## Alternatives considered

- *Tokens readable after the first unlock:* weaker, and useful only if health data were readable too.
- *Never refreshing in the background:* access tokens live 15 minutes, so hardly any run would work.
- *Only the task, without Apple Health's wake-ups:* iPhones like to run it at night, when they are locked.
- *A silent push from the server:* needs a push service and does not start a force-quit app either.

## Consequences

- No promise that the night is there in the morning. Opening the app brings it, as before.
- If the system ends the app between the server's new tokens and their saving, the old refresh token is
  used again later and the athlete has to log in on every device. This could happen before, too. The run asks
  for the consent first, so the refresh comes at the start of its time.
- Nights deleted in the health app stay on the server (backlog): an empty answer may as well mean that
  reading was not allowed, which iPhones do not tell, and must not delete anything.
- It needs a new native build, with HealthKit's background-delivery entitlement and the background
  modes `processing` and `fetch` (the latter added by `expo-task-manager`).
