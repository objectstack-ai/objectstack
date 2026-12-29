---
'@objectstack/types': minor
'@objectstack/runtime': minor
'@objectstack/trigger-schedule': minor
'@objectstack/cli': minor
'@objectstack/verify': minor
'@objectstack/cloud-connection': minor
'@objectstack/core': minor
'@objectstack/spec': minor
'@objectstack/service-automation': patch
---

feat(automation)!: package-authored scheduled work runs by default; `OS_AUTOMATION_SCHEDULED_WORK_ENABLED` becomes an opt-out

Clause-②: yes (narrowing)
Metadata-protocol: semantic
Skills-docs: none owed — no published skill states the default

<!-- adr-0087: registered package-scheduled-work-runs-by-default -->

**BREAKING.** With `OS_AUTOMATION_SCHEDULED_WORK_ENABLED` unset, a deployment now runs what its packages ship on a clock: flows that start on a schedule or a `timeRelative` sweep, and packaged `defineJob` jobs. Until now unset meant off, so an app that shipped a schedule looked complete and that part of it silently never ran.

**Before you upgrade.** A deployment that never set the variable starts running its jobs and sweeps after the upgrade, and those can write records and send notifications. To keep them off, set the switch first:

```bash
OS_AUTOMATION_SCHEDULED_WORK_ENABLED=false
```

A hosted fleet sets this, or hands each kernel a `scheduledWorkPolicy`, for every environment **before** it takes this release. A deployment of several servers needs a cluster driver that they share, or the variable set to `false` on all but one: with the in-memory driver each server runs every job.

- **Off stays off.** `false`, `0`, `off` and `no` turn all of it off, and the startup summary, `GET /automation/_status` and `os doctor` still say so. A host's own `scheduledWorkPolicy` still wins over the variable and over the default.
- **A mistyped value stays off, and is now reported.** Any other value, an empty one included, reads as off. The log and `os doctor` warn with the value, and so does the startup summary where a time-triggered flow is held back.
- **`isolated` tenancy.** A pull job that declares no `organization` refuses the boot only where scheduled work was switched on by name, with the variable or by the host. Under the default the server starts, the job is not scheduled, and one error line names it.
- **Jobs wait for the seed.** Packaged jobs, stored pull jobs, schedules and sweeps start only once the seed data of that start has finished loading, whether it succeeded or failed. Before, a seed that outlasted `OS_INLINE_SEED_BUDGET_MS` let a job run on half-loaded data.
- **`os verify` and `bootStack`** keep scheduled work off when nobody set the variable, so a check runs beside no ticking job.

- **A host policy reaches installed packages.** `MarketplaceInstallLocalPlugin` takes a `scheduledWorkPolicy`. A host that hands a kernel a policy hands it to this plugin too: without it, the jobs of packages installed through that door follow the variable, and unset now runs them.

New exports: `readScheduledWorkSwitch`, `ScheduledWorkSwitch` and `scheduledWorkUnrecognizedReason` (`@objectstack/types`), and `bootSeedSettled` (`@objectstack/core`). `AppArtifactJobScheduling.withheld` gains `'boot-seed-loading'`, and `ScheduledWorkPolicy` gains the optional `unrecognizedValue`.
