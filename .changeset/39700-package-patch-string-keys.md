---
'@objectstack/runtime': patch
---

fix(runtime): `PATCH /api/v1/packages/:id` refuses a non-string `name`, `description` or `version` instead of dropping it

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator, or a script or AI agent driving the packages API, who sends `name` (or `description`, `version`) with a value that is not a string.

- **Before:** the door read those keys only when they were strings, so `{ "name": 42, "description": "x" }` answered `200` with the description saved and the rename silently gone.
- **After:** the request answers `400 VALIDATION_ERROR` naming each such key (`manifest.name` under the wrapper) and the type it got, and nothing is written. String values behave as before.
