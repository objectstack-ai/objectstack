---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service's action-link page declarations and actor helpers move to their own modules

Clause-②: no
Metadata-protocol: none

No behaviour change. The ADR-0043 action page's declarations (`ACTION_TOKEN_TTL_MS`, `ActionTokenOutcome`, `actionRedemptionPage` and the page's private helpers) and the helpers that read who is acting off an execution context now live in modules of their own inside the package; the package exports the same names with the same values and types.
