---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service shows a request through its one internal display module

Clause-②: no
Metadata-protocol: none

No behaviour change. How the approval service shows a request to a reader, at its leaves, now lives in an internal display module that each `ApprovalService` builds once. That covers the fields a reader is served and the snapshot redacted to them, a record's title, the names behind user ids and approver slots, an action row, object and field labels, the reader-locale labels, a position's declared label and a notification recipient's context. The module reads the service's field-visibility source and tenancy posture when it asks, so a source attached after the service is built is the one used, and it makes its system reads with the service's one system context. The package exports the same names, and `ApprovalService` keeps the same public members and types.
