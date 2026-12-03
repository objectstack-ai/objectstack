---
'@objectstack/spec': patch
---

**Shipped in 19.0.0-next.3**, whose CHANGELOG missed this entry; listed here one prerelease late.

feat(spec): a run's writes name the root run of its tree (`ExecutionContext.flowRootRunId`, `HookContext.provenance.flowRootRunId`, ADR-0162 D5)

Clause-②: yes (widening)
Metadata-protocol: none

Widened: `ExecutionContextSchema` and the `provenance` of `HookContextSchema` gain the optional string `flowRootRunId`, beside `flowRunId`: the run id of the root of the run tree the writing run belongs to (the run itself for a root run). The automation engine stamps it on every write a run makes; it is never read from a request. Nothing an author writes changes.
