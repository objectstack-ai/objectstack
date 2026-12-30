// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_job — Registered Background Jobs
 *
 * Catalogue row for every job currently scheduled by an `IJobService`
 * implementation. Lets ops see the full list of recurring/one-off tasks
 * (cron, interval, once) running on this ObjectStack instance, when each
 * last ran, and whether it is currently active.
 *
 * Writers: the active job adapter (`DbJobAdapter` upserts on `schedule()`).
 * Readers: Studio "Background Jobs" view, ops dashboards.
 *
 * @namespace sys
 */
export const SysJob = ObjectSchema.create({
  name: 'sys_job',
  label: 'Background Job',
  pluralLabel: 'Background Jobs',
  icon: 'clock',
  isSystem: true,
  managedBy: 'engine-owned',
  // [ADR-0131 D7] Deployment-level state: NO tenant column. The writer
  // decides membership, not the name — the sole writer, `DbJobAdapter`, writes
  // every row under a system context carrying no organization, and no row it
  // writes names one, so the injected column only ever held NULL.
  // `systemFields.tenant: false` is the opt-out that removes the INJECTED
  // column (see `sys_metadata_activation` for why not `tenancy.enabled`).
  //
  // With no column there is no tenant wall either, so who may read is decided
  // by object permission (D7): the platform-only capability below. Without it,
  // a walled deployment's `organization_admin` — whose `'*'` grant carries the
  // superuser bits — would read every organization's job errors here.
  systemFields: { tenant: false },
  requiredPermissions: ['manage_platform_settings'],
  description: 'Catalogue of registered background jobs',
  displayNameField: 'name',
  nameField: 'name', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['name', 'schedule_type', 'active', 'held_off_since', 'last_run_at', 'last_status'],

  // [#45722] "Run Again" on a job whose last run failed: the button of
  // `sys_job_run`, through the same door, which is given the job's name.
  actions: [
    {
      name: 'run_again',
      label: 'Run Again',
      icon: 'rotate-cw',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/jobs/run-again',
      recordIdParam: 'job',
      recordIdField: 'name',
      requiredPermissions: ['manage_platform_settings'],
      visible: 'has(record.active) && record.active == true && has(record.last_status) && (record.last_status == "failed" || record.last_status == "timeout" || record.last_status == "degraded")',
      confirmText:
        'Run {{ record.name }} again now? Its last run, of {{ record.last_run_at | datetime }}, did not do all of its work. '
        + 'It runs as of now, not for the day of that run. A flow that goes through records by date leaves out '
        + 'the records it has already done. Any other job starts from the beginning, so it may repeat what it did '
        + 'before it failed.',
      successMessage: '{{ result.job }} has started. Its new run is in this list.',
      onSuccess: { navigate: '/apps/setup/sys_job_run/view/recent?filter[job_name]=${result.job}', openIn: 'self' },
      refreshAfter: true,
    },
  ],

  fields: {
    id: Field.text({ label: 'Job ID', required: true, readonly: true, group: 'System' }),

    name: Field.text({
      label: 'Job Name',
      required: true,
      maxLength: 255,
      searchable: true,
      // [#8578] "unique across the whole installation", not bare "unique". The
      // bare wording published the boundary as an open question while the
      // declared index below already materialized the installation-wide one —
      // and here that materialization is CORRECT (see the index comment), so
      // the text is corrected to match the constraint rather than the reverse.
      description:
        "The job's name, unique across the whole installation. Jobs belong to the deployment, not to an " +
        'organization.',
      group: 'Identity',
      // Drawn as `sys_job_run.job_name` is (#45905).
      widget: 'job-ref',
    }),

    schedule_type: Field.select(['cron', 'interval', 'once'], {
      label: 'Schedule Type',
      required: true,
      group: 'Schedule',
    }),

    schedule_expression: Field.text({
      label: 'Expression',
      required: false,
      maxLength: 200,
      description: 'Cron expression / interval ms / ISO datetime',
      group: 'Schedule',
    }),

    // [#15872] Validated on write by `valueDomain: 'iana_time_zone'` — the same
    // declaration `sys_business_unit.timezone` / `sys_organization.timezone`
    // carry (#14238), and the same shared `Intl.DateTimeFormat` probe, never the
    // `Intl.supportedValuesOf('timeZone')` enumeration (which omits `UTC`).
    // Written values only: the `min`/`max`/`maxLength` transition-gate class, so
    // a stored non-member is never re-read and no migration is owed.
    //
    // WHAT READS THIS COLUMN, measured on #15872 before the declaration was
    // added, because it decides what the declaration is worth: NOTHING does.
    // `DbJobAdapter` writes it (`upsertJobRow`, `schedule.timezone ?? null`) and
    // its three `sys_job` read sites take `id` / `run_count` / `failure_count`
    // only — the tree's one other `row.timezone` read belonged to
    // `sys_report_schedule`, retired with the saved-report stack (#20102).
    // The value the scheduler actually honours travels in memory
    // (`toBoundaryJobSchedule` -> `CronJobAdapter.schedule` -> croner), and
    // `DbJobAdapter.schedule` awaits that call BEFORE `upsertJobRow`, so a
    // non-member cannot reach this column through the scheduler at all: croner
    // constructed WITH a callback throws on a non-member zone, `AppPlugin`
    // catches it per job as `Background job FAILED TO SCHEDULE — it will never
    // run` (error + `jobScheduleFailuresTotal`), and the row is never written.
    // The door this declaration actually closes is the OTHER one: a direct write
    // to the object (Studio, REST, a script), which had no validation whatever.
    //
    // ⚠️ `maxLength` deliberately still says 100 where `sys_report_schedule`
    // (retired since, #20102) said 64. Converging it is the card's third dimension and is NOT landed
    // here: `maxLength` is not only a write bound, it reaches DDL — narrowing a
    // physical `varchar(100)` produces `driver-sql`'s `narrow_varchar` op at
    // severity `error`, category destructive ("narrowing may truncate",
    // `os migrate apply --allow-destructive`). What this column physically holds
    // in a deployment cannot be read from the repo, and 「IANA names are short」
    // is an argument about the domain, not a reading of the data. Left to a
    // separate decision (#15872 stays open on that row). Note what the line
    // above already costs it: no `valueDomain` member is longer than 32
    // characters on this Node baseline, so 100 now admits nothing 64 would not.
    timezone: Field.text({
      label: 'Timezone',
      required: false,
      maxLength: 100,
      valueDomain: 'iana_time_zone',
      group: 'Schedule',
    }),

    active: Field.boolean({
      label: 'Active',
      required: true,
      defaultValue: true,
      description: 'Whether this job is switched on. While Held Off Since is filled, it waits for a server that runs scheduled work.',
      group: 'State',
    }),
    // Several servers may share this row. One that runs no scheduled work leaves
    // `active` alone and writes this: the next start then does not take the time
    // since for runs that a stopped server missed.
    held_off_since: Field.datetime({
      label: 'Held Off Since',
      required: false,
      description: 'When a server with scheduled work switched off left this job out. Empty once a server schedules or runs it.',
      group: 'State',
    }),

    last_run_at: Field.datetime({ label: 'Last Run At', required: false, group: 'State' }),
    // [#7072] `degraded` mirrors `sys_job_run.status` (#5548's ruling: one
    // additional outcome meaning "completed without accomplishing the work").
    // Enforced by ObjectQL's record validator, so it must stay in step with
    // `JobExecutionStatus` in `@objectstack/spec` and with `sys_job_run.status`.
    // A degraded run leaves `failure_count` below untouched and puts its reason
    // in `last_error` — that column may therefore carry a non-error note.
    last_status: Field.select(
      [
        'success',
        { label: 'failed', value: 'failed', color: 'red' },
        'timeout',
        'running',
        'degraded',
      ],
      { label: 'Last Status', required: false, group: 'State' },
    ),
    last_error: Field.textarea({ label: 'Last Error', required: false, group: 'State' }),
    run_count: Field.number({ label: 'Run Count', required: false, defaultValue: 0, group: 'State' }),
    failure_count: Field.number({ label: 'Failure Count', required: false, defaultValue: 0, group: 'State' }),

    // [#45484] `failure_count` above is a total of attempts, so it cannot say
    // that a job keeps failing. These three can: `DbJobAdapter` counts whole
    // runs, and service-job's `failing-job-notice.ts` reads them to tell the
    // administrators once for each row of failures.
    failures_in_a_row: Field.number({
      label: 'Failures in a Row',
      required: false,
      defaultValue: 0,
      description: 'Runs that have failed since the last successful one. A run with retries counts once.',
      group: 'State',
    }),
    failing_since: Field.datetime({
      label: 'Failing Since',
      required: false,
      description: 'Start of the first failed run after the last successful one. Empty while the job works.',
      group: 'State',
    }),
    failure_notice_at: Field.datetime({
      label: 'Last Failure Notice At',
      required: false,
      description: 'When the administrators were last told that this job keeps failing',
      group: 'State',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      required: true,
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),
    updated_at: Field.datetime({ label: 'Updated At', required: false, group: 'System' }),
  },

  indexes: [
    // [#8578, ADR-0120 D1/S5] `'global'` — one holder across the whole
    // installation. This is the EXPLICIT spelling of what bare `true` already
    // materialized, so the physical index is byte-identical (ADR-0120 D2, zero
    // drift); what changes is that the boundary is now stated instead of being
    // a positional accident (#4986/#5082).
    //
    // Why `'global'` and not `'organization'` (the #8323 class this object was
    // screened against): nothing writes `sys_job` per organization. The sole
    // writer is `DbJobAdapter`, which upserts under a SYSTEM context and looks
    // its rows up by `where: { name }` with no organization dimension — a
    // per-organization key would make that lookup ambiguous rather than fix
    // anything. No organization forks a `job`
    // (`allowEnvironmentOverlay: false`, `supportsOverlay: false`). A `pull` job
    // saved at runtime (`allowRuntimeCreate`, ADR-0153 D11) is one row of the
    // installation per (package, name), and its row here is named by both:
    // `runtime:<packageId>:<name>`. `enable`
    // below advertises no generic write verb at all. ADR-0120's S5 inventory
    // names `sys_job.name` outright as one of the engine idempotency keys that
    // are platform-wide by construction.
    //
    // The reading is PINNED in `sys-job.global-unique.test.ts`: if a
    // per-organization write path is ever opened, that test goes red rather
    // than this constraint silently becoming wrong.
    { fields: ['name'], unique: 'global' },
    { fields: ['active'] },
  ],

  enable: {
    // [ADR-0103] Engine-owned: written only by the job runner (SYSTEM_CTX),
    // never the generic data API. Reads stay open for the Setup grid.
    apiMethods: ['get', 'list'],
  },
});
