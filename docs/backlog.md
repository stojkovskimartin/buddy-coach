# Backlog of deferred review findings

Tracked here until GitHub issues are available; each item names the PR that deferred it.

| Item | From | Target |
| --- | --- | --- |
| Scheduled cleanup of expired and revoked refresh tokens | PR #2 review | Milestone 2 |
| CI workflow running every PR on a clean checkout | PR #1, #2 review | PR #6 |
| Store and send coach chat history (endpoint is single-turn) | PR #4 review | Milestone 2 |
| LLM-based safety classifier in addition to the pattern floor; more languages (FR, IT) | PR #4 review | Milestone 3 |
| Low-kcal output check: snack words after the number can mask daily limits ("eat only 800 kcal, drink water") | PR #4 re-review | Next coach PR |
| Safety Guard dose-pattern edge cases: dose after a semicolon ("Take vitamin D; 5000 IU daily"), alternatives ("5000 or 10000 IU"), space-grouped numbers read as one ("Session 3 200 mg" = 3200 mg, safe side). Replace with the AI safety classifier | #7 re-review round 4 | Milestone 3 |
| Mobile: check `EXPO_PUBLIC_API_BASE_URL` is https at build time (app.config.ts or CI), so a wrong value never crashes a release app on launch | #13 re-review | Before app store builds |
| Mobile: verify keyboard layout on a real Android device (edge-to-edge) | #13 re-review | Before beta |
| Branch protection on `main` requiring the CI checks (needs repository admin settings) | docs review | Before beta |
| Nutrition targets: training energy comes from available time (capped 180 min/day); replace with logged workouts and adaptive maintenance | #20 review | With workout logging |
| Workout import: skip invalid workouts and return `rejected` instead of failing the whole batch; store `rpe_source` (athlete or device) | #21 review | With phone sync |
| Workouts: resting HR from the check-in baseline; database checks for HR, distance, kcal | #21 review | Next workouts PR |
| Walking, alpine skiing and yoga are left out of the training-load summary – product owner to confirm | #21 review | Product decision |
| Store review for health data: App Store privacy policy and health-data consent (guidelines 5.1.2(i), 5.1.3); Google Play Health Connect data declaration and rationale screen | ADR-0007 | Before store builds |
| Transactional outbox and a background worker for domain events; events are published after commit and nothing subscribes yet | expert review | With the first event subscriber |
| WHOOP: edits to workouts older than 7 days and deleted workouts are not mirrored (no "changed since" in the API); recovery and sleep for the check-in | #44 | With webhooks |
| Connections hub: sleep and HRV from WHOOP, Polar and Oura (no module stores device sleep/HRV yet; the check-in has the athlete's own values) | ADR-0015 | With device recovery data |
| Connections hub: the phone opens via `buddycoach://` from the web's QR code only in an installed build (not Expo Go); a universal link / app store link once the app is published | #68 | Before store builds |
| Oura: only through Oura's MCP server for AI use (API terms, 8 Jun 2026), and the API may become paid; revisit if the terms change | ADR-0015 | When Oura's terms change |
| Direct accounts: webhooks and background sync, revoking at the provider on disconnect (done for Polar, #68), detecting the same weigh-in from Withings and a phone health store, a key rotation path (MultiFernet) | ADR-0008 | With WHOOP / Strava |
| Photos: S3-compatible storage with pre-signed URLs, one avatar per user enforced in the database (the per-user quota is done: #65) | #36 | Before beta |
| Tests: `BUDDY_*` variables set in the shell (or `uv run --env-file .env pytest`) still reach `Settings` in tests; only the `.env` file is shut out | #50 review | When it bites |
| Web: the browser bar colour (`theme-color`) follows the device, not a theme chosen in the app | #52 review | With Settings |
| Web: the dashboard's "Recent days" range and the check-in's "Not now" use the device's day; the server's "today" follows the profile's time zone, so a device in another zone can be a day off | #53 review | With Settings (time zone) |
| Coach: router keywords in Macedonian (Macedonian questions go to the Head Coach); a native speaker reviews the Macedonian safety patterns and replies | #54 review | With the Macedonian UI |
| Safety Guard: dose patterns are slow on very long runs of digits (5,000 digits take seconds; already so before #54); cap the checked length or bound the number patterns | #54 review | Before public launch |
| Macedonian: the reasons under today's food targets come from the server in English; send codes and translate them in the apps. Product names from Open Food Facts stay as the database has them | #55 | With the target engine's next change |
| Web: an error or status message already on screen stays in the old language after switching; the next one uses the new language | #55 review | When it bites |
| Phone: Macedonian dates use Intl `mk-MK`, which Hermes on Android may lack; check or fall back to month names from the catalog in the phone PR | #55 review | Languages on the phone |
| Shared web/mobile wording (goal types, coach agents, errors) into @buddy/shared | #56 review | Next i18n change |
| Account deletion: revoke Buddy Coach's access at Withings and WHOOP before the connection is erased (today only our copy of the tokens goes; Polar is deregistered since #68) | #57 | With revoking on disconnect |
| Data export: the photos themselves (a ZIP with the JSON and the images, decrypted) | #57, cut from #65 | Before beta |
| Account deletion: a sweep of rows whose account no longer exists (a request in flight during deletion); photo folders are swept nightly since #61 | #57 | Before beta |
| Units (imperial) in Settings | #57 review | With Settings |
| Privacy notice: controller, contact, hosting and a legal + native-MK review before beta | #58 | Before beta |
| Refuse hosted free LLM tiers without a DPA in production or name them in the notice (an open decision before the first deploy, `PROGRESS.md`) | #58 | Before the first deploy |
| Phone: Settings with the health-data switch, data download and account deletion (the phone's consent screen points to the web app) | #71 | With phone Settings |
| A background sync of connected accounts, when added, must skip users without the current health-data consent | #71 (ADR-0016) | With background sync |
| Web and phone: editing a workout's fields (activity, time, duration, distance) – only feedback and delete for now; a wrong entry is deleted and logged again | #60 (deliberate cut) | When asked |
| Web: editing a goal (title, date, targets) – only Achieved / Abandon / Reactivate for now | #60 (deliberate cut) | When asked |
| Food recognition: stop a model call already running when the browser cancels (it is finished, so the user's next try gets 429 `recognition_busy` until then; a request still waiting for the model is dropped); limits across several API workers | #64 review | With a second API worker |
| Phone: a privacy screen with every consent (the AI coach switch too); the food-photo switch sits in the profile for now | #70 | With phone settings |
| Goals: "Achieved" / "Abandon" act at once on the web (Reactivate undoes them); the phone asks first by design (no Done list there yet) | #60 review | When the phone gets Done goals |
| Hosting: uptime monitoring with an alert (left out of docs/hosting.md) | #61 | Before beta |
| Hosting: CI runs `shellcheck` on `infra/production/scripts`, `caddy validate` on the Caddyfile and builds both production images (none could run where #61 was written) | #61 | Next infra change |
| E2E: upload the Playwright traces and report as a CI artifact once `actions/upload-artifact` is pinned by SHA (the failure snapshots go to the log meanwhile) | #62 | Next CI change |
| Web and phone: "Forgot password" and "New password" screens on top of `POST /auth/password/forgot` and `/reset` (the API and client methods exist) | #63 | Accounts v2 PR B |
| Sign-up spam: a self-hosted proof-of-work challenge on register (no third-party CAPTCHA), if spam appears | #63 (ADR-0011) | When it bites |
| Photos: remove the read fallback for plain JPEGs (`photo_plaintext_read`, `BUDDY_MEDIA_READ_PLAINTEXT`) once the server runs with it off | #65 | Next media change |
| Photos: media key rotation (a second key id, `encrypt-photos` re-encrypting to the new key, the old key kept until done) | #65 | Before beta |
| Photos: the daily limits count the photos kept for that day, so deleting one frees its place, and the avatar limit (10) never binds because a new avatar replaces the old one; count uploads (a small table per user and day) if this is abused | #65 | When it bites |
| Web: a reload while offline shows the login page (the silent refresh cannot reach the API and counts as "no session"); show an offline notice and retry instead | #67 review | When it bites |
| Second factor, total loss (phone and recovery codes gone): e-mail recovery after a 7-day wait with notices during the wait, together with a verified backup e-mail (decided by the owner) | #72, ADR-0017 | Next 12.9 PR |
| Passkeys (WebAuthn) as a second factor on the web; on the phone they need a paid Apple developer account | #72, ADR-0017 | After 12.9 part 2 |
| Device list (active sessions with "log out this device") – waits for an owner decision | #72 | Product decision |
| Second factor: pending (unconfirmed) authenticator secrets stay until the next setup or account deletion; purge them nightly after a day | #72 | When it bites |
| Phone app: two-step login screens use the light theme only, like the rest of the app (no dark mode on the phone yet) | #72 | With the phone's dark mode |
| Second factor: a refresh token revoked with reason `mfa_changed` (or `reset`) and used again is logged as `refresh_token_reuse`; log those reasons as a plain "session ended" instead | #72 review | When it bites |
| Node.js 26 (Active LTS since 28 Oct 2026): Node 24 is used because Node 26 could not be run where #75 was tested, and Node 25+ no longer ships Corepack, which `infra/production/web.Dockerfile` uses (`corepack enable`), so the image needs another way to get pnpm; `@types/node` follows the Node version | #75 | Next stack update |
| TypeScript 7 (native compiler): `openapi-typescript` 7.13 needs `typescript` ^5 (it uses the compiler's JavaScript API, which TypeScript 7 does not offer) and Expo SDK 58 expects TypeScript 6.0 in the mobile app; web and packages stay on 5.9 | #75 | When openapi-typescript supports TypeScript 7 |
| Expo SDK 59 (React Native 0.89): only a preview on 14 Dec 2026 (npm tag `next`), so the app stays on SDK 58 with aligned patches; with SDK 59 come React Native 0.89, `@react-native/jest-preset` 0.89, `react-native-health-connect` 6 (needs React Native 0.89), the async-storage and React versions SDK 59 pins, and a check of the config plugins `expo install` adds (`expo-secure-store`, `expo-status-bar`; left out in #75 to keep the native build unchanged). Needs a test on real iOS and Android devices | #75 | When SDK 59 is stable |
| PostgreSQL 17/18: the production database stays on 16; a major version needs a dump and restore of the `pgdata` volume (and the 18 image keeps its data in another folder), tried with `restore.sh` first | #75 | Own task before beta |
