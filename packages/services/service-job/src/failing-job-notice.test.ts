// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45484] What counts as a failing run of a job, and when the notice about a
 * job that keeps failing is asked for: the parts a booted stack does not reach
 * cheaply. The notice itself, on a real engine with real messaging and two
 * servers, is pinned in `packages/verify/src/failing-job-notice-45484.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { SetupAppTranslations } from '@objectstack/platform-objects/apps';
import { SysJobRun } from '@objectstack/platform-objects/audit';
import { SettingsManifestSchema } from '@objectstack/spec/system';
import { DbJobAdapter } from './db-job-adapter.js';
import { FAILING_JOBS_TOPIC, FailingJobNotice, MAX_JOBS_IN_NOTICE } from './failing-job-notice.js';
import { JobServicePlugin } from './job-service-plugin.js';
import { failingJobsSettingsManifest } from './failing-job-settings.js';
import { enFailingJobMessages, failingJobsTranslations } from './translations/failing-job-notice.js';

type Row = Record<string, any>;

/** The reads and writes this package makes, over arrays: equality, `$gt` and `$gte`, one sort key. */
function makeEngine() {
  const tables: Record<string, Row[]> = { sys_job: [], sys_job_run: [], sys_notification: [] };
  const holds = (value: any, want: any): boolean => {
    if (want === null || typeof want !== 'object') return value === want;
    return Object.entries(want).every(([op, bound]: [string, any]) => {
      if (value == null) return false;
      if (op === '$gt') return value > bound;
      if (op === '$gte') return value >= bound;
      throw new Error(`fake engine: unsupported operator ${op}`);
    });
  };
  return {
    tables,
    async find(table: string, opts: any = {}) {
      const rows = tables[table].filter((r) => Object.entries(opts.where ?? {}).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`fake engine: unsupported combinator ${k}`);
        return holds(r[k], v);
      }));
      const sort = opts.orderBy?.[0];
      if (sort) rows.sort((a, b) => String(a[sort.field]).localeCompare(String(b[sort.field])) * (sort.order === 'desc' ? -1 : 1));
      return rows.slice(0, opts.limit ?? rows.length).map((r) => ({ ...r }));
    },
    async insert(table: string, data: Row) {
      tables[table].push({ ...data });
      return { id: data.id };
    },
    async update(table: string, data: Row, options?: Record<string, unknown>) {
      assertEngineUpdateDispatch(data, options);
      Object.assign(tables[table].find((r) => r.id === data.id)!, data);
    },
  };
}

const NEVER = { type: 'interval' as const, intervalMs: 24 * 60 * 60 * 1000 };
const boom = async () => { throw new Error('boom'); };
const quiet = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
let engine: ReturnType<typeof makeEngine>;
const job = (name: string): Row => engine.tables.sys_job.find((r) => r.name === name)!;

beforeEach(() => { engine = makeEngine(); });
afterEach(() => { vi.useRealTimers(); });

describe('failures in a row are counted by whole runs', () => {
  const adapterWith = (onRunFailed = vi.fn(async () => {})) => ({
    onRunFailed,
    logger: quiet(),
    get adapter() { return new DbJobAdapter({ engine, logger: this.logger, onRunFailed }); },
  });

  it('a run with retries counts once, after its last one, and a success clears the count', async () => {
    const { adapter, onRunFailed } = adapterWith();
    let fail = true;
    await adapter.schedule('retried', NEVER, async () => { if (fail) throw new Error('boom'); }, {
      retryPolicy: { maxRetries: 2, backoffMs: 1 },
    } as any);
    await adapter.trigger('retried').catch(() => {});
    await adapter.trigger('retried').catch(() => {});
    // CONTROL: the total counts attempts, which is why it cannot be used.
    expect(job('retried')).toMatchObject({ failures_in_a_row: 2, failure_count: 6 });
    expect(job('retried').failing_since).toEqual(expect.any(String));
    expect(onRunFailed).toHaveBeenCalledTimes(2);

    fail = false;
    await adapter.trigger('retried');
    expect(job('retried')).toMatchObject({ failures_in_a_row: 0, failing_since: null, failure_count: 6 });
    await adapter.destroy();
  });

  it('a run that succeeds on a retry does not count', async () => {
    const { adapter, onRunFailed } = adapterWith();
    let attempts = 0;
    await adapter.schedule('late', NEVER, async () => { if (++attempts < 3) throw new Error('boom'); }, {
      retryPolicy: { maxRetries: 2, backoffMs: 1 },
    } as any);
    await adapter.trigger('late');
    expect(job('late').failures_in_a_row).toBe(0);
    expect(onRunFailed).not.toHaveBeenCalled();
    await adapter.destroy();
  });

  it('a run stopped by its time limit counts; a degraded one neither counts nor clears', async () => {
    const { adapter } = adapterWith();
    let run: () => Promise<any> = () => new Promise(() => {});
    await adapter.schedule('mixed', NEVER, () => run(), { timeoutMs: 5 } as any);
    await adapter.trigger('mixed').catch(() => {});
    expect(job('mixed')).toMatchObject({ last_status: 'timeout', failures_in_a_row: 1 });
    run = async () => ({ outcome: 'degraded', reason: 'no store' });
    await adapter.trigger('mixed');
    expect(job('mixed')).toMatchObject({ last_status: 'degraded', failures_in_a_row: 1 });
    await adapter.destroy();
  });

  it('a scheduled run a shutdown ended does not count, though its row says failed', async () => {
    vi.useFakeTimers();
    const onRunFailed = vi.fn(async () => {});
    const adapter = new DbJobAdapter({ engine, logger: quiet(), onRunFailed, options: { shutdownDrainMs: 50 } });
    let release: (err: Error) => void = () => {};
    await adapter.schedule('cut', { type: 'interval', intervalMs: 1000 }, () => new Promise((_, reject) => { release = reject; }));
    await vi.advanceTimersByTimeAsync(1000);
    const down = adapter.destroy();
    await vi.advanceTimersByTimeAsync(100);
    await down;
    release(new Error('too late'));
    await vi.advanceTimersByTimeAsync(10);
    expect(job('cut')).toMatchObject({ last_status: 'failed', failure_count: 1 });
    expect(job('cut').failures_in_a_row ?? 0).toBe(0);
    expect(onRunFailed).not.toHaveBeenCalled();
  });

  it('a notice that throws is logged and leaves the run its own error', async () => {
    const parts = adapterWith(vi.fn(async () => { throw new Error('mail is down'); }));
    const adapter = parts.adapter;
    await adapter.schedule('noisy', NEVER, boom);
    await adapter.trigger('noisy');
    expect(job('noisy')).toMatchObject({ last_status: 'failed', last_error: 'boom', failures_in_a_row: 1 });
    expect(parts.logger.warn).toHaveBeenCalledWith(expect.stringContaining('"noisy"'), expect.any(Error));
    await adapter.destroy();
  });
});

describe('the notice is asked for', () => {
  const START = Date.parse('2026-12-25T10:00:00Z');
  const at = (minutes: number) => vi.setSystemTime(START + minutes * 60_000);
  const failing = (name: string, failures = 3): Row => ({
    id: name, name, active: true, failures_in_a_row: failures, failing_since: '2026-12-25T09:30:00.000Z',
  });
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: START }); });

  function noticeWith(answer: { outcome: string; deduped?: boolean } | undefined, values: Row = {}) {
    const logger = quiet();
    const deliver = vi.fn(async (_notice: Record<string, any>) => answer!);
    const notice = new FailingJobNotice({
      engine, logger,
      settings: () => ({ get: async (_ns: string, key: string) => ({ value: values[key] }) }),
      administrators: () => (answer ? { deliver } : undefined),
    });
    return { notice, deliver, logger };
  }

  it('names the first MAX jobs, and the others in the next one', async () => {
    const names = Array.from({ length: MAX_JOBS_IN_NOTICE + 5 }, (_, i) => `job_${100 + i}`);
    engine.tables.sys_job.push(...names.map((n) => failing(n)));
    const { notice, deliver } = noticeWith({ outcome: 'notified' });
    await notice.afterFailedRun(job('job_100'));
    expect(deliver.mock.calls[0][0].payload.count).toBe(MAX_JOBS_IN_NOTICE);
    const last = job(names[names.length - 1]);
    await notice.afterFailedRun(last);
    expect(deliver).toHaveBeenCalledTimes(1);
    at(61);
    await notice.afterFailedRun(last);
    expect(deliver.mock.calls[1][0].payload.count).toBe(5);
  });

  it('leaves out a job that no server runs while scheduled work is switched off', async () => {
    engine.tables.sys_job.push(failing('a'), { ...failing('b'), held_off_since: '2026-12-25T09:50:00.000Z' });
    const { notice, deliver } = noticeWith({ outcome: 'notified' });
    await notice.afterFailedRun(job('a'));
    expect(deliver.mock.calls[0][0].payload.count).toBe(1);
    expect(job('b').failure_notice_at).toBeUndefined();
  });

  it('a notice another server sent marks nothing here', async () => {
    engine.tables.sys_job.push(failing('a'));
    const { notice, deliver } = noticeWith({ outcome: 'notified', deduped: true });
    await notice.afterFailedRun(job('a'));
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(job('a').failure_notice_at).toBeUndefined();
  });

  it('where the log alone tells the operator, it is written once', async () => {
    engine.tables.sys_job.push(failing('a'), failing('b', 2));
    const { notice, deliver } = noticeWith({ outcome: 'operator-log' });
    await notice.afterFailedRun(job('a'));
    job('b').failures_in_a_row = 3;
    await notice.afterFailedRun(job('b'));
    expect(deliver).toHaveBeenCalledTimes(1);
    at(61);
    await notice.afterFailedRun(job('a'));
    await notice.afterFailedRun(job('b'));
    expect(deliver.mock.calls.map(([n]) => n.keyedText.params.job)).toEqual(['a', 'b']);
  });

  it.each([
    ['nobody to tell', { outcome: 'undelivered' }],
    ['no service that tells them', undefined],
  ])('%s: tried once an hour, and the job stays not told', async (_label, answer) => {
    engine.tables.sys_job.push(failing('a'));
    const { notice, deliver, logger } = noticeWith(answer);
    const tries = () => (answer ? deliver : logger.warn).mock.calls.length;
    await notice.afterFailedRun(job('a'));
    await notice.afterFailedRun(job('a'));
    expect(tries()).toBe(1);
    expect(job('a').failure_notice_at).toBeUndefined();
    at(61);
    await notice.afterFailedRun(job('a'));
    expect(tries()).toBe(2);
  });

  it('switched off, never; with another number, after that many', async () => {
    engine.tables.sys_job.push(failing('a', 5));
    const off = noticeWith({ outcome: 'notified' }, { notify: false });
    await off.notice.afterFailedRun(job('a'));
    expect(off.deliver).not.toHaveBeenCalled();
    const six = noticeWith({ outcome: 'notified' }, { after_failures: 6 });
    await six.notice.afterFailedRun(job('a'));
    expect(six.deliver).not.toHaveBeenCalled();
    job('a').failures_in_a_row = 6;
    await six.notice.afterFailedRun(job('a'));
    expect(six.deliver).toHaveBeenCalledTimes(1);
  });

  it('goes to the inbox and by email, in keys and in English, with a link to the runs', async () => {
    engine.tables.sys_job.push(failing('pkg:nightly sync'));
    const { notice, deliver } = noticeWith({ outcome: 'notified' });
    await notice.afterFailedRun(job('pkg:nightly sync'));
    expect(deliver.mock.calls[0][0]).toMatchObject({
      topic: FAILING_JOBS_TOPIC,
      channels: ['inbox', 'email'],
      payload: {
        title: 'The job pkg:nightly sync keeps failing',
        url: '/apps/setup/sys_job_run/view/recent?filter[job_name]=pkg%3Anightly%20sync',
      },
      keyedText: { titleKey: 'messages.jobFailingTitleOne', bodyKey: 'messages.jobFailingBody' },
    });
    expect(deliver.mock.calls[0][0].payload.body).toContain(
      'pkg:nightly sync: failed 3 times in a row since 2026-12-25 09:30 (UTC)\n\n',
    );
  });
});

describe('the page and the texts', () => {
  it('the button on the Job Runs list opens the page, under the title the page has in every language (#47925)', () => {
    const open = SysJobRun.actions?.find((action) => action.name === 'open_failing_jobs');
    expect(open).toMatchObject({
      type: 'url',
      locations: ['list'],
      target: '/apps/setup/system/settings/failing_jobs',
      // The page's own read permission: who may not open it is not offered it.
      requiredPermissions: [failingJobsSettingsManifest.readPermission],
    });
    for (const [locale, data] of Object.entries(failingJobsTranslations)) {
      const bundle = (SetupAppTranslations as Row)[locale];
      const jobRuns = bundle.apps.setup.navigation.nav_job_runs;
      const title = (data as Row).settings?.failing_jobs.title ?? failingJobsSettingsManifest.label;
      expect(data.messages!.jobFailingBody).toContain(jobRuns.label);
      expect({ locale, button: bundle.objects.sys_job_run._actions.open_failing_jobs.label }).toEqual({ locale, button: title });
    }
  });

  it('the button is there only where the service registers the page', async () => {
    const buttonsWith = async (adapter: 'auto' | 'db' | 'interval' | 'cron'): Promise<string[]> => {
      let manifest: Row = {};
      const ctx = {
        getService: (name: string) => (name === 'manifest' ? { register: (m: Row) => { manifest = m; } } : undefined),
        registerService: () => {}, replaceService: () => {}, hook: () => {}, trigger: async () => {},
        getServices: () => new Map(), getKernel: () => undefined,
        logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
      };
      const plugin = new JobServicePlugin({ adapter });
      await plugin.init(ctx as never);
      await plugin.destroy?.();
      const runs = (manifest.objects as Row[]).find((o) => o.name === 'sys_job_run');
      expect(manifest.navigationContributions ?? []).toEqual([]);
      return (runs?.actions as Row[]).map((a) => a.name);
    };
    expect(await buttonsWith('auto')).toEqual(['open_failing_jobs', 'run_again']);
    expect(await buttonsWith('interval')).toEqual(['run_again']);
    expect(await buttonsWith('cron')).toEqual(['run_again']);
  });

  it('the settings manifest is one the settings service takes', () => {
    expect(() => SettingsManifestSchema.parse(failingJobsSettingsManifest)).not.toThrow();
  });

  it('every language has every text, with the holes of the English one', () => {
    const locales = Object.keys(failingJobsTranslations);
    expect(locales.sort()).toEqual(['ar', 'de', 'en', 'es-ES', 'fr', 'ja-JP', 'ko', 'pt-BR', 'ru', 'zh-CN', 'zh-Hant']);
    const holes = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
    for (const locale of locales) {
      const { messages, settings } = failingJobsTranslations[locale] as Row;
      for (const [id, english] of Object.entries(enFailingJobMessages)) {
        expect({ locale, id, holes: holes(messages[id]) }).toEqual({ locale, id, holes: holes(english) });
      }
      if (locale === 'en') continue;
      const keys = failingJobsSettingsManifest.specifiers.map((s) => s.key);
      expect({ locale, keys: Object.keys(settings.failing_jobs.keys) }).toEqual({ locale, keys });
    }
  });
});
