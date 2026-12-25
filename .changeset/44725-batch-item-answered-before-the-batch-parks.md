---
'@objectstack/service-automation': patch
---

fix(automation): a batch goes on when an item is answered before the batch itself has parked

Clause-②: no
Metadata-protocol: none

An item of a `map` step stores its pause before the batch stores its own. An item answered in between, by a timer or a program, ended, and its result was dropped: the batch stayed parked at that item, the items after it never started, and every later resume of the batch was refused with `RESUME_CHILD_PENDING`.

The result now waits until the batch has parked, and the next item starts. This holds for the first item, answered while the batch is still in its first run or in a retry of it, and for every later one. A flow called by a `subflow` step and answered while its caller is still in its first run lost its result the same way, and now delivers it too. An item that ends without pausing waits for nothing.

The wait is at most 10 seconds and covers a batch that is running in the same process. When it runs out, the server log names the item, the batch and the way out: cancel the batch and start it again.
