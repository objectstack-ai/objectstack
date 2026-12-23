---
'@objectstack/runtime': patch
---

fix(runtime): a locale or object name in the path that is not valid URL encoding answers as a wrong request, not a server error

Clause-②: no
Metadata-protocol: none

Two more places answered `500 INTERNAL_ERROR` ("URI malformed") when the path held a broken escape such as `%zz`.

- **`/i18n`, on every server:** `GET /i18n/translations/:locale` and `GET /i18n/labels/:object/:locale` answer `400 VALIDATION_ERROR` now, and the message says which part of the path is wrong, for example "The locale in the path is not a valid URL-encoded segment." On a host built with `createHonoApp`, `GET /i18n/labels/:object?locale=` does too.
- **`/data/:object`, on a host built with `createHonoApp`:** the routes answer `404 OBJECT_NOT_FOUND` now, as they do for any object that does not exist and as the standalone server already did. A permission refusal on such a path is answered as `403 PERMISSION_DENIED`, without an object name.

A caller who is not signed in gets the same `401` as before, and a valid path is read as before.
