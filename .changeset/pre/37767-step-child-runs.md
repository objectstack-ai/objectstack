---
'@objectstack/service-automation': patch
---

**Shipped in 19.0.0-next.3**, whose CHANGELOG missed this entry; listed here one prerelease late.

feat(automation): a delegating step records the child runs it started (ADR-0162 Execution item 8)

Clause-②: yes (widening)
Metadata-protocol: none

Widened: `AutomationEngine` gains the public read `runStartedFor(context)` and an optional second argument to `getRun(runId, { strict })`; a node executor's result (`NodeExecutionResult`) gains the optional `childRunIds`, and the exported step type (`StepLogEntry`) gains the optional `childRunIds` and `childRunIdsTruncated`, which the engine writes onto the step's log entry (`ExecutionStepLogSchema`, in `@objectstack/spec`).

- **`childRunIds` on a step.** A `subflow` step names the one run it started, on every exit: paused on its child, completed, failed or refused. A `map` step names the item runs that execution of the step started. Absent on a step that started none, and on a child that paused with no run id. `getRun` serves it with the rest of the step log, so a reader can walk a run's tree from its root; before this, a parent's link to its child lived only on the parent's pause (`correlation: 'subflow:<id>'`), and only while the parent was parked.
- **A step names at most 200 child runs.** A `map` can start up to 10,000 item runs. A step whose execution started more than 200 names the first 200 started and carries `childRunIdsTruncated: true`, so a reader never takes the list for all of them.
- **What the durable history keeps of the links.** A log of more than 200 steps is compacted for history: it keeps every top-level step and every failure while those number 200 or fewer, and otherwise the most recent 200 of them, so compaction can drop a step with its link. A terminal run's step log over the history row's 64 KB cap is stored without every step's `childRunIds`, each step that named child runs marked `childRunIdsTruncated: true`, before any step is dropped; only a log still over the cap without them is halved from its head, as before. A mark costs 28 bytes on each step it lands on, so a log that fits the cap without its links by less than its marks' bytes is halved where a log that never named a child run was not.
- **`runStartedFor(context)`.** A run that ends inside `execute` answers no `runId` (the contract sets it on a paused run only). The engine now answers the id of the run the last `execute` call started for that very context object, whatever it ended in. A run is named once it is past the gates that skip it and leaves a history row, or where it fails before its first node and is recorded as failed; `undefined` where no run started (the flow was missing, disabled, had no start node, or its start condition or the re-entry guard skipped it). Under `errorHandling.strategy: 'retry'` it is the last attempt that started a run. The `subflow` and `map` nodes read it for a child that ended inside the call.
- **`getRun(runId, { strict: true })`.** A store that fails is still logged and read as `null` by default. With `strict`, its failure is thrown instead, so a caller that decides on a missing run can tell a run with no row from a store that did not answer.

Unchanged: what a run does, the `runId` the contract returns, every existing step field, and which steps a run's history row keeps, but for the marks' bytes above.
