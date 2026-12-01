---
'@objectstack/service-automation': patch
---

fix(automation): reading one run answers the run's final row over this process's stale "paused" entry

Clause-②: no
Metadata-protocol: none

Reading one automation run (`getRun`, which backs the run-detail route and the approvals plugin's judgement of a run) answered from this process's in-memory run log first, and only looked at the run history store when that log had nothing. On a deployment with more than one process, a run that paused in this process and was then resumed and finished by another process kept reading `paused` here, although the store held its `completed` (or `failed`, `cancelled`) row. The approvals plugin reads a run that is `paused` with no pause left as stopped, so it could abandon an approval whose run had in fact finished.

Now, when this process's entry for the run is not terminal, the read asks the store for the run's terminal row, and that row answers, on the default read and on the strict read (`getRun(runId, { strict: true })`) alike. Two cases keep this process's entry as the answer:

- **The store holds no terminal row for the run.** The `paused` entry answers as before; the run's suspension row is not read for it.
- **The store also holds a live pause for the run.** That is a run put back after it ended: an operator's `restoreConsumedSuspension` re-parks a failed run and records it `paused`, leaving its `failed` row in place. The `paused` entry is the later word then, and the run still reads `paused`, as it did before this change.

A run whose entry in this process is already terminal is answered with no store read. The added cost is one read of the run's terminal row for a run whose entry here is `paused`, plus one read of its live pause only when a terminal row is found; a run with no entry in this process already paid the first read.

Where one of these added reads fails, the default read answers this process's entry and logs, at `warn`, that it did; the strict read throws the store's failure to its caller, as it already does for the store reads it made before. The strict read's contract (a store failure is the caller's answer, never "no such run") is otherwise unchanged.

No action is needed.
