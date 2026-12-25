# Security and data protection

## Reporting a vulnerability

Do not open a public issue. Email the maintainers (address to be set before launch) with steps to reproduce.
We acknowledge within 3 working days.

## Data we handle

Buddy Coach processes health and fitness data (body measurements, nutrition, heart rate, sleep, wellbeing check-ins).
Under the Swiss revFADP and the EU GDPR this is sensitive personal data. Rules for every contributor:

- Collect only what a feature needs; every new data field needs a stated purpose.
- Health data needs explicit, revocable consent per purpose (health processing, AI processing):
  the `consent` module records each decision; sign-up needs the health-data consent, every
  router that processes health data refuses without it (403 `consent_required`, ADR-0016; the
  allow-list of open routers is checked by an architecture test), the coach calls no model
  without the AI consent (ADR-0009), and no meal photo goes to the vision model without the
  food-photo consent (ADR-0012). Export, deleting entries and account deletion never need a consent.
- Never log health data, tokens, passwords, e-mailed codes, e-mail addresses or mail bodies. Logs
  carry ids, not content.
- Never send names, emails or user ids to an LLM provider; send only the minimum task context.
- The conversation with the coach (ADR-0021) is free text about health: encrypted in the database
  (AES-256-GCM under a key derived from `BUDDY_MEDIA_KEY`; also whether the Safety Guard stepped
  in), never logged, kept 90 days and 500 exchanges at most, in the export, deleted with the
  account or by the user at any time without a consent. Only the user's own newest exchanges go to
  the model; red-flag messages and the replies to them never do, and earlier answers are treated as
  untrusted input.
- Encrypt in transit (TLS) and at rest; encrypt device tokens and health-screening answers at field level.
- Users can export and delete all their data, including AI memory. The ZIP export (ADR-0019)
  decrypts the user's own photos only, streams them without writing them to disk, is limited to 3
  per account an hour, one at a time, and logs photos it cannot read by id only. A browser
  downloads it with a random ticket that works once within 30 seconds and is only in an httpOnly,
  SameSite=Strict cookie, never in an address or a log (ADR-0025).
- Host in Switzerland or the EU; sign data processing agreements with every sub-processor (also
  the e-mail provider).

## Accounts

- Sign-up confirms the e-mail address with a 6-digit code and answers the same whether or not the
  address has an account; login says "not verified" only after a correct password (ADR-0011).
- Codes are stored as HMACs, valid 15 minutes and burned after 5 wrong tries, and appear only in
  the mail's body. Verifying needs the code and the password of the newest sign-up, so an address
  registered first by someone else cannot be taken over.
- A password reset revokes every refresh token; access tokens already issued stay valid until they
  expire (15 minutes at most).
- The web app's refresh token is only in an httpOnly, SameSite=Strict cookie (Secure outside
  development) sent to the `/auth/web/*` endpoints alone (a new login revokes the previous one); its access token is only in
  memory, never in `localStorage` or `sessionStorage`. Those endpoints refuse any `Origin` not in
  `BUDDY_CORS_ORIGINS` (CSRF), and CORS allows credentials for those origins only, never `*`.
  Logout, a password reset and account deletion clear the cookie. The phone app keeps its tokens
  in the OS keychain/keystore (ADR-0014).
- A refresh token used again after it was rotated ends every session; its row stays until the token
  itself has expired, so this never lapses, and goes the night after (ADR-0024).
- Two-step login with an authenticator app (TOTP, RFC 6238) is optional (ADR-0017). With it, a
  password alone gives no tokens: a 5-minute, single-use `mfa_token` (burned after 5 wrong codes)
  waits for a code from the app or a recovery code, and a password reset needs it too. An app code
  never works twice. The secret is sealed with AES-256-GCM and recovery codes are stored as HMACs,
  both under keys derived from `BUDDY_MEDIA_KEY`, never `BUDDY_JWT_SECRET`; neither is ever
  logged, exported or shown again after setup. Turning it off and new recovery codes need the
  password and a code; each change and each used recovery code sends a notice mail, and turning
  it on or off logs out every device. For 7 days after it is turned on, a password reset with the
  e-mailed code removes it (so an intruder who turned it on cannot lock the owner out); after that
  a reset needs it too. These answers are never cached (`Cache-Control: no-store`).
- A confirmed backup e-mail address (ADR-0018) gets every security notice and a reset code of its
  own; it is never a login name and never replaces the second factor: with two-step login on, its
  code always leads to the second-factor step, never removes two-step login (not within the 7
  days after turning it on, not after a recovery) and cannot start a recovery. Adding or removing
  it needs the password (and a code while two-step login is on) and tells the addresses
  concerned; turning two-step login on makes it unconfirmed until confirmed again, and the
  notices name it (masked). Its inbox is as sensitive as the account's own.
- Lost phone and recovery codes: from the second-factor step (so only after the password or the
  account address's reset code; the step is used up) a recovery starts; after 7 days a password
  reset with the code sent to the account's address removes two-step login and logs out every
  device. Both addresses are told when it starts, is cancelled and completes; any proof of the
  second factor (login, reset, the settings), turning it off or "Cancel the request" in the
  settings stops it. One open recovery per account; starting is limited to 3 per account and hour.
- Login, sign-up, codes, two-step login, the backup address, recovery, password reset and account deletion have attempt limits per IP address
  and per account (429 with `Retry-After`, no lockout); the limiter stores HMACs, never IP
  addresses or e-mails. No third-party CAPTCHA.

## Photos encrypted at rest: what it protects

Photo files are encrypted with AES-256-GCM under `BUDDY_MEDIA_KEY` (ADR-0013); uploads are
limited per user and day.

- **Protects:** photos on a disk, volume or server snapshot that leaks or is thrown away, in the
  encrypted backups even if their age key leaks, and in a future object store; a file moved to
  another user, photo or size, or changed by one byte, does not decrypt. This holds for files
  written since encryption; files from before stay plain until `encrypt-photos` has run (every
  deploy), and a plain file is still served until `BUDDY_MEDIA_READ_PLAINTEXT=false`
  (docs/hosting.md, step 12).
- **Does not protect against** someone who controls the running server: the key is in the
  server's `.env` and the API's memory, so whoever can read those can read every photo. In the
  database only the conversations with the coach and the second factor are encrypted with it.
- **The key** is kept outside the server and the backups, in the owner's password manager and on
  paper with the age private key. Losing it loses every photo, every conversation with the coach and every second factor (users with
  two-step login cannot log in until their rows are removed by hand or their 7-day recovery
  completes, ADR-0017, ADR-0018). It can be
  changed (ADR-0020; docs/hosting.md, "Changing the media key"); copies made before the change
  still open with the old key. A key that is missing is a logged server fault, never reported to
  the user as a wrong code.

The product is a wellness and coaching tool, not a medical device: no diagnoses, and red-flag symptoms always lead to "see a professional".
