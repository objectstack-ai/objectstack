---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service resumes a request's run through its one internal runs module

Clause-②: no
Metadata-protocol: none

No behaviour change. The resume of a request's run (the pre-flight that refuses a decision whose run can no longer be resumed, the one resume that carries the service's authority, the report of a host with no automation engine to advance a run, and the resume of an outcome already recorded) now lives in the same internal runs module each `ApprovalService` builds once. It reads the service's automation engine when it asks, so an engine attached after the service is built is the one used; the continuation a stranded resume was carrying is still journalled by the service itself. The package exports the same names, and `ApprovalService` keeps the same public members and types.
