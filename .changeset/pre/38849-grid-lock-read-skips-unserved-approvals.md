---
'@object-ui/react': patch
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): a list on a deployment with no approvals service sends no batch lock read, so the browser logs no 501 error

Clause-②: no
Metadata-protocol: none

The list's approval lock read (`POST /api/v1/approvals/records/:object/locks`, sent on the first cell or row selection) is no longer sent once discovery has answered without `routes.approvals`. Discovery leaves that key out exactly when the server runs no approvals service. The read used to go out and come back 501. The hook latched that answer, but the browser had already logged the failed request as a red console error on every page load. Until discovery answers, the read goes out as before, and the latched 501 stays as the fallback. `@object-ui/react` exports `isRouteWithheld(discovery, key)`, the shared check: it is true only when a discovery document with a `routes` map has answered without the key.
