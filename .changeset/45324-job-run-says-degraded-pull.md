---
'@objectstack/service-automation': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

fix(service-automation,runtime): a job's run history says so when its pull may not have read everything

Clause-②: yes
Metadata-protocol: none

A full pull whose source answered nothing at the mapping's `paging.nextPath` ends its `sys_sync_run` row `degraded`, because the source may have more records than were read. The job run that drove it still read `success`. The pull's result did not carry how its run ended, and the job derived it from the row counts, which say nothing about a page that was never read.

- **The job run is now `degraded` whenever its pull is**, with the pull's own reason, and it names the `sys_sync_run` row. An alert on `degraded` job runs can now fire where the run read `success`: check the mapping's `paging.nextPath` against the source's answer.
- **`sys_sync_run` has a new column, `degraded_reason`**: the same sentence. It holds counts and the path, never a value from a row. It also covers a mapping with `deletePolicy: 'ignore'` or a `deletedField`, whose row named no cause before. Runs recorded before this version leave it empty.
- **`ConnectorSourcePullResult`** (`@objectstack/spec/contracts`) has two new optional members. `degradedReason` is present exactly when the run ended `degraded`; `syncRunId` is the run's `sys_sync_run` id. An implementation of `pullConnectorSource` that sends neither is read as before, from `summary.errors` and `openRefused`.
