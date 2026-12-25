// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SettingsManifest } from '@objectstack/spec/system';

/** The settings namespace of the notice about jobs that keep failing. */
export const FAILING_JOBS_NAMESPACE = 'failing_jobs';

/**
 * The Failing Jobs settings page (#45484): one switch and one number for the
 * installation. Registered with the job service, so a deployment without it
 * serves no such page. `failing-job-notice.ts` reads both keys.
 */
export const failingJobsSettingsManifest = {
  namespace: FAILING_JOBS_NAMESPACE,
  version: 1,
  label: 'Failing Jobs',
  icon: 'AlarmClockOff',
  description: 'When the administrators are told that a background job keeps failing.',
  scope: 'global',
  readPermission: 'manage_platform_settings',
  writePermission: 'manage_platform_settings',
  category: 'Infrastructure',
  order: 41,
  specifiers: [
    {
      type: 'toggle',
      key: 'notify',
      label: 'Tell the administrators',
      required: false,
      default: true,
      description:
        'Sends each administrator an in-app message, and an email where email is set up. ' +
        'A job is told once, and again only after it has worked and fails anew. At most one message an hour lists all such jobs.',
    },
    {
      type: 'number',
      key: 'after_failures',
      label: 'After how many failures in a row',
      required: false,
      default: 3,
      min: 1,
      max: 1000,
      description: 'A run that is stopped by its time limit counts as failed. A run with retries counts once, after its last retry.',
    },
  ],
} satisfies SettingsManifest;
