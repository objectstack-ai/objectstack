---
'@objectstack/plugin-approvals': patch
'@objectstack/service-automation': patch
'@objectstack/spec': patch
---

fix(plugin-approvals): an approval's run is read by the steps it logged by its end, not a fan-out branch that went on after it

Clause-②: no
Metadata-protocol: none

When a flow's node fans out to branches that run together and one branch fails, the automation engine does not stop the others: they go on appending steps to the run's log after the run has ended. The approvals plugin read the last top-level step of a terminal run as where it stopped, and any later step as the run going on past a step, so a step another branch completed after the run's end moved both readings: the reconciler placed a failed run at the other branch's node (and told a failure the flow never routed as one it went on from), and took a child run with no history row as passed. Both readings now use only the steps the run completed by its `completedAt`; a run that names no `completedAt`, and a step completed in the same millisecond, read as before.

Also: the terminal history row serializes a log under its size cap once, not twice (`@objectstack/service-automation`); the source comment over the step log's `childRunIds` no longer says a reader reaches every run of its tree from the log alone, since the list is bounded and can be shed (`@objectstack/spec`, comment only, no schema change).
