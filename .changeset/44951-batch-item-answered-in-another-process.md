---
'@objectstack/service-automation': patch
---

fix(automation): a batch gets the result of an item that another process answered before the batch itself had parked

Clause-②: no
Metadata-protocol: none

An item of a `map` step stores its pause before the batch stores its own. On a deployment with more than one process, an item answered in between by another process lost its result: the batch stayed parked at that item, and the items after it never started. A failure of the item was lost the same way.

The process that runs the batch now stores a mark for it just before the item parks, and removes the mark once the batch has parked or ended. The process that answers the item reads the mark and hands the result, or the failure, over once the batch has parked. This holds in the first run of the batch, in a retry of it and in every later resume, and for a flow called by a `subflow` step.

The mark is a row in `sys_automation_run` with status `running`, the kind already kept for a called flow that is being resumed; no column is new. A run writes one only when a run it started parks, and a run without one does nothing extra. Only a store that keeps these marks takes part: the built-in ones do.

The wait is still at most 10 seconds. When it runs out, the server log names the ended run, the run that waits for it and the way out, also for a process that stopped before it could store the pause.
