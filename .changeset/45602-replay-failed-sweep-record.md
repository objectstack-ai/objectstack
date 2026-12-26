---
"@objectstack/service-automation": patch
"@objectstack/trigger-schedule": patch
"@objectstack/spec": patch
---

Metadata-protocol: none
Clause-②: yes (widening)

A replay of a date-based flow now runs the records that failed.

A flow that acts on records by date (a `timeRelative` start) runs once per matched record and day. When the run for one record failed, nothing ran it again that day: the next sweep and a `replay()` of the job both skipped it and were recorded `success`, which also cleared the job's count of failures in a row. Now each record's claim in `sys_flow_dispatch` carries how its run ended, and:

- a plain `replay()` on the job service runs the failed records of the current window again, and no record that succeeded;
- a later sweep, or a `trigger()`, still leaves a failed record alone, but its job run is `degraded` and names the records. The count of failures in a row stays until a run succeeds;
- a record whose run left no result, because the process stopped during it or it is still going on another server, is named in the same way. A plain `replay()` leaves it alone, since it may have been handled; `replay()` with `force` runs it. Use `force` only while no sweep of the job is running, or that record is run twice;
- a `replay()` that finds nothing to run is recorded `degraded` and says so. It is not refused;
- when a record was run without a failure and its result could not be written, the job run is `degraded` and names the record. A further `replay()` runs it again: a plain one if the record had failed before, otherwise only one with `force`.

**On the day of the upgrade, do not use `force` on such a job without looking first.** Claims written before the upgrade have no result, so `force` runs every record already handled that day once more and can send its reminder a second time. A plain `replay()` and the ordinary sweeps run none of them; for the rest of that day they are recorded `degraded` and name those records. From the next day on, every claim has a result.

A sweep now also writes each record's result, which made the first sweep of 500 records on SQLite take about 8 seconds instead of 6. It reads the claims of its records together instead of one by one, so a sweep that finds them all done took 0.03 seconds instead of 0.2. A replay reaches only the window of the moment it is called: a record that failed yesterday is not in today's replay.

For code that embeds these packages, all of it optional to implement:

- `FlowDispatchClaimSurface` in `@objectstack/trigger-schedule` gains `settleDispatch` and `readDispatches`. An automation service of your own without them works as before: a `replay()` is then a plain sweep.
- `FlowDispatchStore` in `@objectstack/service-automation` gains `readMany`. A store without it is read one key at a time.
- `AutomationEngine` gains `readDispatches`, which answers `null` when the ledger cannot be read or keeps no outcomes.
