---
'@objectstack/service-automation': patch
---

feat(automation): a node type can judge whether a run that passed one of its steps goes on from a pause

Clause-②: no
Metadata-protocol: none

A node executor can carry an optional `judgeResume`. The engine asks it before a paused run goes on, whichever door resumes it, where the run, a run above it or a run it called passed a step of that type on the same record. The executor lets the run go on, or cancels it and says why, and the resume is then answered `RUN_NOT_FOUND` with that reason. Where the executor throws, the pause is not consumed: the resume is answered `STORE_UNAVAILABLE`, a timer keeps its job, and the same resume can be made again. A run that passed no step of such a type is asked about by no one and costs no read. At boot, a paused timer of a run that passed a step of a node type no plugin has registered yet is re-armed once every plugin has started. An executor without `judgeResume` behaves as before.
