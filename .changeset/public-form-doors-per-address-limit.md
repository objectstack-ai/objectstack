---
'@objectstack/rest': patch
'@objectstack/cli': patch
---

feat(rest): the anonymous form doors carry a per-form, per-address limit

Clause-②: no
Metadata-protocol: none

`GET /forms/SLUG` and `POST /forms/SLUG/submit` (and their `/environments/ENV` forms) now carry a built-in limit for each form and each client address: 20 requests per door in a 60-second window. Over the limit a door answers `429` in the platform's error envelope, `{ success: false, error: { code: 'RATE_LIMIT_EXCEEDED', message, httpStatus: 429, details: { retryAfterSeconds } } }`, with a `Retry-After` header carrying the same whole seconds.

- One form has one budget per client address on the server, whichever mount or environment address the request arrives through.
- A request counts once its slug names an open form, before the door reads or validates what was sent, so a submission the door refuses spends the budget an accepted one does. A slug that names no open form spends nothing.
- The client address is the platform's one client-address rule: forwarded headers count only where the deployment declares a trusted proxy (`server.trustProxy`). Behind a reverse proxy, declare it in `server.trustProxy` so each visitor counts under its own address; a counted request carrying a forwarded-address header the rule did not believe is logged once, naming that setting. Requests whose address cannot be established share one key per form and door, and the server logs that once.
- The counters live in the kernel `cache` service when one is registered, so server processes sharing that cache share one limit; without one each process counts on its own, and the server logs that once.
- The limit is always on and has no metadata key or setting.
- The Console's `/forms/SLUG` redirect answers the door's `429` with its `Retry-After` instead of the not-found answer. A visit through that link spends two counts at the resolve door: the redirect asks the door, and the form page asks again when it loads.
