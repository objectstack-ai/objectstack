---
'@objectstack/service-automation': patch
---

fix(automation): a restored run reads as parked on every replica, not as failed on the one that ran its failed resume

Clause-②: no
Metadata-protocol: none

`getRun` answered a `failed` entry in its own process's run log without asking the store. When an operator put a stranded run back (`restoreConsumedSuspension`) on another replica, the process that had run the failed resume kept reading the run as `failed`, on the default read and the strict read, for as long as it stayed parked; where that resume was a fan-out, with the steps a late branch logged after the end. Every reader in that process saw a live, resumable run as ended: the approvals dead-run and revise-window sweeps, the approval step's ended-run reading and the Runs surface.

A `failed` entry in the process's own log is now checked against the store: a live pause answers (the run was put back after it ended), then a stored end other than the entry's and not before it (another process restored the run and finished or cancelled it), then the mark of a process resuming it when the marks are shared; otherwise the entry answers as before, late steps included. So `restoreConsumedSuspension` on that process now refuses a run another process restored and then cancelled with `RUN_CANCELLED`, as a process with no entry for the run already did, where it answered `NO_CONSUMED_SUSPENSION`. A store that cannot be read answers the entry on the default read, logged at `warn`, and throws on the strict read. Completed and cancelled entries still answer with no store read. The cost is one or two keyed store reads per `getRun` of a failed run held in the process's log.

A process that holds no entry for the run at all (after a restart) still reads a restored run from its stored `failed` row, as before this change.
