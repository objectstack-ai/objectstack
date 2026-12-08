---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service's row mapping, SLA deadline and notice helpers move to their own modules

Clause-②: no
Metadata-protocol: none

No behaviour change. The internal helpers that turn a stored approval request or action row into what the service serves (with the pending slate as every door reads it and each decision attachment), compute a request's wall-clock SLA deadline and serve a working calendar's refusal to count it, build an approval notification's payload, mint a row id, read the organization a value or team row names, and judge a blank decision output now live in modules of their own inside the package. None of them was exported, so the package exports the same names with the same values and types.
