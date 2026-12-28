// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46412] A roll-up whose total has not moved does not write its parent.
 *
 * Each case counts what a save of a line costs the records above it: the hooks
 * that run and the rows that are written. The driver is a store in memory that
 * can be given transactions and row locks, and it notes every statement, so the
 * way a parent is read before it is left alone is seen too.
 *
 * Two saves that overlap, in both orders, on PostgreSQL and MySQL:
 * `packages/rest/src/update-increment-dialects-overlapping-totals.test.ts`.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { matchesFilterCondition } from '@objectstack/formula';
import { ObjectQL } from './engine.js';
import { isStoredAs } from './summary-unmoved-parent.js';

type Row = Record<string, any>;

const OBJECTS = [
  { name: 'region', fields: { total: { type: 'summary', summaryOperations: { object: 'grp', field: 'total', function: 'sum' } } } },
  { name: 'grp', fields: { name: { type: 'text' }, cap: { type: 'number' }, region: { type: 'lookup', reference: 'region' }, total: { type: 'summary', summaryOperations: { object: 'customer', field: 'total', function: 'sum' } } } },
  { name: 'node', fields: { up: { type: 'lookup', reference: 'node' }, own: { type: 'number' }, below: { type: 'summary', summaryOperations: { object: 'node', field: 'sum', function: 'sum' } }, sum: { type: 'number', expression: 'coalesce(record.own, 0) + coalesce(record.below, 0)' } } },
  {
    name: 'customer',
    fields: {
      grp: { type: 'lookup', reference: 'grp' },
      total: { type: 'summary', summaryOperations: { object: 'line', field: 'amount', function: 'sum', filter: { status: { $ne: 'cancelled' } } } },
      lowest: { type: 'summary', summaryOperations: { object: 'line', field: 'amount', function: 'min' } },
      twice: { type: 'number', expression: 'double(round(coalesce(record.total, 0) * 200)) / 100' },
    },
  },
  { name: 'line', fields: { customer: { type: 'master_detail', reference: 'customer' }, amount: { type: 'number' }, status: { type: 'text' }, note: { type: 'text' } } },
  { name: 'task', fields: { up: { type: 'lookup', reference: 'task' }, done: { type: 'boolean' }, below: { type: 'summary', summaryOperations: { object: 'task', function: 'count', filter: { note: 'open' } } }, note: { type: 'text' } } },
];

/** A rule of the customer over its total. A rule that reads a roll-up has it recomputed after each row of a batch, so only one case has it. */
const CAP = { type: 'script', name: 'cap', severity: 'error', message: 'Over the cap.', condition: 'record.total != null && record.total > 100' };

type Capability = 'no transactions' | 'row locks' | 'no row locks' | 'short transactions';

function makeDatabase(capability: Capability) {
  const stores = new Map<string, Map<string, Row>>();
  const rowsOf = (object: string) => {
    if (!stores.has(object)) stores.set(object, new Map());
    return stores.get(object)!;
  };
  const matches = (row: Row, where: any): boolean => where == null || matchesFilterCondition(row, where);
  /** Every read of a parent, every write, and every unit, in order. */
  const log: string[] = [];
  let made = 0;
  let units = 0;
  const failing: { parentRead?: Error } = {};
  const read = (object: string, ast: any, options: any): Row[] => {
    if (object === 'customer' || object === 'grp') {
      if (failing.parentRead) throw failing.parentRead;
      log.push(`read ${object}${options?.lockRows ? ' locked' : ''}${options?.transaction ? ' in ' + options.transaction.id : ''}`);
    }
    return [...rowsOf(object).values()].filter((row) => matches(row, ast?.where)).map((row) => ({ ...row }));
  };
  const driver: any = {
    name: 'memory', version: '0.0.0',
    supports: { ...(capability === 'row locks' && { lockRows: true }), ...(capability === 'short transactions' && { shortTransactions: true }) },
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any, options: any) { const rows = read(object, ast, options); return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows; },
    async findOne(object: string, ast: any, options: any) { return read(object, ast, options)[0] ?? null; },
    async create(object: string, data: Row) {
      const row = { ...data, id: data.id ?? `r_${++made}` };
      rowsOf(object).set(row.id, row);
      return { ...row };
    },
    async update(object: string, id: string, data: Row) {
      if (!rowsOf(object).has(String(id))) return null;
      const row = { ...rowsOf(object).get(String(id)), ...data, id };
      rowsOf(object).set(String(id), row);
      log.push(`write ${object}`);
      return { ...row };
    },
    async updateMany(object: string, ast: any, data: Row) {
      const rows = [...rowsOf(object).values()].filter((row) => matches(row, ast?.where));
      for (const row of rows) Object.assign(row, data);
      return rows.length;
    },
    async bulkUpdate(object: string, updates: Array<{ id: string; data: Row }>) { return Promise.all(updates.map(({ id, data }) => this.update(object, id, data))); },
    async delete(object: string, id: string) { return rowsOf(object).delete(String(id)); },
    async count(object: string) { return rowsOf(object).size; },
    async bulkCreate(object: string, rows: Row[]) { return Promise.all(rows.map((row) => this.create(object, row))); },
  };
  if (capability === 'row locks' || capability === 'no row locks') {
    driver.beginTransaction = async (options: any) => {
      const unit = { id: `unit ${++units}` };
      log.push(`begin ${unit.id} ${options?.isolationLevel}`);
      return unit;
    };
    driver.commit = async (unit: any) => { log.push(`commit ${unit.id}`); };
    driver.rollback = async (unit: any) => { log.push(`rollback ${unit.id}`); };
  }
  if (capability === 'short transactions') driver.beginShortTransaction = async () => ({ id: 'short' });
  return { driver, rowsOf, log, failing };
}

async function scene(capability: Capability = 'row locks', rules: unknown[] = [], groupRules: unknown[] = []) {
  const db = makeDatabase(capability);
  const engine = new ObjectQL();
  engine.registerDriver(db.driver, true);
  await engine.init();
  for (const object of OBJECTS) engine.registry.registerObject({ ...structuredClone(object), ...(object.name === 'customer' && { validations: rules }), ...(object.name === 'grp' && { validations: groupRules }) } as any);
  (engine as any).summaryRetryOptions = { sleep: async () => {}, backoffBaseMs: 0 };
  await engine.insert('grp', { id: 'g' } as any);
  for (const id of ['c', 'd']) await engine.insert('customer', { id, grp: 'g' } as any);
  await engine.insert('line', [
    { id: 'l1', customer: 'c', amount: 10, status: 'open' }, { id: 'l2', customer: 'c', amount: 5, status: 'open' },
    { id: 'l3', customer: 'd', amount: 7, status: 'open' },
  ] as any);
  const hooks: string[] = [];
  for (const object of ['customer', 'grp', 'task']) {
    for (const event of ['beforeUpdate', 'afterUpdate']) engine.registerHook(event, async () => { hooks.push(`${event} ${object}`); }, { object });
  }
  db.log.length = 0;
  const ran = (object: string) => hooks.filter((entry) => entry === `afterUpdate ${object}`).length;
  /** What `save` costs the customer and the group above it: how often each was updated. */
  const cost = async (save: () => Promise<unknown>): Promise<[number, number]> => {
    hooks.length = db.log.length = 0;
    await save();
    expect(db.log.filter((entry) => entry.startsWith('write') && entry !== 'write line' && entry !== 'write region')).toHaveLength(ran('customer') + ran('grp'));
    return [ran('customer'), ran('grp')];
  };
  const line = (data: Row, options?: unknown) => engine.update('line', data as any, options as any);
  return { ...db, engine, hooks, cost, line, customer: (id = 'c') => db.rowsOf('customer').get(id)! };
}

describe('[#46412] a parent whose totals have not moved', () => {
  let s: Awaited<ReturnType<typeof scene>>;
  beforeEach(async () => { s = await scene(); });

  it('the three saves of the report cost it nothing, and one that moves the total costs one update each', async () => {
    expect(await s.cost(() => s.line({ id: 'l1', note: 'x' }))).toEqual([0, 0]);
    expect(await s.cost(() => s.line({ id: 'l1', status: 'open' }))).toEqual([0, 0]);
    expect(await s.cost(() => s.line({ id: 'l1', status: 'shipped' }))).toEqual([0, 0]);
    expect(await s.cost(() => s.line({ id: 'l1', status: 'cancelled' }))).toEqual([1, 1]);
    expect(s.customer()).toMatchObject({ total: 5, lowest: 5, twice: 10 });
    expect(s.rowsOf('grp').get('g')).toMatchObject({ total: 12 });
  });

  it.each<[string, (x: typeof s) => Promise<unknown>]>([
    ['an update by condition', (x) => x.engine.update('line', { status: 'shipped' } as any, { where: { customer: { $in: ['c', 'd'] } }, multi: true } as any)],
    ['updateEach', (x) => x.engine.updateEach('line', [{ where: { id: 'l1' }, data: { status: 'shipped' } }, { where: { id: 'l3' }, data: { status: 'shipped' } }] as any)],
    ['a batch', (x) => x.engine.deferSummaryRecompute(async () => { for (const id of ['l1', 'l2', 'l3']) await x.line({ id, status: 'shipped' }); })],
    ['a batch in a transaction', (x) => x.engine.transaction((context: any) => x.engine.deferSummaryRecompute(async () => { for (const id of ['l1', 'l3']) await x.line({ id, status: 'shipped' }, { context }); }))],
    ['two edits of one batch that cancel out', (x) => x.engine.deferSummaryRecompute(async () => { await x.line({ id: 'l1', amount: 9 }); await x.line({ id: 'l2', amount: 6 }); await x.line({ id: 'l2', amount: 5 }); await x.line({ id: 'l1', amount: 10 }); })],
    ['a new line that no total counts', (x) => x.engine.insert('line', { customer: 'c', amount: 50, status: 'cancelled' } as any)],
    ['the delete of a line that no total counts', async (x) => { x.rowsOf('line').set('gone', { id: 'gone', customer: 'c', amount: 50, status: 'cancelled' }); await x.engine.delete('line', { where: { id: 'gone' } } as any); }],
  ])('%s', async (_name, save) => {
    expect(await s.cost(() => save(s))).toEqual([0, 0]);
  });

  it('of several parents only the one whose total moved is written', async () => {
    expect(await s.cost(() => s.engine.updateEach('line', [{ where: { id: 'l1' }, data: { status: 'shipped' } }, { where: { id: 'l3' }, data: { amount: 8 } }] as any))).toEqual([1, 1]);
    expect(s.customer('d')).toMatchObject({ total: 8 });
  });

  it('the updates of a chain stop at the first record where nothing moved, and only there', async () => {
    // The lowest line of `c` moves, its total does not: `c` is written, and the group over the totals is not.
    expect(await s.cost(() => s.engine.update('line', { amount: 7.5 } as any, { where: { customer: 'c' }, multi: true } as any))).toEqual([1, 0]);
    expect(s.customer()).toMatchObject({ total: 15, lowest: 7.5 });
    // A line moves to the other customer: both totals move, and the group's with each of them.
    expect(await s.cost(() => s.line({ id: 'l1', customer: 'd' }))).toEqual([2, 2]);
    expect(s.rowsOf('grp').get('g')).toMatchObject({ total: 22 });
  });

  it('a roll-up over its own object', async () => {
    await s.engine.insert('task', { id: 'top' } as any);
    await s.engine.insert('task', { id: 'one', up: 'top', note: 'open' } as any);
    s.hooks.length = 0;
    await s.engine.update('task', { id: 'one', note: 'open' } as any);
    expect(s.hooks.filter((entry) => entry === 'afterUpdate task')).toHaveLength(1);
    await s.engine.update('task', { id: 'one', note: 'closed' } as any);
    expect(s.hooks.filter((entry) => entry === 'afterUpdate task')).toHaveLength(3);
    expect(s.rowsOf('task').get('top')).toMatchObject({ below: 0 });
  });

  it('a total that is wrong is still put right, a missing one too', async () => {
    for (const wrong of [3, null, undefined]) {
      s.customer().total = wrong;
      expect(await s.cost(() => s.line({ id: 'l1', status: 'open' }))).toEqual([1, 0]);
      expect(s.customer()).toMatchObject({ total: 15, twice: 30 });
    }
  });

  it('a field computed from a right total is not looked at', async () => {
    s.customer().twice = 1;
    expect(await s.cost(() => s.line({ id: 'l1', status: 'open' }))).toEqual([0, 0]);
    expect(s.customer()).toMatchObject({ twice: 1 });
  });

  it('a parent that breaks its own rule since before is not told of a save that moves nothing', async () => {
    s = await scene('row locks', [CAP]);
    s.rowsOf('line').get('l2')!.amount = 200;
    Object.assign(s.customer(), { total: 210, lowest: 10 });
    await s.line({ id: 'l1', status: 'open' });
    await expect(s.line({ id: 'l1', amount: 11 })).rejects.toMatchObject({ code: 'ERR_SUMMARY_RECOMPUTE' });
  });

  it('a parent that is gone has no total to keep, in a transaction and outside one', async () => {
    s.rowsOf('customer').delete('c');
    await s.line({ id: 'l1', status: 'shipped' });
    await s.engine.transaction((context: any) => s.line({ id: 'l1', status: 'open' }, { context }));
    expect(s.rowsOf('customer').has('c')).toBe(false);
  });
});

describe('[#46412] the records above a parent that is left alone', () => {
  const GROUP_CAP = { type: 'script', name: 'group_cap', severity: 'error', message: 'Over the cap.', condition: 'record.cap != null && record.total != null && record.total > record.cap' };
  let s: Awaited<ReturnType<typeof scene>>;
  const totals = () => [s.customer().total, s.rowsOf('grp').get('g')!.total, s.rowsOf('region').get('r')?.total];
  beforeEach(async () => {
    s = await scene('row locks', [], [GROUP_CAP]);
    await s.engine.insert('region', { id: 'r' } as any);
    await s.engine.update('grp', { id: 'g', region: 'r' } as any);
    expect(totals()).toEqual([15, 22, 22]);
  });

  it.each<[string, (x: typeof s, save: (options?: unknown) => Promise<unknown>) => Promise<unknown>]>([
    ['on its own', (_x, save) => save()],
    ['in a transaction', (x, save) => x.engine.transaction((context: any) => save({ context }))],
    ['in a batch', (x, save) => x.engine.deferSummaryRecompute(async () => { await save(); })],
  ])('a save sent again after ERR_SUMMARY_RECOMPUTE repairs the group that refused, and the region above it: %s', async (_name, again) => {
    await s.engine.update('grp', { id: 'g', cap: 30 } as any);
    const save = (options?: unknown) => s.line({ id: 'l1', amount: 30 }, options);
    await expect(save()).rejects.toMatchObject({ code: 'ERR_SUMMARY_RECOMPUTE' });
    expect(totals()).toEqual([35, 22, 22]);
    // Not raised yet: the customer has its total now, and the save is still told that the group has not.
    const told = await again(s, save).then(() => undefined, (error: unknown) => error as Row);
    // A transaction that fails says that nothing of it is stored, and names the refusal as its cause.
    expect(told?.code === 'ERR_SUMMARY_RECOMPUTE' ? told : told?.cause).toMatchObject({
      code: 'ERR_SUMMARY_RECOMPUTE',
      failures: ['total', 'lowest'].map((field) => ({
        parentObject: 'customer', parentId: 'c', field, error: { code: 'ERR_SUMMARY_RECOMPUTE', failures: [{ parentObject: 'grp', parentId: 'g', field: 'total' }] },
      })),
    });
    s.rowsOf('grp').get('g')!.cap = 100;
    expect(await s.cost(() => again(s, save))).toEqual([0, 1]);
    expect(totals()).toEqual([35, 42, 42]);
    expect(await s.cost(() => again(s, save))).toEqual([0, 0]);
  });

  it.each([0, 1, 2])('a total that is wrong at level %s alone is put right by a save that moves none', async (level) => {
    const row = [s.customer(), s.rowsOf('grp').get('g')!, s.rowsOf('region').get('r')!][level]!;
    row.total = 1;
    await s.line({ id: 'l1', status: 'open' });
    expect(totals()).toEqual([15, 22, 22]);
  });

  it('they are read without a lock, once for all the parents of a batch', async () => {
    s.log.length = 0;
    await s.engine.update('line', { status: 'shipped' } as any, { where: { customer: { $in: ['c', 'd'] } }, multi: true } as any);
    const above = s.log.slice(s.log.map((entry) => entry.startsWith('commit')).lastIndexOf(true) + 1);
    // The sum of the customers, what the group stores, the sum of the groups.
    expect(above).toEqual(['read customer', 'read grp', 'read grp']);
  });

  it('a failure above is told of the parents under it, and of no other', async () => {
    await s.engine.insert('grp', { id: 'h', cap: 1 } as any);
    await s.engine.insert('customer', { id: 'e', grp: 'h' } as any);
    s.rowsOf('line').set('l4', { id: 'l4', customer: 'e', amount: 9, status: 'open' });
    Object.assign(s.customer('e'), { total: 9, lowest: 9 });
    await expect(s.engine.update('line', { status: 'shipped' } as any, { where: { customer: { $in: ['c', 'e'] } }, multi: true } as any)).rejects.toMatchObject({
      failures: [{ parentId: 'e', field: 'total' }, { parentId: 'e', field: 'lowest' }],
    });
  });

  it('nothing is read above a parent where no roll-up reads the figure', async () => {
    const reader = await scene('no transactions');
    reader.engine.registry.registerObject({ name: 'visit', fields: { customer: { type: 'lookup', reference: 'customer' } } } as any);
    reader.engine.registry.registerObject({ ...structuredClone(OBJECTS.find((object) => object.name === 'customer')!), fields: { ...OBJECTS.find((object) => object.name === 'customer')!.fields, visits: { type: 'summary', summaryOperations: { object: 'visit', function: 'count' } } } } as any);
    await reader.engine.insert('visit', { id: 'v', customer: 'c' } as any);
    reader.log.length = 0;
    await reader.engine.update('visit', { id: 'v', customer: 'c' } as any);
    expect(reader.log.filter((entry) => entry.includes('grp'))).toEqual([]);
  });

  it('records that lead back to themselves end', async () => {
    for (const id of ['a', 'b']) await s.engine.insert('node', { id, own: 0 } as any);
    s.rowsOf('node').get('a')!.up = 'b';
    s.rowsOf('node').get('b')!.up = 'a';
    await s.engine.update('node', { id: 'a', own: 0 } as any);
    expect(s.rowsOf('node').get('b')).toMatchObject({ below: 0 });
  });
});

describe('[#46412] how the parent is read before it is left alone', () => {
  const save = (s: Awaited<ReturnType<typeof scene>>, context?: unknown) => s.line({ id: 'l1', status: 'open' }, { context });
  /** The statements of the save, its units numbered from 1. */
  const seen = (s: Awaited<ReturnType<typeof scene>>) => {
    const units = [...new Set(s.log.flatMap((entry) => entry.match(/unit \d+/) ?? []))];
    return s.log.filter((entry) => entry !== 'write line').map((entry) => entry.replace(/unit \d+/, (unit) => `unit ${units.indexOf(unit) + 1}`));
  };

  /** The check of the group above: the sum of its customers, and what it stores. */
  const ABOVE = ['read customer', 'read grp'];

  it('outside a transaction: as it is, then under its lock in a unit of its own that ends at once', async () => {
    const s = await scene('row locks');
    await save(s);
    expect(seen(s)).toEqual(['read customer', 'begin unit 1 read_committed', 'read customer locked in unit 1', 'commit unit 1', ...ABOVE]);
  });

  it('in a transaction: once, under its lock, in that one', async () => {
    const s = await scene('row locks');
    await s.engine.transaction((context: any) => save(s, context));
    const reads = seen(s);
    expect(reads.at(0)).toMatch(/^begin unit 1 /);
    expect(reads.at(-1)).toBe('commit unit 1');
    expect(reads.filter((entry) => entry.startsWith('begin'))).toHaveLength(1);
    expect(reads.slice(1, -1).every((entry) => entry.endsWith('in unit 1'))).toBe(true);
    expect(reads.slice(-4, -1)).toEqual(['read customer locked in unit 1', ...ABOVE.map((entry) => `${entry} in unit 1`)]);
  });

  it('a total that is another by the time the lock is held is written', async () => {
    const s = await scene('row locks');
    const begin = s.driver.beginTransaction;
    s.driver.beginTransaction = async (options: unknown) => { s.driver.beginTransaction = begin; s.customer().total = 3; return begin(options); };
    await save(s);
    expect(s.customer()).toMatchObject({ total: 15 });
  });

  it('a line that is saved while the lock is waited for is seen by the second look', async () => {
    const s = await scene('row locks');
    const begin = s.driver.beginTransaction;
    s.driver.beginTransaction = async (options: unknown) => { s.rowsOf('line').get('l2')!.amount = 6; return begin(options); };
    await save(s);
    expect(s.customer()).toMatchObject({ total: 16, lowest: 6 });
  });

  it('a driver without transactions: one plain read', async () => {
    const s = await scene('no transactions');
    await save(s);
    expect(seen(s)).toEqual(['read customer', ...ABOVE]);
  });

  it.each<Capability>(['no row locks', 'short transactions'])('a driver with %s cannot tell, so the parent is written', async (capability) => {
    const s = await scene(capability);
    expect(await s.cost(() => save(s))).toEqual([1, 1]);
  });

  it('a lock that cannot be had fails as the write would, and the unit is rolled back', async () => {
    const s = await scene('row locks');
    const find = s.driver.find;
    s.driver.find = async (object: string, ast: unknown, options: any) => {
      if (options?.lockRows) throw new Error('lock wait timeout');
      return find(object, ast, options);
    };
    await expect(save(s)).rejects.toMatchObject({ code: 'ERR_SUMMARY_RECOMPUTE', failures: [{ field: 'total' }, { field: 'lowest' }] });
    expect(s.log.at(-1)).toMatch(/^rollback /);
  });
});

describe('isStoredAs', () => {
  const day = new Date('2026-03-01T00:00:00Z');
  it.each<[unknown, unknown, boolean]>([
    [0, 0, true], ['0', 0, true], ['12.50', 12.5, true], [12.5, '12.5', true], [null, null, true], [undefined, null, true],
    ['2026-03-01', '2026-03-01', true], [day, new Date(day), true], ['9007199254740993', '9007199254740993', true],
    // An empty total is not a zero, and an empty text is neither.
    [null, 0, false], [0, null, false], ['', 0, false], [' ', 0, false],
    // What a column rounded, and what a double cannot tell apart.
    [1234567.9, 1234567.89, false], [0.3, 0.30000000000000004, false], ['9007199254740993', 9007199254740992, false],
    [day, '2026-03-01T00:00:00.000Z', false], [true, 1, false], ['NaN', Number.NaN, false], ['x', 'y', false],
  ])('%s beside %s: %s', (stored, total, same) => {
    expect(isStoredAs(stored, total)).toBe(same);
  });
});
