---
'@objectstack/spec': patch
---

chore(spec): the liveness ledger cites the automation module that renders a flow's terminal messages

Clause-②: no
Metadata-protocol: none

The evidence for the translation rows `flows.successMessage` and `flows.errorMessage` now points at `engine-evaluation.ts`, where the automation engine renders a flow's terminal message, instead of the engine file. No behaviour change.
