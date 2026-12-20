---
'@objectstack/cloud-connection': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(marketplace): a local package install says which step it is on while it runs

Clause-②: yes (widening)
Metadata-protocol: none

A local package install (`POST /api/v1/marketplace/install-local`) can now be followed while it runs. The request may carry a `progressId` the caller makes (8 to 64 letters, digits, `-` or `_`; a UUID fits). While the install is running, `GET /api/v1/marketplace/install-local/progress/:progressId` returns `{ phase, step, total }`. The phases, in order, are `fetch`, `check`, then `register` for a managed install or `copy` for an unmanaged one, then `migrate`, `seed` and `finish` (only the steps that install takes). The progress is kept in memory on the runtime, is shown only to the user who started the install (anyone else gets `404`, the same as an unknown id) and is removed when the install answers. A malformed `progressId` is ignored and the install runs as before. The route takes no query parameters and needs the same `manage_metadata` capability as the install.

While a local install runs, the Console package page now shows "Step N of M: phase" next to the elapsed time, and the busy button shows the phase name. If the runtime has no progress route, the page shows what it showed before. An install into another environment through the control plane still shows only the elapsed time. Nothing to migrate.
