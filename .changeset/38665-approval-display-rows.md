---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service decorates inbox rows and renders action rows through its one internal display module

Clause-②: no
Metadata-protocol: none

No behaviour change. The inbox row's display fields (record title, submitter and approver names, object label, `payload_display` and `payload_labels`) are now attached by the internal display module each `ApprovalService` builds once, together with the check of whether a lookup target's declared exposure serves `get`. The same module renders an action row's step label and the platform's notes in the reader's language. `ApprovalService.localizeActionRows` keeps its signature and hands the rows to that module. The package exports the same names, and `ApprovalService` keeps the same public members and types.
