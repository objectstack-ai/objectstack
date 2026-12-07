---
'@object-ui/auth': patch
'@object-ui/console': patch
---

perf(console): a returning visit asks the shell's permissions, app lists and app bundle while the page is still loading

Clause-②: no
Metadata-protocol: none

Who sees it: a signed-in person reopening the console on an app route, `/` or `/home`.

- **Before:** `GET /auth/me/permissions`, `GET /meta/app` and the URL's `GET /meta/app/APP/bundle` left only after the session check had answered and the console had rendered far enough to ask; `GET /me/apps` waited one more wave, for the permissions answer.
- **Now:** the page asks all four while it is still parsing, beside the session check, and the console takes each answer instead of asking again. Measured locally under a 300 ms network: the four answers land about 600 ms sooner and the first list rows paint about 200 ms sooner; every read still goes out once.
- The console takes an early answer only when its own request would have been the same one: same URL, Bearer, language, tenant header and session user, a plain `GET`, within a minute. Any difference costs a request, never a wrong answer. A session check that answers signed out or fails aborts the early reads, so nothing of them is used.
- The console now sets `<html lang>` to the language it boots in before it first renders, so the boot's first requests carry that language instead of `en`, and keeps it (`os:boot:lang` in `localStorage`) for the next load's early reads.
