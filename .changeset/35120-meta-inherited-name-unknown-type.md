---
'@objectstack/spec': patch
'@objectstack/runtime': patch
---

fix(spec): a `/meta` type segment spelled like an inherited object property is refused 400 as an unknown type

Clause-②: no
Metadata-protocol: none

`canonicalMetaUrlType`, `unrecognisedMetaTypeRefusal` and the misspelling verdict now look a spelling up among the URL map's own keys only. A segment such as `constructor`, `toString` or `__proto__` used to read as a recognised spelling, so `PUT`, `GET` and `DELETE /api/v1/meta/<that name>/…` and the MCP `type` argument failed further in with a 500 or 503. They now answer `400 INVALID_REQUEST`, the same answer as any other unknown type. No request that succeeded before changes.

The MCP draft door's `list_metadata_items` refuses such a `type` before any read, as it refuses any undeclared type; its type fold no longer carries a fallback for the non-string the old lookup answered.
