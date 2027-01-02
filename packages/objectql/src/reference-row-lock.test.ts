// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44795] What `reference-row-lock.ts` asks a driver for, and where it asks
 * for nothing. That the locks do what they are for is measured on real drivers:
 * `packages/runtime/src/cascade-delete-multivalue-lookup-real-driver-against-save.integration.test.ts`.
 *
 * The driver here is a store that writes down every held read, transaction and
 * write in the order they come.
 */

import { describe, it, expect } from 'vitest';
import { ObjectQL } from './engine.js';
import { runInSavepoint } from './open-transaction.js';

type Row = Record<string, any>;

const quiet: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => quiet };
const plain = { tenancy: { enabled: false } };
const text = { type: 'text' };
const OBJECTS: Row[] = [
  { name: 'customer', label: 'Customer', ...plain, fields: { name: text } },
  { name: 'agent', label: 'Agent', ...plain, fields: { name: text } },
  { name: 'far_thing', label: 'Far', ...plain, datasource: 'far', fields: { name: text } },
  {
    name: 'order', label: 'Order', ...plain,
    fields: {
      name: text,
      customer: { type: 'lookup', reference: 'customer', label: 'Customer', deleteBehavior: 'restrict' },
      agents: { type: 'lookup', reference: 'agent', multiple: true },
      far: { type: 'lookup', reference: 'far_thing' },
      stamped: { type: 'lookup', reference: 'agent', readonly: true },
    },
  },
  {
    name: 'basket', label: 'Basket', ...plain,
    fields: { total: { type: 'summary', summaryOperations: { object: 'offer', field: 'price', function: 'sum' } } },
  },
  {
    name: 'offer', label: 'Offer', ...plain,
    fields: {
      basket: { type: 'master_detail', reference: 'basket' },
      count: { type: 'number' }, price: { type: 'number' },
      double: { type: 'number', expression: { dialect: 'cel', source: 'record.price * 2' } },
      customer: { type: 'lookup', reference: 'customer', label: 'Customer' },
    },
  },
  { name: 'note', label: 'Note', ...plain, fields: { name: text } },
];

function store(name: string, holds: boolean) {
  const rows = new Map<string, Map<string, Row>>();
  const of = (object: string) => { if (!rows.has(object)) rows.set(object, new Map()); return rows.get(object)!; };
  const calls: string[] = [];
  const meets = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, want]) => (key === '$and' ? want.every((one: Row) => meets(row, one)) : want && typeof want === 'object' ? want.$in.includes(row[key]) : row[key] === want));
  let next = 0;
  const within = (options: Row | undefined) => (options?.transaction ? 'in' : 'outside');
  const driver: any = {
    name, version: '0.0.0', supports: { lockRows: true }, calls, of,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; }, async syncSchema() {},
    async find(object: string, query: Row) {
      const found = [...of(object).values()].filter((row) => meets(row, query?.where));
      const page = typeof query?.limit === 'number' ? found.slice(0, query.limit) : found;
      return page.map((row) => ({ ...row }));
    },
    async findOne(object: string, query: Row, options?: Row) { return (await driver.find(object, query, options))[0] ?? null; },
    async count(object: string, query: Row) { return (await driver.find(object, query)).length; },
    async create(object: string, data: Row, options?: Row) {
      const row = { ...data, id: data.id ?? `n${++next}` };
      calls.push(`create ${object} ${within(options)}`);
      of(object).set(row.id, row);
      return row;
    },
    async bulkCreate(object: string, data: Row[], options?: Row) {
      calls.push(`bulkCreate ${object} x${data.length} ${within(options)}`);
      return data.map((one) => { const row = { ...one, id: one.id ?? `n${++next}` }; of(object).set(row.id, row); return row; });
    },
    async update(object: string, id: string, data: Row, options?: Row) {
      calls.push(`update ${object} ${within(options)}`);
      const row = { ...of(object).get(id), ...data };
      of(object).set(id, row);
      return row;
    },
    async updateMany(object: string, query: Row, data: Row, options?: Row) {
      calls.push(`updateMany ${object} ${within(options)}`);
      const hit = (await driver.find(object, query)) as Row[];
      hit.forEach((row) => of(object).set(row.id, { ...row, ...data }));
      return hit.length;
    },
    async delete(object: string, id: string, options?: Row) { calls.push(`delete ${object} ${within(options)}`); return of(object).delete(id); },
    async deleteMany(object: string, query: Row, options?: Row) {
      calls.push(`deleteMany ${object} ${within(options)}`);
      const gone = (await driver.find(object, query)) as Row[];
      gone.forEach((row) => of(object).delete(row.id));
      return gone.length;
    },
    async beginTransaction() { calls.push('begin'); return { open: name }; },
    async commit() { calls.push('commit'); },
    async rollback() { calls.push('rollback'); },
  };
  if (holds) {
    driver.rowHoldFor = (object: string, hold: string) => async (query: Row, options: Row) => {
      const { id } = query.where;
      // A save asks for the `id` of what it holds and no other field; a delete reads its own row.
      const more = hold === 'remove' || String(query.fields) === 'id' ? '' : ' with more than the id';
      calls.push(`${hold} ${object} ${JSON.stringify(id?.$in ?? id)} ${within(options)}${more}`);
      // As a database that keeps its keys in small letters.
      return driver.find(object, { where: { id: typeof id === 'string' ? id.toLowerCase() : id } });
    };
  }
  return driver;
}

async function rig(holds = true) {
  const driver = store('near', holds);
  const far = store('far', true);
  const engine = new ObjectQL({ logger: quiet });
  engine.registerDriver(driver, true);
  engine.registerDriver(far);
  await engine.init();
  for (const object of OBJECTS) engine.registry.registerObject(object as any, 'test.reference-row-lock');
  for (const id of ['c1', 'c2']) driver.of('customer').set(id, { id, name: id });
  for (const id of ['a1', 'a2', 'a3']) driver.of('agent').set(id, { id, name: id });
  far.of('far_thing').set('f1', { id: 'f1', name: 'f1' });
  return { engine, driver, far };
}

const USER = { context: { userId: 'u1' } } as any;
const SYSTEM = { context: { isSystem: true } } as any;

describe('[#44795] a save holds the records its links name', () => {
  it('one statement per object, objects by name and records by id, in one transaction with the write', async () => {
    const { engine, driver } = await rig();
    await engine.insert('order', [{ name: 'a', customer: 'c2', agents: ['a3', 'a1'] }, { name: 'b', customer: 'c1', agents: ['a1'] }], USER);
    expect(driver.calls).toEqual(['begin', 'keep agent ["a1","a3"] in', 'keep customer ["c1","c2"] in', 'bulkCreate order x2 in', 'commit']);
  });

  it('joins the transaction that is open, and does not end it', async () => {
    const { engine, driver } = await rig();
    await engine.transaction((context: any) => engine.insert('order', { name: 'a', customer: 'c1' }, { context: { ...context, userId: 'u1' } } as any));
    expect(driver.calls).toEqual(['begin', 'keep customer ["c1"] in', 'create order in', 'commit']);
  });

  it('an update holds the links it sends, and one that sends none opens no transaction', async () => {
    const { engine, driver } = await rig();
    driver.of('order').set('o1', { id: 'o1', name: 'o', customer: 'c1' });
    await engine.update('order', { id: 'o1', customer: 'c2' }, USER);
    expect(driver.calls.splice(0)).toEqual(['begin', 'keep customer ["c2"] in', 'update order in', 'commit']);
    await engine.update('order', { id: 'o1', name: 'renamed' }, USER);
    await engine.insert('note', { name: 'no links' }, USER);
    expect(driver.calls).toEqual(['update order outside', 'create note outside']);
  });

  it('holds nothing for a system write, or for a link to another datasource', async () => {
    const { engine, driver, far } = await rig();
    await engine.insert('order', { name: 'a', customer: 'c1' }, SYSTEM);
    await engine.insert('order', { name: 'b', far: 'f1' }, USER);
    expect(driver.calls).toEqual(['create order outside', 'create order outside']);
    expect(far.calls).toEqual([]);
  });

  it('an update that locks its own row holds the links first', async () => {
    const { engine, driver } = await rig();
    driver.supports.atomicIncrement = true;
    driver.incrementById = async (object: string, id: string) => { driver.calls.push(`increment ${object}`); return { ...driver.of(object).get(id) }; };
    driver.of('offer').set('o1', { id: 'o1', customer: 'c1', count: 1, price: 1, double: 2 });
    const find = driver.find;
    driver.find = async (object: string, query: Row, options?: Row) => { if (options?.lockRows) driver.calls.push(`lock ${object}`); return find(object, query); };
    await engine.update('offer', { id: 'o1', customer: 'c1' }, { increment: { count: { by: 1 } }, ...USER } as any);
    expect(driver.calls.splice(0).slice(0, 3)).toEqual(['begin', 'keep customer ["c1"] in', 'lock offer']);
    await engine.update('offer', { id: 'o1', customer: 'c1', price: 3 }, USER);
    expect(driver.calls.splice(0).slice(0, 3)).toEqual(['begin', 'keep customer ["c1"] in', 'lock offer']);
    await engine.update('offer', { customer: 'c1', price: 4 }, { where: { id: { $in: ['o1'] } }, multi: true, ...USER } as any);
    expect(driver.calls.slice(0, 3)).toEqual(['begin', 'keep customer ["c1"] in', 'lock offer']);
  });

  it('a link is checked before the record it names is held, and once where nothing changed', async () => {
    const { engine, driver } = await rig();
    driver.supports.atomicIncrement = true;
    driver.incrementById = async (object: string, id: string) => { driver.calls.push(`increment ${object}`); return { ...driver.of(object).get(id) }; };
    driver.of('offer').set('o1', { id: 'o1', customer: 'c1', count: 1, price: 1, double: 2 });
    const find = driver.find;
    driver.find = async (object: string, query: Row, options?: Row) => { if (object === 'customer' && options) driver.calls.push(`ask ${object}`); return find(object, query); };
    const ways: Array<[Row, Row]> = [
      [{ id: 'o1' }, { increment: { count: { by: 1 } }, ...USER }],
      [{ id: 'o1', price: 3 }, USER],
      [{ price: 4 }, { where: { id: { $in: ['o1'] } }, multi: true, ...USER }],
    ];
    const asks = () => driver.calls.splice(0).filter((call: string) => /customer/.test(call));
    await engine.update('offer', { id: 'o1', customer: 'c1' }, USER);
    const once = asks().filter((call: string) => call.startsWith('ask'));
    expect(once.length).toBeGreaterThan(0);
    for (const [data, options] of ways) {
      await engine.update('offer', { ...data, customer: 'c2' }, options as any);
      // Held first, and held again with the write.
      expect(asks()).toEqual([...once, 'keep customer ["c2"] in', 'keep customer ["c2"] in']);
      await expect(engine.update('offer', { ...data, customer: 'gone' }, options as any)).rejects.toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'customer', code: 'reference_not_found' }] });
      expect(asks().filter((call: string) => call.startsWith('keep'))).toEqual([]);
    }
  });

  it('a link that a hook changes after the first hold is checked again', async () => {
    const { engine, driver } = await rig();
    driver.supports.atomicIncrement = true;
    driver.incrementById = async (object: string, id: string) => ({ ...driver.of(object).get(id) });
    driver.of('offer').set('o1', { id: 'o1', customer: 'c1', count: 1, price: 1, double: 2 });
    const asked: string[] = [];
    const find = driver.find;
    driver.find = async (object: string, query: Row, options?: Row) => { if (object === 'customer' && options) asked.push(JSON.stringify(query.where)); return find(object, query); };
    const count = () => engine.update('offer', { id: 'o1', customer: 'c2' }, { increment: { count: { by: 1 } }, ...USER } as any);
    await count();
    const sent = asked.splice(0);
    expect(sent.every((where) => where.includes('c2'))).toBe(true);
    engine.registerHook('beforeUpdate', async (ctx: any) => { ctx.input.data.customer = 'c1'; }, { object: 'offer' } as any);
    await count();
    expect(asked).toEqual([...sent, ...sent.map((where) => where.replace('c2', 'c1'))]);
  });

  it('a record deleted between the check and the first hold refuses the write', async () => {
    const { engine, driver } = await rig();
    driver.of('offer').set('o1', { id: 'o1', customer: 'c1', price: 1, double: 2 });
    const hold = driver.rowHoldFor;
    driver.rowHoldFor = (object: string, how: string) => async (query: Row, options: Row) => { driver.of('customer').delete('c2'); return hold(object, how)(query, options); };
    await expect(engine.update('offer', { id: 'o1', customer: 'c2', price: 3 }, USER))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'customer', code: 'reference_not_found' }] });
    expect(driver.calls.filter((call: string) => call.startsWith('update'))).toEqual([]);
  });

  it('a link the stored row answered for is checked again once that row is locked', async () => {
    const { engine, driver } = await rig();
    driver.of('offer').set('o1', { id: 'o1', customer: 'old', price: 1, double: 2 });
    const find = driver.find;
    driver.find = async (object: string, query: Row, options?: Row) => {
      if (object === 'customer' && options) driver.calls.push('check');
      if (options?.lockRows) driver.calls.push(`lock ${object}`);
      return find(object, query);
    };
    await engine.update('offer', { id: 'o1', customer: 'old', price: 3 }, USER);
    const calls: string[] = driver.calls;
    expect(calls.indexOf('check')).toBeLessThan(calls.indexOf('lock offer'));
    expect(calls.lastIndexOf('check')).toBeGreaterThan(calls.indexOf('lock offer'));
  });

  it('the parent whose total moves is held first where the roll-up runs in the same transaction, and only there', async () => {
    const { engine, driver } = await rig();
    driver.of('basket').set('b1', { id: 'b1', total: 1 });
    driver.of('offer').set('o1', { id: 'o1', basket: 'b1', price: 1, double: 2 });
    const upToTheWrite = () => { const calls: string[] = driver.calls.splice(0); return calls.slice(0, calls.indexOf('update offer in') + 1); };
    await engine.update('offer', { id: 'o1', price: 3 }, USER);
    expect(upToTheWrite()).toEqual(['begin', 'update offer in']);
    await engine.transaction((context: any) => engine.update('offer', { id: 'o1', price: 4 }, { context: { ...context, userId: 'u1' } } as any));
    expect(upToTheWrite().slice(0, 2)).toEqual(['begin', 'change basket ["b1"] in']);
  });

  it('[#48270] a row that moves to another parent holds both, by id; a parent it may not name is not held', async () => {
    const { engine, driver } = await rig();
    for (const id of ['b1', 'b2']) driver.of('basket').set(id, { id, total: 1 });
    driver.of('offer').set('o1', { id: 'o1', basket: 'b2', price: 1, double: 2 });
    const move = (basket: string) => engine.transaction((context: any) => engine.update('offer', { id: 'o1', basket, price: 4 }, { context: { ...context, userId: 'u1' } } as any));
    const changes = () => (driver.calls.splice(0) as string[]).filter((call) => call.startsWith('change'));
    await move('b1');
    expect(changes()).toEqual(['change basket ["b1","b2"] in']);
    await expect(move('gone')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(changes()).toEqual(['change basket ["b1"] in']);
  });

  it('a parent that the open transaction holds already is not asked for again; what a savepoint took is forgotten with it', async () => {
    const { engine, driver } = await rig();
    for (const id of ['b1', 'b2']) driver.of('basket').set(id, { id, total: 1 });
    for (const [id, basket] of [['o1', 'b1'], ['o2', 'b1'], ['o3', 'b2'], ['o4', 'b2']]) driver.of('offer').set(id, { id, basket, price: 1, double: 2 });
    // A handle that nests as knex's does: a savepoint is a handle of its own.
    const handle = (): Row => ({ transaction: (body: (nested: Row) => Promise<unknown>) => body(handle()) });
    driver.beginTransaction = async () => handle();
    const price = (id: string, transaction?: unknown) => engine.update('offer', { id, price: 5 }, { context: { userId: 'u1', ...(transaction ? { transaction } : {}) } } as any);
    const parents = () => (driver.calls.splice(0) as string[]).filter((call) => call.startsWith('change basket'));
    await engine.transaction(async () => {
      for (const id of ['o1', 'o2', 'o3', 'o1']) await price(id);
      expect(parents()).toEqual(['change basket ["b1"] in', 'change basket ["b2"] in']);
    });
    // The next transaction holds nothing yet.
    await engine.transaction(async ({ transaction }: any) => {
      const undone = async (write: () => Promise<unknown>) => {
        await expect(runInSavepoint(engine, async () => { await write(); throw new Error('undone'); })).rejects.toThrow('undone');
      };
      await undone(() => price('o1'));
      expect(parents()).toEqual(['change basket ["b1"] in']);
      // A hook in a savepoint may name the transaction around it: the lock goes with the savepoint all the
      // same, so nothing is kept, and an update that locks its own row asks before it and at its write.
      await undone(() => price('o3', transaction));
      expect(parents()).toEqual(['change basket ["b2"] in', 'change basket ["b2"] in']);
      await price('o2');
      await price('o4');
      expect(parents()).toEqual(['change basket ["b1"] in', 'change basket ["b2"] in']);
    });
  });

  it.each([['is a string', () => 'tx'], ['is an object the driver hands out again', ((one) => () => one)({})]])(
    'the next transaction holds the parent again, also where the handle %s', async (_label, handle) => {
      const { engine, driver } = await rig();
      driver.of('basket').set('b1', { id: 'b1', total: 1 });
      for (const id of ['o1', 'o2']) driver.of('offer').set(id, { id, basket: 'b1', price: 1, double: 2 });
      driver.beginTransaction = async () => handle();
      const held = async () => {
        await engine.transaction(async () => { for (const id of ['o1', 'o2']) await engine.update('offer', { id, price: 5 }, USER); });
        return (driver.calls.splice(0) as string[]).filter((call) => call.startsWith('change basket'));
      };
      expect([await held(), await held()]).toEqual([['change basket ["b1"] in'], ['change basket ["b1"] in']]);
    },
  );

  it('a readonly link that a hook sets is not held, also where the caller sent a value for it', async () => {
    const { engine, driver } = await rig();
    engine.registerHook('beforeInsert', async (ctx: any) => { ctx.input.data.stamped = 'a2'; }, { object: 'order' } as any);
    await engine.insert('order', { name: 'a', stamped: 'a1' }, USER);
    expect([...driver.of('order').values()]).toMatchObject([{ stamped: 'a2' }]);
    expect(driver.calls).toEqual(['create order outside']);
  });

  it('the stored link is read as the caller reads it, as the reference check does', async () => {
    const { engine, driver } = await rig();
    // `u2` edits the column and does not read it.
    engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      await next();
      if (ctx.object === 'order' && ctx.operation === 'find' && ctx.context?.userId === 'u2') for (const row of ctx.result ?? []) delete row.customer;
    });
    const save = async (userId: string, how: 'by id' | 'by a condition') => {
      driver.of('order').set('o1', { id: 'o1', name: 'o', customer: 'c1' });
      const [settled] = await Promise.allSettled([how === 'by id'
        ? engine.update('order', { id: 'o1', customer: 'c1' }, { context: { userId } } as any)
        : engine.update('order', { customer: 'c1' }, { where: { id: { $in: ['o1'] } }, multi: true, context: { userId } } as any)]);
      return settled!.status === 'fulfilled' ? null : (settled!.reason as Row).fields ?? settled!.reason;
    };
    const answers = async () => [await save('u1', 'by id'), await save('u1', 'by a condition'), await save('u2', 'by id'), await save('u2', 'by a condition')];
    // Gone between the check and the held read.
    const hold = driver.rowHoldFor;
    driver.rowHoldFor = (object: string, how: string) => (object === 'customer' ? async () => [] : hold(object, how));
    const goneMeanwhile = await answers();
    // Gone before the check.
    driver.rowHoldFor = hold;
    driver.of('customer').delete('c1');
    const goneBefore = await answers();
    expect(goneMeanwhile).toEqual(goneBefore);
    expect(goneMeanwhile.slice(0, 2)).toEqual([null, null]);
    for (const refused of goneMeanwhile.slice(2)) expect(refused).toMatchObject([{ field: 'customer', code: 'reference_not_found' }]);
  });

  it('a driver that promises no hold gets the statements it always got', async () => {
    const { engine, driver } = await rig(false);
    await engine.insert('order', { name: 'a', customer: 'c1' }, USER);
    await engine.delete('customer', { where: { id: 'c2' }, ...USER });
    expect(driver.calls).toEqual(['create order outside', 'begin', 'delete customer in', 'commit']);
  });

  it('a record the database spells another way than the caller did is not a missing one', async () => {
    const { engine, driver } = await rig();
    // The check reads it under both spellings; the held read answers the stored one.
    driver.of('customer').set('C1', { id: 'C1', name: 'as sent' });
    const find = driver.find;
    driver.find = async (object: string, query: Row) => (await find(object, query)).filter((row: Row) => row.id !== 'C1' || query.where.id === 'C1');
    await engine.insert('order', { name: 'a', customer: 'C1' }, USER);
    expect(driver.calls).toEqual(['begin', 'keep customer ["C1"] in', 'keep customer "C1" in', 'create order in', 'commit']);
  });
});

describe('[#44795] a delete holds the record before it looks for what refers to it', () => {
  it('by id and by a condition', async () => {
    const { engine, driver } = await rig();
    await engine.delete('customer', { where: { id: 'c1' }, ...USER });
    expect(driver.calls.splice(0)).toEqual(['begin', 'remove customer "c1" in', 'delete customer in', 'commit']);
    await engine.delete('customer', { where: { id: { $in: ['c2'] } }, multi: true, ...USER });
    expect(driver.calls).toEqual(['begin', 'remove customer ["c2"] in', 'deleteMany customer in', 'commit']);
  });

  it('holds nothing for an object no link names', async () => {
    const { engine, driver } = await rig();
    driver.of('note').set('x', { id: 'x' });
    await engine.delete('note', { where: { id: 'x' }, ...USER });
    expect(driver.calls).toEqual(['delete note outside']);
  });
});
