---
'@objectstack/spec': patch
---

chore(spec): the liveness ledger cites the automation module that publishes connector descriptors

Clause-②: no
Metadata-protocol: none

The evidence for the connector rows (`name`, `label`, `type`, `description`, `icon` and the action keys, labels, descriptions, input and output schemas and effect) now points at `engine-extensions.ts`, where the automation engine's connector registry and its descriptor projection live, instead of the retired facet file and the engine file. The flow `type` row names the same module for trigger binding. No behaviour change.
