---
'@objectstack/plugin-approvals': patch
---

fix(approvals): an approval request's snapshot is served under the reader's field-level redaction whatever the read projects

Clause-②: no
Metadata-protocol: none

An approval request's value-bearing snapshot columns are served under the reader's field-level redaction on every read of the generic data door (`GET /api/v1/data/sys_approval_request`, the by-id read, exports and the data tools), whatever columns the read selects. The snapshot of the submitted record now follows the same rule as the prior values and readings beside it: a reader is served only the subject fields they may read and are not served masked, under any projection; and when the redaction fails on a read, the snapshot is not served on it. Readers served every field, and system reads, see the snapshot as before. Nothing an author can write changes.
