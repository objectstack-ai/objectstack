---
'@objectstack/plugin-security': patch
---

fix(security): a writer the read door refuses gets that one refusal from every by-id write

Clause-②: no
Metadata-protocol: none

A caller who holds an object's write grant but whose read is refused (a capability the object requires for a read and not for a write, ADR-0066 ⑤) now gets the read door's refusal from a by-id update or delete whatever the id names: its own row, another user's row, or an id naming no row, on every sharing model. Before, on a `private` or `public_read` object (update and delete) and on a `public_read_write` object (delete), its own row got the read door's `403 PERMISSION_DENIED` ("You do not have permission to perform this action…") while another user's row and a missing id got the record-level `403 PERMISSION_DENIED` ("You do not have access to this record…"), so only the caller's own row answered differently; an update on a `public_read_write` object already gave the read door's refusal for all three. The status and code are unchanged; the message and the served `details` object for another user's row and a missing id become the read refusal's own, the answer the caller's own row and its read already get. Who may write is unchanged.
