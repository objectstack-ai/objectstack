---
'@objectstack/rest': patch
---

feat(rest): the anonymous form doors carry a per-form, per-address limit

Clause-②: no
Metadata-protocol: none

`GET /forms/SLUG` and `POST /forms/SLUG/submit` (and their `/environments/ENV` forms) now carry a built-in limit for each form and each client address: 20 requests per door in a 60-second window. Over the limit a door answers `429` with `code: RATE_LIMIT_EXCEEDED` and a `Retry-After` header in whole seconds.

- A request counts once its slug names an open form, before the door reads or validates what was sent, so a submission the door refuses spends the budget an accepted one does.
- The client address is the platform's one client-address rule: forwarded headers count only where the deployment declares a trusted proxy (`server.trustProxy`). A request whose address cannot be established counts under one shared key.
- The limit is always on and has no metadata key or setting. Each server process counts on its own.
