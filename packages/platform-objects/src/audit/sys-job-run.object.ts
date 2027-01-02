// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_job_run — Background Job Execution History
 *
 * Each row is one execution of a registered job (`sys_job`). Stores
 * outcome, duration, error, and whether the run was a manual trigger or
 * a scheduled tick. Replaces the in-memory `executions[]` array from
 * `IntervalJobAdapter`.
 *
 * Writers: the active job adapter.
 * Readers: Studio "Job Runs" view, dashboards, alerting.
 *
 * @namespace sys
 */
export const SysJobRun = ObjectSchema.create({
  name: 'sys_job_run',
  label: 'Job Run',
  pluralLabel: 'Job Runs',
  icon: 'play',
  isSystem: true,
  managedBy: 'append-only',
  // [ADR-0131 D7] Deployment-level state: NO tenant column. The sole writer,
  // `DbJobAdapter` (`startRun` / `finishRun`), writes under a system context
  // carrying no organization and no row names one — not even for a job that
  // declares the organization it runs as, whose stamp reaches the job's own
  // data writes, never this ledger. Who may read is object permission (D7):
  // the platform-only capability below, since without the wall a walled
  // deployment's `organization_admin` would otherwise read every
  // organization's run errors.
  systemFields: { tenant: false },
  requiredPermissions: ['manage_platform_settings'],
  // ADR-0057: run history is append-only telemetry. The platform
  // LifecycleService is the ONE sweeper for this window (the plugin-local
  // JobRunRetention it replaced kept the same 30d default).
  lifecycle: {
    class: 'telemetry',
    retention: { maxAge: '30d' },
  },
  description: 'Background job execution history',
  displayNameField: 'job_name',
  nameField: 'job_name', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['job_name', 'status', 'started_at', 'duration_ms', 'attempt'],

  // [#45722] "Run Again" on a run that failed: the job runs once more, as of
  // now (`POST /api/v1/jobs/run-again`, `domains/jobs.ts` in
  // `@objectstack/runtime`). No predicate can tell whether a run is its job's
  // newest one, so the button also stands on an older failed run: the door then
  // starts nothing and says which run is the newest. `degraded` is offered because a date-based flow that
  // left failed records behind ends so.
  actions: [
    // The settings of the notice about jobs that keep failing (#45484) open
    // from this list: they left Setup's menu for it (#47925).
    // `@objectstack/service-job` registers the page, and takes this action off
    // where its adapter keeps no runs and there is no such page.
    {
      name: 'open_failing_jobs',
      label: 'Failing Jobs',
      icon: 'alarm-clock-off',
      locations: ['list'],
      type: 'url',
      target: '/apps/setup/system/settings/failing_jobs',
      requiredPermissions: ['manage_platform_settings'],
    },
    {
      name: 'run_again',
      label: 'Run Again',
      icon: 'rotate-cw',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/jobs/run-again',
      recordIdParam: 'run',
      requiredPermissions: ['manage_platform_settings'],
      visible: 'has(record.status) && (record.status == "failed" || record.status == "timeout" || record.status == "degraded")',
      confirmText:
        'Run {{ record.job_name }} again now? Its run of {{ record.started_at | datetime }} did not do all of its work. '
        + 'It runs as of now, not for the day of that run. A flow that goes through records by date leaves out '
        + 'the records it has already done. Any other job starts from the beginning, so it may repeat what it did '
        + 'before it failed.',
      successMessage: '{{ result.job }} has started. Its new run is in this list.',
      onSuccess: { navigate: '/apps/setup/sys_job_run/view/recent?filter[job_name]=${result.job}', openIn: 'self' },
      refreshAfter: true,
    },
  ],

  // The Setup entry Job Runs opens this view, and the notice about a job that
  // keeps failing links to it, filtered by the job (#45484): newest first, with
  // the error in the list.
  listViews: {
    recent: {
      type: 'grid',
      name: 'recent',
      label: 'Recent',
      data: { provider: 'object', object: 'sys_job_run' },
      columns: ['job_name', 'status', 'started_at', 'duration_ms', 'attempt', 'trigger', 'error'],
      sort: [{ field: 'started_at', order: 'desc' }],
      pagination: { pageSize: 50 },
      emptyState: { title: 'No job runs', message: 'No background job has run yet.' },
    },
  },

  fields: {
    id: Field.text({ label: 'Run ID', required: true, readonly: true, group: 'System' }),

    job_name: Field.text({
      label: 'Job',
      required: true,
      maxLength: 255,
      searchable: true,
      group: 'Identity',
      // A platform job is drawn by its name in the reader's language, not by
      // the name it is scheduled under (#45905): the face looks the stored
      // name up in the `messages` of the package that schedules the job. Any
      // other job, and one without a message, is drawn as stored.
      widget: 'job-ref',
    }),

    // [#7072] `degraded` = ran to completion, work did not happen (#5548's
    // ruling: one additional outcome, no enum family). This list is *enforced*
    // — ObjectQL's record validator refuses an unlisted value with
    // `invalid_option` — and must stay identical to `JobExecutionStatus` in
    // `@objectstack/spec` (`system/job.zod.ts`) and to `sys_job.last_status`.
    // A degraded run puts its reason in `error` below and does not bump the
    // job's `failure_count`.
    status: Field.select(
      [
        'running',
        'success',
        { label: 'failed', value: 'failed', color: 'red' },
        'timeout',
        'degraded',
      ],
      { label: 'Status', required: true, defaultValue: 'running', group: 'State' },
    ),

    started_at: Field.datetime({ label: 'Started At', required: true, group: 'State' }),
    completed_at: Field.datetime({ label: 'Completed At', required: false, group: 'State' }),
    duration_ms: Field.number({ label: 'Duration (ms)', required: false, group: 'State' }),
    attempt: Field.number({
      label: 'Attempt',
      required: false,
      defaultValue: 1,
      description: '1 for first run, >1 for retries/replays',
      group: 'State',
    }),

    trigger: Field.select(
      ['schedule', 'manual', 'replay'],
      { label: 'Trigger', required: false, defaultValue: 'schedule', group: 'State' },
    ),

    error: Field.textarea({ label: 'Error', required: false, group: 'State' }),

    created_at: Field.datetime({
      label: 'Created At',
      required: true,
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),
  },

  indexes: [
    { fields: ['job_name', 'started_at'] },
    { fields: ['status', 'started_at'] },
  ],

  enable: {
    // [ADR-0103] Engine-owned append-only run log: written only by the job
    // runner (SYSTEM_CTX). Reads stay open for the Setup grid.
    apiMethods: ['get', 'list'],
  },
});
