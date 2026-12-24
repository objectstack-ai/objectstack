// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44309] An update that names no field a roll-up reads leaves the parent
// alone: no aggregate, no parent write. One that names the summed field, the
// foreign key or a filter field moves it as before, by id, by predicate and in
// a deferral scope. The driver double answers every query through the engine's
// own in-memory reading (`applyDriverQueryInMemory`) and counts its calls, so
// "costs what it costs without the summary" is a count here, not a timing.

import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';
import { applyDriverQueryInMemory } from './driver-query-in-memory.js';
import { summaryKeyRows, summaryKeysMoved } from './summary-batch-accumulation.js';
import type { SummaryDescriptor } from './summary-aggregate.js';

const SYS = { context: { isSystem: true } } as const;

function makeDriver() {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  const calls: string[] = [];
  /** Set to refuse the next writes of an object, as an unreachable store does. */
  const fail: { update?: string } = {};
  let n = 0;
  const select = (object: string, ast: any) => applyDriverQueryInMemory(Array.from(storeFor(object).values()), {
    where: ast?.where, orderBy: ast?.orderBy, limit: ast?.limit, offset: ast?.offset,
  });
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) { calls.push(`find ${object}`); return select(object, ast).map((r) => ({ ...r })); },
    async findOne(object: string, ast: any) {
      calls.push(`findOne ${object}`);
      const [hit] = select(object, { ...ast, limit: 1 });
      return hit ? { ...hit } : null;
    },
    async create(object: string, data: Record<string, unknown>) {
      n += 1;
      const row = { ...data, id: (data.id as string) ?? `r_${n}` };
      storeFor(object).set(row.id, row);
      return { ...row };
    },
    async update(object: string, id: string, data: Record<string, unknown>) {
      calls.push(`update ${object}`);
      if (fail.update === object) throw new Error('the store refused the write');
      const row = { ...storeFor(object).get(id), ...data, id };
      storeFor(object).set(id, row);
      return { ...row };
    },
    async updateMany(object: string, ast: any, data: Record<string, unknown>) {
      calls.push(`updateMany ${object}`);
      const hits = select(object, ast);
      for (const r of hits) storeFor(object).set(r.id as string, { ...storeFor(object).get(r.id as string), ...data });
      return hits.length;
    },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async deleteMany() { return 0; },
    async count(object: string, ast: any) { return select(object, ast).length; },
    async bulkCreate(object: string, rows: Record<string, unknown>[]) { return Promise.all(rows.map((r) => this.create(object, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, storeFor, calls, fail };
}

const sumOf = (field: string, filter?: Record<string, unknown>) => ({
  type: 'summary', summaryOperations: { object: 'line', field, function: 'sum', relationshipField: 'ord', ...(filter ? { filter } : {}) },
});

const LINE = {
  name: 'line',
  fields: {
    ord: { type: 'master_detail', reference: 'ord' },
    product: { type: 'lookup', reference: 'product' },
    qty: { type: 'number' },
    price: { type: 'number' },
    amount: { type: 'number', expression: { dialect: 'cel', source: 'record.qty * record.price' } },
    kind: { type: 'text' },
    due_on: { type: 'date' },
    delivered: { type: 'number' },
    updated_at: { type: 'datetime' },
  },
};
const PRODUCT = { name: 'product', fields: { name: { type: 'text' }, sold: { ...sumOf('qty'), summaryOperations: { object: 'line', field: 'qty', function: 'sum', relationshipField: 'product' } } } };

async function boot(ordFields: Record<string, unknown>, objects: unknown[] = [LINE, PRODUCT]) {
  const engine = new ObjectQL();
  const d = makeDriver();
  engine.registerDriver(d.driver, true);
  await engine.init();
  engine.registry.registerObject({ name: 'ord', fields: { name: { type: 'text' }, ...ordFields } } as any);
  for (const object of objects) engine.registry.registerObject(object as any);
  const ord = (id: string) => d.storeFor('ord').get(id)!;
  const calls = () => d.calls.splice(0);
  return { engine, ...d, ord, calls };
}

/** Two orders and a product; `a` and `b` are lines of o1, `c` of o2. */
async function seed(t: Awaited<ReturnType<typeof boot>>) {
  for (const id of ['o1', 'o2']) await t.engine.insert('ord', { id, name: id }, SYS);
  await t.engine.insert('product', { id: 'p1', name: 'p1' }, SYS);
  for (const [id, ord, kind] of [['a', 'o1', 'goods'], ['b', 'o1', 'service'], ['c', 'o2', 'goods']]) {
    await t.engine.insert('line', { id, ord, kind, product: 'p1', qty: 2, price: 5, delivered: 0 }, SYS);
  }
  t.calls();
}

/** One write of line `a`, through each door an update can take. */
const DOORS: Array<[string, (engine: ObjectQL, patch: Record<string, unknown>) => Promise<unknown>]> = [
  ['by id', (engine, patch) => engine.update('line', { id: 'a', ...patch }, SYS)],
  ['by predicate', (engine, patch) => engine.update('line', patch, { ...SYS, where: { id: { $in: ['a'] } }, multi: true })],
  ['by id in a deferral scope', (engine, patch) => engine.deferSummaryRecompute(() => engine.update('line', { id: 'a', ...patch }, SYS))],
];

describe.each(DOORS)('an update %s', (_door, write) => {
  let t: Awaited<ReturnType<typeof boot>>;
  beforeEach(async () => {
    t = await boot({ total: sumOf('amount'), goods: sumOf('amount', { kind: 'goods' }) });
    await seed(t);
    expect(t.ord('o1')).toMatchObject({ total: 20, goods: 10 });
  });

  it('that can move no total costs what it costs with no roll-up declared, and leaves the parent row as it was', async () => {
    const before = { ...t.ord('o1') };
    await write(t.engine, { delivered: 1 });
    const withSummary = t.calls();

    const bare = await boot({}, [LINE, { name: 'product', fields: { name: { type: 'text' } } }]);
    await seed(bare);
    await write(bare.engine, { delivered: 1 });

    expect(withSummary).toEqual(bare.calls());
    expect(t.storeFor('line').get('a')!.delivered).toBe(1);
    expect(t.ord('o1')).toEqual(before);
  });

  it('of an input of a stored computed amount moves the total', async () => {
    await write(t.engine, { price: 7 });
    expect(t.storeFor('line').get('a')!.amount).toBe(14);
    expect(t.ord('o1')).toMatchObject({ total: 24, goods: 14 });
  });

  it('of the foreign key moves both parents', async () => {
    await write(t.engine, { ord: 'o2' });
    expect(t.ord('o1')).toMatchObject({ total: 10, goods: 0 });
    expect(t.ord('o2')).toMatchObject({ total: 20, goods: 20 });
  });

  it('of a filter field moves the filtered total', async () => {
    await write(t.engine, { kind: 'service' });
    expect(t.ord('o1')).toMatchObject({ total: 20, goods: 0 });
  });

  it('writes only the parents one of its fields can move', async () => {
    // `qty` feeds the product's total and the order's; `kind` only the order's.
    await write(t.engine, { kind: 'service' });
    const calls = t.calls();
    expect(calls).toContain('update ord');
    expect(calls).not.toContain('update product');
    await write(t.engine, { qty: 3 });
    expect(t.storeFor('product').get('p1')!.sold).toBe(7);
    expect(t.ord('o1').total).toBe(25);
  });

  it('a beforeUpdate hook writes the amount into still moves the total', async () => {
    t.engine.registerHook('beforeUpdate', async (ctx: any) => { ctx.input.data.price = 9; }, { object: 'line' });
    await write(t.engine, { delivered: 1 });
    expect(t.ord('o1').total).toBe(28);
  });

  it('repairs a stale total when it names a field the total reads, whatever its value, and not otherwise', async () => {
    t.storeFor('ord').set('o1', { ...t.ord('o1'), goods: 999 });
    await write(t.engine, { delivered: 1 });
    expect(t.ord('o1').goods).toBe(999);
    await write(t.engine, { kind: 'goods' });
    expect(t.ord('o1').goods).toBe(10);
    // An input of the computed amount counts as well, though the amount it
    // computes is the stored one and is not written.
    t.storeFor('ord').set('o1', { ...t.ord('o1'), total: 999 });
    await write(t.engine, { price: 5 });
    expect(t.ord('o1').total).toBe(20);
  });
});

describe('a roll-up whose answer the payload alone does not decide is recomputed by every update, as before', () => {
  it.each([
    ['a placeholder in its filter', sumOf('amount', { due_on: { $lt: '{today}' } })],
    ['a filter on the time of the last update, which the driver stamps', sumOf('amount', { updated_at: { $null: true } })],
  ])('%s', async (_what, total) => {
    const t = await boot({ total });
    await seed(t);
    await t.engine.update('line', { id: 'a', delivered: 1 }, SYS);
    expect(t.calls()).toContain('update ord');
  });
});

describe('a parent the recompute could not write', () => {
  it('is recomputed by the same request sent again, though the line already holds the value', async () => {
    const t = await boot({ total: sumOf('amount') });
    await seed(t);
    t.fail.update = 'ord';
    await expect(t.engine.update('line', { id: 'a', qty: 4 }, SYS)).rejects.toMatchObject({ code: 'ERR_SUMMARY_RECOMPUTE' });
    expect(t.storeFor('line').get('a')).toMatchObject({ qty: 4, amount: 20 });
    expect(t.ord('o1').total).toBe(20);
    t.fail.update = undefined;
    await t.engine.update('line', { id: 'a', qty: 4 }, SYS);
    expect(t.ord('o1').total).toBe(30);
  });
});

describe('a summary over a summary', () => {
  it('moves both levels when a line moves, and neither when it cannot', async () => {
    const t = await boot(
      { customer: { type: 'lookup', reference: 'customer' }, total: sumOf('amount') },
      [LINE, PRODUCT, { name: 'customer', fields: { name: { type: 'text' }, billed: { type: 'summary', summaryOperations: { object: 'ord', field: 'total', function: 'sum', relationshipField: 'customer' } } } }],
    );
    await t.engine.insert('customer', { id: 'k1', name: 'k1' }, SYS);
    await seed(t);
    await t.engine.update('ord', { id: 'o1', customer: 'k1' }, SYS);
    expect(t.storeFor('customer').get('k1')!.billed).toBe(20);
    t.calls();
    await t.engine.update('line', { id: 'a', delivered: 1 }, SYS);
    expect(t.calls().filter((c) => c.startsWith('update'))).toEqual(['update line']);
    await t.engine.update('line', { id: 'a', qty: 3 }, SYS);
    expect(t.storeFor('customer').get('k1')!.billed).toBe(25);
  });
});

// A line in a second currency, whose order sums the converted amount: the
// converted column is named by no caller, so the payload the judgement reads
// has to be the one the projection has already written into.
describe('a total over home amounts', () => {
  const RATES = {
    name: 'sys_exchange_rate',
    fields: { currency: { type: 'text', valueDomain: 'iso_4217_currency' }, rate: { type: 'number', scale: 12, precision: 24 }, effective_date: { type: 'date' } },
  };
  const FX_LINE = {
    name: 'line',
    fields: {
      ord: { type: 'master_detail', reference: 'ord' },
      currency_code: { type: 'text', valueDomain: 'iso_4217_currency' },
      invoice_date: { type: 'date' },
      cost: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: { field: 'cost_home', rateDate: 'invoice_date', rateField: 'cost_rate' } } },
      cost_home: { type: 'currency', readonly: true },
      cost_rate: { type: 'number', readonly: true },
      note: { type: 'text' },
    },
  };

  let t: Awaited<ReturnType<typeof boot>>;
  beforeEach(async () => {
    t = await boot({ total_home: { ...sumOf('cost_home'), currencyConfig: { currencyMode: 'dynamic' } } }, [RATES, FX_LINE]);
    t.engine.setHomeLocalizationResolver(async () => ({ currency: 'CNY' }));
    for (const [id, currency, effective_date, rate] of [['r1', 'USD', '2026-01-01', 0.1], ['r2', 'USD', '2026-04-01', 0.2], ['r3', 'EUR', '2026-01-01', 0.05]]) {
      t.storeFor('sys_exchange_rate').set(id as string, { id, currency, effective_date, rate });
    }
    await t.engine.insert('ord', { id: 'o1', name: 'o1' }, SYS);
    await t.engine.insert('line', { id: 'a', ord: 'o1', currency_code: 'USD', invoice_date: '2026-03-15', cost: 10 }, SYS);
    await t.engine.insert('line', { id: 'b', ord: 'o1', currency_code: 'CNY', invoice_date: '2026-03-15', cost: 7 }, SYS);
    expect(t.ord('o1').total_home).toBe(107);
    t.calls();
  });

  it.each(DOORS)('%s: the amount, its currency and its date each move the converted total; a note does not', async (_door, write) => {
    await write(t.engine, { note: 'x' });
    expect(t.calls()).not.toContain('update ord');
    await write(t.engine, { cost: 20 });
    expect(t.ord('o1').total_home).toBe(207);
    await write(t.engine, { currency_code: 'EUR' });
    expect(t.ord('o1').total_home).toBe(407);
    await write(t.engine, { currency_code: 'USD' });
    await write(t.engine, { invoice_date: '2026-04-02' });
    expect(t.ord('o1').total_home).toBe(107);
    t.storeFor('ord').set('o1', { ...t.ord('o1'), total_home: 999 });
    await write(t.engine, { invoice_date: '2026-04-02' });
    expect(t.ord('o1').total_home).toBe(107);
  });
});

describe('summaryKeysMoved', () => {
  const desc = (over: Partial<SummaryDescriptor>): SummaryDescriptor =>
    ({ parentObject: 'ord', summaryField: 'total', childObject: 'line', fkField: 'ord', fn: 'sum', sourceField: 'amount', ...over });
  const child = { fields: { ...LINE.fields, margin: { type: 'formula', expression: 'record.amount' } } };
  const moved = (over: Partial<SummaryDescriptor>, payload: Record<string, unknown>, schema: any = child) => summaryKeysMoved([desc(over)], payload, schema);

  it('names each foreign key once, and only those of the roll-ups the payload can move', () => {
    const both = [desc({}), desc({ summaryField: 'n', fn: 'count' }), desc({ parentObject: 'product', fkField: 'product', sourceField: 'qty' })];
    expect(summaryKeysMoved(both, { amount: 1 }, child)).toEqual(['ord']);
    expect(summaryKeysMoved(both, { qty: 1, amount: 1 }, child)).toEqual(['ord', 'product']);
    expect(summaryKeysMoved(both, { delivered: 1 }, child)).toEqual([]);
    expect(summaryKeysMoved([], { amount: 1 }, child)).toEqual([]);
  });

  it('counts a column calculated from a named field, at any distance, as named', () => {
    const cel = (source: string) => ({ type: 'number', expression: { dialect: 'cel', source } });
    const chain = { fields: {
      ord: { type: 'master_detail', reference: 'ord' }, product: { type: 'lookup', reference: 'product' }, note: { type: 'text' },
      qty: { type: 'number' }, day: { type: 'date' }, code: { type: 'text' },
      // Declared before what it reads, and past a home amount of a computed one.
      amount: cel('record.gross_home * 2'),
      gross: { ...cel('record.qty * record.product.price'), type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'code', homeAmount: { field: 'gross_home', rateDate: 'day', rateField: 'gross_rate' } } },
      gross_home: { type: 'currency' }, gross_rate: { type: 'number' },
    } };
    for (const field of ['qty', 'product', 'code', 'day']) expect(moved({}, { [field]: 1 }, chain), field).toEqual(['ord']);
    expect(moved({}, { note: 'x' }, chain)).toEqual([]);
    // Reads that cannot be named count as reading every field.
    expect(moved({}, { note: 'x' }, { fields: { ...chain.fields, amount: cel('record.qty *') } })).toEqual(['ord']);
  });

  it('keeps the key when the roll-up reads what no payload names', () => {
    const elsewhere: Array<Partial<SummaryDescriptor>> = [
      { sourceField: 'margin' },
      { sourceField: 'updated_at', fn: 'max' },
      { sourceField: 'undeclared' },
      { filter: { 'product.name': 'x' } },
      { filter: { product: { name: 'x' } } },
      { filter: { $or: [{ kind: 'a' }, { due_on: { $gte: '{30_days_ago}' } }] } },
      { filter: { due_on: { $lt: { $now: true, addDays: 3 } } } },
      { filter: { $expr: { $gt: ['$amount', 1] } } },
    ];
    for (const over of elsewhere) expect(moved(over, { delivered: 1 }), JSON.stringify(over)).toEqual(['ord']);
    // Braces inside a longer text are that text, not a placeholder.
    expect(moved({ filter: { kind: 'a {b} c' } }, { delivered: 1 })).toEqual([]);
  });

  it('keeps every key for an external object, and for a schema with no field map', () => {
    expect(moved({}, { delivered: 1 }, { ...child, external: { remoteName: 'lines' } })).toEqual(['ord']);
    expect(moved({}, { delivered: 1 }, null)).toEqual(['ord']);
  });

  it('summaryKeyRows keeps the keys alone, of one row, several or none', () => {
    expect(summaryKeyRows({ id: 'a', ord: 'o1', product: 'p1' }, ['ord'])).toEqual([{ ord: 'o1' }]);
    expect(summaryKeyRows([{ ord: 'o1' }, { ord: null }], ['ord'])).toEqual([{ ord: 'o1' }, { ord: null }]);
    expect(summaryKeyRows(null, ['ord'])).toEqual([]);
  });
});
