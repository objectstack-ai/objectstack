---
'@objectstack/plugin-security': patch
---

fix(security): a by-id write under a select policy that does not compile gets the record-level 403 for every id

Clause-②: no
Metadata-protocol: none

When a caller's select row-level policy cannot be compiled by the driver (its read answers `400 INVALID_FILTER`), a by-id update or delete now answers the record-level `403 PERMISSION_DENIED` ("You do not have access to this record…") whatever the id names: the caller's own row, another user's row, or an id naming no row, on every sharing model. Before, on a `private` or `public_read` object (update and delete) and on a `public_read_write` object (delete), the caller's own row got the read's `400 INVALID_FILTER` while another user's row and a missing id got the record-level 403, so only the caller's own row answered differently. Who may write is unchanged: every such write was refused before and is refused now. The policy itself is still reported by the read, which keeps answering `400 INVALID_FILTER`.
