---
'@objectstack/service-automation': patch
---

fix(automation): a run the engine is resuming reports `running`, so the approvals reconciler does not read it as stopped

Clause-②: no
Metadata-protocol: none

While a process resumes a parked run, `getRun` in that process (the default read and the strict read) now answers `running` for it, from the moment the resume takes the run's pause until the run parks again or ends. Before, such a run read as `paused` with no pause left, or as no row, because the resume deletes the pause row and nothing else is written until the next pause or the end. The approvals reconciler already reads `running` as "cannot tell" at any age, so two of its judgements that both fall inside one resume no longer place the approval as stopped. `running` was already a value of the run's published status type; no flow run reported it until now. The `running` entry carries the flow, start time, trigger and the steps logged up to the pause, and no variables.

The mark is held in the process doing the resume and is never stored: another process reading the same run during that resume still sees what the stored rows say, and a process that dies mid-resume leaves no `running` behind.
