---
"@objectstack/service-automation": patch
"@objectstack/trigger-schedule": patch
---

fix(service-automation,trigger-schedule): a scheduled run that pauses and fails later no longer counts as a success

Clause-②: yes (widening)
Metadata-protocol: none

A scheduled flow, or one that acts on records by date, whose run paused (for an approval, a screen or a `wait`) was written down as delivered at the pause. When the run failed afterwards, its job stayed green, no later job run named it, and no `replay()` started it again.

- **While the run waits**, its row in `sys_flow_dispatch` has the new outcome `waiting` and names the run in the new column `paused_run_id`. No tick, sweep or replay starts a second run beside it, not even with `force`; a replay is `degraded` and says that the run still waits.
- **When it ends**, the automation service writes the result, on whatever server and however the run ended. Completed, cancelled or refused counts as done, as before.
- **When it fails**, the next job run of the flow is `degraded` and names the run, once, although the run's own window has passed. The job's count of failures in a row stays as it was. Within the window a plain `replay()` runs it again, as it does for a run that failed at once.

For code: `FlowTrigger.start`'s callback takes the claimed keys as an optional second argument, and answers `{ outcome: 'waiting', runId }` only to a trigger that handed them over. `FlowDispatchClaim.outcome`, as `readDispatch()` and `readDispatches()` answer it, can be `waiting`. `AutomationEngine.takePausedRunFailures()` is new, and a `FlowDispatchStore` of your own may implement the optional `settlePausedRun`, `releasePausedRun` and `readPausedClaims`; without them a pause counts as delivered, as before.

Update every server of an installation together: a server of an earlier release starts no second run by a timer, but a plain `replay()` of a cron flow there does not know `waiting`.
