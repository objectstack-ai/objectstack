---
'@objectstack/spec': patch
---

chore(spec): the liveness ledger cites the automation run module for retries and node timeouts

Clause-②: no
Metadata-protocol: none

The evidence for the flow `errorMessage` row and the `errorHandling` retry rows (`maxRetries`, `backoffMs`, `backoffMultiplier`, `maxRetryDelayMs`, `jitter`) now points at `engine-run.ts`, where the retry loop lives, instead of the retired run facet file and the engine file. The node `timeoutMs` row points at `dag-traversal.ts`, which reads the key and races the node against it. No behaviour change.
