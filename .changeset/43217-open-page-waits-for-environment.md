---
'@object-ui/data-objectstack': patch
'@object-ui/types': patch
'@object-ui/react': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

A page that is already open waits while its environment starts, instead of showing an error (objectstack#43217).

- When the server answers a read with its declared "starting, nothing was executed" answer (`503` with `retryable: true` and `retryAfterSeconds`), the data adapter sends the read again after that many seconds, for up to 60 seconds. The list, record or dashboard then loads with no click. A read is a `GET`, or a `POST` to a route that only reads (a record page, an object query, a dataset query or its batch). Writes are never sent again.
- After 10 seconds of waiting the console shows one line above the page: "Waking up your system — the first open can take about half a minute…". On a phone it shows there too.
- After 60 seconds the line reads "The system cannot be reached right now", with a Retry button and the server's error code behind "Details". Retry waits again and then reloads the data of every view, without reloading the page.
- The texts of a starting environment say "system", in all 11 languages: these two lines, the same line on the loading screen, and the notice of a save that was not submitted ("The system is starting up, so this save was not submitted. …").
- Every other answer (401, 403, 404, 400, a `503` without those fields) is shown at once, as before.
- New in `@object-ui/data-objectstack`: the connection state `waking`, `getEnvironmentStartFailure()`, `retryEnvironment()` and the constant `ENVIRONMENT_START_BUDGET_MS`. A `Record` keyed by every `ConnectionState` needs an entry for `waking`. `autoReconnect: false` turns the waiting off.
