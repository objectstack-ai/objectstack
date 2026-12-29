// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46464] Two saves move the same row to different parents, and the total of
 * the parent in between is right.
 *
 * The other save runs inside a `beforeUpdate` hook of the first, so the order
 * is made and never waited for. The driver is a store in memory that can be
 * given transactions and row locks. It notes every statement, so what a write
 * costs is pinned beside what it stores.
 *
 * The same on PostgreSQL and MySQL, with the other save still open too:
 * `packages/rest/src/update-increment-dialects-overlapping-totals.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { matchesFilterCondition } from '@objectstack/formula';
import { ObjectQL } from './engine.js';

type Row = Record<string, any>;

const OBJECTS = [
  {
    name: 'shelf',
    fields: {
      name: { type: 'text' },
      total: { type: 'summary', summaryOperations: { object: 'line', field: 'qty', function: 'sum' } },
      lines: { type: 'summary', summaryOperations: { object: 'line', function: 'count' } },
    },
  },
  { name: 'bin', fields: { name: { type: 'text' }, held: { type: 'summary', summaryOperations: { object: 'line', field: 'qty', function: 'sum' } } } },
  {
    name: 'line',
    fields: {
      shelf: { type: 'master_detail', reference: 'shelf' }, bin: { type: 'lookup', reference: 'bin' },
      qty: { type: 'number' }, batch: { type: 'text' }, note: { type: 'text' },
    },
  },
  {
    name: 'priced',
    fields: { shelf: { type: 'lookup', reference: 'cart' }, qty: { type: 'number' }, twice: { type: 'number', expression: 'record.shelf == null ? 0 : record.qty * 2' } },
  },
  { name: 'cart', fields: { name: { type: 'text' }, total: { type: 'summary', summaryOperations: { object: 'priced', field: 'twice', function: 'sum' } } } },
];

type Capability = 'row locks' | 'no row locks' | 'no transactions';

function makeDatabase(capability: Capability) {
  const stores = new Map<string, Map<string, Row>>();
  const rowsOf = (object: string) => {
    if (!stores.has(object)) stores.set(object, new Map());
    return stores.get(object)!;
  };
  const matching = (object: string, ast: any) => [...rowsOf(object).values()].filter((row) => ast?.where == null || matchesFilterCondition(row, ast.where));
  /** Every statement on a line and every unit, in order. */
  const log: string[] = [];
  const note = (what: string, object: string, options: any) => {
    if (object === 'line' || object === 'priced') log.push(`${what}${options?.lockRows ? ' locked' : ''}${options?.transaction ? ' in unit' : ''}`);
  };
  let made = 0;
  /** Runs once, right after the next read of lines that asks for a lock, or for none where none can be held. */
  const pause: { afterNote?: () => void; failWrite?: Error } = {};
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: capability === 'row locks' ? { lockRows: true } : {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any, options: any) {
      note('read', object, options);
      const rows = matching(object, ast).map((row) => ({ ...row }));
      if (object === 'line' && options?.lockRows) { const run = pause.afterNote; pause.afterNote = undefined; run?.(); }
      return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
    },
    async findOne(object: string, ast: any, options: any) { note('read', object, options); const [row] = matching(object, ast); return row ? { ...row } : null; },
    async create(object: string, data: Row) {
      const row = { ...data, id: data.id ?? `r_${++made}` };
      rowsOf(object).set(row.id, row);
      return { ...row };
    },
    async update(object: string, id: string, data: Row, options: any) {
      note('update', object, options);
      if (object === 'line' && pause.failWrite) throw pause.failWrite;
      if (!rowsOf(object).has(String(id))) return null;
      const row = { ...rowsOf(object).get(String(id)), ...data, id };
      rowsOf(object).set(String(id), row);
      return { ...row };
    },
    async updateMany(object: string, ast: any, data: Row, options: any) {
      note('updateMany', object, options);
      const rows = matching(object, ast);
      for (const row of rows) rowsOf(object).set(row.id, { ...row, ...data });
      return rows.length;
    },
    async bulkUpdate(object: string, updates: Array<{ id: string; data: Row }>, options: any) {
      note('bulkUpdate', object, options);
      return updates.map(({ id, data }) => { const row = { ...rowsOf(object).get(String(id)), ...data }; rowsOf(object).set(String(id), row as Row); return row; });
    },
    async delete(object: string, id: string) { return rowsOf(object).delete(String(id)); },
    async count(object: string) { return rowsOf(object).size; },
    async bulkCreate(object: string, rows: Row[]) { return Promise.all(rows.map((row) => this.create(object, row))); },
  };
  if (capability !== 'no transactions') {
    let units = 0;
    driver.beginTransaction = async (options: any) => { log.push(`begin ${options?.isolationLevel}`); return { id: ++units }; };
    driver.commit = async () => { log.push('commit'); };
    driver.rollback = async () => { log.push('rollback'); };
  }
  return { driver, rowsOf, log, pause };
}

async function scene(capability: Capability = 'row locks') {
  const db = makeDatabase(capability);
  const makeEngine = async () => {
    const engine = new ObjectQL();
    engine.registerDriver(db.driver, true);
    await engine.init();
    for (const object of OBJECTS) engine.registry.registerObject(structuredClone(object) as any);
    (engine as any).summaryRetryOptions = { sleep: async () => {}, backoffBaseMs: 0 };
    return engine;
  };
  const engine = await makeEngine();
  /** Another server of the same deployment. */
  const other = await makeEngine();
  for (const id of ['x', 'y', 'z']) for (const object of ['shelf', 'bin', 'cart']) await engine.insert(object, { id, name: id } as any);
  await engine.insert('line', [
    { id: 'm', shelf: 'x', bin: 'x', qty: 9, batch: 'one' }, { id: 'n', shelf: 'x', bin: 'x', qty: 4, batch: 'one' }, { id: 'k', shelf: 'y', bin: 'y', qty: 1, batch: 'two' },
  ] as any);
  /** Run `work` once, inside the next save of a line: after that save has read the line and before it writes it. */
  const meanwhile = (work: () => Promise<unknown>, object = 'line') => {
    let ran = false;
    engine.registerHook('beforeUpdate', async () => { if (ran) return; ran = true; await work(); db.log.length = 0; }, { object });
  };
  const totals = (object = 'shelf', field = 'total') => Object.fromEntries([...db.rowsOf(object).values()].map((row) => [row.id, Number(row[field] ?? 0)]));
  /** What the lines themselves say. */
  const right = (field = 'shelf') => Object.fromEntries(['x', 'y', 'z'].map((id) => [id, [...db.rowsOf('line').values()].filter((row) => row[field] === id).reduce((sum, row) => sum + row.qty, 0)]));
  db.log.length = 0;
  return { ...db, engine, other, meanwhile, totals, right };
}

const save = (engine: ObjectQL, id: string, data: Row, options: Row = {}) => engine.update('line', { id, ...data } as any, options as any);
const saveWhere = (engine: ObjectQL, where: Row, data: Row, options: Row = {}) => engine.update('line', data as any, { where, multi: true, ...options } as any);

const MOVES: ReadonlyArray<[string, (engine: ObjectQL, options?: Row) => Promise<unknown>]> = [
  ['by id', (engine, options) => save(engine, 'm', { shelf: 'z' }, options)],
  ['by a condition on one line', (engine, options) => saveWhere(engine, { id: 'm' }, { shelf: 'z' }, options)],
  ['by a condition on two lines', (engine, options) => saveWhere(engine, { batch: 'one' }, { shelf: 'z' }, options)],
];

describe('[#46464] a line two saves move to different parents', () => {
  for (const capability of ['row locks', 'no row locks', 'no transactions'] as const) {
    it.each(MOVES)(`the total of the parent in between is right, %s (${capability})`, async (_how, move) => {
      const s = await scene(capability);
      s.meanwhile(() => save(s.other, 'm', { shelf: 'y' }));
      await move(s.engine);
      expect(s.rowsOf('line').get('m')).toMatchObject({ shelf: 'z' });
      expect(s.totals()).toEqual(s.right());
      expect(s.totals().y).toBe(1);
      expect(s.totals('shelf', 'lines').y).toBe(1);
    });
  }

  it('the save in between moved it by a condition, or gave a line without a parent one', async () => {
    const s = await scene();
    await save(s.engine, 'm', { bin: null });
    s.meanwhile(() => saveWhere(s.other, { batch: 'one' }, { shelf: 'y', bin: 'y' }));
    await save(s.engine, 'm', { shelf: 'z', bin: 'z' });
    expect(s.totals()).toEqual(s.right());
    expect(s.totals('bin', 'held')).toEqual(s.right('bin'));
    expect([s.totals().y, s.totals('bin', 'held').y]).toEqual([5, 5]);
  });

  type Scene = Awaited<ReturnType<typeof scene>>;
  const byOther = (s: Scene) => save(s.other, 'm', { shelf: 'y' });
  it.each<[string, (s: Scene) => Promise<unknown>, (s: Scene) => Promise<unknown>]>([
    ['by id in a transaction', (s) => s.engine.transaction((context: any) => save(s.engine, 'm', { shelf: 'z' }, { context })), byOther],
    ['by a condition in a transaction', (s) => s.engine.transaction((context: any) => saveWhere(s.engine, { batch: 'one' }, { shelf: 'z' }, { context })), byOther],
    ['in a deferred batch', (s) => s.engine.deferSummaryRecompute(async () => { for (const id of ['m', 'n']) await save(s.engine, id, { shelf: 'z' }); }), byOther],
    ['through updateEach, one entry', (s) => s.engine.updateEach('line', [{ where: { id: 'm' }, data: { shelf: 'z' } }] as any), byOther],
    // Its rows are locked before the hooks, so only a hook of its own can move one.
    ['through updateEach, two entries', (s) => s.engine.updateEach('line', ['m', 'n'].map((id) => ({ where: { id }, data: { shelf: 'z' } })) as any), (s) => save(s.engine, 'm', { shelf: 'y' })],
  ])('%s', async (_how, work, between) => {
    const s = await scene();
    s.meanwhile(() => between(s));
    await work(s);
    expect(s.rowsOf('line').get('m')).toMatchObject({ shelf: 'z' });
    expect(s.totals()).toEqual(s.right());
  });

  it('a line that came to match the condition since the hooks: its old parent is visited, and one that comes later is not moved', async () => {
    const s = await scene();
    s.meanwhile(async () => {
      await save(s.other, 'k', { batch: 'one' });
      s.pause.afterNote = () => { s.rowsOf('line').set('late', { id: 'late', shelf: 'y', qty: 0, batch: 'one' }); };
    });
    await saveWhere(s.engine, { batch: 'one' }, { shelf: 'z' });
    expect(s.rowsOf('line').get('late')).toMatchObject({ shelf: 'y' });
    expect(s.totals()).toEqual(s.right());
  });

  // More rows than a call takes as arguments of its own (a push that spreads them runs out of stack).
  it('a save by a condition moves 200,000 lines', async () => {
    const s = await scene();
    const lines = s.rowsOf('line');
    for (let i = 0; i < 200_000; i++) lines.set(`l_${i}`, { id: `l_${i}`, shelf: 'x', qty: 1, batch: 'many' });
    expect(await saveWhere(s.engine, { batch: 'many' }, { shelf: 'z' })).toBe(200_000);
    expect(s.totals()).toEqual({ x: 13, y: 1, z: 200_000 });
  });

  it('a write that fails keeps its own error, and its unit is rolled back', async () => {
    const s = await scene();
    s.pause.failWrite = new Error('the statement failed');
    await expect(save(s.engine, 'm', { shelf: 'z' })).rejects.toThrow('the statement failed');
    expect(s.log.slice(-2)).toEqual(['update in unit', 'rollback']);
    expect(s.totals()).toEqual({ x: 13, y: 1, z: 0 });
  });
});

describe('[#46464] what it costs', () => {
  /** The statements of `work` up to and including its write: the reads of the recompute follow. */
  const cost = async (work: (engine: ObjectQL) => Promise<unknown>, capability: Capability = 'row locks'): Promise<string[]> => {
    const s = await scene(capability);
    await work(s.engine);
    const write = s.log.findIndex((entry) => entry.startsWith('update'));
    return s.log.slice(0, s.log[write + 1] === 'commit' ? write + 2 : write + 1);
  };

  it.each<[string, (engine: ObjectQL) => Promise<unknown>, string[]]>([
    ['by id, another field', (e) => save(e, 'm', { qty: 2 }), ['read', 'update']],
    ['by id, the parent it has', (e) => save(e, 'm', { shelf: 'x', qty: 2 }), ['read', 'update']],
    ['by id, no roll-up field', (e) => save(e, 'm', { note: 'x' }), ['read', 'update']],
    ['by a condition, another field', (e) => saveWhere(e, { batch: 'one' }, { qty: 2 }), ['read', 'updateMany']],
    ['by a condition, the parent they have', (e) => saveWhere(e, { batch: 'one' }, { shelf: 'x', qty: 2 }), ['read', 'updateMany']],
    ['by a condition that matches nothing', (e) => saveWhere(e, { batch: 'none' }, { shelf: 'z' }), ['read', 'updateMany']],
  ])('a save that moves no parent sends what it sent before: %s', async (_name, work, expected) => {
    expect(await cost(work)).toEqual(expected);
  });

  it.each<[string, (engine: ObjectQL) => Promise<unknown>, Capability, string[]]>([
    ['by id', (e) => save(e, 'm', { shelf: 'z' }), 'row locks', ['read', 'begin read_committed', 'read locked in unit', 'update in unit', 'commit']],
    ['by id, no row locks', (e) => save(e, 'm', { shelf: 'z' }), 'no row locks', ['read', 'read', 'update']],
    ['by a condition', (e) => saveWhere(e, { batch: 'one' }, { shelf: 'z' }), 'row locks', ['read', 'begin read_committed', 'read locked in unit', 'updateMany in unit', 'commit']],
    ['in a transaction', (e) => e.transaction((context: any) => save(e, 'm', { shelf: 'z' }, { context })), 'row locks', ['begin read_committed', 'read in unit', 'read locked in unit', 'update in unit']],
  ])('a save that moves one sends one read more, in a unit with the write: %s', async (_name, work, capability, expected) => {
    expect(await cost(work, capability)).toEqual(expected);
  });

  it.each<[string, (engine: ObjectQL) => Promise<unknown>, string]>([
    ['by id', (e) => e.update('priced', { id: 'p', shelf: 'z' } as any), 'update in unit'],
    ['by a condition', (e) => e.update('priced', { shelf: 'z' } as any, { where: { qty: 3 }, multi: true } as any), 'updateMany in unit'],
  ])('a save that read its row again for a computed value does not read it a third time, %s', async (_name, work, write) => {
    const s = await scene();
    await s.engine.insert('priced', { id: 'p', shelf: 'x', qty: 3 } as any);
    s.meanwhile(() => s.other.update('priced', { id: 'p', shelf: 'y' } as any), 'priced');
    await work(s.engine);
    expect(s.log.slice(0, s.log.indexOf('commit'))).toEqual(['begin read_committed', 'read locked in unit', write]);
    expect(s.totals('cart')).toEqual({ x: 0, y: 0, z: 6 });
  });

  it('updateEach over two such rows', async () => {
    const s = await scene();
    await s.engine.insert('priced', [{ id: 'p', shelf: 'x', qty: 3 }, { id: 'q', shelf: 'x', qty: 1 }] as any);
    s.meanwhile(() => s.engine.update('priced', { id: 'p', shelf: 'y' } as any), 'priced');
    await s.engine.updateEach('priced', ['p', 'q'].map((id) => ({ where: { id }, data: { shelf: 'z' } })) as any);
    expect(s.totals('cart')).toEqual({ x: 0, y: 0, z: 8 });
  });
});
