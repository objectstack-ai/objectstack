// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46215] Roll-ups of one parent over the same child rows are asked in one
// aggregate: a sum and a maximum of the lines are one question. The values are
// those each roll-up gets alone, and so is what a failure leaves.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyDriverQueryInMemory } from './driver-query-in-memory.js';
import { ObjectQL } from './engine.js';

const roll = (fn: string, field?: string, filter?: Record<string, unknown>, object = 'line') =>
  ({ type: 'summary', summaryOperations: { object, function: fn, ...(field ? { field } : {}), ...(filter ? { filter } : {}) } });
const OPEN = { state: 'open' };

type Row = Record<string, unknown>;

/** Rows in memory; the engine aggregates over them itself. */
function memoryDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const of = (object: string) => stores.get(object) ?? stores.set(object, new Map()).get(object)!;
  const select = (object: string, ast: any) => applyDriverQueryInMemory([...of(object).values()], { where: ast?.where, orderBy: ast?.orderBy, limit: ast?.limit, offset: ast?.offset }).map((row: Row) => ({ ...row }));
  let made = 0;
  return {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async syncSchema() {},
    async find(object: string, ast: any) { return select(object, ast); },
    async findOne(object: string, ast: any) { return select(object, { ...ast, limit: 1 })[0] ?? null; },
    async count(object: string, ast: any) { return select(object, ast).length; },
    async create(object: string, data: Row) { const id = String(data.id ?? `r_${(made += 1)}`); of(object).set(id, { ...data, id }); return { ...data, id }; },
    async update(object: string, id: string, data: Row) { of(object).set(id, { ...of(object).get(id), ...data, id }); return { ...of(object).get(id) }; },
    async delete(object: string, id: string) { return of(object).delete(id); },
  };
}

let engine: ObjectQL;
afterEach(async () => {
  vi.restoreAllMocks();
  await engine.destroy();
});

async function boot() {
  engine = new ObjectQL();
  engine.registerDriver(memoryDriver() as never, true);
  await engine.init();
  engine.registry.registerObject({ name: 'head', fields: {
    name: { type: 'text' },
    total: roll('sum', 'amount'), top: roll('max', 'discount'), low: roll('min', 'amount'), mean: roll('avg', 'amount'), lines: roll('count'),
    open_total: roll('sum', 'amount', OPEN), open_lines: roll('count', undefined, OPEN),
    paid: roll('sum', 'amount', undefined, 'payment'),
  } } as never);
  const child = { head: { type: 'master_detail', reference: 'head' }, amount: { type: 'number' }, discount: { type: 'number' }, state: { type: 'text' } };
  engine.registry.registerObject({ name: 'line', fields: child } as never);
  engine.registry.registerObject({ name: 'payment', fields: child } as never);
  for (const id of ['h1', 'h2']) await engine.insert('head', { id, name: id });
  const aggregate = vi.spyOn(engine, 'aggregate');
  return {
    head: async (id = 'h1') => {
      const row = await engine.findOne('head', { where: { id } }) as Record<string, unknown>;
      return Object.fromEntries(['total', 'top', 'low', 'mean', 'lines', 'open_total', 'open_lines', 'paid'].map((name) => [name, row[name]]));
    },
    aggregate,
    /** What each aggregate asked for: the functions, in order. */
    asked: () => aggregate.mock.calls.map(([, query]) => (query as { aggregations: Array<{ function: string }> }).aggregations.map((one) => one.function).join('+')),
  };
}
const LINES = [{ amount: 10, discount: 5, state: 'open' }, { amount: 32, discount: null, state: 'done' }, { amount: 3, discount: 20, state: 'open' }];
const TOTALS = { total: 45, top: 20, low: 3, mean: 15, lines: 3, open_total: 13, open_lines: 2, paid: 0 };

describe('[#46215] roll-ups over the same rows', () => {
  it('are one aggregate for each set of rows, with the value of each', async () => {
    const { head, asked } = await boot();
    await engine.insert('line', LINES.map((line) => ({ ...line, head: 'h1' })));
    // Before the header is written, and once more after it (#46117).
    expect(asked()).toEqual(['sum+max+min+avg+count', 'sum+count', 'sum+max+min+avg+count', 'sum+count']);
    expect(await head()).toEqual(TOTALS);
    expect(await head('h2')).toMatchObject({ lines: 0, total: 0 });
  });

  it('have the values of no rows when the last one goes', async () => {
    const { head } = await boot();
    const { id } = await engine.insert('line', { ...LINES[0], head: 'h1' }) as { id: string };
    await engine.delete('line', { where: { id } });
    expect(await head()).toEqual({ total: 0, top: null, low: null, mean: null, lines: 0, open_total: 0, open_lines: 0, paid: 0 });
  });

  it('are asked as before for a roll-up alone over its rows, and for several parents', async () => {
    const { head, asked, aggregate } = await boot();
    await engine.insert('payment', { amount: 4, head: 'h1' });
    expect(asked()).toEqual(['sum', 'sum']);
    aggregate.mockClear();
    await engine.insert('line', ['h1', 'h2'].flatMap((id) => LINES.map((line) => ({ ...line, head: id }))));
    const each = ['sum', 'max', 'min', 'avg', 'count', 'sum', 'count'];
    expect(asked()).toEqual([...each, ...each]);
    expect([await head('h1'), await head('h2')]).toEqual([{ ...TOTALS, paid: 4 }, TOTALS]);
  });

  it('are asked one by one when they cannot be answered together, and the one that fails is named alone', async () => {
    const { head, aggregate } = await boot();
    const run = ObjectQL.prototype.aggregate.bind(engine);
    aggregate.mockImplementation(async (object, query, options) => {
      if ((query as { aggregations: Array<{ function: string }> }).aggregations.some((one) => one.function === 'max')) throw new Error('no maximum today');
      return run(object, query, options);
    });
    const failure = await engine.insert('line', LINES.map((line) => ({ ...line, head: 'h1' }))).then(() => undefined, (error: unknown) => error as { failures?: Array<{ field: string }> });
    expect(failure?.failures?.map(({ field }) => field)).toEqual(['top']);
    expect(await head()).toMatchObject({ ...TOTALS, top: null });
  });
});
