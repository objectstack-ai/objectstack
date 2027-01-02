// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What Setup shows of the notice about jobs that keep failing (#45484): its
 * settings page, its texts, and its topic for the topic pickers. The page opens
 * from the toolbar of the Job Runs list (`open_failing_jobs` on `sys_job_run`).
 * The notice itself is `failing-job-notice.ts`.
 */

import type { PluginContext } from '@objectstack/core';
import { FAILING_JOBS_TOPIC } from './failing-job-notice.js';
import { failingJobsSettingsManifest } from './failing-job-settings.js';
import {
  enFailingJobMessages as EN,
  failingJobsTranslations,
  type FailingJobMessageId,
} from './translations/failing-job-notice.js';

const text = (id: FailingJobMessageId) => ({ key: `messages.${id}`, fallback: EN[id] });

const FAILING_JOBS_TOPIC_DESCRIPTOR = {
  topic: FAILING_JOBS_TOPIC,
  label: text('jobFailingTopicLabel'),
  description: text('jobFailingTopicDescription'),
  variables: [
    { name: 'title', description: text('jobFailingTitleVariable') },
    { name: 'body', description: text('jobFailingBodyVariable') },
    { name: 'count', description: text('jobFailingCountVariable') },
  ],
};

/** Hand the page, the texts and the topic to the services that serve them, each where it is present. */
export function describeFailingJobs(ctx: PluginContext): void {
  const give = (service: string, method: string, ...calls: unknown[][]): void => {
    let target: Record<string, unknown> | undefined;
    try {
      target = ctx.getService<Record<string, unknown>>(service) ?? undefined;
    } catch {
      return;
    }
    if (typeof target?.[method] !== 'function') return;
    try {
      for (const args of calls) (target[method] as (...a: unknown[]) => void)(...args);
    } catch (err) {
      ctx.logger.warn(`JobServicePlugin: the '${service}' service refused what describes the notice about failing jobs`, err as any);
    }
  };
  give('settings', 'registerManifest', [failingJobsSettingsManifest]);
  give('i18n', 'loadTranslations', ...Object.entries(failingJobsTranslations));
  give('messaging', 'registerNotificationTopics', [[FAILING_JOBS_TOPIC_DESCRIPTOR]]);
}
