// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `DbJobAdapter.runAgain` (#45722): a job whose last run failed runs once more,
 * and nothing runs twice. Two adapters over one database and one lock are two
 * servers.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { describe, expect, it, vi } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import type { JobHandler } from '@objectstack/spec/contracts';
import { CronJobAdapter } from './cron-job-adapter.js';
import { DbJobAdapter } from './db-job-adapter.js';

type Row = Record<string, any>;

function makeEngine() {
  const tables: Record<string, Row[]> = { sys_job: [], sys_job_run: [] };
  /** `<op> <table>` pairs that throw, as a database that is away. */
  const down = new Set<string>();
  const guard = (op: string, table: string) => {
    if (down.has(`${op} ${table}`)) throw new Error(`database away: ${op} ${table}`);
  };
  return {
    tables,
    down,
    async find(table: string, opts: Row = {}) {
      guard('find', table);
      const rows = (tables[table] ?? []).filter((row) => Object.entries(opts.where ?? {}).every(([key, value]) => {
        if (key.startsWith('$')) throw new Error(`fake engine: unsupported operator ${key}`);
        return row[key] === value;
      }));
      for (const { field, order } of [...(opts.orderBy ?? [])].reverse()) {
        rows.sort((a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0) * (order === 'desc' ? -1 : 1));
      }
      return (typeof opts.limit === 'number' ? rows.slice(0, opts.limit) : rows).map((row) => ({ ...row }));
    },
    async insert(table: string, data: Row) {
      guard('insert', table);
      (tables[table] ??= []).push({ ...data });
      return { id: data.id };
    },
    async update(table: string, data: Row, options?: Record<string, unknown>) {
      guard('update', table);
      assertEngineUpdateDispatch(data, options);
      const row = (tables[table] ?? []).find((r) => r.id === data.id);
      if (row) Object.assign(row, data);
      return row;
    },
  };
}

/** One lock store for every server; `away` makes it stop answering. */
function makeLock() {
  const held = new Set<string>();
  const state = { away: false };
  return {
    held,
    state,
    lock: {
      async acquire(key: string) {
        if (state.away) throw new Error('lock store away');
        if (held.has(key)) return null;
        held.add(key);
        return { release: async () => { held.delete(key); } };
      },
    },
  };
}

const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

/** Work that ends when told to, and counts how often it began. */
function makeWork() {
  const ends: Array<(fail?: string) => void> = [];
  const contexts: Array<Row> = [];
  const handler: JobHandler = (ctx) => {
    contexts.push(ctx as Row);
    return new Promise<void>((resolve, reject) => {
      ends.push((fail) => (fail ? reject(new Error(fail)) : resolve()));
    });
  };
  return { handler, contexts, ends, end: (fail?: string) => ends.shift()!(fail) };
}

const JOB = 'nightly';
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function makeServer(engine: ReturnType<typeof makeEngine>, cluster?: { lock: any }, options?: { recordRuns?: boolean }) {
  const cron = new CronJobAdapter({ logger: logger(), ...(cluster ? { cluster } : {}), shutdownDrainMs: 20 });
  const adapter = new DbJobAdapter({ engine, logger: logger(), cron, options });
  return { cron, adapter, tick: () => (cron as any).runScheduled(JOB) as Promise<void> };
}

/** A server whose job has just failed on its timer. */
async function failedJob(options?: { recordRuns?: boolean }) {
  const engine = makeEngine();
  const store = makeLock();
  const server = makeServer(engine, store, options);
  const work = makeWork();
  await server.adapter.schedule(JOB, { type: 'interval', intervalMs: 9e6 }, work.handler);
  const run = server.tick();
  await settle();
  work.end('mail server down');
  await run;
  return { engine, store, work, ...server, runs: () => engine.tables.sys_job_run!, job: () => engine.tables.sys_job![0]! };
}

describe('runAgain (#45722)', () => {
  it('starts one replay, answers with its run while it is still going, and the run settles the job', async () => {
    const t = await failedJob();
    const answer = await t.adapter.runAgain({ job: JOB });

    expect(t.runs().map((r) => [r.trigger, r.status])).toEqual([['schedule', 'failed'], ['replay', 'running']]);
    expect(answer).toEqual({ started: true, job: JOB, runId: t.runs()[1]!.id });
    expect(t.work.contexts[1]).toMatchObject({ trigger: 'manual', runId: t.runs()[1]!.id });

    t.work.end();
    await settle();
    expect(t.runs()[1]).toMatchObject({ trigger: 'replay', status: 'success' });
    expect(t.job()).toMatchObject({ last_status: 'success', failures_in_a_row: 0 });
    expect(t.store.held.size).toBe(0);
  });

  it('two presses at once start one run, and a press after its success starts none', async () => {
    const t = await failedJob();
    const answers = await Promise.all([t.adapter.runAgain({ job: JOB }), t.adapter.runAgain({ job: JOB })]);
    expect(answers.map((a) => (a.started ? 'started' : a.reason)).sort()).toEqual(['running', 'started']);
    t.work.end();
    await settle();
    expect(await t.adapter.runAgain({ job: JOB })).toEqual({ started: false, reason: 'last_run_succeeded', job: JOB });
    expect(t.work.contexts).toHaveLength(2);
  });

  it('two servers: a press beside the other server\'s press or timer run starts none', async () => {
    const t = await failedJob();
    const other = makeServer(t.engine, t.store);
    await other.adapter.schedule(JOB, { type: 'interval', intervalMs: 9e6 }, t.work.handler);

    expect((await t.adapter.runAgain({ job: JOB })).started).toBe(true);
    expect(await other.adapter.runAgain({ job: JOB })).toMatchObject({ started: false, reason: 'running' });
    await other.tick(); // the other server's timer passes too
    expect(t.work.contexts).toHaveLength(2);
    t.work.end('still down');
    await settle();

    const run = other.tick();
    await settle();
    expect(await t.adapter.runAgain({ job: JOB })).toMatchObject({ started: false, reason: 'running' });
    t.work.end();
    await run;
    expect(t.work.contexts).toHaveLength(3);
  });

  it('beside this server\'s own timer run: refused, and a tick beside a press is skipped', async () => {
    const t = await failedJob();
    const run = t.tick();
    await settle();
    expect(await t.adapter.runAgain({ job: JOB })).toMatchObject({ started: false, reason: 'running' });
    t.work.end('down');
    await run;

    expect((await t.adapter.runAgain({ job: JOB })).started).toBe(true);
    await t.tick();
    expect(t.work.contexts).toHaveLength(3);
    t.work.end();
    await settle();
  });

  it('can be pressed again when the second run failed too', async () => {
    const t = await failedJob();
    await t.adapter.runAgain({ job: JOB });
    t.work.end('still down');
    await settle();
    expect(t.job()).toMatchObject({ last_status: 'failed', failures_in_a_row: 2 });
    expect((await t.adapter.runAgain({ job: JOB })).started).toBe(true);
    t.work.end();
    await settle();
  });

  it('by a run: the newest failed one starts its job, an older one names the newest', async () => {
    const t = await failedJob();
    const first = t.runs()[0]!.id;
    await settle();
    expect((await t.adapter.runAgain({ runId: first })).started).toBe(true);
    t.work.end('still down');
    await settle();
    const newest = t.runs()[1]!;
    expect(await t.adapter.runAgain({ runId: first })).toEqual({
      started: false, reason: 'newer_run', job: JOB, newestRun: { id: newest.id, startedAt: newest.started_at },
    });
    // A run that a crash left `running` is not the newest finished one.
    t.runs().push({ id: 'crashed', job_name: JOB, status: 'running', started_at: new Date(Date.now() + 1000).toISOString(), attempt: 1 });
    expect((await t.adapter.runAgain({ runId: newest.id })).started).toBe(true);
    t.work.end();
    await settle();
  });

  it.each([
    ['not_found', { job: 'nobody' }, () => {}],
    ['not_found', { runId: 'nobody' }, () => {}],
    ['inactive', { job: JOB }, (t: Row) => { t.job().active = false; }],
    ['not_loaded', { job: 'elsewhere' }, (t: Row) => { t.engine.tables.sys_job.push({ id: 'j2', name: 'elsewhere', active: true, last_status: 'failed' }); }],
    ['never_run', { job: JOB }, (t: Row) => { t.job().last_status = null; }],
    ['already_delivered', { job: JOB }, (t: Row) => t.adapter.setReplayGuard(JOB, async () => ({ allow: false, window: 'w', claimedAt: null }))],
    ['unavailable', { job: JOB }, (t: Row) => { t.store.state.away = true; }],
    ['unavailable', { job: JOB }, (t: Row) => { t.engine.down.add('find sys_job'); }],
    ['unsupported', { job: JOB }, (t: Row) => { t.cron.holdRun = undefined; }],
  ] as const)('answers %s for %j and starts nothing', async (reason, target, given) => {
    const t = await failedJob();
    given(t);
    expect(await t.adapter.runAgain(target)).toMatchObject({ started: false, reason });
    expect(t.work.contexts).toHaveLength(1);
    expect(t.runs()).toHaveLength(1);
    expect(t.store.held.size).toBe(0);
  });

  describe('a press that starts nothing leaves the job free', () => {
    it.each(['insert sys_job_run', 'find sys_job_run'])('when `%s` fails', async (op) => {
      const t = await failedJob();
      const newest = t.runs()[0]!.id;
      const failures = t.job().failures_in_a_row;
      const release = vi.fn();
      // Reading the run by its id comes before the hold, the job's runs after it.
      const find = t.engine.find;
      if (op.startsWith('find')) {
        t.engine.find = async (table, opts) => {
          if (table === 'sys_job_run' && opts?.where?.job_name) {
            release(t.store.held.has(`job:${JOB}`));
            throw new Error('database away');
          }
          return find(table, opts);
        };
      } else t.engine.down.add(op);

      expect(await t.adapter.runAgain({ runId: newest })).toEqual({ started: false, reason: 'unavailable', job: JOB });
      if (op.startsWith('find')) expect(release).toHaveBeenCalledWith(true);
      expect(t.work.contexts).toHaveLength(1);
      expect(t.store.held.size).toBe(0);
      expect(t.job()).toMatchObject({ last_status: 'failed', failures_in_a_row: failures });

      t.engine.find = find;
      t.engine.down.clear();
      expect((await t.adapter.runAgain({ runId: newest })).started).toBe(true);
      t.work.end();
      await settle();
      expect(t.store.held.size).toBe(0);
    });

    it('the timer runs again after a refused press', async () => {
      const t = await failedJob();
      t.engine.down.add('insert sys_job_run');
      await t.adapter.runAgain({ job: JOB });
      t.engine.down.clear();
      const run = t.tick();
      await settle();
      t.work.end();
      await run;
      expect(t.runs()[t.runs().length - 1]).toMatchObject({ trigger: 'schedule', status: 'success' });
    });
  });

  it('a shutdown settles a run nobody waits for, and refuses a new one', async () => {
    const t = await failedJob();
    await t.adapter.runAgain({ job: JOB });
    await t.adapter.destroy();
    expect(t.runs()[1]).toMatchObject({ trigger: 'replay', status: 'failed', error: expect.stringMatching(/interrupted by shutdown/) });
    expect((await t.adapter.runAgain({ job: JOB })).started).toBe(false);
    t.work.end();
  });

  it('the run does not see what the request that asked for it keeps', async () => {
    const request = new AsyncLocalStorage<string>();
    const engine = makeEngine();
    const { adapter, tick } = makeServer(engine);
    const seen: Array<string | undefined> = [];
    await adapter.schedule(JOB, { type: 'interval', intervalMs: 9e6 }, async () => {
      seen.push(request.getStore());
      if (seen.length === 1) throw new Error('down');
    });
    await tick();
    await request.run('the request', () => adapter.runAgain({ job: JOB }));
    await settle();
    expect(seen).toEqual([undefined, undefined]);
  });

  it('without run history it still runs once, and names no run', async () => {
    const t = await failedJob({ recordRuns: false });
    expect(await t.adapter.runAgain({ job: JOB })).toEqual({ started: true, job: JOB });
    t.work.end();
    await settle();
    expect(t.job().last_status).toBe('success');
    expect(t.runs()).toEqual([]);
  });

  it('without a cron adapter the interval timer keeps the job to one run', async () => {
    const engine = makeEngine();
    const adapter = new DbJobAdapter({ engine, logger: logger() });
    const work = makeWork();
    await adapter.schedule(JOB, { type: 'interval', intervalMs: 9e6 }, work.handler);
    const first = adapter.trigger(JOB);
    await settle();
    work.end('down');
    await first;
    const answers = await Promise.all([adapter.runAgain({ job: JOB }), adapter.runAgain({ job: JOB })]);
    expect(answers.map((a) => a.started).sort()).toEqual([false, true]);
    work.end();
    await settle();
    expect(await adapter.runAgain({ job: JOB })).toMatchObject({ reason: 'last_run_succeeded' });
    expect(work.contexts).toHaveLength(2);
  });
});
