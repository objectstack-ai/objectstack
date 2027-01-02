// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48270] The order in which a transaction locks the records that hold its
 * roll-up totals: what the order is, and the statements that take it. That two
 * saves no longer refuse each other on a real database is in
 * `packages/runtime/src/hook-write-unit-real-driver-lock-order-48270.integration.test.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';
import { byLockOrder, IDS_AT_ONCE, lockLayerOf } from './summary-parent-lock-order.js';
import type { RollUpsOver } from './summary-parent-lock-order.js';

type Row = Record<string, any>;

/** `{ line: ['order'] }`: an order holds a total of its lines. */
const graph = (up: Record<string, string[]>): RollUpsOver => (object) => (up[object] ?? []).map((parentObject) => ({ parentObject }));

describe('[#48270] the order', () => {
  it('is nearest the line first, whatever the objects are called and however they are listed', () => {
    for (const region of ['region', 'a_region', 'z_region']) {
      for (const parents of [['order', region], [region, 'order']]) {
        const over = graph({ line: parents, order: [region] });
        expect([region, 'order'].sort(byLockOrder(over))).toEqual(['order', region]);
      }
    }
  });

  it('counts the longest way up, and sorts one layer by name', () => {
    const over = graph({ line: ['account', 'order'], payment: ['account', 'contract', 'order'], order: ['contract', 'account'], contract: ['account'] });
    expect(['account', 'contract', 'order'].map((object) => lockLayerOf(over, object))).toEqual([0, 1, 2]);
    expect(['account', 'order', 'contract'].sort(byLockOrder(over))).toEqual(['order', 'contract', 'account']);
    expect(['b', 'c', 'a'].sort(byLockOrder(graph({})))).toEqual(['a', 'b', 'c']);
  });

  it('takes objects that lead back to each other as one layer, below what is above them', () => {
    const over = graph({ entry: ['task'], task: ['task', 'project'], project: ['portfolio'], portfolio: ['project', 'company'] });
    expect(lockLayerOf(over, 'project')).toBe(lockLayerOf(over, 'portfolio'));
    expect(['company', 'portfolio', 'project', 'task'].sort(byLockOrder(over))).toEqual(['task', 'portfolio', 'project', 'company']);
  });
});

const number = { type: 'number' };
const sum = (object: string, field: string, relationshipField: string) => ({ type: 'summary', summaryOperations: { object, field, function: 'sum', relationshipField } });
const link = (reference: string) => ({ type: 'lookup', reference });
const OBJECTS: Row[] = [
  // Named so that neither the names nor the order they are registered in give the order.
  { name: 'a_region', fields: { lines: sum('line', 'amount', 'region'), orders: sum('order', 'total', 'region') } },
  { name: 'order', fields: { region: link('a_region'), note: { type: 'text' }, total: sum('line', 'amount', 'order') } },
  { name: 'line', fields: { amount: number, order: link('order'), region: link('a_region') } },
  { name: 'task', fields: { parent: link('task'), own: sum('entry', 'hours', 'task'), below: sum('task', 'own', 'parent') } },
  { name: 'entry', fields: { hours: number, task: link('task'), again: link('task') } },
];
OBJECTS.find((object) => object.name === 'task')!.fields.twice = sum('entry', 'hours', 'again');

/** An engine over rows in memory, whose driver says which rows were read under a lock. */
async function rig() {
  const rows = new Map<string, Map<string, Row>>();
  const of = (object: string) => { if (!rows.has(object)) rows.set(object, new Map()); return rows.get(object)!; };
  const locks: string[] = [];
  const meets = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, want]) => (key === '$and' ? want.every((one: Row) => meets(row, one))
    : want && typeof want === 'object' ? want.$in.includes(row[key]) : row[key] === want));
  let next = 0;
  const driver: any = {
    name: 'near', version: '0.0.0', supports: { lockRows: true }, beforeLock: undefined as undefined | ((object: string) => void),
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; }, async syncSchema() {},
    async find(object: string, query: Row, options?: Row) {
      if (options?.lockRows) {
        driver.beforeLock?.(object);
        const ids = query.where?.id?.$in ?? [query.where?.id];
        // The hold of several; the read of one parent's stored totals is the recompute's own.
        if (query.where?.id?.$in) locks.push(ids.length > 9 ? `${object} x${ids.length}` : `${object} ${ids.join(' ')}`);
      }
      const found = [...of(object).values()].filter((row) => meets(row, query?.where));
      return (typeof query?.limit === 'number' ? found.slice(0, query.limit) : found).map((row) => ({ ...row }));
    },
    async findOne(object: string, query: Row, options?: Row) { return (await driver.find(object, query, options))[0] ?? null; },
    async count(object: string, query: Row) { return (await driver.find(object, query)).length; },
    async create(object: string, data: Row) { const row = { ...data, id: data.id ?? `n${++next}` }; of(object).set(row.id, row); return row; },
    async update(object: string, id: string, data: Row) { const row = { ...of(object).get(id), ...data }; of(object).set(id, row); return row; },
    async delete(object: string, id: string) { return of(object).delete(id); },
    async beginTransaction() { return {}; }, async commit() {}, async rollback() {},
  };
  const quiet: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => quiet };
  const engine = new ObjectQL({ logger: quiet });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of OBJECTS) engine.registry.registerObject({ label: object.name, tenancy: { enabled: false }, ...object } as any, 'test.summary-parent-lock-order');
  for (const id of ['r1', 'r2']) of('a_region').set(id, { id });
  of('order').set('o1', { id: 'o1', region: 'r2' });
  of('order').set('o2', { id: 'o2', region: 'r1' });
  return { engine, driver, of, locks };
}

const USER = { userId: 'u1' };
let engine: ObjectQL | undefined;
afterEach(async () => { await engine?.destroy(); engine = undefined; });

describe('[#48270] the statements', () => {
  const inUnit = (on: ObjectQL, write: (options: any) => Promise<unknown>) => on.transaction((context: any) => write({ context: { ...context, ...USER } }));

  it('one per object: the parents of the rows and those above them, before any is written', async () => {
    const at = await rig(); engine = at.engine;
    await inUnit(engine, (options) => engine!.insert('line', { amount: 1, order: 'o1', region: 'r1' }, options));
    expect(at.locks).toEqual(['order o1', 'a_region r1 r2']);
    expect(at.of('a_region').get('r2')).toMatchObject({ orders: 1 });
  });

  it('none for a single parent, whose own write keeps the order, and none outside a transaction', async () => {
    const at = await rig(); engine = at.engine;
    await inUnit(engine, (options) => engine!.insert('line', { amount: 1, order: 'o1' }, options));
    await engine.insert('line', { amount: 1, order: 'o1', region: 'r1' }, { context: USER } as any);
    expect(at.locks).toEqual([]);
  });

  it('a record with nothing above it that the transaction holds is not asked for again', async () => {
    const at = await rig(); engine = at.engine;
    await inUnit(engine, async (options) => {
      for (let i = 0; i < 2; i++) await engine!.insert('line', { amount: 1, order: 'o1', region: 'r1' }, options);
    });
    // The order is, for its region.
    expect(at.locks).toEqual(['order o1', 'a_region r1 r2', 'order o1']);
  });

  it('holds a parent the caller may not read: the recompute writes it as the system', async () => {
    const at = await rig(); engine = at.engine;
    engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      if (['order', 'a_region'].includes(ctx.object) && ctx.operation.startsWith('find') && !ctx.context?.isSystem) throw new Error('may not read');
      await next();
    });
    at.of('line').set('l1', { id: 'l1', amount: 1, order: 'o1', region: 'r1' });
    await inUnit(engine, (options) => engine!.update('line', { id: 'l1', amount: 2 }, options));
    expect(at.locks).toEqual(['order o1', 'a_region r1 r2']);
  });

  it('a cycle is walked first, so all its records are locked at once and by id', async () => {
    const at = await rig(); engine = at.engine;
    for (const [id, parent] of [['t1', null], ['t4', 't1'], ['t2', 't4'], ['t3', null]]) at.of('task').set(id as string, { id, parent });
    await inUnit(engine, (options) => engine!.insert('entry', { hours: 1, task: 't2', again: 't3' }, options));
    expect(at.locks[0]).toBe('task t1 t2 t3 t4');
    expect(at.locks).toHaveLength(1);
  });

  it('a link that moves between the walk and the lock: the record it names now is locked after', async () => {
    const at = await rig(); engine = at.engine;
    for (const [id, parent] of [['t1', null], ['t0', null], ['t2', 't1'], ['t3', null]]) at.of('task').set(id as string, { id, parent });
    at.driver.beforeLock = () => { at.of('task').get('t2')!.parent = 't0'; };
    await inUnit(engine, (options) => engine!.insert('entry', { hours: 1, task: 't2', again: 't3' }, options));
    expect(at.locks).toEqual(['task t1 t2 t3', 'task t0']);
  });

  it('a record that leads to itself ends', async () => {
    const at = await rig(); engine = at.engine;
    at.of('task').set('t1', { id: 't1', parent: 't2' });
    at.of('task').set('t2', { id: 't2', parent: 't1' });
    await inUnit(engine, (options) => engine!.insert('entry', { hours: 1, task: 't1', again: 't2' }, options)).catch(() => undefined);
    expect(at.locks[0]).toBe('task t1 t2');
  });

  it(`more than ${IDS_AT_ONCE} parents go in several statements`, async () => {
    const at = await rig(); engine = at.engine;
    const ids = Array.from({ length: IDS_AT_ONCE + 20 }, (_, i) => `o${1000 + i}`);
    for (const id of ids) at.of('order').set(id, { id });
    await inUnit(engine, (options) => engine!.insert('line', ids.map((order) => ({ amount: 1, order })) as any, options));
    expect(at.locks).toEqual([`order x${IDS_AT_ONCE}`, 'order x20']);
  });
});
