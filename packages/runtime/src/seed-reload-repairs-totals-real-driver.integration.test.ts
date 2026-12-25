// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Loading the same sample data again repairs the totals a cut-off load left
 * wrong, on a REAL driver: `SqlDriver` on better-sqlite3 on disk, the real
 * `ObjectQL` (its batched insert included), the real `SeedLoaderService`.
 *
 * A batch of child rows writes its parents' roll-ups after the rows. Cut the
 * connection between the two and the rows are stored while the totals are
 * not. The next load finds every child unchanged and writes nothing, so it
 * used to recompute nothing: the parents kept the wrong total for good.
 *
 * The same holds within one load when only the ANSWER to such a batch is lost:
 * the retry finds the rows, writes nothing, and the load itself has to bring
 * their parents' totals up to date.
 *
 * Every expected total here is computed from the stored child rows by the
 * test, never copied from the engine. Statements are counted at the driver.
 */

import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SeedLoaderService } from '@objectstack/metadata-protocol';
import { SqlDriver } from '@objectstack/driver-sql';
import { captureExpectedReadRefusals, type ExpectedReadRefusalCapture } from './expected-read-refusal-noise.js';

const PACKAGE = 'com.objectstack.test.reload_totals';
/** The engine's single-tenant probe reads a table this fixture never provisions. */
const ABSENT_TENANCY_TABLE = 'sys_organization';
const SYSTEM = { context: { isSystem: true } } as const;
const CONFIG = {
  dryRun: false, haltOnError: false, multiPass: true, defaultMode: 'upsert', batchSize: 1000, transaction: false,
};

const rollUp = (object: string, fn: string, field?: string, filter?: Record<string, unknown>) => ({
  type: 'summary',
  summaryOperations: { object, function: fn, ...(field ? { field } : {}), ...(filter ? { filter } : {}) },
});

/** account ← order ← line, the order's totals summed again on the account. */
const OBJECTS: any[] = [
  {
    name: 'rt_account',
    fields: {
      name: { type: 'text' },
      order_total: rollUp('rt_order', 'sum', 'line_total'),
      order_count: rollUp('rt_order', 'count'),
      updated_at: { type: 'datetime' },
    },
  },
  {
    name: 'rt_order',
    fields: {
      name: { type: 'text' },
      account: { type: 'master_detail', reference: 'rt_account' },
      line_total: rollUp('rt_line', 'sum', 'amount'),
      line_count: rollUp('rt_line', 'count'),
      paid_total: rollUp('rt_line', 'sum', 'amount', { status: 'paid' }),
      line_avg: rollUp('rt_line', 'avg', 'amount'),
      line_max: rollUp('rt_line', 'max', 'amount'),
      paid_min: rollUp('rt_line', 'min', 'amount', { status: 'paid' }),
      updated_at: { type: 'datetime' },
    },
  },
  {
    name: 'rt_line',
    fields: {
      name: { type: 'text' },
      status: { type: 'text' },
      amount: { type: 'number', scale: 2 },
      order: { type: 'master_detail', reference: 'rt_order' },
    },
  },
  {
    name: 'rt_part',
    fields: {
      name: { type: 'text' },
      weight: { type: 'number' },
      parent: { type: 'lookup', reference: 'rt_part' },
      part_count: rollUp('rt_part', 'count'),
      part_weight: rollUp('rt_part', 'sum', 'weight'),
    },
  },
  // A cycle: a team names its lead, a member its team, so one of the two is written in the second pass.
  {
    name: 'rt_team',
    fields: {
      name: { type: 'text' },
      lead: { type: 'lookup', reference: 'rt_member' },
      member_points: rollUp('rt_member', 'sum', 'points'),
    },
  },
  {
    name: 'rt_member',
    fields: { name: { type: 'text' }, points: { type: 'number' }, team: { type: 'lookup', reference: 'rt_team' } },
  },
  // The parent's own currency, which every line follows: only the engine's roll-up may total such an amount.
  {
    name: 'rt_invoice',
    fields: {
      name: { type: 'text' },
      code: { type: 'text' },
      total: { ...rollUp('rt_invoice_line', 'sum', 'amount'), currencyConfig: { currencyMode: 'record', currencyField: 'code' } },
    },
  },
  {
    name: 'rt_invoice_line',
    fields: {
      name: { type: 'text' },
      invoice: { type: 'master_detail', reference: 'rt_invoice' },
      amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'invoice.code' } },
    },
  },
  {
    name: 'rt_org_order',
    fields: { name: { type: 'text' }, organization_id: { type: 'text' }, line_total: rollUp('rt_org_line', 'sum', 'amount') },
  },
  {
    name: 'rt_org_line',
    fields: {
      name: { type: 'text' }, organization_id: { type: 'text' }, amount: { type: 'number' },
      order: { type: 'master_detail', reference: 'rt_org_order' },
    },
  },
];

/** The roll-ups an order holds over its lines. */
const ORDER_ROLL_UPS = 6;

type Row = Record<string, any>;

const seed = (object: string, records: Row[], mode = 'upsert') =>
  ({ object, externalId: 'name', mode, env: ['prod', 'dev', 'test'], records });

/** Two accounts, six orders, three lines for each order: amounts with cents, one line of three paid (none in order 6). */
function sampleData(mode = 'upsert') {
  const orders = Array.from({ length: 6 }, (_, i) => ({ name: `O${i + 1}`, account: i < 3 ? 'A1' : 'A2' }));
  const lines = orders.flatMap((o, i) => [0, 1, 2].map((n) => ({
    name: `${o.name}-${n + 1}`,
    order: o.name,
    status: n === 0 && i !== 5 ? 'paid' : 'open',
    amount: Number((10.1 * (i + 1) + n * 0.33).toFixed(2)),
  })));
  return [
    seed('rt_account', [{ name: 'A1' }, { name: 'A2' }], mode),
    seed('rt_order', orders, mode),
    seed('rt_line', lines, mode),
  ];
}

const READS = ['find', 'findOne', 'count', 'aggregate'];
const WRITES = ['create', 'bulkCreate', 'update', 'updateMany', 'bulkUpdate', 'upsert', 'delete', 'deleteMany', 'bulkDelete'];

describe('loading the same sample data again repairs the totals of a cut-off load, on a REAL driver', () => {
  let dir: string;
  let engine: ObjectQL;
  let noise: ExpectedReadRefusalCapture;
  let driver: SqlDriver;
  /** Every call the driver was asked for: `verb object`. */
  let calls: string[];
  /** Decides what a driver call does beside its work; `after` runs once the statement is done. */
  let wire: { before?: (verb: string, object: string) => void; after?: (verb: string, object: string) => void };
  let errors: Array<{ message: string; meta?: any }>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-reload-totals-'));
    driver = new SqlDriver({
      client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true,
    });
    noise = captureExpectedReadRefusals([ABSENT_TENANCY_TABLE]);
    noise.captureDriver(driver);
    await driver.initObjects(OBJECTS);
    calls = [];
    wire = {};
    errors = [];
    for (const verb of [...READS, ...WRITES]) {
      const own = (driver as any)[verb];
      if (typeof own !== 'function') continue;
      (driver as any)[verb] = async function (this: unknown, object: string, ...rest: unknown[]) {
        wire.before?.(verb, object);
        if (object !== ABSENT_TENANCY_TABLE) calls.push(`${verb} ${object}`);
        const answer = await own.call(driver, object, ...rest);
        wire.after?.(verb, object);
        return answer;
      };
    }
    engine = new ObjectQL();
    noise.captureEngine(engine);
    engine.summaryRetryOptions = { maxRetries: 1 };
    engine.registerDriver(driver, true);
    await engine.init();
    for (const object of OBJECTS) engine.registry.registerObject(object, PACKAGE);
  });

  afterEach(async () => {
    wire = {};
    try { await engine.destroy(); } catch { /* noop */ }
    rmSync(dir, { recursive: true, force: true });
    noise.tablesSeen();
  });

  const load = (seeds: Row[], config: Row = {}) => new SeedLoaderService(
    engine as never,
    {
      getObject: async (name: string) => OBJECTS.find((o) => o.name === name), listObjects: async () => OBJECTS,
      register: async () => {}, get: async () => undefined, list: async () => [], unregister: async () => {},
      exists: async () => false, listNames: async () => [],
    } as never,
    { info() {}, debug() {}, warn() {}, error: (message: string, _e?: Error, meta?: any) => errors.push({ message, meta }) } as never,
  ).load({ seeds, config: { ...CONFIG, ...config } } as never);

  /** The connection is lost once a batch of `object`'s rows is stored, before anything else is asked. */
  const cutAfterRowsOf = (object: string) => {
    let down = false;
    wire.before = () => { if (down) throw new Error('fetch failed'); };
    wire.after = (verb, on) => { if (verb === 'bulkCreate' && on === object) down = true; };
  };
  const reconnect = () => { wire = {}; calls = []; errors = []; };
  const rows = async (object: string): Promise<Row[]> => await engine.find(object, SYSTEM) as Row[];
  const only = (verbs: string[]) => calls.filter((c) => verbs.includes(c.split(' ')[0]));
  const total = (values: number[]) => Number(values.reduce((a, b) => a + b, 0).toFixed(2));
  const near = (value: unknown) => (value == null ? null : Number(Number(value).toFixed(2)));

  /** Every order's and account's roll-ups, against what its stored children add up to. */
  async function expectTotalsRight() {
    const [accounts, orders, lines] = [await rows('rt_account'), await rows('rt_order'), await rows('rt_line')];
    for (const order of orders) {
      const own = lines.filter((l) => l.order === order.id);
      const paid = own.filter((l) => l.status === 'paid').map((l) => l.amount);
      const amounts = own.map((l) => l.amount);
      expect({
        order: order.name, line_total: near(order.line_total), line_count: order.line_count, paid_total: near(order.paid_total),
        line_avg: near(order.line_avg), line_max: order.line_max ?? null, paid_min: order.paid_min ?? null,
      }).toEqual({
        order: order.name, line_total: total(amounts), line_count: own.length, paid_total: total(paid),
        line_avg: own.length ? near(total(amounts) / own.length) : null,
        line_max: own.length ? Math.max(...amounts) : null, paid_min: paid.length ? Math.min(...paid) : null,
      });
    }
    for (const account of accounts) {
      const own = orders.filter((o) => o.account === account.id);
      expect({ account: account.name, order_total: near(account.order_total), order_count: account.order_count })
        .toEqual({ account: account.name, order_total: total(own.map((o) => o.line_total)), order_count: own.length });
    }
  }

  it.each(['upsert', 'ignore'])('mode %s: every total is right after the second load, totals of totals included', async (mode) => {
    cutAfterRowsOf('rt_line');
    await load(sampleData(mode)).catch(() => undefined);
    reconnect();
    // Non-vacuity: every line is stored, and no order has its total.
    expect(await rows('rt_line')).toHaveLength(18);
    expect((await rows('rt_order')).map((o) => o.line_total)).toEqual([0, 0, 0, 0, 0, 0]);
    calls = [];

    const second = await load(sampleData(mode));
    expect(second.summary).toMatchObject({ totalInserted: 0, totalUpdated: 0, totalSkipped: 26, totalErrored: 0, totalSummariesStale: 0 });
    expect(only(WRITES).filter((c) => c.endsWith('rt_line'))).toEqual([]);
    await expectTotalsRight();
  });

  /** The next write of `object`'s rows is stored and its answer lost, once. */
  const loseAnswerOf = (object: string) => {
    let lost = false;
    wire.after = (verb, on) => {
      if (lost || on !== object || (verb !== 'bulkCreate' && verb !== 'create')) return;
      lost = true;
      throw new Error('fetch failed');
    };
    return () => lost;
  };
  /** The row `name` of `object`, written alone, is stored and its answer lost, once. */
  const loseAnswerOfRow = (object: string, name: string) => {
    let lost = false;
    const own = (driver as any).create;
    (driver as any).create = async (on: string, row: Row, ...rest: unknown[]) => {
      const answer = await own.call(driver, on, row, ...rest);
      if (lost || on !== object || row.name !== name) return answer;
      lost = true;
      throw new Error('fetch failed');
    };
    return () => lost;
  };
  /** Every record is stored once and counted as inserted, and each total is right after this one load. */
  async function expectWholeAfterOneLoad(first: Row, records = 26) {
    expect(first).toMatchObject({
      success: true, summary: { totalInserted: records, totalUpdated: 0, totalSkipped: 0, totalErrored: 0, totalSummariesStale: 0 },
    });
    expect(first.results.flatMap((r: Row) => r.insertedIds)).toHaveLength(records);
    expect(errors).toEqual([]);
    expect([...await rows('rt_account'), ...await rows('rt_order'), ...await rows('rt_line')]).toHaveLength(records);
    await expectTotalsRight();
  }

  it.each([['rt_line', 3, 26], ['rt_order', 2, 8]])('the answer to a batch of %s is lost and the retry finds its rows: the totals are right after that load', async (object, datasets, records) => {
    const lost = loseAnswerOf(object);
    const first = await load(sampleData().slice(0, datasets));
    expect(lost()).toBe(true);
    // One read before the write and one by the retry: the check of the totals reads no child row again.
    expect(only(['find']).filter((c) => c === `find ${object}`)).toHaveLength(2);
    reconnect();
    await expectWholeAfterOneLoad(first, records);
    calls = [];
    await load(sampleData().slice(0, datasets));
    expect(only(WRITES)).toEqual([]);
  });

  it('a load with no lost answer into an empty database asks for no check of its totals', async () => {
    const asked: unknown[] = [];
    Object.assign(engine, { repairStaleSummaries: async (request: unknown) => { asked.push(request); return { failures: [], unchecked: [] }; } });
    await expectWholeAfterOneLoad(await load(sampleData()));
    expect(asked).toEqual([]);
  });

  it('the same on an engine without the partial batch insert', async () => {
    Object.assign(engine, { insertMany: undefined });
    const lost = loseAnswerOf('rt_line');
    const first = await load(sampleData());
    expect(lost()).toBe(true);
    reconnect();
    await expectWholeAfterOneLoad(first);
  });

  it('a batch answered with a row too few, whose rows are then looked up one by one', async () => {
    const own = (driver as any).bulkCreate;
    (driver as any).bulkCreate = async (object: string, ...rest: unknown[]) => {
      const answer = await own.call(driver, object, ...rest);
      return object === 'rt_line' ? answer.slice(1) : answer;
    };
    const first = await load(sampleData());
    expect(calls.filter((c) => c === 'bulkCreate rt_line')).toHaveLength(1);
    reconnect();
    await expectWholeAfterOneLoad(first);
  });

  it('a lost answer after some rows of the batch were stored: the others go in, and every total is right', async () => {
    const own = (driver as any).bulkCreate;
    const batches: number[] = [];
    (driver as any).bulkCreate = async (object: string, batch: Row[], ...rest: unknown[]) => {
      if (object !== 'rt_line') return own.call(driver, object, batch, ...rest);
      batches.push(batch.length);
      if (batches.length > 1) return own.call(driver, object, batch, ...rest);
      await own.call(driver, object, batch.slice(0, 8), ...rest);
      throw new Error('fetch failed');
    };
    const first = await load(sampleData());
    expect(batches).toEqual([18, 10]);
    reconnect();
    await expectWholeAfterOneLoad(first);
  });

  it('a hook that fails once the rows are stored: they are errors, and the totals count them all the same', async () => {
    engine.registerHook('afterInsert', async () => { throw new Error('The hook failed.'); }, { object: 'rt_line', packageId: PACKAGE } as never);
    const first = await load(sampleData());
    expect(first.summary).toMatchObject({ totalInserted: 8, totalErrored: 18, totalSummariesStale: 0 });
    reconnect();
    expect(await rows('rt_line')).toHaveLength(18);
    await expectTotalsRight();
  });

  it('a second load of a complete set writes nothing, starts no write hook, and adds one read per roll-up', async () => {
    await load(sampleData());
    await expectTotalsRight();
    const before = [await rows('rt_account'), await rows('rt_order'), await rows('rt_line')];
    const hooks: string[] = [];
    for (const event of ['beforeInsert', 'afterInsert', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete']) {
      engine.registerHook(event, async (ctx: any) => { hooks.push(`${event} ${ctx.object}`); }, { packageId: PACKAGE } as never);
    }
    reconnect();

    const second = await load(sampleData());
    expect(second.summary).toMatchObject({ totalInserted: 0, totalUpdated: 0, totalSkipped: 26, totalSummariesStale: 0 });
    expect(only(WRITES)).toEqual([]);
    expect(hooks).toEqual([]);
    expect(errors).toEqual([]);
    // The reads the load made before this check existed: each object once.
    expect(only(['find', 'findOne', 'count'])).toEqual(['find rt_account', 'find rt_order', 'find rt_line']);
    // The reads it adds: one per roll-up over an object of the load, however many parents.
    expect(only(['aggregate'])).toEqual([
      ...Array(ORDER_ROLL_UPS).fill('aggregate rt_line'), ...Array(2).fill('aggregate rt_order'),
    ]);
    expect([await rows('rt_account'), await rows('rt_order'), await rows('rt_line')]).toEqual(before);
  });

  it('a total a driver hands back as a string is the same total', async () => {
    await load(sampleData());
    reconnect();
    const find = (driver as any).find;
    (driver as any).find = async (object: string, ...rest: unknown[]) => {
      const found = await find.call(driver, object, ...rest);
      return object === 'rt_order' ? found.map((r: Row) => ({ ...r, line_total: r.line_total == null ? null : `${r.line_total}000` })) : found;
    };
    await load(sampleData());
    expect(only(WRITES)).toEqual([]);
  });

  it('a total an older column hands back rounded is the same total, and one that is really wrong is not', async () => {
    const data = () => sampleData().map((d) => (d.object !== 'rt_line' ? d : {
      ...d, records: d.records.map((r: Row, i: number) => (i === 0 ? { ...r, amount: 1234567.89 } : r)),
    }));
    await load(data());
    reconnect();
    // As a PostgreSQL `real` column prints it: the shortest number of the same single precision.
    const real = (value: unknown) => (typeof value !== 'number' ? value
      : [6, 7, 8, 9].map((digits) => Number(value.toPrecision(digits))).find((short) => Math.fround(short) === Math.fround(value)));
    const find = (driver as any).find;
    const totals = (await rows('rt_order')).map((r) => r.line_total).filter((t) => typeof t === 'number');
    expect(totals.some((t) => t > 1234567 && real(t) !== t)).toBe(true);
    (driver as any).find = async (object: string, ...rest: unknown[]) => {
      const found = await find.call(driver, object, ...rest);
      return object === 'rt_order' ? found.map((r: Row) => ({ ...r, line_total: real(r.line_total) })) : found;
    };
    calls.length = 0;
    await load(data());
    expect(only(WRITES)).toEqual([]);

    // A total that is really wrong is no rounding, and it alone is written.
    const wrong = (await rows('rt_order')).find((r) => r.name === 'O2')!;
    await driver.update('rt_order', wrong.id as string, { line_total: 10 }, undefined as never);
    calls.length = 0;
    await load(data());
    expect(only(WRITES).filter((c) => c.endsWith('rt_order'))).toHaveLength(1);
  });

  it('only the parents that are wrong are written, each once', async () => {
    await load(sampleData());
    const o2 = (await rows('rt_order')).find((o) => o.name === 'O2')!;
    await driver.update('rt_order', o2.id, { line_total: 1, line_count: 7 });
    reconnect();
    await load(sampleData());
    await expectTotalsRight();
    expect(only(WRITES).filter((c) => c.endsWith('rt_order'))).toEqual(['update rt_order']);
  });

  it('the order totals landed and the account totals did not: the account is repaired', async () => {
    await load(sampleData());
    for (const account of await rows('rt_account')) await driver.update('rt_account', account.id, { order_total: 0 });
    reconnect();
    await load(sampleData());
    await expectTotalsRight();
    expect(only(WRITES)).toEqual(['update rt_account', 'update rt_account']);
  });

  it('a line a person added to a sample order counts: the total is over every child, not the sample rows', async () => {
    cutAfterRowsOf('rt_line');
    await load(sampleData()).catch(() => undefined);
    reconnect();
    const o1 = (await rows('rt_order')).find((o) => o.name === 'O1')!;
    await driver.create('rt_line', { id: 'mine', name: 'mine', order: o1.id, status: 'paid', amount: 1000 });
    await load(sampleData());
    await expectTotalsRight();
    expect((await rows('rt_order')).find((o) => o.name === 'O1')!.line_count).toBe(4);
  });

  it('a parent no row of the load points to is left as it is, wrong or not', async () => {
    await load(sampleData());
    await driver.create('rt_order', { id: 'theirs', name: 'Theirs', line_total: 5, line_count: 5 });
    await driver.create('rt_line', { id: 'their_line', name: 'Their line', order: 'theirs', status: 'open', amount: 42 });
    reconnect();
    await load(sampleData());
    expect(only(WRITES)).toEqual([]);
    expect((await rows('rt_order')).find((o) => o.id === 'theirs')).toMatchObject({ line_total: 5, line_count: 5 });
  });

  it('a parent the load names but does not carry is repaired, for one more read', async () => {
    await load(sampleData());
    const o1 = (await rows('rt_order')).find((o) => o.name === 'O1')!;
    await driver.update('rt_order', o1.id, { line_total: 1 });
    reconnect();
    const lines = [sampleData()[2]];
    await load(lines);
    await expectTotalsRight();
    reconnect();
    await load(lines);
    expect(only(WRITES)).toEqual([]);
    expect(only(['aggregate'])).toHaveLength(ORDER_ROLL_UPS);
  });

  it('a dataset in mode `update` repairs the totals of the rows it matched', async () => {
    await load(sampleData());
    const o1 = (await rows('rt_order')).find((o) => o.name === 'O1')!;
    await driver.update('rt_order', o1.id, { line_total: 1 });
    await load(sampleData('update'));
    await expectTotalsRight();
  });

  it('a dry run writes nothing over a wrong total', async () => {
    await load(sampleData());
    const o1 = (await rows('rt_order')).find((o) => o.name === 'O1')!;
    await driver.update('rt_order', o1.id, { line_total: 1 });
    reconnect();
    await load(sampleData(), { dryRun: true });
    expect(only(WRITES)).toEqual([]);
    expect(only(['aggregate'])).toEqual([]);
  });

  it('a total that cannot be checked is counted and said, and the load still succeeds', async () => {
    await load(sampleData());
    reconnect();
    wire.before = (verb, on) => { if (verb === 'aggregate' && on === 'rt_line') throw new Error('fetch failed'); };
    const second = await load(sampleData());
    expect(second.success).toBe(true);
    expect(second.summary.totalSummariesStale).toBe(6 * ORDER_ROLL_UPS);
    expect(second.results.find((x: Row) => x.object === 'rt_line')!.summariesStale).toBe(6 * ORDER_ROLL_UPS);
    expect(errors).toHaveLength(1);
    expect(errors[0].meta).toMatchObject({ object: 'rt_line', summariesStale: 6 * ORDER_ROLL_UPS });
  });

  it('a wrong total that cannot be written is counted and said, and the load after that repairs it', async () => {
    await load(sampleData());
    const o1 = (await rows('rt_order')).find((o) => o.name === 'O1')!;
    await driver.update('rt_order', o1.id, { line_total: 1 });
    reconnect();
    wire.before = (verb, on) => { if (verb === 'update' && on === 'rt_order') throw new Error('fetch failed'); };
    const second = await load(sampleData());
    expect(second.success).toBe(true);
    expect(second.summary).toMatchObject({ totalErrored: 0, totalSummariesStale: ORDER_ROLL_UPS });
    expect(errors).toHaveLength(1);
    expect(errors[0].meta).toMatchObject({ object: 'rt_line', failures: expect.arrayContaining([expect.objectContaining({ parentId: o1.id, field: 'line_total' })]) });
    reconnect();
    await load(sampleData());
    await expectTotalsRight();
  });

  it('an object that totals its own rows is repaired, and is quiet once right', async () => {
    const parts = [seed('rt_part', [
      { name: 'root', weight: 1 }, { name: 'arm', weight: 2, parent: 'root' }, { name: 'leg', weight: 3, parent: 'root' },
      { name: 'hand', weight: 4, parent: 'arm' },
    ])];
    await load(parts);
    const ofPart = async () => Object.fromEntries((await rows('rt_part')).map((p) => [p.name, [p.part_count, p.part_weight]]));
    const right = { root: [2, 5], arm: [1, 4], leg: [0, 0], hand: [0, 0] };
    expect(await ofPart()).toEqual(right);
    for (const part of await rows('rt_part')) {
      if (part.name === 'root' || part.name === 'arm') await driver.update('rt_part', part.id, { part_count: 0, part_weight: 0 });
    }
    await load(parts);
    expect(await ofPart()).toEqual(right);
    reconnect();
    await load(parts);
    expect(only(WRITES)).toEqual([]);
  });

  describe('an object that totals its own rows, written row by row', () => {
    const PARTS = [{ name: 'root', weight: 1 }, { name: 'arm', weight: 2, parent: 'root' }, { name: 'hand', weight: 4, parent: 'arm' }];
    const expectPartsRight = async () => expect((await rows('rt_part')).map((p) => [p.name, p.part_count, p.part_weight]).sort())
      .toEqual([['arm', 1, 4], ['hand', 0, 0], ['root', 1, 2]]);

    it('a lost answer leaves one row, counted in its parent', async () => {
      const lost = loseAnswerOfRow('rt_part', 'arm');
      const first = await load([seed('rt_part', PARTS)]);
      expect(lost()).toBe(true);
      reconnect();
      await expectPartsRight();
      expect(first.summary).toMatchObject({ totalInserted: 3, totalSkipped: 0, totalErrored: 0, totalSummariesStale: 0 });
    });

    it('a row that is stored before its hook fails is an error, counted in its parent', async () => {
      engine.registerHook('afterInsert', async (ctx: any) => { if (ctx.result.name === 'arm') throw new Error('The hook failed.'); },
        { object: 'rt_part', packageId: PACKAGE } as never);
      const first = await load([seed('rt_part', PARTS)]);
      expect(first.summary).toMatchObject({ totalInserted: 2, totalErrored: 1, totalSummariesStale: 0 });
      await expectPartsRight();
    });
  });

  it('objects that name each other, loaded in two passes, are repaired', async () => {
    const teams = [
      seed('rt_team', [{ name: 'T1', lead: 'M1' }]),
      seed('rt_member', [{ name: 'M1', points: 3, team: 'T1' }, { name: 'M2', points: 4, team: 'T1' }]),
    ];
    await load(teams);
    const [team] = await rows('rt_team');
    expect(team).toMatchObject({ member_points: 7, lead: expect.any(String) });
    await driver.update('rt_team', team.id, { member_points: 0 });
    await load(teams);
    expect((await rows('rt_team'))[0]).toMatchObject({ member_points: 7, lead: team.lead });
  });

  it("amounts in each parent's own currency are totalled by the engine's roll-up", async () => {
    const invoices = [
      seed('rt_invoice', [{ name: 'I1', code: 'EUR' }, { name: 'I2', code: 'JPY' }]),
      seed('rt_invoice_line', [
        { name: 'I1-1', invoice: 'I1', amount: 10.5 }, { name: 'I1-2', invoice: 'I1', amount: 1.25 }, { name: 'I2-1', invoice: 'I2', amount: 900 },
      ]),
    ];
    cutAfterRowsOf('rt_invoice_line');
    await load(invoices).catch(() => undefined);
    reconnect();
    const second = await load(invoices);
    expect(second.summary.totalSummariesStale).toBe(0);
    expect((await rows('rt_invoice')).map((i) => [i.name, i.total])).toEqual([['I1', 11.75], ['I2', 900]]);
  });

  it("another organization's copy of the same sample data is neither read nor written", async () => {
    const seeds = [
      seed('rt_org_order', [{ name: 'O1' }]),
      seed('rt_org_line', [{ name: 'O1-1', order: 'O1', amount: 7 }]),
    ];
    for (const organizationId of ['org_a', 'org_b']) await load(seeds, { organizationId });
    for (const order of await rows('rt_org_order')) await driver.update('rt_org_order', order.id, { line_total: 0 });
    const contexts: unknown[] = [];
    const aggregate = engine.aggregate.bind(engine);
    engine.aggregate = (async (object: string, query: any, ...rest: any[]) => {
      contexts.push(query?.context?.tenantId);
      return (aggregate as any)(object, query, ...rest);
    }) as never;
    await load(seeds, { organizationId: 'org_a' });
    expect((await rows('rt_org_order')).map((o) => [o.organization_id, o.line_total]).sort()).toEqual([['org_a', 7], ['org_b', 0]]);
    expect(new Set(contexts)).toEqual(new Set(['org_a']));
  });
});
