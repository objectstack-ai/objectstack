---
'@objectstack/spec': patch
'@objectstack/runtime': patch
---

fix(spec): a `/meta` type segment spelled like an inherited object property is refused 400 as an unknown type at the `/meta` list and save doors

Clause-②: no
Metadata-protocol: none

`canonicalMetaUrlType`, `unrecognisedMetaTypeRefusal` and the misspelling verdict now look a spelling up among the URL map's own keys only. A segment such as `constructor`, `toString` or `__proto__` used to read as a recognised spelling, so the unknown-type refusal was skipped and the request failed further in. Each door below is measured against the unknown type `fieldz` at the same door, before and after this change:

- `GET /api/v1/meta/TYPE` (the list read), on the REST server and on the runtime dispatcher: `400 INVALID_REQUEST`, as for `fieldz`. It answered `503 SERVICE_UNAVAILABLE` before.
- `PUT /api/v1/meta/TYPE/NAME` (the save), on both: `400 INVALID_REQUEST`, as for `fieldz`, with nothing written. It answered `503 SERVICE_UNAVAILABLE` before.
- `GET /api/v1/meta/TYPE/NAME` (the single-item read) on the dispatcher: `404 RESOURCE_NOT_FOUND`, as for `fieldz`. Unchanged.
- `DELETE /api/v1/meta/TYPE/NAME` on the dispatcher: `405 METHOD_NOT_ALLOWED`, as for `fieldz`, since that door deletes nothing. Unchanged.
- `GET /api/v1/meta/TYPE/NAME` on the REST server: `503 SERVICE_UNAVAILABLE`, where `fieldz` answers `404 RESOURCE_NOT_FOUND`. It answered `500 INTERNAL_ERROR` before.
- `DELETE /api/v1/meta/TYPE/NAME` on the REST server: `503 SERVICE_UNAVAILABLE`, where `fieldz` answers `200` with nothing deleted. It answered `500 INTERNAL_ERROR` before.

The last two doors still differ from `fieldz` because the metadata protocol looks the type up a second time in its own spelling maps, which this change does not touch; that residue is tracked in #40481. Nothing is read, written or deleted on any of these paths. No request that succeeded before changes.

The MCP draft door's `list_metadata_items` refuses such a `type` `400 INVALID_REQUEST` before any read, as it refuses any undeclared type, and `save_metadata_draft` refuses it `400 INVALID_REQUEST` with nothing written. Its item read and draft delete hand the name to the protocol and answer an error, whose status is not pinned here. The type fold no longer carries a fallback for the non-string the old lookup answered.
