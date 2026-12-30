// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The notice to the administrators about jobs that keep failing (#45484).
 *
 * `DbJobAdapter` counts the failing runs in a row on each `sys_job` row and
 * calls {@link FailingJobNotice.afterFailedRun} after every one. When a job has
 * reached the number of the Failing Jobs settings page, the administrators get
 * one notice about it, and no other until it has worked and fails again.
 *
 * ## At most one notice an hour
 *
 * A notice names every job that is over the number and not told yet. A job
 * that reaches the number less than an hour after a notice waits: its own next
 * failing run after that hour sends the next one. So nothing is held in memory
 * and there is no timer.
 *
 * ## Several servers
 *
 * The notification's `dedupKey` names the notice that came before it, and that
 * key is unique in the whole installation. Two servers that want to tell at the
 * same moment read the same one before, so one of them sends. Only the sender
 * marks the jobs it named (`sys_job.failure_notice_at`), so a job the other
 * server had just counted is still "not told" and its own next failing run
 * tells it. A server that dies between sending and marking leaves its jobs to
 * be named once more an hour later: told twice rather than never.
 *
 * ## Who is told
 *
 * `@objectstack/plugin-security` finds and tells the administrators
 * ({@link ADMINISTRATOR_NOTICE_SERVICE}), as it does for its upgrade reports.
 * It is called when present: this package takes no dependency on it. A notice
 * that reached nobody is said in the log, once an hour, and marks nothing.
 */

import { readDefaultOrganizationId, resolveLocalizationContext } from '@objectstack/core';
import { FAILING_JOBS_NAMESPACE, failingJobsSettingsManifest } from './failing-job-settings.js';
import type { JobEngineLike, JobLoggerLike } from './db-job-adapter.js';
import { enFailingJobMessages as EN } from './translations/failing-job-notice.js';

const JOB_TABLE = 'sys_job';
const NOTIFICATION_TABLE = 'sys_notification';
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;
const HOUR_MS = 60 * 60 * 1000;

/** The topic of the notice; an administrator can mute it in their notification preferences. */
export const FAILING_JOBS_TOPIC = 'job.failing';

/** plugin-security's service that tells the administrators of the installation. */
export const ADMINISTRATOR_NOTICE_SERVICE = 'security.administratorNotice';

/**
 * The most jobs one notice names: a mail stays readable, and the messaging
 * service bounds a list. The jobs beyond it stay "not told" for the next one.
 */
export const MAX_JOBS_IN_NOTICE = 50;

/** {@link ADMINISTRATOR_NOTICE_SERVICE}, as this package calls it. */
export interface AdministratorNoticeService {
  deliver(notice: Record<string, unknown>): Promise<{ outcome: string; deduped?: boolean }>;
}

export interface FailingJobNoticeDeps {
  engine: JobEngineLike;
  logger?: JobLoggerLike;
  /** The settings service, resolved at every call; `undefined` where there is none. */
  settings?: () => unknown;
  /** {@link ADMINISTRATOR_NOTICE_SERVICE}, resolved at every call; `undefined` where there is none. */
  administrators?: () => AdministratorNoticeService | undefined;
}

interface SettingsReader {
  get(namespace: string, key: string): Promise<{ value: unknown } | undefined>;
}

type Row = Record<string, any>;

const timeOf = (value: unknown): number => (value == null ? Number.NaN : new Date(value as string).getTime());

/** Whether the administrators were told of the failures `row` is in now. */
const isTold = (row: Row): boolean => timeOf(row.failure_notice_at) >= timeOf(row.failing_since);

/** `2026-12-25 18:00 (Asia/Shanghai)`: one reading in every language, with its zone named. */
function inZone(value: unknown, timeZone: string): string {
  const text = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(timeOf(value));
  return `${text} (${timeZone})`;
}

/** `EN[id]` with its `{{name}}` holes filled: what a reader gets where no catalog renders. */
const english = (id: keyof typeof EN, params: Record<string, string>): string =>
  EN[id].replace(/\{\{(\w+)\}\}/g, (_, name: string) => params[name] ?? '');

export class FailingJobNotice {
  /** After a notice that reached nobody, when this server tries again. */
  private tryAgainAt = 0;

  constructor(private readonly deps: FailingJobNoticeDeps) {}

  /** The call before this one: this server decides one run at a time, so only servers race for a notice. */
  private last: Promise<void> = Promise.resolve();

  /** `job`: the `sys_job` row of a job whose failing run was just counted. */
  afterFailedRun(job: Record<string, unknown>): Promise<void> {
    const turn = this.last.then(() => this.decide(job));
    this.last = turn.catch(() => undefined);
    return turn;
  }

  private async decide(job: Record<string, unknown>): Promise<void> {
    const now = Date.now();
    if (isTold(job) || now < this.tryAgainAt) return;
    const after = await this.failuresBeforeNotice();
    if (after === undefined || Number(job.failures_in_a_row) < after) return;

    const hourAgo = now - HOUR_MS;
    const before = await this.latestNotice();
    if (before && timeOf(before.created_at) > hourAgo) return;
    // Where the operator is told by the log alone there is no notification to
    // read, so the marks say when the last notice was.
    const marked = await this.deps.engine.find(JOB_TABLE, {
      where: { failure_notice_at: { $gt: new Date(hourAgo).toISOString() } }, limit: 1, context: SYSTEM_CTX,
    });
    if (marked?.length) return;

    const failing: Row[] = await this.deps.engine.find(JOB_TABLE, {
      where: { active: true, failures_in_a_row: { $gte: after } },
      orderBy: [{ field: 'failing_since', order: 'asc' }],
      limit: 10000,
      context: SYSTEM_CTX,
    });
    const jobs = failing.filter((row) => !isTold(row) && row.held_off_since == null).slice(0, MAX_JOBS_IN_NOTICE);
    if (jobs.length === 0) return;

    if (!(await this.send(jobs, `${FAILING_JOBS_TOPIC}:${before?.id ?? 'first'}`))) return;
    const at = new Date().toISOString();
    for (const row of jobs) {
      await this.deps.engine.update(JOB_TABLE, { id: row.id, failure_notice_at: at }, { context: SYSTEM_CTX });
    }
  }

  /** The settings page's number; `undefined` when the notice is switched off. */
  private async failuresBeforeNotice(): Promise<number | undefined> {
    const settings = this.deps.settings?.() as Partial<SettingsReader> | undefined;
    const read = async (key: string): Promise<unknown> => {
      const declared = failingJobsSettingsManifest.specifiers.find((s) => 'key' in s && s.key === key) as { default?: unknown };
      if (typeof settings?.get !== 'function') return declared.default;
      return (await settings.get(FAILING_JOBS_NAMESPACE, key))?.value ?? declared.default;
    };
    if ((await read('notify')) === false) return undefined;
    const after = Number(await read('after_failures'));
    return after >= 1 ? after : 1;
  }

  private async latestNotice(): Promise<Row | undefined> {
    try {
      const rows = await this.deps.engine.find(NOTIFICATION_TABLE, {
        where: { topic: FAILING_JOBS_TOPIC },
        orderBy: [{ field: 'created_at', order: 'desc' }],
        limit: 1,
        context: SYSTEM_CTX,
      });
      return rows?.[0];
    } catch {
      // No messaging service, so no such object. The delivery says so.
      return undefined;
    }
  }

  /** Whether THIS call told the administrators about `jobs`. */
  private async send(jobs: Row[], dedupKey: string): Promise<boolean> {
    const names = jobs.map((row) => String(row.name)).join(', ');
    const service = this.deps.administrators?.();
    if (!service) {
      this.tryAgainAt = Date.now() + HOUR_MS;
      this.deps.logger?.warn(
        `Background jobs keep failing (${names}) and no administrator was told: this composition has no ` +
          `'${ADMINISTRATOR_NOTICE_SERVICE}' service. Fix: compose @objectstack/plugin-security.`,
      );
      return false;
    }
    const zone = await this.timeZone();
    const items = jobs.map((row) => {
      const params = { job: String(row.name), failures: String(row.failures_in_a_row), since: inZone(row.failing_since, zone) };
      return { key: 'messages.jobFailingItem', params, fallback: english('jobFailingItem', params) };
    });
    const title = { job: names, count: String(jobs.length) };
    const titleId = jobs.length === 1 ? 'jobFailingTitleOne' : 'jobFailingTitleMany';
    const result = await service.deliver({
      topic: FAILING_JOBS_TOPIC,
      findingSet: dedupKey,
      channels: ['inbox', 'email'],
      subject: `the background jobs that keep failing (${names})`,
      operatorReason: 'the job service is shared by every organization, and their runs and errors are in Setup, Job Runs.',
      nextTry: 'the next failing run after an hour',
      payload: {
        title: english(titleId, title),
        body: english('jobFailingBody', { jobs: items.map((item) => item.fallback).join('\n') }),
        url: '/apps/setup/sys_job_run/view/recent' + (jobs.length === 1 ? `?filter[job_name]=${encodeURIComponent(names)}` : ''),
        count: jobs.length,
      },
      keyedText: {
        titleKey: `messages.${titleId}`,
        bodyKey: 'messages.jobFailingBody',
        params: { ...title, jobs: { list: items, separator: { key: 'messages.jobFailingSeparator', fallback: '\n' } } },
      },
    });
    if (result.outcome === 'undelivered') this.tryAgainAt = Date.now() + HOUR_MS;
    return result.outcome !== 'undelivered' && result.deduped !== true;
  }

  /** The time zone of Language & Region, else UTC. */
  private async timeZone(): Promise<string> {
    try {
      const ql = this.deps.engine as never;
      const organizationId = await readDefaultOrganizationId(ql);
      return (await resolveLocalizationContext({ ql, settings: this.deps.settings?.(), organizationId })).timezone ?? 'UTC';
    } catch {
      return 'UTC';
    }
  }
}
