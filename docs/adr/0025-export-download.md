# ADR-0025: Large exports: bounded memory, two places, a single-use download

- Status: accepted
- Date: 2026-12-23
- Extends: ADR-0019 (its ZIP format is unchanged)

## Context

The ZIP export held one photo at a time, but the whole of `data.json` as objects and text (30,000
diary entries: 76 MB for 7 MB of JSON), any number of exports could run at once, and the browser
kept the whole ZIP in memory before saving it. The fallback server has 1 GB. A download that
failed on the server after its first bytes also ended like a complete one, because Starlette's
`BaseHTTPMiddleware` closes the answer properly in that case: a broken ZIP looked good.

## Decision

- **Memory:** check-ins, workouts, weights and meals, the lists that grow with every day of use,
  are read through a server-side cursor (500 rows at a time) while `data.json` is written, record
  by record. What is limited anyway (account, profile, goals, the coach's 500 exchanges, 2000 photo
  records, connections, consents) is read before the response starts, so most errors still get a
  proper answer. The transaction is open only while `data.json` is sent, not during the photos.
- **Places:** one ZIP export per user (429 `export_running`) and two on the server (503
  `export_unavailable`), held in the memory of the one API process like food recognition's. The
  place is freed when the response ends, however it ends. A receiver that takes nothing for two
  minutes, or needs more than an hour in all, is cut off. A refusal for want of a place does not
  count towards the 3 exports an hour.
- **An answer cut off never looks complete:** the request middleware is plain ASGI.
- **Browser download:** `POST /privacy/export/ticket` (logged in, the export's attempt limit)
  answers 204 with the cookie `buddy_export`: a random 256-bit ticket, `HttpOnly`,
  `SameSite=Strict`, `Secure` in production, `Path=/api/v1/privacy/export/download`, 30 seconds.
  The web app then opens that address, and the browser saves the file straight to disk.
  `GET /privacy/export.zip` with a bearer token stays for the API and the phone app.

## Why the download is safe

| Question | Answer |
| --- | --- |
| Can the address leak the right to the data (history, proxy or server logs, referrer, a shared link)? | It is the same for everybody and holds no secret; the ticket is only in the cookie. |
| Can a script on the page read it? | No, `HttpOnly`. A script that can use the session could fetch the export before, too. |
| Can another site start it? | The ticket needs the bearer token; the cookie is not sent for another site's request. |
| Can it be used twice, later or for another account? | It is deleted at its first use, valid 30 seconds and stored (as a hash) under its user; a new one replaces an unused one. |
| Does it open anything else? | No: it is not a login, and no other endpoint reads it. |
| Is a copy kept? | `Cache-Control: no-store`, as before; the ticket is never logged (tested). |

What remains: for those seconds whoever controls the same browser profile could take the file, as
they could with the open session. A logout or a new password in those seconds does not take the
ticket back, and does not stop a download already started. Two slow receivers can keep both places
for up to an hour; the JSON export stays open meanwhile.

## Alternatives considered

- **A signed link with the token in the address:** ends in the browser's history and in the logs of
  every proxy; single use only softens that.
- **A form posting the token:** needs the content security policy's `form-action` opened for the
  API in development, and an error would replace the app's page.
- **Writing the file in the browser piece by piece:** works in Chromium only.
- **Tickets in the database:** a table and a clean-up for something that lives 30 seconds. With a
  second API process the places and tickets must move there (or to one shared store).

## Consequences

- The page no longer learns whether the download finished; the browser shows it. Refusals (limit,
  a running export, busy) still come before it, on the page. The ticket holds the user's place.
- Entries added while the photos are sent are in `data.json`; the photo list is from the start.
- The JSON export (`/privacy/export`) also streams in 64 KB chunks with the same send/total
  timeouts (since #117) and still does not use the ZIP photo-decryption gate or 3/hr limit.
