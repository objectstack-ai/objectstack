---
'@objectstack/plugin-security': patch
---

fix(security): a writer the read door refuses gets that one refusal from every by-id write

Clause-②: no
Metadata-protocol: none

A caller who holds an object's write grant but whose read is refused (a capability the object requires for a read and not for a write, ADR-0066 ⑤) now gets the read door's refusal from a by-id update or delete whatever the id names: its own row, another user's row, or an id naming no row, on every sharing model. Before, its own row got the read door's `403 PERMISSION_DENIED` ("You do not have permission to perform this action…") while another user's row and a missing id got the record-level `403 PERMISSION_DENIED` ("You do not have access to this record…"), so only the caller's own row answered differently. The status and code are unchanged; who may write is unchanged.
