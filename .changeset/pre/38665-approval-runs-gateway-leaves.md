---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service reads the automation engine around a request's run through one internal runs module

Clause-②: no
Metadata-protocol: none

No behaviour change. The reads of the automation engine around a request's run (which package's body a flow runs, which engine slot and body a request's flow is filed under, whether the step being opened is a node of the armed body, the `revise` edge a send-back needs, the pause a recorded continuation was refused on, whether a run ended having run the armed body, and how a refused resume or a stranded subflow parent is read) now live in an internal module each `ApprovalService` builds once. It reads the service's automation engine when it asks, so an engine attached after the service is built is the one read. The package exports the same names, and `ApprovalService` keeps the same public members and types.
