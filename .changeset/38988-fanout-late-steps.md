---
'@objectstack/plugin-approvals': patch
'@objectstack/service-automation': patch
---

fix(plugin-approvals): a refused fan-out run, a routed failure and a run held in memory are read by the steps logged by the run's end

Clause-②: no
Metadata-protocol: none

When a flow's node fans out to branches that run together, the automation engine does not stop the other branches when one branch pauses, fails or reaches an `end` that refuses. They go on adding steps to the run's log. The previous fix read a failed run by the steps it completed by its `completedAt`. Three readings still counted the later steps:

- **A run held in memory** (`suspendedRunStore: 'memory'`, no data engine, or a pause whose durable save failed). The held suspension was the live step log. A run cancelled or failed where it waited therefore ended with the other branch's steps, and the reconciler placed it at the other branch's node. The engine now copies the step log at the pause, as a durable store already does when it saves the run, and each read gets its own copy (`@objectstack/service-automation`).
- **A run that reached an `end`** (`completed` or `refused`). A refusing `end` stops the run the way a failure does, and every successful step counted as passed, including a step another branch completed after the refusal. Such a step is no longer passed, so a child run it names with no history row reads as undetermined.
- **A failure the flow went on from.** A failure another branch logged after the run had ended was reported as one the flow went on from, and the approval was abandoned. It is now ignored.

A run with no `completedAt`, and a step completed in the same millisecond as the run, read as before. The readers' source comments now state that both instants come from one clock, and that the run is written from its suspension as it was at the pause.
