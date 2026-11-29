---
'@objectstack/spec': minor
---

feat(spec): a run's step log names the child runs a step started (`ExecutionStepLogSchema.childRunIds`, ADR-0162 Execution item 8)

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — `skills/` names none of `ExecutionStepLog`, `childRunIds`, `runStartedFor` or `unjudged_since` (git grep, 0 hits): the step log is a runtime record no skill teaches an author to write

Widened: `ExecutionStepLogSchema` gains the optional `childRunIds: string[]`: the run ids of the child runs the step started, the one run of a `subflow` and, for a `map`, the item runs that execution of the step started. Absent for a step that started none. The engine writes it (`@objectstack/service-automation`); a reader of `getRun` can walk a run's tree from its root with it. Nothing an author writes in a flow changes.
