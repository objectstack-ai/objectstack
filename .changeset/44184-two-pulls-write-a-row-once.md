---
'@objectstack/service-automation': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

fix(service-automation)!: two pulls at the same moment no longer write a new row twice

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches when a pull runs; `content/docs/automation/jobs.mdx` carries the rule and is updated here

<!-- adr-0087: registered overlapping-pull-refused -->

Two pulls that wrote one `synced` object at the same moment could each create the source's new rows. Both runs read `completed`, and every later change of a doubled row was refused with `AMBIGUOUS_MATCH`. It happened with two jobs that pull one mapping, and with two mappings into one object, such as an hourly incremental one beside a nightly full one.

**On a version without this fix, syncs that write one object should not run at the same moment.**

**BREAKING** `pullConnectorSource` (`IAutomationService`) and a job's `pull` refuse a run they served before. FROM → TO:

| Before | After |
|:--|:--|
| A second pull of a mapping in one organization ran beside the first | It is refused before it reads anything: `409 RESOURCE_CONFLICT`, reason `pull_running`, with the `sys_sync_run` id of the run in the way as `runId` where its row is known. A scheduled job is skipped: its run is `degraded` with a reason that starts `skipped:`, and is not retried |
| A job whose pull met a purge ended `failed` (reason `sync_purge_running`) and was retried | It is skipped the same way |
| A pull or purge ran whether or not the cluster lock answered | With a lock that does not answer, none starts. A run that loses its lock, or waits five minutes for its turn beside another mapping, stops before its next batch. All with `503 SERVICE_UNAVAILABLE`, reason `sync_lease_unavailable` |

Fix: a job needs no change, its next run pulls. Code that calls `pullConnectorSource` treats `pull_running` and `sync_purge_running` as "not now" and calls again later.

- Two mappings into one object both run, and take turns batch by batch.
- A deployment of several servers needs a shared cluster driver for this, as it does for its scheduled jobs. With no cluster service the lock is the server's own. Two environments that share one Redis are kept apart by `OS_ENVIRONMENT_ID`.

Rows that are already doubled stay until they are repaired: purge the mapping's rows, then pull again. "Two runs at the same moment" in `content/docs/automation/jobs.mdx` says how to find them.
