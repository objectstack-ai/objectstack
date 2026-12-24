---
'@objectstack/service-automation': patch
---

fix(automation): a batch fails with its item when the item fails before the batch itself has parked

Clause-②: no
Metadata-protocol: none

An item of a `map` step stores its pause before the batch stores its own. An item that was answered in between and then failed at its next step lost its failure: the batch stayed parked at that item, the items after it never started, and every later resume of the batch was refused with `RESUME_CHILD_PENDING`.

The failure now waits until the batch has parked, and the batch fails with it, as it does when an item fails later. This holds for the first item, while the batch is still in its first run or in a retry of it, and for every later one. A flow called by a `subflow` step lost its failure the same way, and its caller now fails with it too. An item that fails without pausing first waits for nothing.

The wait is at most 10 seconds and covers a batch that is running in the same process. When it runs out, the server log names the failed run, the run that waits for it and the way out: cancel the waiting run and start it again.
