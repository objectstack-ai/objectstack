---
'@objectstack/spec': patch
'@objectstack/service-automation': patch
---

feat(automation): a delegating step records the child runs it started (ADR-0162 Execution item 8)

Clause-②: yes (widening)
Metadata-protocol: none

Widened: the run log's step entry (`ExecutionStepLogSchema`) gains the optional, engine-written `childRunIds: string[]`; `AutomationEngine` gains the public read `runStartedFor(context)`, and a node executor's result (`NodeExecutionResult`) the optional `childRunIds`.

- **`childRunIds` on a step.** A `subflow` step names the one run it started, on every exit: paused on its child, completed, failed or refused. A `map` step names the item runs that execution of the step started. Absent on a step that started none. `getRun` serves it with the rest of the step log, so a reader can walk a run's tree from its root; before this, a parent's link to its child lived only on the parent's pause (`correlation: 'subflow:<id>'`), and only while the parent was parked.
- **`runStartedFor(context)`.** A run that ends inside `execute` answers no `runId` (the contract sets it on a paused run only). The engine now answers the id of the run the last `execute` call started for that very context object, whatever it ended in; `undefined` where no run started. Under `errorHandling.strategy: 'retry'` it is the last attempt's run. The `subflow` and `map` nodes read it for a child that ended inside the call.

Unchanged: what a run does, the `runId` the contract returns, and every existing step field.
