---
'@objectstack/runtime': patch
---

fix(runtime): the adjustment doors answer 400 `not_adjustable` for a position or permission set authored in the organization's own package, and a refused default-visibility read says it was a read

Clause-②: no
Metadata-protocol: none

Only what an installed app ships is adjusted in place; a position or permission set in a package the organization made itself is edited directly. The doors said so, but for an item in a writable package they answered something else:

- `PUT /api/v1/security/positions/:name/adjustment` answered `409 RESOURCE_CONFLICT` ("Package … is writable: customize it directly"). It now answers `400 VALIDATION_ERROR` with `reason: 'not_adjustable'`, as documented.
- `PUT /api/v1/security/permission-sets/:name/adjustment` answered `503 SERVICE_UNAVAILABLE`, as if a read had failed. It now answers the same `400`.

Nothing was written before, and nothing is written now. A client that matched the `409` or the `503` for this case matches the `400` and its `reason` instead.

`GET /api/v1/security/object-default-visibility` refused to a caller without `manage_metadata` now says that reading the default visibility requires the capability. It said "Saving a metadata item requires…". The status and code are unchanged.
