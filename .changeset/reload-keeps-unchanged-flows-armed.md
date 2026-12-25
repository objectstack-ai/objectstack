---
'@objectstack/service-automation': patch
'@objectstack/service-job': patch
'@objectstack/trigger-schedule': patch
---

fix(automation): a publish re-arms only the scheduled flows it changed

Clause-②: yes (widening)
Metadata-protocol: none

Every publish, package install and package delete re-reads the flows, and every flow used to be registered again. A scheduled flow's job was cancelled and scheduled again each time, although nothing about it had changed. That was four calls on `sys_job` per scheduled flow and publish, and the row read `active: false` in between. An `interval` schedule also started over with every publish, so an environment that published more often than the interval never ran it.

- A flow whose definition, source and package are as the engine holds them keeps its registration and its armed job. A publish that changes no flow makes no `sys_job` call. Every flow is still checked again, so one that no longer passes is reported as before.
- A flow that changed is registered and armed again, alone, and its new schedule is the one that runs. A flow that is gone is disarmed. A flow whose job the job service refused is tried again with the next publish.
- Where scheduled work is switched off, or a scheduled flow is refused, its job is disarmed once and no longer with every publish.
- `DbJobAdapter.schedule()` leaves the `sys_job` row unwritten when it armed the same schedule before, did not cancel it since, and the row still says so. The first schedule after a start always writes the row.

New and optional for a custom trigger: `FlowTrigger.isArmed(flowName)`. A trigger that has it is left alone for an unchanged flow while it answers `true`. A trigger without it is stopped and started with every reload, as before. `AutomationEngine.registerFlow` takes a matching `keepUnchanged` option.
