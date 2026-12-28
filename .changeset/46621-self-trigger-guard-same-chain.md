---
'@objectstack/service-automation': patch
---

fix(automation): a record-change flow is no longer skipped because another run of it is going for the same record

Clause-②: no
Metadata-protocol: none

The guard that stops a flow from starting itself looked at every run in the process. So a write lost the run it should have started whenever the same flow was already going for that record for another reason: two requests saved the record at the same time, or a run for one record updated another record whose own run had not ended. The run was skipped with a warning about a self-trigger loop, and nothing else said so.

The guard now asks whether the write was made by a run of this flow for this record, directly or through the runs it started. A flow that writes its own record, and two records whose runs update each other, still stop where they did.

A loop that leaves the process, such as a flow whose step calls this server over HTTP to save the same record, cannot be followed that way. It ends once as many runs of the flow are going for the record as a record-change chain may hold (16 by default), and no more are started for that record until all of them have ended. Until now it ended after the first.
