---
'@objectstack/plugin-approvals': patch
'@objectstack/spec': patch
---

fix(approvals): the values a request holds of its record are served only where the reader's field answer can be had

Clause-②: yes (widening)
Metadata-protocol: none

An approval request's values of its record (the snapshot, the prior values and the readings, and every member derived from them: `payload_display`, `payload_labels`, a title picked from the record) follow the record's own door. Where a field-visibility service is installed but cannot say which fields of the record a reader may see, none of them is served to that non-system reader, on the generic data door (`GET /api/v1/data/sys_approval_request`) and on the approvals door alike, and a query over them by that reader is refused (`403 PERMISSION_DENIED`). The record lock's refusal and a notification name the record without its title then.

`ApprovalRequestRow` gains one optional member, `payload_withheld: true`, served on such a row so a client can say the values are unavailable for now instead of rendering an empty record. It is absent whenever any value is served, and on a system read.

Unchanged: a reader with a field answer is served the values narrowed to it, a system read is served them whole, and with no field-visibility service installed the snapshot is served whole, as the record is.

`ApprovalService.attachFieldVisibility` (and the `fieldVisibility` option) also accepts a resolver asked on every read; a resolver that answers `undefined` means no field-visibility service is installed.
