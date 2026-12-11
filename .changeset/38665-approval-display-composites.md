---
'@objectstack/plugin-approvals': patch
'@objectstack/spec': patch
---

refactor(plugin-approvals): the approval service names a request's subjects and lookup targets through its one internal display module

Clause-②: no
Metadata-protocol: none

No behaviour change. The display composites are now in the same internal display module each `ApprovalService` builds once. They cover a subject's title and object label on an inbox row and for each notification recipient, the lookup fields a payload names, which of their target objects the reader is admitted to, and whether a free-text search may match inside a snapshot. The module reads the service's object-level read admission when it asks, so an admission attached after the service is built is the one used. In `@objectstack/spec`, the translation liveness ledger's evidence pointer for the reader-locale labels now names the file that declares them. The package exports the same names, and `ApprovalService` keeps the same public members and types.
