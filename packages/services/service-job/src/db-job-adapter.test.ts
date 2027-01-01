// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { scheduledJobs } from 'croner';
import { DbJobAdapter } from './db-job-adapter.js';
import { CronJobAdapter } from './cron-job-adapter.js';
import {
  NEVER_FIRES_SCHEDULE as CRON,
  expectFixtureCannotFire,
  expectInertRegistration,
} from './never-fires.fixture.js';

function makeFakeEngine() {
  const tables = new Map<string, any[]>();
  return {
    tables,
    async find(table: string, opts: any = {}) {
      const t = tables.get(table) ?? [];
      let out = opts.where
        ? t.filter((r) => Object.entries(opts.where).every(([k, v]) => { if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`); return r[k] === v; }))
        : [...t];
      if (opts.orderBy) {
        for (const ord of [...opts.orderBy].reverse()) {
          // Canonical SortNode key only (spec/data/query.zod.ts): the real
          // engine strips an unknown `direction:` key and defaults to asc,
          // so the mock must too — honoring both keys masks wrong-key sorts.
          out.sort((a, b) => {
            const av = a[ord.field], bv = b[ord.field];
            if (av === bv) return 0;
            const cmp = av > bv ? 1 : -1;
            return ord.order === 'desc' ? -cmp : cmp;
          });
        }
      }
      if (opts.limit) out = out.slice(0, opts.limit);
      return out;
    },
    async insert(table: string, data: any) {
      const t = tables.get(table) ?? [];
      t.push({ ...data });
      tables.set(table, t);
      return { id: data.id };
    },
    async update(table: string, patch: any) {
      const t = tables.get(table) ?? [];
      const r = t.find((x) => x.id === patch.id);
      if (!r) throw new Error(`row ${patch.id} not in ${table}`);
      Object.assign(r, patch);
      return r;
    },
  };
}

describe('DbJobAdapter', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let adapter: DbJobAdapter;

  beforeEach(() => {
    engine = makeFakeEngine();
    adapter = new DbJobAdapter({ engine });
  });
  afterEach(async () => { await adapter.destroy(); });

  it('upserts sys_job on schedule', async () => {
    await adapter.schedule('cleanup', { type: 'cron', expression: '0 0 * * *' }, async () => {});
    const rows = engine.tables.get('sys_job') ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'cleanup',
      schedule_type: 'cron',
      schedule_expression: '0 0 * * *',
      active: true,
    });
  });

  it('updates existing sys_job on re-schedule', async () => {
    await adapter.schedule('daily', { type: 'cron', expression: '0 0 * * *' }, async () => {});
    await adapter.schedule('daily', { type: 'cron', expression: '*/15 * * * *' }, async () => {});
    const rows = engine.tables.get('sys_job') ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0].schedule_expression).toBe('*/15 * * * *');
  });

  it('records sys_job_run on successful trigger', async () => {
    await adapter.schedule('ok', { type: 'cron', expression: '* * * * *' }, async () => {});
    await adapter.trigger('ok');
    const runs = engine.tables.get('sys_job_run') ?? [];
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('success');
    expect(runs[0].job_name).toBe('ok');
    expect(typeof runs[0].duration_ms).toBe('number');
  });

  it('records sys_job_run on failure and bumps failure_count', async () => {
    await adapter.schedule('bad', { type: 'cron', expression: '* * * * *' }, async () => {
      throw new Error('oops');
    });
    await adapter.trigger('bad');
    const runs = engine.tables.get('sys_job_run') ?? [];
    expect(runs[0].status).toBe('failed');
    expect(runs[0].error).toBe('oops');
    const job = (engine.tables.get('sys_job') ?? [])[0];
    expect(job.last_status).toBe('failed');
    expect(job.failure_count).toBe(1);
    expect(job.run_count).toBe(1);
  });

  it('cancel marks sys_job inactive', async () => {
    await adapter.schedule('temp', { type: 'cron', expression: '* * * * *' }, async () => {});
    await adapter.cancel('temp');
    const row = (engine.tables.get('sys_job') ?? [])[0];
    expect(row.active).toBe(false);
  });

  it('listExecutionsByStatus filters from DB', async () => {
    await adapter.schedule('mix', { type: 'cron', expression: '* * * * *' }, async () => {});
    await adapter.trigger('mix');
    await adapter.schedule('bad', { type: 'cron', expression: '* * * * *' }, async () => {
      throw new Error('x');
    });
    await adapter.trigger('bad');

    const failed = await adapter.listExecutionsByStatus('failed');
    expect(failed).toHaveLength(1);
    expect(failed[0].jobId).toBe('bad');
    const ok = await adapter.listExecutionsByStatus('success');
    expect(ok).toHaveLength(1);
    expect(ok[0].jobId).toBe('mix');
  });

  it('listExecutionsByStatus returns the newest run first', async () => {
    // Regression: the query sorted with the non-canonical `direction: 'desc'`
    // key, which SortNode strips — so "latest run" returned the OLDEST run.
    engine.tables.set('sys_job_run', [
      { id: '1', job_name: 'first', status: 'success', started_at: '2026-01-01T00:00:00Z' },
      { id: '2', job_name: 'third', status: 'success', started_at: '2026-03-01T00:00:00Z' },
      { id: '3', job_name: 'second', status: 'success', started_at: '2026-02-01T00:00:00Z' },
    ]);
    const runs = await adapter.listExecutionsByStatus('success');
    expect(runs.map((r) => r.jobId)).toEqual(['third', 'second', 'first']);
  });

  it('replay tags its run as replay trigger — one row, not a second beside a `schedule` one', async () => {
    await adapter.schedule('rj', { type: 'cron', expression: '* * * * *' }, async () => {});
    await adapter.replay('rj');
    const runs = engine.tables.get('sys_job_run') ?? [];
    expect(runs.map((r) => r.trigger)).toEqual(['replay']);
  });
});

// ─── #8362 — the destroy chain, and what an evicted kernel leaves behind ─────
//
// Kernel eviction is ROUTINE in the cloud runtime: a freshness probe runs every
// few seconds and every auto-publish bumps freshness, so the eviction chain
// `KernelManager.evict() -> kernel.shutdown() -> plugin.destroy() ->
// JobServicePlugin.destroy() -> dbAdapter.destroy()` runs constantly. It used
// to stop one level short — `destroy()` destroyed `inner` and never `cron` — so
// every evicted kernel left its croner timers running and holding their
// PROCESS-GLOBAL names, and the rebuilt kernel could never re-bind that flow
// again. The only signal was one WARN.
//
// Why the ordering of the two fixes matters, pinned by the second case below:
// the leaked job is not merely holding a name, it is still ALIVE with a closure
// over the shut-down kernel's engine. Namespacing the names WITHOUT closing the
// destroy chain would therefore convert a silent death into a zombie
// double-write — two live jobs, one driving a dead kernel. Hence the assertion
// is `oldJob.isStopped()`, not "a new job exists somewhere".
describe('DbJobAdapter — kernel rebuild (#8362)', () => {
  /** Croner's process-global registry, narrowed to one PUBLIC job name. */
  const registeredFor = (jobName: string) =>
    scheduledJobs.filter((j) => (j.name ?? '').endsWith(jobName));

  /**
   * These cases inject a REAL CronJobAdapter, so `schedule()` builds a REAL
   * croner job. They scheduled on a daily expression, whose one instant a day
   * is a window the exact-count assertion below (`fired`) straddles just as an
   * every-minute expression's is — 1440x rarer, same defect. The inert fixture
   * removes the schedule entirely; see `never-fires.fixture.ts`.
   */
  it('the shared cron fixture cannot fire on its own', () => {
    expectFixtureCannotFire(CRON.expression);
  });

  /** One kernel's job-service wiring: the pair JobServicePlugin builds. */
  function kernel() {
    const cron = new CronJobAdapter();
    return { cron, db: new DbJobAdapter({ engine: makeFakeEngine(), cron }) };
  }

  it('destroy() destroys the CRON adapter too, freeing the process-global name', async () => {
    const NAME = 'flow-time-relative:xqao_contract_expiry_reminder_flow';
    const k = kernel();
    await k.db.schedule(NAME, CRON, async () => {});
    expectInertRegistration(k.cron, NAME);

    const [job] = registeredFor(NAME);
    expect(job, 'the first bind must register a REAL croner named job').toBeDefined();
    expect(job.isStopped()).toBe(false);

    // Exactly what the eviction chain reaches, one call short of which was the
    // whole defect.
    await k.db.destroy();

    expect(job.isStopped()).toBe(true);
    expect(registeredFor(NAME)).toHaveLength(0);
  });

  it('a rebuilt kernel re-binds the same flow: scheduled exactly once, and it fires', async () => {
    const NAME = 'flow-time-relative:xqao_contract_expiry_reminder_flow';
    const fired: string[] = [];

    const old = kernel();
    await old.db.schedule(NAME, CRON, async () => { fired.push('old-kernel'); });
    expectInertRegistration(old.cron, NAME);
    // Assert the FIRST bind landed before asserting anything about the second.
    expect(registeredFor(NAME)).toHaveLength(1);
    const oldJob = registeredFor(NAME)[0];

    await old.db.destroy(); // kernel evicted by the freshness probe

    const rebuilt = kernel();
    await rebuilt.db.schedule(NAME, CRON, async () => { fired.push('new-kernel'); });
    expectInertRegistration(rebuilt.cron, NAME);

    const held = registeredFor(NAME);
    expect(held).toHaveLength(1); // exactly once — not one live + one zombie
    expect(oldJob.isStopped()).toBe(true); // the old job is STOPPED, not merely renamed around

    await held[0].trigger();
    expect(fired).toEqual(['new-kernel']); // the dead kernel's closure never runs

    await rebuilt.db.destroy();
  });
});

// ─── #9631 — `recordRuns`, the flag two published `.d.ts` comments describe ──
//
// Until this block, NOTHING in this package referenced `recordRuns` in either
// direction: not that `true` writes a row, not that `false` writes none, not
// that the default is `true`. The class JSDoc and the field JSDoc both describe
// the flag to every npm consumer through the emitted `index.d.ts`, and both
// were free to drift from the code — which is exactly what #9611 and #9631
// each found one of. These cases exist so the sentences stop being unenforced.
//
// The discriminator is case 2: it asserts the execution REALLY RAN (the handler
// fired and `sys_job.run_count` bumped) and that no row was written anyway.
// Without that half, "0 rows" would also pass for a job that never fired, which
// is the way a test like this goes quietly blind.
describe('DbJobAdapter — recordRuns (#9631)', () => {
  const adapters: DbJobAdapter[] = [];
  const build = (options?: { recordRuns?: boolean }) => {
    const engine = makeFakeEngine();
    const adapter = new DbJobAdapter({ engine, options });
    adapters.push(adapter);
    return { engine, adapter };
  };
  afterEach(async () => {
    while (adapters.length) await adapters.pop()!.destroy();
  });

  it('defaults to true: a triggered execution writes one sys_job_run row', async () => {
    const { engine, adapter } = build(); // no options at all — the documented default
    await adapter.schedule('d', { type: 'cron', expression: '* * * * *' }, async () => {});
    await adapter.trigger('d');
    expect(engine.tables.get('sys_job_run') ?? []).toHaveLength(1);
  });

  it('recordRuns: false writes NO sys_job_run row, though the execution really ran', async () => {
    const { engine, adapter } = build({ recordRuns: false });
    let ran = 0;
    await adapter.schedule('off', { type: 'cron', expression: '* * * * *' }, async () => { ran++; });
    await adapter.trigger('off');

    expect(ran, 'the handler must actually have run — otherwise "no rows" proves nothing').toBe(1);
    expect(engine.tables.get('sys_job_run') ?? []).toHaveLength(0);
  });

  it('recordRuns: false does NOT gate the sys_job counters — only the per-attempt rows', async () => {
    // The class JSDoc's fourth bullet: `bumpJob` is called from `settle`
    // outside the `if (run.id)` guard, so the job row is updated either way.
    const { engine, adapter } = build({ recordRuns: false });
    await adapter.schedule('c', { type: 'cron', expression: '* * * * *' }, async () => {
      throw new Error('boom');
    });
    await adapter.trigger('c');

    const job = (engine.tables.get('sys_job') ?? [])[0];
    expect(job.last_status).toBe('failed');
    expect(job.run_count).toBe(1);
    expect(job.failure_count).toBe(1);
    expect(engine.tables.get('sys_job_run') ?? []).toHaveLength(0);
  });

  it('recordRuns: true is the same as the default', async () => {
    const { engine, adapter } = build({ recordRuns: true });
    await adapter.schedule('on', { type: 'cron', expression: '* * * * *' }, async () => {});
    await adapter.trigger('on');
    const runs = engine.tables.get('sys_job_run') ?? [];
    expect(runs).toHaveLength(1);
    // `trigger()` is a manual run, and the row says so.
    expect(runs[0]).toMatchObject({ job_name: 'on', trigger: 'manual', status: 'success' });
  });

  // ─── the fifth case that stood here is GONE, by design ───
  // It pinned "replay() writes its synthetic row even when recordRuns is
  // false" — today's behaviour as the corrected JSDoc then stated it, never an
  // endorsement — and it carried a comment saying it would change together
  // with that JSDoc if #9633 ruled the carve-out shut. It did: the exception
  // was an artifact of the gate landing on one of two `startRun` call sites,
  // so `replay()` now honours the flag and this assertion became false.
  // Deleting it IS the coupling that case was written to force. Its
  // replacement is the block below, pinning the opposite direction on all
  // three of replay()'s arms.
});

// ─── #9633 — replay() honours `recordRuns`, on all three of its arms ─────────
//
// `recordRuns` had exactly two `startRun` call sites and the gate landed on one
// of them: `wrap`'s per-attempt row was gated, `replay`'s synthetic row was not.
// An operator who switched run history off therefore kept accumulating rows —
// exclusively replay ones, the least representative sample of a job's history,
// with no non-replay rows beside them for context. The carve-out was an
// artifact of `replay` being written to solve a different problem (#5548's
// synthetic row forces the `trigger: 'replay'` tag), never a designed exception,
// so it is closed rather than documented (the ruling on #9633). Since then
// the synthetic row is gone altogether: the replay's own per-attempt row is
// tagged `replay`, so `startRun` has one call site and one gate.
//
// ⚠️ Nothing in this package referenced `recordRuns` in ANY direction before
// #9631 — the flag could have stopped being honoured entirely and the suite
// would not have noticed. These cases are written so that cannot happen again:
// each flag-off case asserts the execution REALLY RAN (handler counter plus the
// `sys_job` counters, which the flag deliberately does not gate) alongside the
// "no rows" assertion, so "0 rows" cannot pass for a job that never ran; and
// the flag-on cases assert the replay row reached a TERMINAL status, so
// over-gating its settle — a dangling `running` half-row, worse
// than either original state — goes red instead of silently passing "a row
// exists".
describe('DbJobAdapter — replay() honours recordRuns (#9633)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  const adapters: DbJobAdapter[] = [];

  function makeAdapter(options?: { recordRuns?: boolean }) {
    const a = new DbJobAdapter({ engine, options });
    adapters.push(a);
    return a;
  }

  beforeEach(() => {
    engine = makeFakeEngine();
    adapters.length = 0;
  });
  afterEach(async () => {
    for (const a of adapters) await a.destroy();
  });

  const runs = () => engine.tables.get('sys_job_run') ?? [];
  const job = () => (engine.tables.get('sys_job') ?? [])[0];

  it('recordRuns: false — a replay runs the handler and writes NO sys_job_run row', async () => {
    const adapter = makeAdapter({ recordRuns: false });
    let ran = 0;
    await adapter.schedule('quiet', { type: 'cron', expression: '* * * * *' }, async () => { ran += 1; });

    await adapter.replay('quiet');

    // The discriminator: the replay's per-attempt row is not written.
    // Ungated, this table holds a `trigger: 'replay'` row here.
    expect(runs()).toHaveLength(0);
    // …and the execution really happened, so "0 rows" cannot be passing for a
    // job that never ran. `bumpJob` is called outside the row gate by design.
    expect(ran).toBe(1);
    expect(job().run_count).toBe(1);
    expect(job().last_status).toBe('success');
    // README.md's options table — "`false` keeps the in-memory history only" —
    // was falsified by exactly the replay row this case now forbids. Pinned
    // here rather than restated in prose: the durable table is empty and the
    // in-memory history the sentence promises is still there.
    expect((await adapter.getExecutions('quiet')).length).toBeGreaterThan(0);
  });

  it('recordRuns: false — the terminal-status arm writes nothing either, and leaves no dangling row', async () => {
    const adapter = makeAdapter({ recordRuns: false });
    let ran = 0;
    await adapter.schedule('sour', { type: 'cron', expression: '* * * * *' }, async () => {
      ran += 1;
      throw new Error('replayed and failed');
    });

    await adapter.replay('sour');

    // The arm that reads the terminal status off the inner execution (#7734).
    // Half-gating — suppressing `startRun` but not `finishRun`, or the reverse
    // — is what would leave a `running` row with no `completed_at`.
    expect(runs()).toHaveLength(0);
    expect(ran).toBe(1);
    expect(job().last_status).toBe('failed');
    expect(job().failure_count).toBe(1);
  });

  it('recordRuns: false — an inner call that rejects writes nothing and still rethrows', async () => {
    const adapter = makeAdapter({ recordRuns: false });
    await adapter.schedule('boom', { type: 'cron', expression: '* * * * *' }, async () => {});
    // `executeJob` swallows a handler throw, so a rejection cannot come
    // through the handler — the inner call itself has to reject.
    const inner = (adapter as any).inner;
    inner.trigger = async () => { throw new Error('inner exploded'); };

    await expect(adapter.replay('boom')).rejects.toThrow('inner exploded');

    expect(runs()).toHaveLength(0);
  });

  it('default recordRuns — the replay row is still written, and SETTLED', async () => {
    const adapter = makeAdapter(); // no options at all: the flag defaults to true
    await adapter.schedule('loud', { type: 'cron', expression: '* * * * *' }, async () => {});

    await adapter.replay('loud');

    // The #5548 tag survives the gate: the replay is one run, so one row,
    // tagged `replay` — no second row beside it.
    const replayRows = runs().filter((r: any) => r.trigger === 'replay');
    expect(replayRows).toHaveLength(1);
    // Terminal, not left `running` — this is what goes red if the settle is
    // over-gated along with `startRun`.
    expect(replayRows[0].status).toBe('success');
    expect(replayRows[0].completed_at).toBeTruthy();
    expect(runs().map((r: any) => r.trigger)).toEqual(['replay']);
  });

  it('recordRuns: true — the replay row still carries the terminal status of the inner execution', async () => {
    const adapter = makeAdapter({ recordRuns: true }); // explicit, matching the default
    await adapter.schedule('sour', { type: 'cron', expression: '* * * * *' }, async () => {
      throw new Error('replayed and failed');
    });

    await adapter.replay('sour');

    expect(runs()).toHaveLength(1);
    const replayRows = runs().filter((r: any) => r.trigger === 'replay');
    expect(replayRows).toHaveLength(1);
    // #7734: the run's real terminal status, not assumed `success`.
    expect(replayRows[0].status).toBe('failed');
    expect(replayRows[0].error).toBe('replayed and failed');
    expect(replayRows[0].completed_at).toBeTruthy();
  });
});

// ─── #25235 — readArming: how the previous holder left a job ────────────────
//
// The scheduled-flow trigger reads this BEFORE it schedules a flow's job, to
// tell "the kernel stopped ticking" (row still `active`: eviction cancels
// nothing) from "the flow was unbound on purpose" (`cancel()` cleared it), and
// to learn where the silence began (`lastAliveAt`).
describe('DbJobAdapter — readArming (#25235)', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('answers null for a job never scheduled here', async () => {
    const adapter = new DbJobAdapter({ engine: makeFakeEngine() });
    expect(await adapter.readArming('flow-schedule:nightly')).toBeNull();
    await adapter.destroy();
  });

  it('reads back the armed schedule of every type', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbJobAdapter({ engine });
    await adapter.schedule('c', { type: 'cron', expression: '0 8 * * *', timezone: 'Asia/Shanghai' }, async () => {});
    await adapter.schedule('i', { type: 'interval', intervalMs: 60_000 }, async () => {});
    await adapter.schedule('o', { type: 'once', at: '2026-10-22T12:00:00.000Z' }, async () => {});
    expect((await adapter.readArming('c'))?.schedule).toEqual({ type: 'cron', expression: '0 8 * * *', timezone: 'Asia/Shanghai' });
    expect((await adapter.readArming('i'))?.schedule).toEqual({ type: 'interval', intervalMs: 60_000 });
    expect((await adapter.readArming('o'))?.schedule).toEqual({ type: 'once', at: '2026-10-22T12:00:00.000Z' });
    await adapter.destroy();
  });

  it('a fire moves lastAliveAt; cancel() disarms; eviction leaves the row armed for the next kernel', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const engine = makeFakeEngine();
    const NAME = 'flow-schedule:nightly';

    vi.setSystemTime(new Date('2026-10-21T07:00:00.000Z'));
    const first = new DbJobAdapter({ engine });
    await first.schedule(NAME, { type: 'cron', expression: '0 8 * * *' }, async () => {});
    expect(await first.readArming(NAME)).toMatchObject({ active: true, lastAliveAt: '2026-10-21T07:00:00.000Z' });

    vi.setSystemTime(new Date('2026-10-21T08:00:01.000Z'));
    await first.trigger(NAME);
    expect((await first.readArming(NAME))?.lastAliveAt).toBe('2026-10-21T08:00:01.000Z');

    // Eviction: the kernel's timers go, its rows stay — the next kernel finds
    // the job still armed, and the silence starting at the last fire.
    await first.destroy();
    vi.setSystemTime(new Date('2026-10-22T09:30:00.000Z'));
    const rebuilt = new DbJobAdapter({ engine });
    expect(await rebuilt.readArming(NAME)).toEqual({
      active: true,
      schedule: { type: 'cron', expression: '0 8 * * *' },
      lastAliveAt: '2026-10-21T08:00:01.000Z',
      countsFrom: '2026-10-21T07:00:00.000Z',
    });

    // A deliberate unbind is not a silence.
    await rebuilt.schedule(NAME, { type: 'cron', expression: '0 8 * * *' }, async () => {});
    await rebuilt.cancel(NAME);
    expect((await rebuilt.readArming(NAME))?.active).toBe(false);
    await rebuilt.destroy();
  });

  it('standDown() leaves the job active for the other servers, and its time is no silence until one takes it up', async () => {
    const engine = makeFakeEngine();
    const NAME = 'flow-schedule:nightly';
    const DAILY = { type: 'cron', expression: '0 8 * * *' } as const;
    const row = async () => (await engine.find('sys_job', { where: { name: NAME } }))[0];
    const on = new DbJobAdapter({ engine });
    const off = new DbJobAdapter({ engine });

    await off.standDown(NAME);
    expect(await row(), 'a job nobody scheduled gets no row').toBeUndefined();

    await on.schedule(NAME, DAILY, async () => {});
    await off.standDown(NAME);
    const since = (await row()).held_off_since;
    expect(since).toBeTruthy();
    expect((await row()).active).toBe(true);
    expect((await off.readArming(NAME))?.active).toBe(false);
    await off.standDown(NAME);
    expect((await row()).held_off_since, 'the first one is kept').toBe(since);

    // Either way of taking it up again: a run, or scheduling it, unchanged and on the same server too.
    await on.trigger(NAME);
    expect((await row()).held_off_since).toBeNull();
    expect((await off.readArming(NAME))?.active).toBe(true);
    await off.standDown(NAME);
    await on.schedule(NAME, DAILY, async () => {});
    expect((await row()).held_off_since).toBeNull();

    await on.standDown(NAME);
    expect(await on.listJobs(), 'and this server no longer has it').toEqual([]);
    await on.destroy();
    await off.destroy();
  });

  it('a read that fails rejects — it never answers "inactive"', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbJobAdapter({ engine });
    engine.find = async () => { throw new Error('no such table: sys_job'); };
    await expect(adapter.readArming('flow-schedule:nightly')).rejects.toThrow('no such table: sys_job');
    await expect(adapter.standDown('flow-schedule:nightly'), 'nor a mark that was not written').rejects.toThrow('no such table: sys_job');
    await adapter.destroy();
  });
});

// ─── the trigger a run row records is the trigger of the call that ran it ────
//
// `sys_job_run.trigger` is documented as `schedule | manual | replay`, and the
// `sys_job_run` object says the field tells "whether the run was a manual
// trigger or a scheduled tick". The wrapper used to fix the value when the job
// was SCHEDULED, so every row it wrote said `schedule`: a manual `trigger()`
// read as a scheduled tick, and a `replay()` landed two rows — its own
// `replay` row beside the wrapper's `schedule` one. Pinned on both
// assemblies, because they hand the wrapper to different callers: with a cron
// adapter the elected scheduler fires one registration and `inner` serves
// `trigger()` / `replay()`; without one, `inner` fires the timer AND serves the
// manual calls through the very same wrapper, so only a value read per call can
// tell them apart there.
describe('DbJobAdapter — a run row records the trigger of the call that ran it', () => {
  const TICK = 60_000;
  const adapters: DbJobAdapter[] = [];
  afterEach(async () => {
    vi.useRealTimers();
    while (adapters.length) await adapters.pop()!.destroy();
  });

  const assemblies = [
    ['with a cron adapter (the elected scheduler fires the tick)', () => new CronJobAdapter()],
    ['without one (inner owns the timer and the manual calls)', () => undefined],
  ] as const;

  const build = (cron?: CronJobAdapter) => {
    const engine = makeFakeEngine();
    const adapter = new DbJobAdapter({ engine, cron });
    adapters.push(adapter);
    const runs = () => engine.tables.get('sys_job_run') ?? [];
    return { engine, adapter, runs };
  };

  for (const [label, makeCron] of assemblies) {
    describe(label, () => {
      it('a scheduled tick writes `schedule`', async () => {
        vi.useFakeTimers();
        const { adapter, runs } = build(makeCron());
        await adapter.schedule('job', { type: 'interval', intervalMs: TICK }, async () => {});

        await vi.advanceTimersByTimeAsync(TICK);
        expect(runs()).toHaveLength(1);
        expect(runs()[0]).toMatchObject({ job_name: 'job', trigger: 'schedule', status: 'success' });
      });

      it('`trigger()` writes `manual`', async () => {
        vi.useFakeTimers();
        const { adapter, runs } = build(makeCron());
        await adapter.schedule('job', { type: 'interval', intervalMs: TICK }, async () => {});

        await adapter.trigger('job');
        await vi.advanceTimersByTimeAsync(TICK);
        // The manual run, then the next tick of the same registration.
        expect(runs().map((r) => r.trigger)).toEqual(['manual', 'schedule']);
      });

      it('`replay()` writes ONE row, `replay`, settled to the run\'s status', async () => {
        const { adapter, runs } = build(makeCron());
        await adapter.schedule('job', { type: 'interval', intervalMs: TICK }, async () => {
          throw new Error('replayed and failed');
        });

        await adapter.replay('job');
        expect(runs()).toHaveLength(1);
        expect(runs()[0]).toMatchObject({
          job_name: 'job',
          trigger: 'replay',
          status: 'failed',
          error: 'replayed and failed',
          attempt: 1,
        });
        expect(runs()[0].completed_at).toBeTruthy();
      });
    });
  }

  it('a replayed handler is told `manual` and the id of the replay row', async () => {
    // The handler's context keeps the contract's two values (`replay()` runs
    // through `trigger()`); the row is where `replay` is recorded, and the run
    // id the handler records beside its own work names that row.
    const { adapter, runs } = build();
    const seen: unknown[] = [];
    await adapter.schedule('job', { type: 'cron', expression: '0 0 1 1 *' }, async (ctx) => { seen.push(ctx); });

    await adapter.replay('job', { key: 'val' });
    expect(runs()).toHaveLength(1);
    expect(seen).toEqual([{ jobId: 'job', data: { key: 'val' }, trigger: 'manual', runId: runs()[0].id }]);
  });

  it('every attempt of a retried replay is a `replay` row', async () => {
    const { adapter, runs } = build();
    let calls = 0;
    await adapter.schedule('job', { type: 'cron', expression: '0 0 1 1 *' }, async () => {
      calls += 1;
      if (calls === 1) throw new Error('first attempt fails');
    }, { retryPolicy: { maxRetries: 1, backoffMs: 1, jitter: false } });

    await adapter.replay('job');
    expect(runs().map((r) => [r.trigger, r.attempt, r.status])).toEqual([
      ['replay', 1, 'failed'],
      ['replay', 2, 'success'],
    ]);
  });

  it('the `replay` tag belongs to the replayed run alone — not to a run it starts, nor to the next call', async () => {
    const { adapter, runs } = build();
    await adapter.schedule('other', { type: 'cron', expression: '0 0 1 1 *' }, async () => {});
    await adapter.schedule('job', { type: 'cron', expression: '0 0 1 1 *' }, async () => {
      await adapter.trigger('other');
    });

    await adapter.replay('job');
    await adapter.trigger('job');
    expect(runs().map((r) => [r.job_name, r.trigger])).toEqual([
      ['job', 'replay'],
      ['other', 'manual'],
      ['job', 'manual'],
      ['other', 'manual'],
    ]);
  });

  it('a job re-scheduled while its replay guard is consulted still replays as `replay`', async () => {
    // The re-schedule replaces the wrapper `inner` holds; the tag must name
    // the wrapper the replay actually runs, not the one it found first.
    const { adapter, runs } = build();
    const schedule = { type: 'cron', expression: '0 0 1 1 *' } as const;
    await adapter.schedule('job', schedule, async () => {});
    adapter.setReplayGuard('job', async () => {
      await adapter.schedule('job', schedule, async () => {});
      return { allow: true };
    });

    await adapter.replay('job');
    expect(runs().map((r) => r.trigger)).toEqual(['replay']);
  });
});

// ─── scheduling again what is already armed writes nothing (#44839) ──────────
//
// A caller that re-declares its jobs over and over (a flow reload, a boot that
// binds twice) must not cost one `sys_job` write per job per pass. The skip is
// only safe for a row THIS adapter wrote and did not cancel since: `updated_at`
// is what the next kernel reads as the last instant the job was looked after.
describe('DbJobAdapter — an unchanged schedule leaves its sys_job row unwritten (#44839)', () => {
  const NAME = 'flow-schedule:nightly';
  const NIGHTLY = { type: 'cron', expression: '0 0 30 2 *', timezone: 'Asia/Shanghai' } as const;
  const adapters: DbJobAdapter[] = [];
  afterEach(async () => {
    vi.useRealTimers();
    while (adapters.length) await adapters.pop()!.destroy();
  });

  function build(engine = makeFakeEngine()) {
    const adapter = new DbJobAdapter({ engine });
    adapters.push(adapter);
    const update = vi.spyOn(engine, 'update');
    const row = () => (engine.tables.get('sys_job') ?? []).find((r) => r.name === NAME);
    return { engine, adapter, update, row };
  }

  it('the same schedule again writes no row, and the new handler is the one that runs', async () => {
    const { engine, adapter, update } = build();
    const insert = vi.spyOn(engine, 'insert');
    const ran: string[] = [];
    await adapter.schedule(NAME, NIGHTLY, async () => { ran.push('first'); });
    expect(insert).toHaveBeenCalledTimes(1);

    await adapter.schedule(NAME, { ...NIGHTLY }, async () => { ran.push('second'); });
    expect(insert).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();

    await adapter.trigger(NAME);
    expect(ran).toEqual(['second']);
  });

  it.each([
    ['expression', { ...NIGHTLY, expression: '0 1 30 2 *' }, { schedule_expression: '0 1 30 2 *' }],
    ['timezone', { ...NIGHTLY, timezone: 'UTC' }, { timezone: 'UTC' }],
    ['timezone dropped', { type: 'cron', expression: NIGHTLY.expression }, { timezone: null }],
    ['type', { type: 'interval', intervalMs: 3_600_000 }, { schedule_type: 'interval', schedule_expression: '3600000' }],
  ] as const)('a changed %s is written', async (_what, next, stored) => {
    const { adapter, update, row } = build();
    await adapter.schedule(NAME, NIGHTLY, async () => {});
    await adapter.schedule(NAME, next, async () => {});
    expect(update).toHaveBeenCalledTimes(1);
    expect(row()).toMatchObject({ ...stored, active: true });
  });

  it('a cancelled job is armed again in its row', async () => {
    const { adapter, row } = build();
    await adapter.schedule(NAME, NIGHTLY, async () => {});
    await adapter.cancel(NAME);
    expect(row()?.active).toBe(false);
    await adapter.schedule(NAME, NIGHTLY, async () => {});
    expect(row()?.active).toBe(true);
  });

  it('a cancel whose row write failed still makes the next schedule write the row', async () => {
    const { adapter, update, row } = build();
    await adapter.schedule(NAME, NIGHTLY, async () => {});
    update.mockRejectedValueOnce(new Error('database is locked'));
    await adapter.cancel(NAME);
    expect(row()?.active).toBe(true);
    await adapter.schedule(NAME, NIGHTLY, async () => {});
    expect(update, 'the failed disarm, then the arming').toHaveBeenCalledTimes(2);
  });

  it('a row an earlier kernel left armed is written, so its silence is counted once', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-21T08:00:00.000Z'));
    const { engine, adapter: earlier } = build();
    await earlier.schedule(NAME, NIGHTLY, async () => {});
    await earlier.destroy();

    vi.setSystemTime(new Date('2026-10-22T09:30:00.000Z'));
    const { adapter: rebuilt } = build(engine);
    await rebuilt.schedule(NAME, NIGHTLY, async () => {});
    expect((await rebuilt.readArming(NAME))?.lastAliveAt).toBe('2026-10-22T09:30:00.000Z');
  });

  it('a row this adapter failed to write is written by the next schedule', async () => {
    const engine = makeFakeEngine();
    // The row of an earlier kernel already says what this one asks for.
    await engine.insert('sys_job', {
      id: 'job_1', name: NAME, schedule_type: 'cron', schedule_expression: NIGHTLY.expression,
      timezone: NIGHTLY.timezone, active: true, updated_at: '2026-10-21T08:00:00.000Z',
    });
    const { adapter, update, row } = build(engine);
    update.mockRejectedValueOnce(new Error('database is locked'));
    await adapter.schedule(NAME, NIGHTLY, async () => {});
    expect(row()?.updated_at).toBe('2026-10-21T08:00:00.000Z');

    await adapter.schedule(NAME, NIGHTLY, async () => {});
    expect(update).toHaveBeenCalledTimes(2);
    expect(row()?.updated_at).not.toBe('2026-10-21T08:00:00.000Z');
  });

  it('a row someone else switched off is armed again', async () => {
    const { adapter, row } = build();
    await adapter.schedule(NAME, NIGHTLY, async () => {});
    row()!.active = false;
    await adapter.schedule(NAME, NIGHTLY, async () => {});
    expect(row()?.active).toBe(true);
  });
});
