---
'@objectstack/mcp': patch
'@objectstack/objectql': patch
'@objectstack/rest': patch
'@objectstack/metadata-protocol': patch
'@objectstack/driver-sql': patch
'@objectstack/plugin-security': patch
'@objectstack/types': patch
---

fix: five server answers name the right cause

Clause-②: no
Metadata-protocol: none

- **MCP over stdio:** when the owner of the key is banned during an open session, every call is refused with `401 UNAUTHENTICATED`, as REST refuses the same key. It was a bare error without a code, which a client read as a server failure. Nothing was served before either.
- **Analytics on a datasource that is not connected:** the answer is `503 ERR_DATASOURCE_UNAVAILABLE`, as the data API answers it. It was `500 ANALYTICS_QUERY_FAILED`. `DatasourceUnavailableError` now carries `status: 503`; the data API's answer is unchanged.
- **A condition on a column the table lacks:** when the request is not shown to have named the column, the `400 INVALID_FILTER` no longer tells the caller to correct their filter. It says that the condition may come from an access rule, and whom to ask. A column that the request did name is reported as before.
- **Update by id with no active organization:** it is refused with the `403 PERMISSION_DENIED` that a create gets, which names the missing organization. It was "not found", or "no access to this record". The answer is the same for every id. A delete answers as before (ADR-0123 D2).
- **`limit: 0` on a grouped query:** it answers no group, with `total` the number of all groups, as `limit: 0` on a list answers no record. It answered every group: a caller that sends `limit: 0` with groups and reads the rows gets none from now on, and leaves `limit` out to read them all.
