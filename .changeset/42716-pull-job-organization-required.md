---
'@objectstack/runtime': minor
'@objectstack/cloud-connection': minor
'@objectstack/spec': minor
---

feat(runtime)!: a pull job declares its organization under a walled tenancy posture, or the boot and the install are refused

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none owed — no skill states the rule; `content/docs/automation/jobs.mdx` is updated here

<!-- adr-0087: registered pull-job-organization-required-under-walled-posture -->

**BREAKING.** Under the `isolated` and `group` tenancy postures, an enabled job whose `pull` names a mapping must declare `organization` (ADR-0153 D8). A scheduled pull has no session to inherit an organization from, so without one it could write no organization-owned row. A job that declares none is refused by name:

- **Boot**, with package-authored scheduled work switched on (`OS_AUTOMATION_SCHEDULED_WORK_ENABLED`): the boot is refused before any job of the app is scheduled. Before, `group` scheduled the job and every run of it failed when it opened its `sys_sync_run` row, before anything was read, and `isolated` skipped it with an error line. With the switch off, or with no job or automation service to run a pull, nothing is judged and the boot is unchanged.
- **Package install** (`os package install`, the marketplace install route): `422 VALIDATION_ERROR`, before anything of the package lands, whether or not scheduled work is switched on.
- **Restart with a package an earlier release installed**: the server starts, the job is not scheduled, and one error line names it.

`body` and `handler` jobs keep their rule (required under `isolated`, optional under `group`), and `single` requires nothing.

Fix, on the job:

```diff
 defineJob({
   name: 'orders_pull_hourly',
   schedule: { type: 'cron', expression: '0 * * * *', timezone: 'UTC' },
+  organization: '<sys_organization.id>',
   pull: { mapping: 'orders_pull' },
 });
```

Rows wanted in several organizations are one job per organization.

`@objectstack/runtime` exports the judge every door reads: `judgePullJobOrganization`, `collectPullJobsWithoutOrganization` and `PullJobOrganizationMissingError`, and `scheduleAppArtifactJobs` takes `pullWithoutOrganization: 'report' | 'refuse'` (default `'report'`).
