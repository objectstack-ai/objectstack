---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service's collaborator surfaces and options move to their own module

Clause-②: no
Metadata-protocol: none

No behaviour change. `ApprovalEngine`, `ApprovalClock`, `ApprovalResumeSurface`, `ApprovalMessagingSurface`, `ApprovalBuiltinTemplate`, `ApprovalServiceOptions`, `ApproverQueueSource` and the object-read admission types now live in a module of their own inside the package; the package exports the same names with the same types, and the built JavaScript is byte-identical.
