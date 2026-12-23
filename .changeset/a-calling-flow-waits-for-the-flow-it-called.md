---
'@objectstack/service-automation': patch
---

fix(automation)!: a paused run goes on only when the pause it takes allows the caller, and a calling flow waits for the flow it called

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes and nothing is rewritten; what narrows is when a resume request is accepted, and a refused one can be sent again -->

**BREAKING** accept-set narrowing of the run resume.

- A paused run goes on only when the pause it takes allows the caller. `AutomationEngine.resume` asks the `resumeAuthority` of the step the run is paused at when it continues the run, and answers `PERMISSION_DENIED` when that step is resumed by its own service only. The run stays paused.
- A calling flow waits for the flow it called. A run paused at a `subflow` step goes on only when the run it called has ended. While that run is being resumed, a resume of the calling run answers `RESUME_IN_PROGRESS`, neither run changes, and the same resume can be sent again. The same holds for a calling run that is an item of a `map` step, and the result of the run it called reaches it. `POST /automation/:name/runs/:runId/resume` answers it as `409`.
- A calling run shows the form of the run it called. `GET /automation/:name/runs/:runId/screen` on a run paused at a `subflow` step answers the form the called run is paused at, under the run id that was asked for. While the called run waits on anything else, such as an approval, there is no form to show and the answer is `404`. When the called run is cancelled, the calling run shows the form the call first paused at, and a resume of it is checked against that form.

While a called run is being resumed, `sys_automation_run` holds one more row for it, with the status `running` and the correlation `advancing:<runId>`; the resume removes it, and it stays when the result of the called run could not be handed to the calling run.

Migration, for callers: on `RESUME_IN_PROGRESS`, send the resume again once the called run has paused again or ended.

Migration, for operators: a calling run that keeps answering `RESUME_IN_PROGRESS` because the process resuming the run it called stopped, or because the result of that run could not be handed to it, is ended by cancelling it (`POST /automation/:name/runs/:runId/cancel`); the message and the server log name it. In a deployment with several instances, replace all of them in one short window.

Migration, for authors of a custom run store: a custom `SuspendedRunStore` keeps no such row, so whether a called run has ended is read from its history. Implement `recordTerminal` and `loadTerminal`; without them a calling run whose called run was cancelled answers `RESUME_IN_PROGRESS` until it is cancelled too.
