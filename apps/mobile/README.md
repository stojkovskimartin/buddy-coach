# Buddy Coach – mobile app (iOS and Android)

Expo SDK 58 (React Native 0.88), TypeScript, the shared typed client `@buddy/api-client`.

## Screens

- **Login / register** – same password rule as the API (10 to 128 characters); after signing up
  (or logging in before confirming) the 6-digit code from the e-mail, with "Send a new code"; a
  notice when the session expired.
- **Today** – quick actions, the planned session (its week as `.ics` and, except for a rest day or strength training, today as `.zwo` for the share menu), today's training, main goal with countdown, other goals, pull to
  refresh, log out; "New goal" (the fields follow the goal type, like the web's form) and
  "Achieved" / "Abandon" per goal after a confirmation.
- **Training** (from Today: the "Log a workout" quick action or the button on "Today's
  training") – log a workout by hand with the web's fields and limits: activity, minutes
  (1–1440), date (this phone's day to start with) and time, effort 1–10, average heart rate,
  distance, feeling and pain folded away; nothing in the future. The last 4 weeks below,
  typed-in and synced alike, with "Feedback" (effort, feeling, pain) and "Delete" after a
  confirmation, and "Edit" for a typed-in one (a synced one keeps its device's values). Saving,
  editing, rating or deleting refreshes today's training card and the food targets; "Back to Today" or
  Android's back button returns to where you were (the back button also closes the profile and
  Settings).
- **Guided start** (in place of Today for a new athlete, ADR-0027) – about you, the ordinary day, the
  main goal, Apple Health or Health Connect; then Today with the check-in first. "Back" and Android's
  back button go one step back and keep what was typed; everything but the first step can be
  skipped; a start begun on the web goes on here and the other way round.
- **Profile** (from Today: "Edit profile") – body data, an ordinary day outside training and weekly
  time with the web's fields and limits, adults only; the time zone comes from the phone and the
  language from the app; editing keeps both, and a weight or an answer saved elsewhere meanwhile. "Settings" under the form leads to Settings.
- **Settings** (from Today, from the profile form and from the consent screen) – the language; the
  theme (light, dark or the phone's, kept on the phone);
  the health-data, AI coach and food-photo consents as switches, with the date each was given and
  who receives the data (withdrawing the health-data consent asks first; the consent screen then
  takes over, and giving it again there loads the tabs again; the food-photo switch shows where
  the server recognises food or while it is on); deleting the conversation with the coach; Security (two-step login, backup e-mail,
  recovery; Android's back button is ignored while new recovery codes are shown); "Download my
  data", which saves the ZIP export (`data.json` and all photos at full size) to the cache folder
  and hands it to the phone's share menu (the app chosen there receives the health data, so the
  screen says to pick a trusted one; if sharing is unavailable or fails, it points to the web
  app's Settings; leftover export files are swept before the next export, on startup and on
  logout); "Delete account" with its own password field and a
  confirmation tick, which removes the stored tokens and returns to the login screen (a server
  error logs out and says to log in to check); the privacy notice in the browser. Everything in
  English and Macedonian.
- **Reminders** (in Settings) – the morning check-in and the evening wrap-up, off at first, each with its
  own time. The phone schedules them by itself (ADR-0036): nothing is sent, the text is neutral, the time
  may shift by some minutes, and 7 days after the app was last opened they pause. Off after logging out.
- **Consent screen** – shown while the health-data consent is missing: agree, open Settings
  (download the data, delete the account, read the privacy notice) or log out.
- **Food** – the food diary of a day, today or up to 365 days back, against today's targets, with
  neutral wording above one; entries per meal to edit (grams and meal, a typed-in food's name and
  values too) or delete. Add food to the day shown: one used recently with one tap, common foods
  first in the search, then Open Food Facts, a barcode scanned with the camera, or typed in.
  Where the server recognises food (ADR-0012), "Recognise food from a photo" and "Recognise" under
  each meal photo ask for the food-photo consent first (naming who receives the photo), then list
  the foods with estimated grams and, for common foods, average values (ADR-0022): "Add" one or "Add
  all", or find or type in the others. Nothing is added until you add it. The consent can be turned
  off in Settings.
- **Progress** – weight, food against the target, fitness and fatigue, readiness over 4 weeks,
  3 months or a year, as charts described in words for screen readers.
- **Photos** – meal photos on Food, progress photos on Progress, the profile picture on Today:
  taken with the camera or picked from the phone's photos, shrunk to 1600 px JPEG without
  metadata on the phone before upload. One that could not be uploaded stays in memory for "Try
  again" until its day or the session ends.
- **Connect** – where the data comes from, and sync or disconnect a Withings or WHOOP account
  (connecting one is done once in the web app).
- **Coach** – chat with the coach network: one-tap suggestions, the stored conversation day by day
  with "Load earlier messages", "Try again" for a message without an answer (never a second copy),
  deleting it all after a question. Safety escalations and failed calls are alerts, read out by
  screen readers. The numbers to call in an emergency are always at the top, each a
  button that starts the call.

- **Workouts from your watch** (on Today) – reads workouts and heart rate from Apple Health
  (iPhone) or Health Connect (Android) and sends them to the server; syncs when the app opens,
  when it returns to the foreground and on "Sync now"; "Sync while the app is closed", off at first, lets
  the phone do it in between, when the system allows it (ADR-0030). Garmin, Fitbit, Samsung, Xiaomi, WHOOP
  and other apps that write there are
  included. Read only; nothing is written back and no workout is stored on the phone.
  "Sleep and recovery" is a switch of its own, off at first: time asleep, heart rate variability
  and resting heart rate of the last 8 days then fill in the morning check-in, with their source,
  and nothing is saved until you do. Switching it off deletes what the phone sent.
- **Languages** – English and Macedonian: EN / МК on Today, in Settings and on the login screen (remembered on
  the phone, and saved in the profile when logged in so the coach follows), otherwise the phone's language, else English; chart and sync dates, decimal commas
  and plurals per language.

## Run it on your phone

1. Start the API (`docker compose -f infra/docker-compose.yml up --build` in the repo root).
2. Install **Expo Go** from the App Store or Google Play.
3. Find your computer's address on the Wi-Fi (Windows: `ipconfig`, "IPv4 Address"; macOS:
   `ipconfig getifaddr en0`), for example `192.168.1.20`.
4. Create `apps/mobile/.env` with:

   ```
   EXPO_PUBLIC_API_BASE_URL=http://192.168.1.20:8000
   ```

   Android emulator: `http://10.0.2.2:8000`. iOS simulator: `http://localhost:8000`.
   Settings opens the privacy notice and the web app's Settings in the browser at
   `EXPO_PUBLIC_WEB_URL`, else at the API's address (in production both share one domain); for
   the web app's dev server add `EXPO_PUBLIC_WEB_URL=http://192.168.1.20:5173`. Without it,
   development builds print a warning on start.
5. In the repo root: `pnpm install`, then `pnpm --filter @buddy/mobile start` and scan the QR
   code with the camera (iOS) or Expo Go (Android). Phone and computer must be on the same Wi-Fi;
   allow port 8000 in the Windows firewall if the phone cannot connect.

## Health sync needs a development build

Expo Go runs every screen, but it cannot load the native health modules: the card then says that
syncing needs the installed app. To test health sync, build the app once:

- **Android** (Windows, macOS or Linux, with Android Studio and a phone or emulator):
  `pnpm --filter @buddy/mobile exec expo run:android`. Health Connect must be installed and up to
  date on the device (Android 14+ has it built in).
- **iPhone** needs an Apple Developer account (HealthKit entitlement) and a Mac with Xcode:
  `pnpm --filter @buddy/mobile exec expo run:ios` (cloud builds with EAS come later). The
  simulator has Apple Health but no watch data; add a workout in the Health app to test.

The switch "Sync while the app is closed" needs a build made after it was added (new native modules, an
iPhone entitlement and an Android permission).

Reminders also need a build made after they were added; an older one shows their switches disabled.

Limits of this version: while the app is closed the phone decides if and when it syncs, an iPhone only while
it is unlocked, and not after the app was swiped away; a workout
deleted in Apple Health or Health Connect stays in Buddy Coach; Health Connect can read at most
30 days before access was first granted; heart rate, distance or calories that an app writes to
Health Connect after its session was already synced are not picked up.

## Security

- Tokens live in the iOS Keychain / Android Keystore via `expo-secure-store`, readable only while
  the device is unlocked and never restored to another device (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
- Android backup is off (`allowBackup: false`). This, like all `app.json` settings, applies to
  development and release builds, not to Expo Go, which is only for trying the app.
- iOS keeps Keychain items after an uninstall. On the first start after an install the app
  deletes any old tokens, so a reinstall always starts logged out.
- Release builds refuse a non-https `EXPO_PUBLIC_API_BASE_URL` or `EXPO_PUBLIC_WEB_URL` on start,
  so tokens never travel in clear text. Plain http is only accepted in development.
- No health data is stored on the device: only the sync position (an opaque cursor), whether
  sync is connected, whether sleep and recovery and the sync while the app is closed were chosen (all
  forgotten at logout) and the last sync time. For the reminders also their times and the day of the last
  check-in, without its answers (forgotten at logout too).
- `EXPO_PUBLIC_*` values are bundled into the app: never put secrets there.

## Tests

```bash
pnpm --filter @buddy/mobile test        # Jest (jest-expo) + React Native Testing Library
pnpm --filter @buddy/mobile typecheck
```
