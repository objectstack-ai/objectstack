---
'@objectstack/spec': patch
---

chore(spec): the liveness ledger cites the wait node as `waitEventConfig`'s consumer

Clause-②: no
Metadata-protocol: none

The evidence for the flow node's `waitEventConfig` row now points at its runtime consumer, the wait node (`builtin/wait-node.ts`), instead of the automation engine file, whose only mention of the key moved with the node-type registry. No behaviour change.
