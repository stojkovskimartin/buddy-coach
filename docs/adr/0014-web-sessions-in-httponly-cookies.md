# ADR-0014: Web sessions in httpOnly cookies

- Status: accepted
- Date: 2026-12-03
- Completes: ADR-0011 (PR C)

## Context

The web app kept the access and the refresh token in `localStorage` and sent the access token as
a bearer header. Any script that ran in the page (an XSS hole, a compromised dependency) could
read both and use the 30-day refresh token from anywhere; only the Content Security Policy stood
in the way. The phone app keeps its tokens in the OS keychain/keystore and sends them in bodies
and headers, which is fine there: it has no cookies to protect and no other sites in its process.

In production Caddy serves the web app and `/api/*` on one origin (`infra/production/Caddyfile`,
`VITE_API_BASE_URL=https://${DOMAIN}`, `BUDDY_CORS_ORIGINS=https://${DOMAIN}`). In development
the web app (`localhost:5173`) calls the API on another port (`localhost:8000`): another origin
but the same site.

## Decision

- **Refresh token in a cookie, access token in memory.** The web logs in at
  `POST /auth/web/login` and `POST /auth/web/verify` (the same rules, limits and errors as
  `/auth/login` and `/auth/verify`). The answer is `{access_token, token_type, expires_in}`; the
  refresh token comes only as the cookie `buddy_refresh`: `HttpOnly`, `SameSite=Strict`,
  `Path=/api/v1/auth/web`, `Max-Age` of the refresh lifetime (30 days), `Secure` in
  staging and production (not in development and tests, which run over plain http on
  localhost). No `Domain`, so it stays with the API's host.
- **Only the `/auth/web/*` endpoints receive it**, all behind the Origin check below:
  `POST /auth/web/session/refresh` rotates the cookie and answers a new access token (401 without
  a valid one, and the cookie is cleared); `POST /auth/web/session/logout` revokes it and clears
  the cookie (204 also without one); `login` and `verify` revoke the browser's previous token (an
  invalid one is ignored) before setting the new cookie, so a replaced session does not stay
  usable for 30 days. Rotation, the 10-second grace for parallel refreshes and theft detection
  are the same code as for the phone app.
- **The access token stays a bearer token in memory**, not a cookie. Every other endpoint keeps
  one way to authenticate (a header a page from another site cannot add), so none of them needs a
  CSRF defence and the phone app's path is untouched. The cost is a silent refresh after every
  reload, one request.
- **Transport chosen per client by endpoint**, not by a header or a body field: `/auth/web/*` for
  the browser, `/auth/login`, `/verify`, `/refresh`, `/logout` unchanged for the phone app. The
  response types stay exact (`AccessTokenOut` against `TokenPair`), and the web endpoints never
  read a token from a body or header.
- **CSRF:** the cookie is `SameSite=Strict`, and every `/auth/web/*` request must carry an
  `Origin` listed in `BUDDY_CORS_ORIGINS` (403 `origin_not_allowed` otherwise, also for a missing
  or `null` Origin). Browsers send `Origin` on every POST and a page cannot forge it, so another
  site can neither log a visitor in to its own account nor refresh or end their session. The
  same-origin production setup needs its own origin in `BUDDY_CORS_ORIGINS`, as the production
  compose file already has.
- **CORS** allows credentials for the listed origins only; `*` is refused at start-up.
- **Ending a session clears the cookie:** web logout, a password reset ("log out every device",
  which also revokes every refresh token) and account deletion answer with an expired cookie.
- **Web client:** `BuddyClient({transport: "cookie"})` sends `credentials: "include"` on the
  calls that set or clear the cookie, keeps the access token in a field, refreshes on load and once
  on a 401 (only a 401 from the refresh ends the session; a 403 or a server error does not), and
  takes a browser-wide Web Lock for a refresh so two tabs never rotate the cookie at the same
  moment. Logout tells the other tabs through a `BroadcastChannel`; they drop their access token
  too. Nothing of the
  session is in `localStorage` or `sessionStorage`; tokens an older version left there are removed
  on load.

## Alternatives considered

- **Both tokens in cookies:** no refresh after a reload, but every endpoint would then accept a
  cookie and need a CSRF defence, and the API would have two ways to authenticate everywhere.
- **`__Host-` cookie prefix:** it requires `Path=/`, so the cookie would go with every request;
  the narrow path is worth more. `__Secure-` would only work where `Secure` is set, and the name
  would differ between development and production.
- **A double-submit CSRF token:** the Origin check plus `SameSite=Strict` already refuses every
  cross-site request on the only cookie endpoints, without a second token to manage.

## Consequences

- An injected script can no longer read or carry away the refresh token. While the page is open
  it can still use the session (call the refresh endpoint from the same origin and use the
  access token), so the Content Security Policy stays as important as before.
- Users of the previous web version are logged out once (their `localStorage` tokens are
  removed); the phone app is unaffected.
- Development needs the web app and the API on the same site: both on `localhost` (or both on
  `127.0.0.1`), any ports. `127.0.0.1` against `localhost` is another site, and the browser
  drops a `SameSite=Strict` cookie; the end-to-end tests run the API and the web app on
  `localhost` for this reason.
- A browser without Web Locks (`navigator.locks`, only very old ones) refreshes in each tab
  without the lock. Tabs refreshing at the same moment send the same cookie: the 10-second grace
  lets each succeed, the browser keeps the last cookie and the other new token stays unused until
  it expires. A refresh that reaches the server more than 10 seconds after another tab rotated
  the cookie counts as reuse and ends every session of the account; the user logs in again. No
  second mutex is added for these browsers.
