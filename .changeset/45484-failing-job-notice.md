---
'@objectstack/service-job': minor
'@objectstack/platform-objects': minor
'@objectstack/plugin-security': minor
---

feat(service-job): the administrators get one notice when a background job keeps failing

Clause-②: yes (widening)
Metadata-protocol: none

A job that failed at every run told nobody: the failure stood in the job runs and in the server's log only. Now, after three failing runs in a row, the administrators of the installation get an in-app message, and an email where email is set up. It names the job, how often it failed and since when, and links to its runs. It is sent once, and again only after the job has worked and failed anew.

- A run counts once, after its last retry. A run stopped by its time limit counts as failed. A `degraded` run and a run ended by a shutdown neither count nor clear the count.
- At most one message an hour for the installation, on any number of servers. It lists every job that is over the number and not told yet. When 30 jobs fail after an update, that is two messages: the first job to reach three failures sends one at once, and the other 29 come together in one after the hour.
- **Setup → Audit & Data → Failing Jobs** switches it off or changes the number. **Job Runs** beside it opens the runs, which had no menu entry.
- `sys_job` gains `failures_in_a_row`, `failing_since` and `failure_notice_at`. The count starts at 0 on upgrade, so a job that already fails is told after three more runs.

**It is on by default.** An installation with a job that has long been failing gets its first message soon after the upgrade.

`@objectstack/plugin-security` offers its delivery to the administrators as the kernel service `security.administratorNotice`, which the job service calls when it is present.
