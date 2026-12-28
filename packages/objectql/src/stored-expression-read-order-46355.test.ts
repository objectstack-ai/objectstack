// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46355: a stored computed field is computed after every stored computed
 * field it reads, whatever order the object declares them in.
 *
 * A write computed them in declaration order. `doubled = sum * 2` declared
 * before `sum = a + b` therefore took the `sum` the row held before: an update
 * by condition stored the new `sum` beside the old `doubled`. A create and an
 * edit by id compute twice, before the hooks and after them, which made up for
 * one field in the wrong place and for no more: a third field, or a hook that
 * sets an input, brought the old value back.
 *
 * Real engine, over a driver double that reads a query with the engine's own
 * in-memory reading. Over real databases:
 * `packages/runtime/src/stored-expression-read-order-46355.integration.test.ts`.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';
import { applyDriverQueryInMemory } from './driver-query-in-memory.js';
import { planStoredExpressions } from './engine-top-level.js';
import { backfillStoredExpressions } from './stored-expression-backfill.js';

type Row = Record<string, any>;

const num = (expression?: string, more: Row = {}) => ({ type: 'number', ...(expression ? { expression } : {}), ...more });
const INPUTS = { title: { type: 'text' }, a: num(), b: num() };

/** sum = a + b, doubled = sum * 2, more = doubled + 1: the chain, declared in each of its six orders. */
const CHAIN: Row = { sum: num('record.a + record.b'), doubled: num('record.sum * 2'), more: num('record.doubled + 1') };
const ORDERS = [
  ['sum', 'doubled', 'more'], ['sum', 'more', 'doubled'], ['doubled', 'sum', 'more'],
  ['doubled', 'more', 'sum'], ['more', 'sum', 'doubled'], ['more', 'doubled', 'sum'],
].map((order) => ({ name: `ro_${order.join('_')}`, order, fields: { ...INPUTS, ...Object.fromEntries(order.map((f) => [f, CHAIN[f]])) } }));
const chain = (a: number, b: number) => ({ sum: a + b, doubled: (a + b) * 2, more: (a + b) * 2 + 1 });
const WORST = 'ro_more_doubled_sum';

/** `x` and `y` read each other, `own` reads itself, and `after` reads the circle. */
const CIRCLE = { name: 'ro_circle', fields: {
  ...INPUTS,
  after: num('coalesce(record.y, 0) * 100'),
  x: num('coalesce(record.y, 0) + 1'),
  y: num('coalesce(record.x, 0) + record.a'),
  own: num('coalesce(record.own, 0) + 1'),
} };
/** `total` differs between two rows as soon as `sum` moves. */
const PRODUCT = { name: 'ro_product', fields: { ...INPUTS, total: num('record.twice * record.b'), twice: num('record.a * 2') } };
const LIMITED = { name: 'ro_limited', fields: { ...INPUTS, more: num('record.doubled + 1', { max: 100 }), doubled: num('record.sum * 2'), sum: num('record.a + record.b') } };
const NUMBERED = { name: 'ro_numbered', fields: {
  title: { type: 'text' },
  tag: { type: 'text', expression: "coalesce(record.label, 'none') + '!'" },
  label: { type: 'text', expression: "'No. ' + coalesce(record.no, 'none')" },
  no: { type: 'autonumber', autonumberFormat: 'T-{0000}' },
} };
const ALL = [...ORDERS, CIRCLE, PRODUCT, LIMITED, NUMBERED];

function makeDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => stores.get(o) ?? stores.set(o, new Map()).get(o)!;
  /** Every declared column of the row, as SQL answers it. */
  const full = (object: string, row: Row): Row => ({
    ...Object.fromEntries(Object.keys(ALL.find((o) => o.name === object)?.fields ?? {}).map((k) => [k, null])), ...row,
  });
  const select = (object: string, ast: any) => applyDriverQueryInMemory([...storeFor(object).values()].map((r) => full(object, r)), {
    where: ast?.where, orderBy: ast?.orderBy, limit: ast?.limit, offset: ast?.offset,
  }) as Row[];
  let n = 0;
  const driver: any = {
    name: 'fake', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) { return select(object, ast).map((r) => ({ ...r })); },
    async findOne(object: string, ast: any) { const [hit] = select(object, { ...ast, limit: 1 }); return hit ? { ...hit } : null; },
    async create(object: string, data: Row) {
      const id = data.id ?? `r${(n += 1)}`;
      storeFor(object).set(id, { ...data, id });
      return full(object, storeFor(object).get(id)!);
    },
    async update(object: string, id: string, data: Row) {
      storeFor(object).set(id, { ...storeFor(object).get(id), ...data, id });
      return full(object, storeFor(object).get(id)!);
    },
    async updateMany(object: string, ast: any, data: Row) {
      const hits = select(object, ast);
      for (const r of hits) storeFor(object).set(r.id, { ...storeFor(object).get(r.id), ...data });
      return hits.length;
    },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async count(object: string, ast: any) { return select(object, ast).length; },
    async bulkCreate(object: string, rows: Row[]) { return Promise.all(rows.map((r) => driver.create(object, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, storeFor };
}

async function boot() {
  const engine = new ObjectQL();
  const d = makeDriver();
  engine.registerDriver(d.driver, true);
  await engine.init();
  for (const schema of ALL) engine.registry.registerObject(schema as any);
  const row = (object: string, id: string) => d.storeFor(object).get(id)!;
  const insert = (object: string, data: Row | Row[], options?: any) => engine.insert(object, data as any, options);
  const update = (object: string, data: Row, options?: any) => engine.update(object, data, options);
  /** One update of the rows `ids`, by condition. */
  const updateWhere = (object: string, ids: string[], data: Row) => update(object, data, { where: { id: { $in: ids } }, multi: true });
  return { engine, storeFor: d.storeFor, row, insert, update, updateWhere };
}
let t: Awaited<ReturnType<typeof boot>>;
beforeEach(async () => { t = await boot(); });

describe.each(ORDERS)('declared $order', ({ name }) => {
  const at = (id: string) => t.row(name, id);

  it('a create, one record or several', async () => {
    const made: any = await t.insert(name, { id: 'a', a: 1, b: 2 });
    expect(at('a')).toMatchObject(chain(1, 2));
    expect(made).toMatchObject(chain(1, 2));
    await t.insert(name, [{ id: 'b', a: 3, b: 4 }, { id: 'c', a: 5, b: 6 }]);
    expect(at('b')).toMatchObject(chain(3, 4));
    expect(at('c')).toMatchObject(chain(5, 6));
    const out: any = await t.engine.insertMany(name, [{ id: 'd', a: 7, b: 8 }, { id: 'e', nope: 1 }]);
    expect(out.map((r: any) => r.ok)).toEqual([true, false]);
    expect(at('d')).toMatchObject(chain(7, 8));
  });

  it('an edit by id, by condition and in a list', async () => {
    await t.insert(name, [{ id: 'a', a: 1, b: 2 }, { id: 'b', a: 9, b: 2 }]);
    await t.update(name, { id: 'a', a: 10 });
    expect(at('a')).toMatchObject(chain(10, 2));
    await t.updateWhere(name, ['a', 'b'], { a: 20 });
    expect(at('a')).toMatchObject(chain(20, 2));
    expect(at('b')).toMatchObject(chain(20, 2));
    await t.engine.updateEach(name, [{ where: { id: 'a' }, data: { a: 30 } }, { where: { id: 'b' }, data: { a: 40 } }]);
    expect(at('a')).toMatchObject(chain(30, 2));
    expect(at('b')).toMatchObject(chain(40, 2));
    await t.updateWhere(name, ['a', 'b'], { title: 'x' });
    expect(at('a')).toMatchObject(chain(30, 2));
    expect(at('b')).toMatchObject(chain(40, 2));
  });

  it('an input a hook sets', async () => {
    for (const event of ['beforeInsert', 'beforeUpdate'] as const) {
      t.engine.registerHook(event, async (ctx: any) => { if (ctx.input.data.title === 'hook') ctx.input.data.a = 50; }, { object: name });
    }
    await t.insert(name, { id: 'a', a: 1, b: 2, title: 'hook' });
    expect(at('a')).toMatchObject(chain(50, 2));
    await t.update(name, { id: 'a', a: 1, title: 'none' });
    await t.update(name, { id: 'a', title: 'hook' });
    expect(at('a')).toMatchObject(chain(50, 2));
  });

  it('the preview names the values the write would replace, and no other', async () => {
    const drops = async (row: Row, mode: 'insert' | 'update') => {
      const fields: string[] = [];
      const { results } = await t.engine.validate(name, row, { mode, onFieldsDropped: (e: any) => fields.push(...e.fields) }) as any;
      expect(results[0]).toMatchObject({ valid: true });
      return fields.sort();
    };
    expect(await drops({ a: 1, b: 2, ...chain(1, 2) }, 'insert')).toEqual([]);
    expect(await drops({ a: 1, b: 2, sum: 9, doubled: 9, more: 9 }, 'insert')).toEqual(['doubled', 'more', 'sum']);
    await t.insert(name, { id: 'a', a: 1, b: 2 });
    expect(await drops({ id: 'a', a: 10, ...chain(10, 2) }, 'update')).toEqual([]);
    expect(await drops({ id: 'a', a: 10, ...chain(1, 2) }, 'update')).toEqual(['doubled', 'more', 'sum']);
  });

  it('the recompute run agrees with the write, and repairs a record stored one step behind', async () => {
    await t.insert(name, { id: 'ok', a: 1, b: 2 });
    t.storeFor(name).set('old', { id: 'old', a: 10, b: 2, sum: 12, doubled: 6, more: 7 });
    t.storeFor(name).set('older', { id: 'older', a: 10, b: 2, ...chain(1, 2) });
    const log = { info: () => {}, warn: () => {} };
    const run = { objects: [name], changed: true };
    // The dry run counts every stale value: two of `old`, three of `older`.
    expect(await backfillStoredExpressions(t.engine as any, log, run)).toMatchObject({ staleRows: 5, nullRows: 0, writtenRows: 0 });
    expect(await backfillStoredExpressions(t.engine as any, log, { ...run, apply: true })).toMatchObject({ writtenRows: 2, failures: [] });
    for (const id of ['old', 'older']) expect(at(id)).toMatchObject(chain(10, 2));
    expect(await backfillStoredExpressions(t.engine as any, log, run)).toMatchObject({ staleRows: 0, nullRows: 0 });
  });
});

describe('a circle', () => {
  it('computes in declaration order, a value declared later read as the record held it; a reader of it comes last', async () => {
    const seen = (id: string) => { const { x, y, own, after } = t.row('ro_circle', id); return { x, y, own, after }; };
    // By condition a write computes once, so each step shows.
    t.storeFor('ro_circle').set('a', { id: 'a', a: 1, x: 3, y: 2, own: 1, after: 200 });
    await t.updateWhere('ro_circle', ['a'], { a: 5 });
    // `x` from the `y` the record held, `y` from this `x`, `after` from this `y`. The update moves nothing `own` reads.
    expect(seen('a')).toEqual({ x: 3, y: 8, own: 1, after: 800 });
  });

  it('has the order of its declaration whatever reads it', () => {
    const plan = (fields: Row) => planStoredExpressions({ fields }).map((entry) => entry.name);
    expect(plan(CIRCLE.fields)).toEqual(['x', 'y', 'after', 'own']);
    expect(plan({ r: num('record.y'), x: num('record.y + record.z'), y: num('record.x'), z: num('record.a') })).toEqual(['z', 'x', 'y', 'r']);
    // Without a reader, or read through its first member.
    expect(plan({ x: num('record.y'), y: num('record.x + record.z'), z: num('record.a') })).toEqual(['x', 'z', 'y']);
    expect(plan({ r: num('record.x'), x: num('record.y'), y: num('record.x') })).toEqual(['x', 'y', 'r']);
    expect(plan({ q: num('record.q + record.p'), p: num('record.a') })).toEqual(['p', 'q']);
  });
});

describe('the plan', () => {
  it('is as declared where no computed field reads another', () => {
    const fields = { c: num('record.a'), b2: num('record.b + record.a'), a2: num('record.title == null ? 1 : 2') };
    expect(planStoredExpressions({ fields: { ...INPUTS, ...fields } }).map((entry) => entry.name)).toEqual(['c', 'b2', 'a2']);
  });

  it('reads through `has()`, an index and an optional member', () => {
    for (const read of ['has(record.late) ? 1 : 2', "record['late']", 'record.?late.orValue(0)']) {
      expect(planStoredExpressions({ fields: { early: num(read), late: num('record.a') } }).map((entry) => entry.name), read).toEqual(['late', 'early']);
    }
  });
});

it('a value that waits for the record number is computed after it, in order', async () => {
  await t.insert('ro_numbered', { id: 'a', title: 'x' });
  await t.insert('ro_numbered', [{ id: 'b' }, { id: 'c' }]);
  for (const id of ['a', 'b', 'c']) {
    const { no, label, tag } = t.row('ro_numbered', id);
    expect(no).toMatch(/^T-\d{4}$/);
    expect([label, tag]).toEqual([`No. ${no}`, `No. ${no}!`]);
  }
});

describe('what a write refuses on the value it now stores', () => {
  const refusalOf = (p: Promise<unknown>) => p.then(() => null, (e: any) => (e.fields ?? []).map((f: any) => [f.field, f.code]));

  it('one update of several records where a computed field would differ between them', async () => {
    await t.insert('ro_product', [{ id: 'a', a: 1, b: 2 }, { id: 'b', a: 1, b: 3 }]);
    expect(await refusalOf(t.updateWhere('ro_product', ['a', 'b'], { a: 5 }))).toEqual([['total', 'invalid_value']]);
    expect(['a', 'b'].map((id) => t.row('ro_product', id).total)).toEqual([4, 6]);
    await t.engine.updateEach('ro_product', [{ where: { id: 'a' }, data: { a: 5 } }, { where: { id: 'b' }, data: { a: 5 } }]);
    expect(['a', 'b'].map((id) => t.row('ro_product', id).total)).toEqual([20, 30]);
  });

  it('a computed field over its own limit', async () => {
    expect(await refusalOf(t.insert('ro_limited', { id: 'a', a: 60, b: 0 }))).toEqual([['more', 'max_value']]);
    await t.insert('ro_limited', { id: 'a', a: 1, b: 0 });
    expect(await refusalOf(t.update('ro_limited', { id: 'a', a: 60 }))).toEqual([['more', 'max_value']]);
    expect(t.row('ro_limited', 'a')).toMatchObject(chain(1, 0));
  });
});

it('the chain declared worst is planned like the chain declared best', () => {
  const names = (object: { fields: unknown }) => planStoredExpressions(object).map((entry) => entry.name);
  for (const object of ORDERS) expect(names(object), object.name).toEqual(['sum', 'doubled', 'more']);
  expect(ORDERS.some((object) => object.name === WORST)).toBe(true);
});
