---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service's approver-directory bounds and refusals move to their own modules

Clause-②: no
Metadata-protocol: none

No behaviour change. The approver directory's read bounds, its refusal (`ApproverDirectoryUnreadableError`), the approver-type sets, the expression-approver roots and context (`ApproverExpressionContext`), and the package-scoped refusal helpers now live in modules of their own inside the package; the package exports the same names with the same values and types.
