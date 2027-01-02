// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46464] Two saves move the same row to different parents, and the total of
 * the parent in between is right. [#46847] So it is when the save that comes
 * second deletes the row, changes its amount, or names the parent it had.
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
  const pause: { afterNote?: () => void; failWrite?: Error; afterMiss?: () => void; countsChangesOnly?: boolean; refuseMany?: Error[] } = {};
  /** A write by condition that found no line: what happens before the next statement. */
  const missed = (object: string, count: number) => { if (object === 'line' && count === 0) { const run = pause.afterMiss; pause.afterMiss = undefined; run?.(); } return count; };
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
      const refused = object === 'line' && pause.refuseMany?.shift();
      if (refused) throw refused;
      const rows = matching(object, ast);
      for (const row of rows) rowsOf(object).set(row.id, { ...row, ...data });
      const changed = rows.filter((row) => Object.keys(data).some((key) => (row as Row)[key] !== data[key]));
      return missed(object, pause.countsChangesOnly ? changed.length : rows.length);
    },
    async bulkUpdate(object: string, updates: Array<{ id: string; data: Row }>, options: any) {
      note('bulkUpdate', object, options);
      return updates.map(({ id, data }) => { const row = { ...rowsOf(object).get(String(id)), ...data }; rowsOf(object).set(String(id), row as Row); return row; });
    },
    async delete(object: string, id: string, options: any) { note('delete', object, options); return rowsOf(object).delete(String(id)); },
    async deleteMany(object: string, ast: any, options: any) {
      note('deleteMany', object, options);
      const rows = matching(object, ast);
      for (const row of rows) rowsOf(object).delete(row.id);
      return missed(object, rows.length);
    },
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
    for (const event of ['beforeUpdate', 'beforeDelete']) engine.registerHook(event, async () => { if (ran) return; ran = true; await work(); db.log.length = 0; }, { object });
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
    const write = s.log.findIndex((entry) => entry.startsWith('update') || entry.startsWith('delete'));
    return s.log.slice(0, s.log[write + 1] === 'commit' ? write + 2 : write + 1);
  };

  it.each<[string, (engine: ObjectQL) => Promise<unknown>, string[]]>([
    ['by id, another field', (e) => save(e, 'm', { qty: 2 }), ['read', 'update']],
    // One statement that compares the parent, for the one that does not.
    ['by id, the parent it has', (e) => save(e, 'm', { shelf: 'x', qty: 2 }), ['read', 'updateMany']],
    ['by id, no roll-up field', (e) => save(e, 'm', { note: 'x' }), ['read', 'update']],
    ['by a condition, no roll-up field', (e) => saveWhere(e, { batch: 'one' }, { note: 'x' }), ['updateMany']],
  ])('a save that moves no parent sends what it sent before: %s', async (_name, work, expected) => {
    expect(await cost(work)).toEqual(expected);
  });

  it.each<[string, (engine: ObjectQL) => Promise<unknown>, Capability, string[]]>([
    ['by id', (e) => save(e, 'm', { shelf: 'z' }), 'row locks', ['read', 'begin read_committed', 'read locked in unit', 'update in unit', 'commit']],
    ['by id, no row locks', (e) => save(e, 'm', { shelf: 'z' }), 'no row locks', ['read', 'read', 'update']],
    // The read it made before is the locked one.
    ['by a condition', (e) => saveWhere(e, { batch: 'one' }, { shelf: 'z' }), 'row locks', ['begin read_committed', 'read locked in unit', 'updateMany in unit', 'commit']],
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

const remove = (engine: ObjectQL, id: string, options: Row = {}) => engine.delete('line', { where: { id }, ...options } as any);
const removeWhere = (engine: ObjectQL, where: Row, options: Row = {}) => engine.delete('line', { where, multi: true, ...options } as any);

describe('[#46847] a line another save moved, and this save does not know', () => {
  type Work = (engine: ObjectQL, options?: Row) => Promise<unknown>;
  const DOORS: ReadonlyArray<[string, Work, Row | undefined]> = [
    ['deleted by id', (e, o) => remove(e, 'm', o), undefined],
    ['deleted by a condition on one line', (e, o) => removeWhere(e, { id: { $in: ['m'] } }, o), undefined],
    ['deleted by a condition on two lines', (e, o) => removeWhere(e, { batch: 'one' }, o), undefined],
    ['another amount by a condition on one line', (e, o) => saveWhere(e, { id: { $in: ['m'] } }, { qty: 5 }, o), { shelf: 'y', qty: 5 }],
    ['another amount by a condition on two lines', (e, o) => saveWhere(e, { batch: 'one' }, { qty: 5 }, o), { shelf: 'y', qty: 5 }],
    ['the parent it had, by a condition', (e, o) => saveWhere(e, { batch: 'one' }, { shelf: 'x', qty: 5 }, o), { shelf: 'x', qty: 5 }],
    ['the parent it had, by id', (e, o) => save(e, 'm', { shelf: 'x', qty: 5 }, o), { shelf: 'x', qty: 5 }],
  ];
  /** With an after hook the matched rows are dispatched one by one, which reads and writes another way. */
  for (const followed of [false, true]) for (const capability of ['row locks', 'no row locks', 'no transactions'] as const) {
    // An update that compares is two requests where a plain one is one, so a driver without row locks is not asked for it.
    it.each(DOORS.filter(([how]) => capability === 'row locks' || how !== 'the parent it had, by id'))(`%s: every total is right (${capability}${followed ? ', an after hook' : ''})`, async (_how, work, left) => {
      const s = await scene(capability);
      const after: string[] = [];
      if (followed) for (const event of ['afterUpdate', 'afterDelete']) s.engine.registerHook(event, async (ctx: any) => { after.push(String(ctx.input.id)); }, { object: 'line' });
      s.meanwhile(() => save(s.other, 'm', { shelf: 'y', bin: 'z' }));
      await work(s.engine);
      if (left) expect(s.rowsOf('line').get('m')).toMatchObject(left);
      else expect(s.rowsOf('line').has('m')).toBe(false);
      expect(s.totals()).toEqual(s.right());
      expect(s.totals('bin', 'held')).toEqual(s.right('bin'));
      if (followed) expect(after).toContain('m');
    });
  }

  it.each(DOORS)('%s, in a transaction', async (_how, work) => {
    const s = await scene();
    s.meanwhile(() => save(s.other, 'm', { shelf: 'y' }));
    await s.engine.transaction((context: any) => work(s.engine, { context }));
    expect(s.totals()).toEqual(s.right());
  });

  it('a line that came to match the condition since the hooks is counted out of its parent too', async () => {
    for (const work of [(e: ObjectQL) => saveWhere(e, { batch: 'one' }, { qty: 5 }), (e: ObjectQL) => removeWhere(e, { batch: 'one' })]) {
      const s = await scene();
      s.meanwhile(() => save(s.other, 'k', { batch: 'one', shelf: 'z' }));
      await work(s.engine);
      expect(s.totals()).toEqual(s.right());
    }
  });

  /** One line, and the statement that compares its parent. */
  const COMPARES: ReadonlyArray<[string, Work, { answer: unknown; gone: unknown }]> = [
    ['deleted by id', (e) => remove(e, 'm'), { answer: true, gone: { code: 'RECORD_NOT_FOUND' } }],
    ['deleted by a condition', (e) => removeWhere(e, { id: { $in: ['m'] } }), { answer: 1, gone: 0 }],
    ['saved whole by id', (e) => save(e, 'm', { shelf: 'x', qty: 5 }), { answer: { id: 'm', shelf: 'x', qty: 5 }, gone: null }],
  ];
  it('an update by id of a line that is gone answers null and runs its after hook, as one that names no parent does', async () => {
    for (const data of [{ qty: 5 }, { shelf: 'x', qty: 5 }]) {
      const s = await scene();
      let after = 0;
      s.engine.registerHook('afterUpdate', async () => { after += 1; }, { object: 'line' });
      s.meanwhile(async () => { s.rowsOf('line').delete('m'); });
      expect(await save(s.engine, 'm', data)).toBeNull();
      expect(after).toBe(1);
    }
  });

  for (const then of ['moved again', 'deleted'] as const) {
    it.each(COMPARES)(`%s, and ${then} after the statement that did not find it: at most one more write, one pass of the hooks, the right answer`, async (how, work, { answer, gone }) => {
      const s = await scene();
      const heard: string[] = [];
      // [#47837] With an after hook the save by id holds its line, and its first statement finds it.
      const byId = how === 'saved whole by id';
      for (const event of ['beforeUpdate', 'beforeDelete', ...(byId ? [] : ['afterUpdate']), 'afterDelete']) s.engine.registerHook(event, async (ctx: any) => { heard.push(`${event} ${ctx.input.id}`); }, { object: 'line' });
      s.meanwhile(() => save(s.other, 'm', { shelf: 'y' }));
      s.pause.afterMiss = () => {
        if (then === 'deleted') s.rowsOf('line').delete('m');
        else s.rowsOf('line').set('m', { ...s.rowsOf('line').get('m')!, shelf: 'z' } as Row);
      };
      const done = await work(s.engine).then((value) => value, (error) => ({ code: error.code }));
      if (then === 'deleted') expect(done).toEqual(gone);
      else if (typeof answer === 'object') expect(done).toMatchObject(answer as Row);
      else expect(done).toEqual(answer);
      // By a condition nothing is sent for a line that is gone ([#47657]).
      expect(s.log.filter((entry) => /^(update|delete)/.test(entry))).toHaveLength(then === 'deleted' && gone === 0 ? 1 : 2);
      expect(heard.map((entry) => entry.slice(0, 5))).toEqual(byId || then === 'deleted' ? ['befor'] : ['befor', 'after']);
      // The parent it left last is recomputed by the save that moved it, which is not played here.
      if (then === 'moved again') expect(s.totals()).toMatchObject({ x: s.right().x, z: s.right().z });
    });
  }

  it('saved by a condition with an after hook, no row locks, and moved after the read before the statement: its new parent is visited', async () => {
    const s = await scene('no row locks');
    s.engine.registerHook('afterUpdate', async () => {}, { object: 'line' });
    const find = s.driver.find.bind(s.driver);
    let reads = 0;
    s.driver.find = async (object: string, ...rest: unknown[]) => {
      const rows = await find(object, ...rest);
      if (object === 'line' && ++reads === 2) s.rowsOf('line').set('m', { ...s.rowsOf('line').get('m')!, shelf: 'y' } as Row);
      return rows;
    };
    expect(await saveWhere(s.engine, { id: { $in: ['m'] } }, { qty: 5 })).toBe(1);
    expect(s.rowsOf('line').get('m')).toMatchObject({ shelf: 'y', qty: 5 });
    expect(s.totals()).toEqual(s.right());
  });

  it('a database that counts the changed rows only answers 0 for a line stored as it was: it is saved, and every total is right', async () => {
    // By id the line is compared where no after hook has it held ([#47837]), so a second statement follows. By condition it is held ([#47876]).
    for (const [followed, statements, work] of [[false, 2, (e: ObjectQL) => save(e, 'm', { shelf: 'x', qty: 9 })], [true, 1, (e: ObjectQL) => saveWhere(e, { id: { $in: ['m'] } }, { qty: 9 })]] as const) {
      const s = await scene();
      s.pause.countsChangesOnly = true;
      if (followed) s.engine.registerHook('afterUpdate', async () => {}, { object: 'line' });
      const answer = await work(s.engine);
      if (typeof answer === 'object') expect(answer).toMatchObject({ id: 'm', shelf: 'x', qty: 9 });
      expect(s.rowsOf('line').get('m')).toMatchObject({ shelf: 'x', qty: 9 });
      expect(s.totals()).toEqual(s.right());
      expect(s.log.filter((entry) => entry.startsWith('update'))).toHaveLength(statements);
    }
  });

  it.each(DOORS)('%s, one of its two parents empty before or after the move', async (_how, work) => {
    for (const [before, move] of [[{ bin: null }, { bin: 'y' }], [{ bin: 'x' }, { bin: null }], [{ bin: null }, { shelf: 'y' }]] as const) {
      const s = await scene();
      await save(s.engine, 'm', before);
      s.meanwhile(() => save(s.other, 'm', move));
      await work(s.engine);
      expect(s.totals()).toEqual(s.right());
      expect(s.totals('bin', 'held')).toEqual(s.right('bin'));
    }
  });

  it('a line with an empty parent that nobody moved is found by the first statement', async () => {
    const s = await scene();
    await save(s.engine, 'm', { bin: null });
    s.log.length = 0;
    await remove(s.engine, 'm');
    expect(s.log.filter((entry) => !entry.startsWith('read'))).toEqual(['deleteMany']);
  });

  it('a line that is gone by the time of the delete is not found, and nothing else changes', async () => {
    const s = await scene();
    s.meanwhile(() => remove(s.other, 'm'));
    await expect(remove(s.engine, 'm')).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
    expect(s.totals()).toEqual({ x: 4, y: 1, z: 0 });
  });

  it('a precondition of the caller is judged on the line as it is now', async () => {
    for (const work of [
      (e: ObjectQL, expect: Row) => remove(e, 'm', { expect }), (e: ObjectQL, expect: Row) => save(e, 'm', { shelf: 'x', note: 'n' }, { expect }),
    ]) {
      const s = await scene();
      s.meanwhile(() => save(s.other, 'm', { shelf: 'y' }));
      await work(s.engine, { qty: 9 });
      expect(s.totals()).toEqual(s.right());
      for (const stale of [{ qty: 8 }, { shelf: 'z' }]) {
        const t = await scene();
        t.meanwhile(() => save(t.other, 'm', { shelf: 'y' }));
        await expect(work(t.engine, stale)).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
        expect(t.totals()).toEqual(t.right());
      }
    }
  });

  it('a line moved while the records under it are deleted, where nothing holds it', async () => {
    for (const work of [(e: ObjectQL) => remove(e, 'm'), (e: ObjectQL) => removeWhere(e, { batch: 'one' })]) {
      const s = await scene('no transactions');
      for (const engine of [s.engine, s.other]) engine.registry.registerObject({ name: 'tag', fields: { line: { type: 'master_detail', reference: 'line' } } } as any);
      await s.engine.insert('tag', { id: 't', line: 'm' } as any);
      s.meanwhile(() => save(s.other, 'm', { shelf: 'y' }), 'tag');
      await work(s.engine);
      expect(s.rowsOf('tag').size).toBe(0);
      expect(s.totals()).toEqual(s.right());
    }
  });

  it('updateEach: an entry whose own hook moved the line is written, and every total is right', async () => {
    const s = await scene();
    s.meanwhile(() => save(s.engine, 'm', { shelf: 'y' }));
    await s.engine.updateEach('line', ['m', 'n'].map((id) => ({ where: { id }, data: { qty: 5 } })) as any);
    expect(s.rowsOf('line').get('m')).toMatchObject({ shelf: 'y', qty: 5 });
    expect(s.totals()).toEqual(s.right());
  });

  it('updateEach on an external object: the hook of a later entry moved the line of an earlier one, which is written all the same', async () => {
    const s = await scene();
    const line = structuredClone(OBJECTS.find(({ name }) => name === 'line')!);
    s.engine.registry.registerObject({ ...line, external: { remoteName: 'line', writable: true } } as any);
    s.engine.registerHook('afterUpdate', async () => {}, { object: 'line' });
    let moved = false;
    s.engine.registerHook('beforeUpdate', async (ctx: any) => {
      if (moved || ctx.input.id !== 'n') return;
      moved = true;
      await ctx.api.object('line').update({ id: 'm', shelf: 'y' });
    }, { object: 'line' });
    expect(await s.engine.updateEach('line', ['m', 'n'].map((id) => ({ where: { id }, data: { qty: 5 } })) as any)).toEqual({ changed: 2, unchanged: [] });
    expect(moved).toBe(true);
    expect(s.rowsOf('line').get('m')).toMatchObject({ shelf: 'y', qty: 5 });
    // The total of `y` is not asked: the read before the write was made ahead of that hook, and nothing holds the line.
  });

  it('a delete by a condition of more lines than one statement names', async () => {
    const s = await scene();
    for (let i = 0; i < 1_200; i++) s.rowsOf('line').set(`l_${i}`, { id: `l_${i}`, shelf: i % 2 ? 'y' : 'z', qty: 1, batch: 'many' });
    expect(await removeWhere(s.engine, { batch: 'many' })).toBe(1_200);
    expect(s.log.filter((entry) => entry.startsWith('deleteMany'))).toHaveLength(3);
    expect(s.totals()).toEqual(s.right());
  });
});

describe('[#46847] what it costs', () => {
  const cost = async (work: (engine: ObjectQL) => Promise<unknown>, { capability = 'row locks' as Capability, followed = false } = {}) => {
    const s = await scene(capability);
    if (followed) for (const event of ['afterUpdate', 'afterDelete']) s.engine.registerHook(event, async () => {}, { object: 'line' });
    await work(s.engine);
    const write = s.log.findIndex((entry) => /^(update|delete)/.test(entry));
    return s.log.slice(0, s.log[write + 1] === 'commit' ? write + 2 : write + 1);
  };
  const LOCKED = (begin: string, write: string) => [`begin ${begin}`, 'read locked in unit', `${write} in unit`, 'commit'];

  it.each<[string, (engine: ObjectQL) => Promise<unknown>, Parameters<typeof cost>[1], string[]]>([
    ['delete by id', (e) => remove(e, 'm'), {}, ['read', 'deleteMany']],
    ['delete by id, no row locks', (e) => remove(e, 'm'), { capability: 'no row locks' }, ['read', 'deleteMany']],
    ['one line by a condition, its hooks had it read', (e) => saveWhere(e, { id: { $in: ['m'] } }, { qty: 5 }), { followed: true }, ['read', ...LOCKED('undefined', 'updateMany')]],
    ['one line deleted by a condition, its hooks had it read', (e) => removeWhere(e, { id: { $in: ['m'] } }), { followed: true }, ['read', 'deleteMany']],
    ['two lines by a condition, their hooks had them read', (e) => saveWhere(e, { batch: 'one' }, { qty: 5 }), { followed: true }, ['read', ...LOCKED('undefined', 'updateMany')]],
    ['two lines deleted by a condition, their hooks had them read', (e) => removeWhere(e, { batch: 'one' }), { followed: true }, ['read', ...LOCKED('undefined', 'deleteMany')]],
    ['one line by a condition, its hooks had it read, no row locks', (e) => saveWhere(e, { id: { $in: ['m'] } }, { qty: 5 }), { capability: 'no row locks', followed: true }, ['read', 'read', 'updateMany']],
    ['by a condition, no row locks', (e) => saveWhere(e, { batch: 'one' }, { qty: 5 }), { capability: 'no row locks' }, ['read', 'updateMany']],
  ])('the statements: %s', async (_how, work, options, expected) => {
    expect(await cost(work, options)).toEqual(expected);
  });

  it.each<[string, (engine: ObjectQL) => Promise<unknown>, string[]]>([
    ['an update', (e) => saveWhere(e, { batch: 'one' }, { qty: 5 }), LOCKED('read_committed', 'updateMany')],
    ['an update that names the parent they have', (e) => saveWhere(e, { batch: 'one' }, { shelf: 'x', qty: 5 }), LOCKED('read_committed', 'updateMany')],
    ['a delete', (e) => removeWhere(e, { batch: 'one' }), LOCKED('undefined', 'deleteMany')],
  ])('by a condition without hooks the read is the same one, in a unit with the write: %s', async (_how, work, expected) => {
    expect(await cost(work)).toEqual(expected);
  });

  it('a line that was moved costs the statement that did not find it, and the locked read', async () => {
    const s = await scene();
    s.meanwhile(() => save(s.other, 'm', { shelf: 'y' }));
    await remove(s.engine, 'm');
    expect(s.log.slice(0, s.log.indexOf('commit') + 1)).toEqual(['deleteMany', ...LOCKED('read_committed', 'delete')]);
  });
});

describe('[#47657] a write by condition reaches no row that it does not hold', () => {
  const late = (s: Awaited<ReturnType<typeof scene>>) => { s.pause.afterNote = () => { s.rowsOf('line').set('late', { id: 'late', shelf: 'y', qty: 0, batch: 'none' }); }; };

  it.each<[string, Row, (engine: ObjectQL, options?: Row) => Promise<unknown>]>([
    ['an update', { shelf: 'y', qty: 0 }, (e, o) => saveWhere(e, { batch: 'none' }, { qty: 5 }, o)],
    ['a move', { shelf: 'y', qty: 0 }, (e, o) => saveWhere(e, { batch: 'none' }, { shelf: 'z' }, o)],
    ['a delete', { shelf: 'y', qty: 0 }, (e, o) => removeWhere(e, { batch: 'none' }, o)],
  ])('%s whose locked read found none sends nothing and answers 0; a row that comes to match right then is left', async (_how, left, work) => {
    for (const followed of [false, true]) for (const within of [false, true]) {
      const s = await scene();
      if (followed) for (const event of ['afterUpdate', 'afterDelete']) s.engine.registerHook(event, async () => {}, { object: 'line' });
      late(s);
      expect(await (within ? s.engine.transaction((context: any) => work(s.engine, { context })) : work(s.engine))).toBe(0);
      expect(s.log.filter((entry) => /^(update|delete)/.test(entry))).toEqual([]);
      expect(s.rowsOf('line').get('late')).toMatchObject(left);
      expect(s.totals()).toEqual({ x: 13, y: 1, z: 0 });
    }
  });

  /** The driver's own text (`sql-driver-lock-conflict.ts`); the live test of `@objectstack/rest` holds the two together. */
  const DEADLOCK = 'The database stopped this operation because it and another one were each waiting for a row the other had locked.';
  const conflict = (message: string) => Object.assign(new Error(message), { code: 'LOCK_CONFLICT', status: 409 });
  /** More lines than one statement names, so the condition runs alone. */
  const many = async () => {
    const s = await scene();
    for (let i = 0; i < 501; i++) s.rowsOf('line').set(`l_${i}`, { id: `l_${i}`, shelf: 'y', qty: 1, batch: 'many' });
    return s;
  };
  for (const followed of [false, true]) {
    it(`the unit is run again when the database ended it for another one${followed ? ', an after hook' : ''}: each row counted once, hooks run once`, async () => {
      const s = await many();
      let after = 0;
      if (followed) s.engine.registerHook('afterUpdate', async () => { after += 1; }, { object: 'line' });
      s.pause.refuseMany = [conflict(DEADLOCK), conflict(DEADLOCK)];
      expect(await saveWhere(s.engine, { batch: 'many' }, { qty: 2 })).toBe(501);
      expect(s.log.filter((entry) => entry.startsWith('updateMany'))).toHaveLength(3);
      expect(s.log.filter((entry) => entry === 'rollback')).toHaveLength(2);
      expect(s.totals()).toEqual({ x: 13, y: 1003, z: 0 });
      expect(after).toBe(followed ? 501 : 0);
    });
  }

  for (const followed of [false, true]) {
    it(`a row that the last try did not write is not counted as written${followed ? ', an after hook' : ''}`, async () => {
      const s = await many();
      s.rowsOf('line').set('left', { id: 'left', shelf: 'z', qty: 1, batch: 'many' });
      const after: string[] = [];
      if (followed) s.engine.registerHook('afterUpdate', async (ctx: any) => { after.push(String(ctx.input.id)); }, { object: 'line' });
      // The first try holds it, and it is gone before the second.
      s.pause.refuseMany = [conflict(DEADLOCK)];
      const rollback = s.driver.rollback;
      s.driver.rollback = async () => { await rollback(); s.rowsOf('line').delete('left'); };
      const recomputed: unknown[] = [];
      const recompute = (s.engine as any).recomputeSummaries;
      (s.engine as any).recomputeSummaries = function (...args: any[]) { recomputed.push(...[args[1], args[2]].flat()); return recompute.apply(this, args); };
      expect(await saveWhere(s.engine, { batch: 'many' }, { qty: 2 })).toBe(501);
      expect(recomputed.length).toBeGreaterThanOrEqual(501);
      if (!followed) expect(recomputed.filter((row: any) => row?.shelf === 'z')).toEqual([]);
      expect(after).not.toContain('left');
      expect(s.totals()).toEqual({ x: 13, y: 1003, z: 0 });
    });
  }

  it('it ends after three tries, and is not run again after a lock wait, for another error, or in the transaction of the caller', async () => {
    const tries = async (errors: Error[], within = false) => {
      const s = await many();
      s.pause.refuseMany = errors;
      const work = (options?: Row) => saveWhere(s.engine, { batch: 'many' }, { qty: 2 }, options);
      // What the caller gets is what the driver gave.
      const [refusal] = errors as [Error & { code?: string }];
      await expect(within ? s.engine.transaction((context: any) => work({ context })) : work()).rejects.toMatchObject({ message: refusal.message, ...(refusal.code && { code: refusal.code, status: 409 }) });
      expect(s.totals().y).toBe(1);
      return s.log.filter((entry) => entry.startsWith('updateMany')).length;
    };
    expect(await tries(Array.from({ length: 9 }, () => conflict(DEADLOCK)))).toBe(3);
    expect(await tries([conflict('This operation timed out waiting for a row')])).toBe(1);
    expect(await tries([new Error('disk')])).toBe(1);
    expect(await tries([conflict(DEADLOCK)], true)).toBe(1);
  });
});
