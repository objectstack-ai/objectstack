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
        if (value === null || typeof value !== 'object') return row[key] === value;
        const [[operator, operand], ...more] = Object.entries(value as Row);
        if (operator !== '$ne' || more.length) throw new Error(`fake engine: unsupported operator ${JSON.stringify(value)}`);
        return row[key] !== operand;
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
    // Runs that crashes left `running` are not the newest finished one, however many.
    for (let i = 0; i < 30; i += 1) {
      t.runs().push({ id: `crashed_${i}`, job_name: JOB, status: 'running', started_at: new Date(Date.now() + 1000).toISOString(), attempt: 1 });
    }
    expect((await t.adapter.runAgain({ runId: newest.id })).started).toBe(true);
    t.work.end();
    await settle();
  });

  it('names a job only when it found one: the text of the request is not answered as a job', async () => {
    const t = await failedJob();
    expect(await t.adapter.runAgain({ job: 'nobody' })).toEqual({ started: false, reason: 'not_found' });
    t.engine.down.add('find sys_job');
    expect(await t.adapter.runAgain({ job: JOB })).toEqual({ started: false, reason: 'unavailable' });
    expect(await t.adapter.runAgain({ runId: t.runs()[0]!.id })).toEqual({ started: false, reason: 'unavailable', job: JOB });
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

  describe('a press that is refused costs no scheduled run', () => {
    it.each([
      ['newer_run', async (t: Awaited<ReturnType<typeof failedJob>>) => {
        const older = t.runs()[0]!.id;
        await settle();
        const again = t.tick();
        await settle();
        t.work.end('still down');
        await again;
        return { runId: older };
      }],
      ['last_run_succeeded', async (t: Awaited<ReturnType<typeof failedJob>>) => {
        const again = t.tick();
        await settle();
        t.work.end();
        await again;
        return { job: JOB };
      }],
    ])('%s: a tick beside every read of the press runs', async (reason, given) => {
      const t = await failedJob();
      const target = await given(t);
      const began = t.work.contexts.length;
      const { find } = t.engine;
      let reads = 0;
      let ticking = false;
      t.engine.find = async (table, opts) => {
        const rows = await find(table, opts);
        if (ticking) return rows; // the timer's run reads too
        // The timer comes now, and its run is over before the press reads on.
        reads += 1;
        ticking = true;
        const tick = t.tick();
        await settle();
        t.work.ends.shift()?.(reason === 'newer_run' ? 'still down' : undefined);
        await tick;
        ticking = false;
        return rows;
      };
      expect(await t.adapter.runAgain(target)).toMatchObject({ started: false, reason });
      expect(reads).toBeGreaterThan(1);
      expect(t.work.contexts.slice(began).map((c) => c.trigger)).toEqual(Array.from({ length: reads }, () => 'schedule'));
    });

    it('a tick skipped beside a press says that the job is held, not that a run is in flight', async () => {
      const t = await failedJob();
      const warn = vi.spyOn((t.cron as any).logger, 'warn');
      await t.adapter.runAgain({ job: JOB });
      await t.tick();
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/scheduled fire of "nightly" skipped — since .* keeps the job for a request to run it again/));
      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('still in flight'));
      t.work.end();
      await settle();
    });
  });

  describe('what the replay guard prepared is taken back when nothing starts', () => {
    async function guarded() {
      const t = await failedJob();
      const abandon = vi.fn();
      t.adapter.setReplayGuard(JOB, async () => ({ allow: true, abandon }));
      return { ...t, abandon };
    }

    it('the run cannot be put on record', async () => {
      const t = await guarded();
      t.engine.down.add('insert sys_job_run');
      expect(await t.adapter.runAgain({ job: JOB })).toMatchObject({ started: false, reason: 'unavailable' });
      expect(t.abandon).toHaveBeenCalledTimes(1);
      expect(t.work.contexts).toHaveLength(1);
    });

    it('the job is gone by the time the guard has answered: a press and a replay() alike', async () => {
      for (const ask of [
        (t: Row) => t.adapter.runAgain({ job: JOB }).then((a: Row) => expect(a).toMatchObject({ started: false, reason: 'not_loaded' })),
        (t: Row) => expect(t.adapter.replay(JOB)).rejects.toThrow('not found'),
      ]) {
        const t = await guarded();
        t.adapter.setReplayGuard(JOB, async () => {
          await t.adapter.cancel(JOB);
          return { allow: true, abandon: t.abandon };
        });
        await ask(t);
        expect(t.abandon).toHaveBeenCalledTimes(1);
        expect(t.store.held.size).toBe(0);
      }
    });

    it('a guard that throws while it takes back is logged, and the job is free', async () => {
      const t = await guarded();
      const warn = vi.spyOn((t.adapter as any).logger, 'warn');
      t.abandon.mockImplementation(() => { throw new Error('guard broken'); });
      t.engine.down.add('insert sys_job_run');
      expect(await t.adapter.runAgain({ job: JOB })).toEqual({ started: false, reason: 'unavailable', job: JOB });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('failed to take back'), expect.objectContaining({ message: 'guard broken' }));
      expect(t.store.held.size).toBe(0);
      t.engine.down.clear();
      const run = t.tick();
      await settle();
      t.work.end();
      await run;
      expect(t.work.contexts.map((c) => c.trigger)).toEqual(['schedule', 'schedule']);

      // Gone while the guard answers: the press and a replay() keep their own answer.
      t.job().last_status = 'failed';
      t.adapter.setReplayGuard(JOB, async () => {
        await t.adapter.cancel(JOB);
        return { allow: true, abandon: t.abandon };
      });
      await expect(t.adapter.replay(JOB)).rejects.toThrow('not found');
      await t.adapter.schedule(JOB, { type: 'interval', intervalMs: 9e6 }, t.work.handler);
      t.adapter.setReplayGuard(JOB, async () => {
        await t.adapter.cancel(JOB);
        return { allow: true, abandon: t.abandon };
      });
      expect(await t.adapter.runAgain({ job: JOB })).toMatchObject({ started: false, reason: 'not_loaded' });
      expect(t.store.held.size).toBe(0);
    });

    it('and is left to the run that starts, however that run ends', async () => {
      const t = await guarded();
      expect((await t.adapter.runAgain({ job: JOB })).started).toBe(true);
      t.work.end('still down');
      await settle();
      expect(t.abandon).not.toHaveBeenCalled();
    });
  });

  describe('a press that starts nothing leaves the job free', () => {
    it.each(['insert sys_job_run', 'find sys_job_run'])('when `%s` fails', async (op) => {
      const t = await failedJob();
      const newest = t.runs()[0]!.id;
      const failures = t.job().failures_in_a_row;
      const release = vi.fn();
      // The job's runs are read before the hold and under it; the second read fails.
      const find = t.engine.find;
      if (op.startsWith('find')) {
        t.engine.find = async (table, opts) => {
          if (table === 'sys_job_run' && opts?.where?.job_name && t.store.held.size > 0) {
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
