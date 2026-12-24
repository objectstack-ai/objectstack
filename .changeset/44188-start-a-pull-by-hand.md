---
'@objectstack/service-automation': minor
'@objectstack/spec': minor
'@objectstack/runtime': minor
'@objectstack/client': minor
'@objectstack/types': patch
'@objectstack/trigger-schedule': patch
---

feat(automation): start one pull job now, outside its schedule

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — no published skill teaches when a pull runs; `content/docs/automation/jobs.mdx` carries the door and is updated here

A new pull job showed no data until its next scheduled run, and none at all on a deployment that runs no packaged scheduled work, which is the default. `POST /api/v1/automation/_sync-run` (`client.automation.runPullJob`) starts one job, named by its package and name. ADR-0153 D7.

- It answers `202` with the `sys_sync_run` id once every check before the first read of the source has passed; the read goes on in the background.
- It needs `setup.write`, from a signed-in person. An agent, an OAuth token and an API key are refused. The organization is judged first: the job must run in the caller's current one, else `403`.
- The deployment's schedule switch does not govern a run started by hand; to stop a sync, disable its job. Where the switch is off the answer says so (`scheduled: false`), and `GET /api/v1/automation/_status` says it in the new `scheduledWork: { enabled, reason?, hostDisabled? }`.
- Where a host turned scheduled work off for the kernel (`ScheduledWorkPolicy.hostDisabledReason`), nothing starts by hand either: `409 RESOURCE_CONFLICT` with the host's reason, `details.reason` `sync_off_by_host`.
- A mapping that is already being pulled or purged is refused `409 RESOURCE_CONFLICT`, with `details.reason` and the run in the way as `details.runId`. A job that is switched off is refused `409`, one that runs code `400`.
- The run's `sys_sync_run` row keeps who asked in `requested_by`, and `trigger: 'manual'`. No `sys_job_run` row is written, and the job's `retryPolicy` and `timeoutMs` do not apply.

`POST /api/v1/automation/_sync-purge` answers its refusals the same way now. Its `409` carries two new fields: `details.reason`, and on `DELETE_RESTRICTED` `details.references`, the records that hold the rows, which reached no client before.

`IAutomationService` gains two optional methods, `startConnectorSourcePull` and `getScheduledWorkState`. An automation service without the first answers this door `501`.
