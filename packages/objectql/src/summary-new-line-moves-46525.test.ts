// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46525] A line that is surely new to its total writes the parent at once.
 *
 * `summary-unmoved-parent.ts` reads what a parent stores to leave it alone when
 * its totals have not moved. A new line with a figure other than zero moves an
 * unfiltered sum, so that read is left out for it and for nothing else. Every
 * case says whether the parent was looked at, and what its totals are after.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { matchesFilterCondition } from '@objectstack/formula';
import { ObjectQL } from './engine.js';
import { sumsMovedByNewLines } from './summary-unmoved-parent.js';

type Row = Record<string, any>;
const sum = (filter?: Row) => ({ type: 'summary', summaryOperations: { object: 'line', field: 'amount', function: 'sum', ...(filter && { filter }) } });
const line = { bill: { type: 'master_detail', reference: 'bill' }, amount: { type: 'number' }, status: { type: 'text' } };

/** A bill whose totals are `totals`, over a driver without transactions, which looks at a parent by one plain read of its totals. */
async function scene(totals: Record<string, Row> = { total: sum(), highest: { type: 'summary', summaryOperations: { object: 'line', field: 'amount', function: 'max' } } }) {
  const stores = new Map<string, Map<string, Row>>();
  const rowsOf = (object: string) => stores.get(object) ?? stores.set(object, new Map()).get(object)!;
  let looks = 0;
  let writes = 0;
  let made = 0;
  const read = (object: string, ast: any): Row[] => {
    const rows = [...rowsOf(object).values()].filter((row) => ast?.where == null || matchesFilterCondition(row, ast.where)).map((row) => ({ ...row }));
    return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
  };
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    // The look is the one read of a bill that names its totals.
    async find(object: string, ast: any) { if (object === 'bill' && ast?.fields?.includes(Object.keys(totals)[0])) looks += 1; return read(object, ast); },
    async findOne(object: string, ast: any) { return read(object, ast)[0] ?? null; },
    async create(object: string, data: Row) { const row = { ...data, id: data.id ?? `r_${++made}` }; rowsOf(object).set(row.id, row); return { ...row }; },
    async bulkCreate(object: string, rows: Row[]) { return Promise.all(rows.map((row) => this.create(object, row))); },
    async update(object: string, id: string, data: Row) {
      if (!rowsOf(object).has(String(id))) return null;
      const row = { ...rowsOf(object).get(String(id)), ...data, id };
      rowsOf(object).set(String(id), row);
      if (object === 'bill') writes += 1;
      return { ...row };
    },
    async delete(object: string, id: string) { return rowsOf(object).delete(String(id)); },
    async count(object: string) { return rowsOf(object).size; },
  };
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registry.registerObject({ name: 'bill', fields: { name: { type: 'text' }, ...totals } } as any);
  engine.registry.registerObject({ name: 'line', fields: line } as any);
  (engine as any).summaryRetryOptions = { sleep: async () => {}, backoffBaseMs: 0 };
  for (const id of ['b', 'c']) await engine.insert('bill', { id, name: id } as any);
  await engine.insert('line', { id: 'l1', bill: 'b', amount: 10, status: 'open' } as any);
  looks = writes = 0;
  return {
    engine, driver, bill: (id = 'b') => rowsOf('bill').get(id)!,
    /** Run `save`: how often a bill was looked at, and how often written. */
    cost: async (save: () => Promise<unknown>): Promise<{ looks: number; writes: number }> => {
      looks = writes = 0;
      await save();
      return { looks, writes };
    },
    insert: (data: Row | Row[]) => engine.insert('line', data as any),
  };
}

describe('[#46525] a new line and the totals of its parent', () => {
  let s: Awaited<ReturnType<typeof scene>>;
  beforeEach(async () => { s = await scene(); });

  it('a figure other than zero, above or below: the bill is written without a look', async () => {
    expect(await s.cost(() => s.insert({ bill: 'b', amount: 5 }))).toEqual({ looks: 0, writes: 1 });
    expect(s.bill()).toMatchObject({ total: 15, highest: 10 });
    expect(await s.cost(() => s.insert({ bill: 'b', amount: -3 }))).toEqual({ looks: 0, writes: 1 });
    expect(s.bill()).toMatchObject({ total: 12, highest: 10 });
  });

  it.each([['zero', 0], ['empty', null], ['absent', undefined]])('a figure that is %s: looked at, and left alone', async (_what, amount) => {
    expect(await s.cost(() => s.insert({ bill: 'b', ...(amount !== undefined && { amount }) }))).toEqual({ looks: 1, writes: 0 });
    expect(s.bill()).toMatchObject({ total: 10, highest: 10 });
  });

  it('a filtered sum is looked at, whether it counts the line or not', async () => {
    const f = await scene({ total: sum({ status: { $ne: 'cancelled' } }) });
    expect(await f.cost(() => f.insert({ bill: 'b', amount: 5, status: 'cancelled' }))).toEqual({ looks: 1, writes: 0 });
    expect(f.bill()).toMatchObject({ total: 10 });
    expect(await f.cost(() => f.insert({ bill: 'b', amount: 5, status: 'open' }))).toEqual({ looks: 1, writes: 1 });
    expect(f.bill()).toMatchObject({ total: 15 });
  });

  it('a total that is no sum is looked at', async () => {
    const f = await scene({ highest: { type: 'summary', summaryOperations: { object: 'line', field: 'amount', function: 'max' } } });
    expect(await f.cost(() => f.insert({ bill: 'b', amount: 5 }))).toEqual({ looks: 1, writes: 0 });
    expect(f.bill()).toMatchObject({ highest: 10 });
  });

  it('an update and a delete are looked at as before', async () => {
    expect(await s.cost(() => s.engine.update('line', { id: 'l1', amount: 10 } as any))).toEqual({ looks: 1, writes: 0 });
    expect(await s.cost(() => s.engine.update('line', { id: 'l1', amount: 12 } as any))).toEqual({ looks: 1, writes: 1 });
    expect(s.bill()).toMatchObject({ total: 12, highest: 12 });
    expect(await s.cost(() => s.engine.delete('line', { where: { id: 'l1' } } as any))).toEqual({ looks: 1, writes: 1 });
    expect(s.bill()).toMatchObject({ total: 0, highest: null });
  });

  it('several lines at once: figures that could cancel out are looked at, each bill for itself', async () => {
    expect(await s.cost(() => s.insert([{ bill: 'b', amount: 4 }, { bill: 'b', amount: -4 }]))).toEqual({ looks: 1, writes: 0 });
    expect(s.bill()).toMatchObject({ total: 10 });
    expect(await s.cost(() => s.insert([{ bill: 'b', amount: 4 }, { bill: 'b', amount: 1 }, { bill: 'c', amount: 0 }, { bill: 'c', amount: 2 }]))).toEqual({ looks: 0, writes: 2 });
    expect([s.bill('b').total, s.bill('c').total]).toEqual([15, 2]);
  });

  it('two inserts at once: both are in the total, whichever ends first', async () => {
    const update = s.driver.update.bind(s.driver);
    let first = true;
    // The first write of the bill waits until the other line is stored and counted.
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    s.driver.update = async (object: string, id: string, data: Row) => {
      if (object === 'bill' && first) { first = false; await held; }
      return update(object, id, data);
    };
    const slow = s.insert({ id: 'l2', bill: 'b', amount: 5 });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await s.insert({ id: 'l3', bill: 'b', amount: 7 });
    expect(first).toBe(false);
    release();
    await slow;
    expect(s.bill()).toMatchObject({ total: 22, highest: 10 });
    await Promise.all([1, 2, 3].map((amount) => s.insert({ bill: 'b', amount })));
    expect(s.bill()).toMatchObject({ total: 28 });
  });

  it('a line whose total another save has counted already is written with the same figures', async () => {
    const aggregate = s.engine.aggregate.bind(s.engine);
    let counted = false;
    (s.engine as any).aggregate = async (...args: any[]) => {
      if (!counted) { counted = true; await s.driver.update('bill', 'b', { total: 15 }); }
      return (aggregate as any)(...args);
    };
    expect(await s.cost(() => s.insert({ bill: 'b', amount: 5 }))).toMatchObject({ looks: 0 });
    expect(s.bill()).toMatchObject({ total: 15 });
  });

  it('rows a restore brings back name no new line: their bill is looked at', async () => {
    const recompute = (engine: any) => engine.recomputeSummaries('line', [{ id: 'l1', bill: 'b', amount: 10 }], null, { isSystem: true });
    expect(await s.cost(() => recompute(s.engine))).toEqual({ looks: 1, writes: 0 });
  });
});

it('a figure that is a text counts as its number, and one that is none is no answer', () => {
  const desc = { parentObject: 'bill', summaryField: 'total', childObject: 'line', fkField: 'bill', fn: 'sum' as const, sourceField: 'amount' };
  const moved = (...amounts: unknown[]) => sumsMovedByNewLines([{ parentId: 'b', computed: [desc] }], amounts.map((amount) => ({ bill: 'b', amount }))).size === 1;
  expect([moved('5'), moved('5', 3), moved('0', 3)]).toEqual([true, true, true]);
  expect([moved(), moved('0.00'), moved('n/a'), moved(3, 'n/a'), moved(3, undefined), moved('5', -5), moved({})]).toEqual(Array(7).fill(false));
});
