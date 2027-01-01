---
'@object-ui/app-shell': patch
---

fix(app-shell): an action link carries the signed-in person's email, and opens on the server from a record page

Clause-②: no
Metadata-protocol: none

`${ctx.user.email}` in the `target` of an action that the browser opens itself was always empty in the Console, on list pages and on record pages. It is now the signed-in person's email, percent-encoded.

On a record page, where the Console and the server have different origins, an action link to a path on the server (`/api/...` or `${ctx.apiBase}/...`) opened that path on the Console's origin. It now opens on the server, as it does from a list page.
