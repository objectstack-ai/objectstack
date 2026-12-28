---
'@objectstack/service-automation': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

feat(service-automation,runtime)!: a timed wait ends when its time comes

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches the resume route; `content/docs/automation/flows.mdx` carries the rule and is updated here

**BREAKING** A run paused at a `wait` step of the timer kind goes on when its time comes, by the timer's own wake. Before that, `POST /automation/:name/runs/:runId/resume` answers `403` `PERMISSION_DENIED`, also for the person who started the run, and says until when the run waits. Nothing is applied and the run stays paused. A run that waits inside a flow it called is judged at that flow's step.

- An operator may continue it at any time: a caller with read access to `sys_automation_run`, or a system context. It is the way on where no job service is there to wake the run.
- Once the time has come, whoever may resume the run may continue it.
- A signal `wait` is continued as before.

Fix: a wait that a person or a system may end is a signal wait.

- FROM `waitEventConfig: { eventType: 'timer', timerDuration: 'P3D' }`, ended early by a resume
- TO `waitEventConfig: { eventType: 'signal', signalName: 'contract.renewed' }`, or a `screen`

Host code that calls `resume(runId)` as the operator says so on the signal: FROM `resume(runId)` TO `resume(runId, { [RESUME_OPERATOR_ADMISSION]: async () => true })`.

`@objectstack/spec/contracts` exports `RESUME_OPERATOR_ADMISSION`: the question a door that serves a caller hands with the `ResumeSignal`, which the engine asks only at a timed wait before its time.

<!-- adr-0087: registered timed-wait-ends-at-its-time -->
