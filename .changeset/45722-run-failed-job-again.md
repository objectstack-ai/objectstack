---
'@objectstack/spec': patch
'@objectstack/service-job': patch
'@objectstack/runtime': patch
'@objectstack/platform-objects': patch
'@objectstack/trigger-schedule': patch
'@objectstack/lint': patch
'@objectstack/plugin-audit': patch
---

feat(jobs): an administrator runs a failed background job again from Setup

Clause-②: yes (widening)
Metadata-protocol: none

A job run that failed, timed out or left work behind has a **Run Again** button under Setup → Audit & Data → Job Runs, and so has a job (`sys_job`) whose last run ended so. The message about a job that keeps failing leads there. Before, only code could do it, with `replay()`.

- The job runs as of now, not for the day of the failed run. A flow that goes through records by date leaves out the records it has already done; any other job starts from the beginning and may repeat what it did before it failed. The button says so before it starts.
- Only a job whose last run failed is started, and never beside a scheduled run of it or another press: the press takes the lock of the job's timer and keeps it until the run ends. A run that code started with `trigger()` or `replay()` takes no lock, so a press beside it starts a second run. A press that starts nothing says why, in the reader's language.
- The button and its door, `POST /api/v1/jobs/run-again`, are for a signed-in person who holds `manage_platform_settings`. An API key or an agent is refused. The audit log names who pressed and the job, also when nothing was started (`job_name`, and `job_run_id` for a run that started, in the row's `metadata`), and the new run has `trigger` `replay`.

`IJobService` gains an optional `runAgain(target)`, which answers with the new run as soon as it is on record, or with the reason nothing was started. `DbJobAdapter` implements it, and both timer adapters gain `holdRun(name)`, which keeps a job to one run. A job service without the member keeps working; the door then answers 501. `replay()` and `trigger()` are unchanged and take no lock.

A replay guard that allows a run (`ReplayGuardDecision`) can now also carry `abandon()`, which the job service calls when that run does not start after all. `ActionInvocationAuditEvent` gains an optional `job`.

The note on a run of a date-based flow that left failed records behind now names the button instead of a developer.
