---
'@objectstack/spec': patch
'@objectstack/runtime': patch
---

fix(spec): a `/meta` type segment spelled like an inherited object property is refused 400 as an unknown type

Clause-②: no
Metadata-protocol: none

`canonicalMetaUrlType`, `unrecognisedMetaTypeRefusal` and the misspelling verdict now look a spelling up among the URL map's own keys only. A segment such as `constructor`, `toString` or `__proto__` used to read as a recognised spelling, so the unknown-type refusal was skipped and the request failed further in, mostly with a 503. Each door below is measured against the unknown type `fieldz` at the same door. On the REST server and the runtime dispatcher, the list read (`GET /api/v1/meta/TYPE`) and the save (`PUT /api/v1/meta/TYPE/NAME`) answer `400 INVALID_REQUEST`, as for `fieldz`. The dispatcher's single-item read answers `404 RESOURCE_NOT_FOUND`, as it did before, and its `DELETE` answers `405 METHOD_NOT_ALLOWED`, since that door deletes nothing; both match `fieldz`. Two REST doors still differ from `fieldz`: the single-item read and `DELETE /api/v1/meta/TYPE/NAME` answer `503 SERVICE_UNAVAILABLE`, where `fieldz` answers `404 RESOURCE_NOT_FOUND` and `200` with nothing deleted. That comes from a second type lookup in the metadata protocol, which this change does not touch. Nothing is read, written or deleted on any of these paths. No request that succeeded before changes.

The MCP draft door's `list_metadata_items` refuses such a `type` `400 INVALID_REQUEST` before any read, as it refuses any undeclared type, and `save_metadata_draft` refuses it `400 INVALID_REQUEST` with nothing written. Its item read and draft delete hand the name to the protocol and answer an error, whose status is not pinned here. The type fold no longer carries a fallback for the non-string the old lookup answered.
