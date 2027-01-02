// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from '../ui/view.zod';

/**
 * Form Layout for Job Metadata Type
 *
 * A job saved through the metadata API runs a `pull` and nothing else: a job
 * that runs code (`body` / `handler`) is authored in a package, and the save
 * door refuses it here (`isPullOnlyJob`, ADR-0153 D11). So a job with code
 * shows no pull, and a job without code is asked for its pull and shows no
 * code: a box there would take a value every save refuses. A script is shown
 * read-only. A handler's name can be cleared: a stored job from before that
 * rule may hold one, and clearing it is how its author gives it a pull.
 *
 * `schedule` is a union on `type`. The form lists every member's key and shows
 * each one for its own `type`, so a stored value of another member stays
 * visible until the author clears it.
 *
 * `body.timeoutMs` has no row: the schema refuses it on a job, whose one time
 * limit is `timeoutMs`.
 */
export const jobForm = defineMetadataForm({
  schemaId: 'job',
  type: 'simple',
  sections: [
    {
      name: 'basics',
      label: 'Basics',
      description: 'What the job is called, and whether it runs.',
      columns: 2,
      fields: [
        { field: 'label', type: 'text', colSpan: 1, helpText: 'The name people see, for example Nightly order import.' },
        { field: 'name', type: 'text', required: true, immutable: true, colSpan: 1, helpText: 'Unique identifier in snake_case. It cannot be changed after the job is created.' },
        { field: 'description', type: 'textarea', colSpan: 2, helpText: 'What the job does and why, for the person who looks after it.' },
        { field: 'enabled', type: 'boolean', colSpan: 2, helpText: 'Turn off to keep the job without running it.' },
        { field: 'organization', type: 'text', colSpan: 2, helpText: 'ID of the organization the job runs as. Required for an import when the deployment serves more than one organization; otherwise leave it blank.' },
      ],
    },
    {
      name: 'schedule',
      label: 'When it runs',
      description: 'The job runs by itself at these times.',
      fields: [
        {
          field: 'schedule',
          type: 'composite',
          required: true,
          helpText: 'Choose how the job repeats, then fill in the boxes that choice shows.',
          fields: [
            { field: 'type', label: 'Repeats', type: 'select', required: true, helpText: 'By cron expression, at a fixed interval, or only once.', options: [
              { label: 'Cron expression', value: 'cron' },
              { label: 'Fixed interval', value: 'interval' },
              { label: 'Once', value: 'once' },
            ] },
            { field: 'expression', label: 'Cron expression', type: 'text', required: true, visibleWhen: "data.type == 'cron'", helpText: 'Minute, hour, day of month, month and day of week, separated by spaces. For example, 0 2 * * * runs every day at 02:00.' },
            { field: 'timezone', label: 'Time zone', type: 'text', visibleWhen: "data.type == 'cron'", helpText: 'The time zone the cron expression is read in, for example Asia/Shanghai or America/New_York. Blank: UTC.' },
            { field: 'intervalMs', label: 'Interval (ms)', type: 'number', required: true, visibleWhen: "data.type == 'interval'", helpText: 'Time between two runs, in milliseconds. One hour is 3600000.' },
            { field: 'at', label: 'Run at', type: 'text', required: true, visibleWhen: "data.type == 'once'", helpText: 'Date and time of the run in UTC, for example 2030-01-31T02:00:00Z.' },
          ],
        },
      ],
    },
    {
      name: 'pull',
      label: 'Data to import',
      description: 'What the job does on each run. A job created here imports the data of one mapping.',
      fields: [
        {
          field: 'pull',
          label: 'Import',
          type: 'composite',
          required: true,
          visibleWhen: 'data.body == null && data.handler == null',
          helpText: 'The mapping whose data each run brings in.',
          fields: [
            { field: 'mapping', label: 'Mapping', type: 'text', required: true, helpText: 'Name of the mapping, in snake_case. It must read from a connector or a datasource; it sets which object the rows are written to and how.' },
          ],
        },
      ],
    },
    {
      name: 'limits',
      label: 'Time limit and retries',
      description: 'How long one attempt may take, and what happens after a failed run.',
      collapsible: true,
      collapsed: true,
      fields: [
        { field: 'timeoutMs', label: 'Time limit (ms)', type: 'number', helpText: 'The longest one attempt may take, in milliseconds. Blank: the job sets no limit.' },
        {
          field: 'retryPolicy',
          label: 'Retries',
          type: 'composite',
          helpText: 'Try a failed or timed-out run again. Leave every box blank to run once and never retry.',
          fields: [
            { field: 'maxRetries', label: 'Number of retries', type: 'number', required: true, min: 1, max: 10, helpText: 'How many times to try again, 1 to 10. Fill this in whenever you set anything else here.' },
            { field: 'backoffMs', label: 'First wait (ms)', type: 'number', helpText: 'How long to wait before the first retry, in milliseconds.' },
            { field: 'backoffMultiplier', label: 'Wait multiplier', type: 'number', helpText: 'Each later wait is the one before it times this number. 1 keeps every wait the same.' },
            { field: 'maxRetryDelayMs', label: 'Longest wait (ms)', type: 'number', helpText: 'No wait between two retries is longer than this, in milliseconds.' },
            { field: 'jitter', label: 'Vary the wait', type: 'boolean', helpText: 'Shorten each wait by a random amount, so that jobs that failed together do not all retry at the same moment.' },
          ],
        },
      ],
    },
    {
      name: 'code',
      label: 'Code from a package',
      description: 'Shows the code a packaged job runs. A job with code is written in the package itself and cannot be saved here.',
      collapsible: true,
      collapsed: true,
      fields: [
        {
          field: 'body',
          label: 'Script',
          type: 'composite',
          readonly: true,
          visibleWhen: 'data.body != null',
          helpText: 'The script the job runs in place of an import.',
          fields: [
            { field: 'language', type: 'select', required: true, helpText: 'Jobs run JavaScript only.', options: [
              { label: 'JavaScript (sandboxed)', value: 'js' },
            ] },
            { field: 'source', type: 'code', language: 'javascript', required: true, helpText: 'The script itself. It cannot import other files.' },
            { field: 'capabilities', type: 'tags', helpText: 'What the script may use: api.read, api.write, api.transaction, crypto.uuid, log, email.send, activity.append, calendar.read, notification.send or settings.read.' },
            { field: 'memoryMb', label: 'Memory limit (MB)', type: 'number', helpText: 'The most memory one run may use, in megabytes, up to 256.' },
          ],
        },
        { field: 'handler', type: 'text', visibleWhen: 'data.handler != null', helpText: 'Name of the package function the job runs. An older way to give a job its code; a script is used instead when both are set. Clear it to turn the job into an import; a job with code cannot be saved here.' },
      ],
    },
  ],
});
