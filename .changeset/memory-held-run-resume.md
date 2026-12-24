---
'@objectstack/service-automation': patch
---

fix(automation): a run held in memory is resumed only when its history can be read and does not say that it has ended

Clause-②: no
Metadata-protocol: none

When the pause of a run cannot be saved, the process that parked the run keeps it in memory and goes on answering for it. Before it does, it asks the run's history whether the run has ended in the meantime. A history that could not be read used to count as one that says nothing, and the run was resumed.

Such a read now decides nothing. `resume` and `restoreConsumedSuspension` answer the existing `STORE_UNAVAILABLE`, `cancelRun` answers `false` and logs that the cancellation was skipped, and `hasSuspendedRun`, `suspensionOf` and the other strict reads throw the store's error, as they all do when the suspended-run store itself cannot be read. No step runs, the run stays held, and the next call that can read the history goes on as usual. A run that waits for such a run is refused with `STORE_UNAVAILABLE` too and stays where it waits. When a called run ends while the history of the run that called it cannot be read, its result is not handed over, and the log says how to end the calling run, as it does when the store cannot be read.

A store without `loadTerminal` is used as before.
