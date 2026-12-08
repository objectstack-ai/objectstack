---
'@objectstack/runtime': patch
---

fix(runtime): `PATCH /api/v1/packages/:id` refuses a non-string `name`, `description` or `version` instead of dropping it

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered package-patch-string-body-key-type-refused -->

Who sees it: an administrator, or a script or AI agent driving the packages API, who sends `name` (or `description`, `version`) with a value that is not a string.

**BREAKING** for a caller of `PATCH /api/v1/packages/<id>` that sends `name`, `description` or `version` with a value that is not a string beside a key it saves: it answered `200` and saved the other keys; it answers `400 VALIDATION_ERROR` and saves nothing.

- **Before:** the door read those keys only when they were strings, so `{ "name": 42, "description": "x" }` answered `200` with the description saved and the rename silently gone.
- **After:** the request answers `400 VALIDATION_ERROR` naming each such key (`manifest.name` under the wrapper) and the type it got, and nothing is written. String values behave as before; `null` is refused too (it was dropped, never applied as a clear), and an empty `description` string still clears.
- Migration: send `name`, `description` and `version` as strings, or leave the key out (`"version": 2` becomes `"version": "2.0.0"`). Studio's package dialog and the SDK's `packages.update` already send strings and are unaffected.
