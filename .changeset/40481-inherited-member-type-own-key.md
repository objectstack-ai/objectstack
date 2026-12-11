---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a `/meta` single-item read or delete naming an inherited object member as its type answers what an unknown type answers

Clause-②: no
Metadata-protocol: none

`GET` and `DELETE /api/v1/meta/:type/:name`, and the MCP tools `get_metadata_item` and `delete_metadata_draft`, answered `503 SERVICE_UNAVAILABLE` (MCP: `500 INTERNAL_ERROR`, "Reading the metadata failed") when the type was a name every plain object inherits, such as `constructor`, `toString` or `__proto__`. An unknown type such as `fieldz` answers `404 RESOURCE_NOT_FOUND` on the read and `200` with nothing deleted on the delete, and these names now answer the same. A client or monitor no longer reads bad input as a store outage and retries it.

The protocol folded the type between its plural and singular spellings by indexing the spelling maps directly, which answers an inherited member for those names; the store then refused it as a filter value. The single-item read, delete and draft-address paths now fold by own key (`pluralToSingular`, `singularToPlural` and a two-way fold built on them). Nothing was ever read, written or deleted on the old path.
