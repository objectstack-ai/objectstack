---
'@objectstack/service-automation': patch
---

fix(automation): a restore no longer re-arms a run another process is resuming

Clause-②: no
Metadata-protocol: none

`restoreConsumedSuspension` refused `RESUME_IN_PROGRESS` only for a resume in its own process. A run that had failed after a pause, was put back and was then being resumed on one replica could be put back again on another. The resume finished the run, the second pause outlived it, and resuming that pause ran every step after it a second time. The restore now also reads the mark the resuming replica keeps for the run in the cluster KV, and answers the same `RESUME_IN_PROGRESS` refusal and writes nothing. Once that resume has ended, a restore is judged on what the store holds then.

If the cluster KV cannot be read, the restore answers the existing `STORE_UNAVAILABLE` refusal, because whether the run is being resumed is then unknown; issue it again once the KV is available. A deployment with no cluster service, or with the in-process `memory` driver, shares no mark and behaves as before.
