// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#44313] A recompute after a batch writes the totals of up to eight parents
// at the same time, and one after the other wherever the write of one parent
// can reach what the write of another reads or writes.

import { describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';
import { SummaryRecomputeError } from './summary-errors.js';

type Row = Record<string, any>;

const matches = (row: Row, where: any): boolean => !where || Object.entries(where).every(([key, cond]: [string, any]) => {
  if (key === '$and') return cond.every((w: any) => matches(row, w));
  if (key === '$or') return cond.some((w: any) => matches(row, w));
  if (cond && typeof cond === 'object') {
    if ('$in' in cond) return cond.$in.includes(row[key]);
    if ('$eq' in cond) return row[key] === cond.$eq;
    if ('$null' in cond) return cond.$null === (row[key] == null);
    throw new Error(`condition the test driver does not know: ${JSON.stringify(cond)}`);
  }
  return row[key] === cond;
});

/** An in-memory driver whose writes take a turn of the event loop, and that counts how many are under way. */
function makeDriver() {
  const tables = new Map<string, Map<string, Row>>();
  const table = (name: string) => tables.get(name) ?? tables.set(name, new Map()).get(name)!;
  const seen = { atOnce: 0, updates: [] as string[], refuse: new Map<string, Error>(), unique: undefined as string | undefined };
  let underWay = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: { transactions: true },
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) {
      const rows = [...table(object).values()].filter((r) => matches(r, ast?.where));
      return (typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((r) => ({ ...r }));
    },
    async findOne(object: string, ast: any) { return (await this.find(object, ast))[0] ?? null; },
    async count(object: string, ast: any) { return (await this.find(object, ast)).length; },
    async create(object: string, data: Row) { const row = { ...data }; table(object).set(row.id, row); return { ...row }; },
    async bulkCreate(object: string, rows: Row[]) { return Promise.all(rows.map((r) => this.create(object, r))); },
    async update(object: string, id: string, data: Row) {
      underWay += 1;
      seen.atOnce = Math.max(seen.atOnce, underWay);
      seen.updates.push(`${object}/${id}`);
      try {
        // The first writes end last, so an answer in the order of ending shows.
        await new Promise((resolve) => setTimeout(resolve, seen.updates.length < 4 ? 8 : 1));
        const refusal = seen.refuse.get(id);
        if (refusal) throw refusal;
        const taken = seen.unique !== undefined && seen.unique in data
          && [...table(object).values()].some((r) => r.id !== id && r[seen.unique!] === data[seen.unique!]);
        if (taken) throw new Error(`UNIQUE constraint failed: ${object}.${seen.unique}`);
        const row = { ...table(object).get(id), ...data, id };
        table(object).set(id, row);
        return { ...row };
      } finally { underWay -= 1; }
    },
    async delete(object: string, id: string) { return table(object).delete(id); },
    async beginTransaction() { return { __trx: true }; }, async commit() {}, async rollback() {},
  };
  return { driver, table, seen };
}

const TOTAL = { type: 'summary', summaryOperations: { object: 'pt_line', field: 'amount', function: 'sum' } };

async function setUp(over: { order?: Row; line?: Row; more?: Row[] } = {}) {
  const engine = new ObjectQL();
  const d = makeDriver();
  engine.registerDriver(d.driver, true);
  await engine.init();
  const objects = [
    { name: 'pt_order', fields: { name: { type: 'text' }, total: TOTAL, ...over.order?.fields }, ...(over.order?.validations ? { validations: over.order.validations } : {}), ...(over.order?.indexes ? { indexes: over.order.indexes } : {}) },
    { name: 'pt_line', fields: { amount: { type: 'number' }, order: { type: 'lookup', reference: 'pt_order' }, ...over.line } },
    ...(over.more ?? []),
  ];
  for (const object of objects) engine.registry.registerObject(object as any);
  const orders = async (n: number, row: (i: number) => Row = () => ({})) => {
    for (let i = 0; i < n; i++) await d.driver.create('pt_order', { id: `o${i}`, name: `Order ${i}`, total: 0, ...row(i) });
  };
  /** Two lines for each of `n` orders, in one insert: 1 and 10 times the order's number. */
  const lines = (n: number, options?: any) => engine.insert(
    'pt_line',
    Array.from({ length: 2 * n }, (_, i) => ({ id: `l${i}`, order: `o${i % n}`, amount: (i % n) * (i < n ? 1 : 10) })) as any,
    options,
  );
  const totals = () => [...d.table('pt_order').values()].map((r) => r.total);
  return { engine, ...d, orders, lines, totals };
}

const expected = (n: number) => Array.from({ length: n }, (_, i) => i * 11);

describe('[#44313] the totals of several parents are written at the same time', () => {
  it('at most eight at once, each parent once, and every total is right', async () => {
    const t = await setUp();
    await t.orders(20);
    await t.lines(20);
    expect(t.seen.atOnce).toBe(8);
    expect([...t.seen.updates].sort()).toEqual(Array.from({ length: 20 }, (_, i) => `pt_order/o${i}`).sort());
    expect(t.totals()).toEqual(expected(20));
  });

  it('a hook of the platform on every object does not hold them back, and runs once per parent', async () => {
    const t = await setUp();
    const heard: unknown[] = [];
    t.engine.registerHook('afterUpdate', async (ctx: any) => { heard.push(ctx.input.id); }, { packageId: 'com.example.platform' });
    await t.orders(10);
    await t.lines(10);
    expect(t.seen.atOnce).toBe(8);
    expect(heard.map(String).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `o${i}`).sort());
  });

  it('a parent that cannot be written costs only its own total, and the failures keep the order of the parents', async () => {
    const t = await setUp();
    await t.orders(12);
    for (const id of ['o1', 'o6']) t.seen.refuse.set(id, new Error(`refused ${id}`));
    const refusal = await t.lines(12).then(() => undefined, (err: unknown) => err);
    expect(refusal).toBeInstanceOf(SummaryRecomputeError);
    expect((refusal as SummaryRecomputeError).failures.map((f) => [f.parentId, (f.error as Error).message]))
      .toEqual([['o1', 'refused o1'], ['o6', 'refused o6']]);
    expect((refusal as SummaryRecomputeError).written).toHaveLength(24);
    expect(t.totals()).toEqual(expected(12).map((total, i) => (i === 1 || i === 6 ? 0 : total)));
  });
});

describe('[#44313] the totals are written one after the other', () => {
  it('inside a transaction, which has one connection', async () => {
    const t = await setUp();
    await t.orders(10);
    await t.engine.transaction(async (trx: any) => { await t.lines(10, { context: trx }); });
    expect(t.seen.atOnce).toBe(1);
    expect(t.totals()).toEqual(expected(10));
  });

  it('when a parent object has a total above it: two parents can share theirs', async () => {
    const t = await setUp({
      order: { fields: { region: { type: 'lookup', reference: 'pt_region' } } },
      more: [{ name: 'pt_region', fields: { sold: { type: 'summary', summaryOperations: { object: 'pt_order', field: 'total', function: 'sum' } } } }],
    });
    await t.driver.create('pt_region', { id: 'north', sold: 0 });
    await t.orders(10, () => ({ region: 'north' }));
    await t.lines(10);
    expect(t.seen.atOnce).toBe(1);
    expect(t.totals()).toEqual(expected(10));
    expect(t.table('pt_region').get('north')!.sold).toBe(expected(10).reduce((a, b) => a + b, 0));
  });

  it.each([
    ['registered for the parent object by name, as a record-triggered flow is', (engine: ObjectQL, handler: any) =>
      engine.registerHook('afterUpdate', handler, { object: 'pt_order', packageId: 'com.example.flow' })],
    ['from the app\'s metadata, on every object', (engine: ObjectQL, handler: any) =>
      engine.bindHooks([{ name: 'count_changes', object: '*', events: ['afterUpdate'], handler }] as any, { packageId: 'com.example.app' })],
  ])('when the parent has a hook %s: it can write a row the parents share', async (_name, bind) => {
    const t = await setUp({ more: [{ name: 'pt_counter', fields: { changes: { type: 'number' } } }] });
    await t.driver.create('pt_counter', { id: 'all', changes: 0 });
    bind(t.engine, async (ctx: any) => {
      if (ctx.object !== 'pt_order') return;
      const { changes } = await t.driver.findOne('pt_counter', { where: { id: 'all' } });
      await t.driver.update('pt_counter', 'all', { changes: changes + 1 });
    });
    await t.orders(10);
    await t.lines(10);
    expect(t.seen.atOnce).toBe(1);
    expect(t.table('pt_counter').get('all')!.changes).toBe(10);
  });

  it('when a hook on every object asks for the transaction of its write: each parent would hold a connection', async () => {
    const t = await setUp();
    t.engine.registerHook('afterUpdate', async () => {}, { packageId: 'com.example.platform', requireTransaction: true });
    await t.orders(10);
    await t.lines(10);
    expect(t.seen.atOnce).toBe(1);
    expect(t.totals()).toEqual(expected(10));
  });

  it('when a rule of one parent can read the total of another', async () => {
    const order = {
      fields: { replaces: { type: 'lookup', reference: 'pt_order' } },
      validations: [{ type: 'script', name: 'step', message: 'Too far above the order it replaces', condition: 'record.total > record.replaces.total + 11' }],
    };
    const t = await setUp({ order });
    await t.orders(10, (i) => ({ replaces: `o${Math.max(i - 1, 0)}` }));
    await t.lines(10);
    expect(t.seen.atOnce).toBe(1);
    expect(t.totals()).toEqual(expected(10));
  });

  it('when it reads it in two steps, through a formula of an object between them', async () => {
    const t = await setUp({
      order: {
        fields: { region: { type: 'lookup', reference: 'pt_region' } },
        validations: [{ type: 'script', name: 'step', message: 'Too far above the order before it', condition: 'record.total > record.region.before + 11' }],
      },
      more: [{ name: 'pt_region', fields: {
        flagship: { type: 'lookup', reference: 'pt_order' },
        before: { type: 'formula', returnType: 'number', expression: 'record.flagship.total' },
      } }],
    });
    for (let i = 0; i < 10; i++) await t.driver.create('pt_region', { id: `r${i}`, flagship: `o${Math.max(i - 1, 0)}` });
    await t.orders(10, (i) => ({ region: `r${i}` }));
    await t.lines(10);
    expect(t.seen.atOnce).toBe(1);
    expect(t.totals()).toEqual(expected(10));
  });

  it.each([
    ['the total is unique', 'total', { fields: { total: { ...TOTAL, unique: true } } }],
    ['a unique index names the total', 'total', { indexes: [{ fields: ['total'], unique: 'global' }] }],
    ['a stored field computed from the total is unique', 'code', { fields: { code: { type: 'number', expression: 'record.total * 2', unique: true } } }],
  ])('when %s: one parent can take the value another gives up', async (_name, unique, order) => {
    const t = await setUp({ order });
    t.seen.unique = unique;
    // Each order moves to the total that the one before it leaves.
    await t.orders(10, (i) => ({ total: (10 - i) * 5, code: (10 - i) * 10 }));
    for (let i = 0; i < 10; i++) await t.driver.create('pt_line', { id: `was${i}`, order: `o${i}`, amount: (10 - i) * 5 });
    await t.engine.insert('pt_line', Array.from({ length: 10 }, (_, i) => ({ id: `new${i}`, order: `o${i}`, amount: 5 })) as any);
    expect(t.seen.atOnce).toBe(1);
    expect(t.totals()).toEqual(Array.from({ length: 10 }, (_, i) => (11 - i) * 5));
  });

  it('when a middleware is registered for the parent object by name: it is the app\'s own logic, as a hook by name is', async () => {
    const t = await setUp({ more: [{ name: 'pt_counter', fields: { changes: { type: 'number' } } }] });
    await t.driver.create('pt_counter', { id: 'all', changes: 0 });
    t.engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      await next();
      if (ctx.operation !== 'update') return;
      const { changes } = await t.driver.findOne('pt_counter', { where: { id: 'all' } });
      await t.driver.update('pt_counter', 'all', { changes: changes + 1 });
    }, { object: 'pt_order' });
    await t.orders(10);
    await t.lines(10);
    expect(t.seen.atOnce).toBe(1);
    expect(t.table('pt_counter').get('all')!.changes).toBe(10);
  });

  it('but a rule that reads only its own row holds nothing back', async () => {
    const t = await setUp({ order: { validations: [{ type: 'script', name: 'not_negative', message: 'Negative', condition: 'record.total < 0' }] } });
    await t.orders(10);
    await t.lines(10);
    expect(t.seen.atOnce).toBe(8);
    expect(t.totals()).toEqual(expected(10));
  });
});
