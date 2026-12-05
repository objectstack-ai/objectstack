---
'@objectstack/spec': minor
---

**Shipped in 19.0.0-next.3**, whose CHANGELOG missed this entry; listed here one prerelease late.

feat(spec): a run's step log names the child runs a step started (`ExecutionStepLogSchema.childRunIds`, `childRunIdsTruncated`, ADR-0162 Execution item 8)

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — `skills/` names none of `ExecutionStepLog`, `childRunIds`, `childRunIdsTruncated` or `runStartedFor` (git grep, 0 hits): the step log is a runtime record no skill teaches an author to write

Widened: `ExecutionStepLogSchema` gains two optional keys. `childRunIds: string[]`: the run ids of the child runs the step started, the one run of a `subflow` and, for a `map`, the item runs that execution of the step started, at most 200, the first ones started. Absent for a step that started none. `childRunIdsTruncated: true`: the step started more child runs than `childRunIds` names, either more than 200, or the run's history row shed the step's links to fit its size limit, leaving `childRunIds` absent. The engine writes both (`@objectstack/service-automation`); a reader of `getRun` can walk a run's tree from its root with them. Nothing an author writes in a flow changes.
