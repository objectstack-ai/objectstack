// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47454] An interval job keeps its due times across restarts: they are the
// job's first registration plus whole intervals, read back from its `sys_job`
// row. Counted from each server's own start instead, a server that restarts
// more often than the interval never reaches the first tick.
//
// The real DbJobAdapter over the real timer adapters, on a fake clock.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { CronJobAdapter } from './cron-job-adapter.js';
import { DbJobAdapter } from './db-job-adapter.js';
import { IntervalJobAdapter } from './interval-job-adapter.js';
import { armInterval } from './scheduled-fire.js';

const MINUTE = 60_000;
const HOURLY = { type: 'interval', intervalMs: 60 * MINUTE } as const;
const JOB = 'hourly_sync';

/** One database. */
function makeEngine() {
  const tables = new Map<string, any[]>();
  const engine = {
    row: () => tables.get('sys_job')?.[0],
    async find(table: string, opts: any = {}) {
      const matched = (tables.get(table) ?? []).filter((r) =>
        Object.entries(opts.where ?? {}).every(([k, v]) => {
          if (k.startsWith('$')) throw new Error(`fake engine: unsupported operator ${k}`);
          return r[k] === v;
        }));
      return typeof opts.limit === 'number' ? matched.slice(0, opts.limit) : matched;
    },
    async insert(table: string, data: any) {
      tables.set(table, [...(tables.get(table) ?? []), { ...data }]);
      return { id: data.id };
    },
    async update(table: string, data: any, options?: Record<string, unknown>) {
      assertEngineUpdateDispatch(data, options);
      const row = (tables.get(table) ?? []).find((r) => r.id === data.id);
      if (row) Object.assign(row, data);
      return row;
    },
  };
  return engine;
}

const at = (time: string) => new Date(`2026-10-22T${time}Z`);
const minutes = (n: number) => vi.advanceTimersByTimeAsync(n * MINUTE);

/** The instants the job ran at, `HH:MM`. */
let ran: string[];
const handler = async () => void ran.push(new Date().toISOString().slice(11, 16));
const servers: DbJobAdapter[] = [];

function server(engine: ReturnType<typeof makeEngine>, timer: 'cron' | 'inner' = 'cron', lock?: any) {
  const db = new DbJobAdapter({
    engine,
    ...(timer === 'cron' ? { cron: new CronJobAdapter(lock ? { cluster: { lock } } : {}) } : {}),
  });
  servers.push(db);
  return db;
}

describe('[#47454] an interval job across restarts', () => {
  beforeEach(() => {
    ran = [];
    vi.useFakeTimers({ now: at('10:00:00') });
  });
  afterEach(async () => {
    for (const db of servers.splice(0)) await db.destroy();
    vi.useRealTimers();
  });

  it.each(['cron', 'inner'] as const)('every 60 minutes, restarted every 40: runs at each due time (%s timer)', async (timer) => {
    const engine = makeEngine();
    for (let i = 0; i < 9; i++) {
      const db = server(engine, timer);
      await db.schedule(JOB, HOURLY, handler);
      await minutes(39);
      await db.destroy();
      await minutes(1);
    }
    // Up 10:00–10:39, 10:40–11:19, … 15:20–15:59: 12:00, 14:00 and 16:00 fall on a start.
    expect(ran).toEqual(['11:00', '13:00', '15:00']);
  });

  it('a due time that passed while the server was down starts nothing; the next one is armed', async () => {
    const engine = makeEngine();
    const a = server(engine);
    await a.schedule(JOB, HOURLY, handler);
    await minutes(50);
    await a.destroy();
    await minutes(25); // 11:00 passed

    const b = server(engine);
    await b.schedule(JOB, HOURLY, handler);
    await minutes(44);
    expect(ran).toEqual([]);
    await minutes(1);
    expect(ran).toEqual(['12:00']);
  });

  it('a server that is not restarted runs every interval from the first registration', async () => {
    await server(makeEngine()).schedule(JOB, HOURLY, handler);
    await minutes(59);
    expect(ran).toEqual([]);
    await minutes(121);
    expect(ran).toEqual(['11:00', '12:00', '13:00']);
  });

  it('a run started by hand moves no due time, before a restart or after it', async () => {
    const engine = makeEngine();
    const a = server(engine);
    await a.schedule(JOB, HOURLY, handler);
    await minutes(20);
    await a.trigger(JOB);
    await a.destroy();
    await server(engine).schedule(JOB, HOURLY, handler);
    await minutes(100);
    expect(ran).toEqual(['10:20', '11:00', '12:00']);
  });

  it('two servers started apart are due together, so the lock leaves one run', async () => {
    const engine = makeEngine();
    const held = new Set<string>();
    const lock = {
      acquire: async (key: string) => {
        if (held.has(key)) return null;
        held.add(key);
        return { release: async () => void held.delete(key), renew: async () => true };
      },
    };
    const slow = async () => { await handler(); await new Promise((r) => setTimeout(r, 1_000)); };
    await server(engine, 'cron', lock).schedule(JOB, HOURLY, slow);
    await minutes(25);
    await server(engine, 'cron', lock).schedule(JOB, HOURLY, slow);
    await minutes(100);
    expect(ran).toEqual(['11:00', '12:00']);
  });

  it('a job whose row cannot be read runs one interval after the start', async () => {
    const engine = makeEngine();
    await server(engine).schedule(JOB, HOURLY, handler);
    await servers.pop()!.destroy();
    await minutes(20);
    engine.find = async () => { throw new Error('store down'); };
    await server(engine).schedule(JOB, HOURLY, handler);
    await minutes(60);
    expect(ran).toEqual(['11:20']);
  });

  it.each(['cancel', 'destroy'] as const)('%s while the row is being read leaves no timer', async (how) => {
    const engine = makeEngine();
    const db = server(engine);
    const scheduled = db.schedule(JOB, HOURLY, handler);
    await (how === 'cancel' ? db.cancel(JOB) : db.destroy());
    await scheduled;
    await minutes(120);
    expect(ran).toEqual([]);
  });

  it('readArming names the start the due times count from, on a whole second', async () => {
    vi.setSystemTime(new Date('2026-10-22T10:00:07.850Z'));
    const engine = makeEngine();
    const db = server(engine);
    await db.schedule(JOB, HOURLY, handler);
    await minutes(70);
    expect(await db.readArming(JOB)).toMatchObject({ countsFrom: '2026-10-22T10:00:07.000Z' });
  });

  it('the in-memory adapter has no row: it counts from its own start', async () => {
    const memory = new IntervalJobAdapter();
    await memory.schedule(JOB, HOURLY, handler);
    await minutes(60);
    expect(ran).toEqual(['11:00']);
    await memory.destroy();
  });
});

// Node.js turns a delay above 2^31-1 ms (about 24.8 days) into 1 ms, and so
// does the fake clock.
describe('[#47531] a job due later than a timer can hold', () => {
  const DAY = 24 * 60 * MINUTE;
  const MONTHLY = { type: 'interval', intervalMs: 30 * DAY } as const;
  let adapters: { destroy(): Promise<void> }[];
  let runs: number;
  const count = async () => void runs++;

  beforeEach(() => {
    adapters = [];
    runs = 0;
    vi.useFakeTimers({ now: at('10:00:00') });
  });
  afterEach(async () => {
    for (const adapter of adapters) await adapter.destroy();
    vi.useRealTimers();
  });

  /** A server on a database, whose job row reads or does not. */
  const db = (timer: 'cron' | 'inner', readable: boolean) => () => {
    const engine = makeEngine();
    if (!readable) engine.find = async () => { throw new Error('store down'); };
    return server(engine, timer);
  };
  const ADAPTERS: [string, () => IntervalJobAdapter | CronJobAdapter | DbJobAdapter][] = [
    ['IntervalJobAdapter', () => new IntervalJobAdapter()],
    ['CronJobAdapter', () => new CronJobAdapter()],
    ['DbJobAdapter on the cron timer, start known', db('cron', true)],
    ['DbJobAdapter on the cron timer, start not readable', db('cron', false)],
    ['DbJobAdapter on the inner timer, start known', db('inner', true)],
    ['DbJobAdapter on the inner timer, start not readable', db('inner', false)],
  ];

  it.each(ADAPTERS)('every 30 days: one run in each 30 days (%s)', async (_, make) => {
    const adapter = make();
    adapters.push(adapter);
    await adapter.schedule('monthly', MONTHLY, count);
    // One second first: a job that runs every millisecond fails here, not after 30 days of them.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(runs).toBe(0);
    await vi.advanceTimersByTimeAsync(30 * DAY - 1_001);
    expect(runs).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(runs).toBe(1);
    await vi.advanceTimersByTimeAsync(30 * DAY);
    expect(runs).toBe(2);
  });

  it.each(ADAPTERS)('once, in 60 days: one run, at its time (%s)', async (_, make) => {
    const adapter = make();
    adapters.push(adapter);
    await adapter.schedule('later', { type: 'once', at: new Date(Date.now() + 60 * DAY).toISOString() }, count);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(runs).toBe(0);
    await vi.advanceTimersByTimeAsync(60 * DAY - 1_001);
    expect(runs).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(runs).toBe(1);
    await vi.advanceTimersByTimeAsync(60 * DAY);
    expect(runs).toBe(1);
  });

  it.each([
    ['IntervalJobAdapter', () => new IntervalJobAdapter(), true],
    ['CronJobAdapter', () => new CronJobAdapter(), false],
  ] as const)('%s: whether an armed timer keeps the process running', async (_, make, keeps) => {
    const adapter = make();
    adapters.push(adapter);
    const armed = vi.spyOn(globalThis, 'setTimeout');
    await adapter.schedule('monthly', MONTHLY, count);
    await adapter.schedule('later', { type: 'once', at: new Date(Date.now() + DAY).toISOString() }, count);
    expect(armed.mock.results.map(({ value }) => value.hasRef())).toEqual([keeps, keeps]);
    armed.mockRestore();
  });

  it.each(ADAPTERS.slice(0, 2))('cancelled between two parts of the wait: no run (%s)', async (_, make) => {
    const adapter = make();
    adapters.push(adapter);
    await adapter.schedule('monthly', MONTHLY, count);
    await adapter.schedule('later', { type: 'once', at: new Date(Date.now() + 60 * DAY).toISOString() }, count);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(runs).toBe(0);
    await vi.advanceTimersByTimeAsync(26 * DAY);
    await adapter.cancel('monthly');
    await adapter.cancel('later');
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60 * DAY);
    expect(runs).toBe(0);
  });
});

describe('[#47454] armInterval', () => {
  beforeEach(() => void vi.useFakeTimers({ now: at('10:00:00') }));
  afterEach(() => void vi.useRealTimers());

  it('a timer that wakes before the clock reads the due time waits, and ticks once', async () => {
    const ticks: number[] = [];
    const stop = armInterval(MINUTE, at('10:00:00').getTime(), () => ticks.push(Date.now()));
    await vi.advanceTimersByTimeAsync(30_000);
    vi.setSystemTime(at('10:00:29.990')); // the clock is 10 ms behind the timer
    await vi.advanceTimersByTimeAsync(30_020);
    expect(ticks).toEqual([at('10:01:00').getTime()]);
    stop();
    await vi.advanceTimersByTimeAsync(MINUTE * 5);
    expect(ticks).toHaveLength(1);
  });

  it('an interval longer than a timer can hold is waited for in parts', async () => {
    const DAY = 24 * 60 * MINUTE;
    let ticks = 0;
    const stop = armInterval(30 * DAY, Date.now(), () => { ticks++; });
    await vi.advanceTimersByTimeAsync(30 * DAY - 1);
    expect(ticks).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(ticks).toBe(1);
    stop();
  });
});
