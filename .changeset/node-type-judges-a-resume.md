---
'@objectstack/service-automation': patch
---

feat(automation): a node type can judge whether a run that passed one of its steps goes on from a pause

Clause-②: yes (widening)
Metadata-protocol: none

The widening: the exported `NodeExecutor` gains an optional member, `judgeResume?(resuming: ResumingRun): Promise<{ ended: string } | undefined>`.

The engine asks `judgeResume` before a paused run goes on, whichever door resumes it, where the run, a run above it or a run it called passed a step of that type on the same record. The executor lets the run go on, or cancels it and says why, and the resume is then answered `RUN_NOT_FOUND` with that reason. Where the executor throws, the pause is not consumed: the resume is answered `STORE_UNAVAILABLE`, a timer keeps its job, and the same resume can be made again. A run that passed no step of such a type is asked about by no one and costs no read. While plugins may still register node types, a resume of a run that passed a step of a type none has registered yet is answered `STORE_UNAVAILABLE` as well, whichever door makes it, and at boot such a run's paused timer is re-armed once every plugin has started. On a kernel that withholds its boot-phase hooks such a run stays parked until it is resumed again. A host that builds its own `AutomationEngine` and never calls `sealNodeTypeVocabulary()` sees that refusal for a run that passed a step of a node type it no longer registers. An executor without `judgeResume` behaves as before.
