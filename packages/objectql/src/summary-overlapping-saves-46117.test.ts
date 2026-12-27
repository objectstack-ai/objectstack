// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46117] A parent's total agrees with its lines after saves that overlap.
 *
 * A recompute reads the total and then writes it. These tests hold one of the
 * two and let a second save pass, so each order of statements is made, never
 * waited for. The second save runs on an engine of its own over the same rows:
 * another server of the same deployment, which nothing inside one process can
 * hold back.
 *
 * The same on PostgreSQL and MySQL, in transactions too:
 * `packages/rest/src/update-increment-dialects-overlapping-totals.test.ts`.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectQL } from './engine.js';
import { SUMMARY_SETTLE_WRITES, settleTotals, type WrittenTotals } from './summary-recompute-settle.js';
import type { SummaryDescriptor } from './summary-aggregate.js';

type Row = Record<string, any>;

/** One database: its rows, what was written on it, and a place to stop a call. */
function makeDatabase() {
  const stores = new Map<string, Map<string, Row>>();
  const rowsOf = (object: string) => {
    if (!stores.has(object)) stores.set(object, new Map());
    return stores.get(object)!;
  };
  // The three shapes a roll-up asks for: equality, a field's `$in`, and `$and`.
  const matches = (row: Row, where: any): boolean => Object.entries(where ?? {}).every(([key, value]: [string, any]) => {
    if (key === '$and') return value.every((part: any) => matches(row, part));
    if (key.startsWith('$')) throw new Error(`fake driver: unsupported operator ${key}`);
    if (value === null || typeof value !== 'object') return row[key] === value;
    if (Array.isArray(value.$in) && Object.keys(value).length === 1) return value.$in.includes(row[key]);
    throw new Error(`fake driver: unsupported condition on ${key}: ${JSON.stringify(value)}`);
  });
  const writes: Array<[object: string, id: string, data: Row]> = [];
  const reads: string[] = [];
  let made = 0;
  /** Called before a line is read for a total and before a parent is written, with the values already chosen. */
  const pause: { read?: (object: string) => Promise<void> | void; write?: (object: string, data: Row) => Promise<void> | void; written?: (object: string) => void } = {};
  const makeDriver = (): any => ({
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) {
      if (object === 'line' || object === 'task') { await pause.read?.(object); reads.push(object); }
      const rows = [...rowsOf(object).values()].filter((row) => matches(row, ast?.where));
      const page = typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
      return page.map((row) => ({ ...row }));
    },
    async findOne(object: string, ast: any) {
      const row = [...rowsOf(object).values()].find((one) => matches(one, ast?.where));
      return row ? { ...row } : null;
    },
    async create(object: string, data: Row) {
      const row = { ...data, id: data.id ?? `r_${++made}` };
      rowsOf(object).set(row.id, row);
      return { ...row };
    },
    async update(object: string, id: string, data: Row) {
      await pause.write?.(object, data);
      const row = { ...rowsOf(object).get(id), ...data, id };
      rowsOf(object).set(id, row);
      writes.push([object, id, data]);
      pause.written?.(object);
      return { ...row };
    },
    async delete(object: string, id: string) { return rowsOf(object).delete(id); },
    async count(object: string) { return rowsOf(object).size; },
    async bulkCreate(object: string, rows: Row[]) { return Promise.all(rows.map((row) => this.create(object, row))); },
  });
  return { rowsOf, writes, reads, pause, makeDriver };
}

const OBJECTS = [
  { name: 'region', fields: { name: { type: 'text' }, grand: { type: 'summary', summaryOperations: { object: 'shelf', field: 'total', function: 'sum' } } } },
  {
    name: 'shelf',
    fields: {
      name: { type: 'text' }, region: { type: 'lookup', reference: 'region' },
      total: { type: 'summary', summaryOperations: { object: 'line', field: 'qty', function: 'sum' } },
      lines: { type: 'summary', summaryOperations: { object: 'line', function: 'count' } },
    },
  },
  { name: 'line', fields: { shelf: { type: 'master_detail', reference: 'shelf' }, qty: { type: 'number' } } },
  { name: 'task', fields: { up: { type: 'lookup', reference: 'task' }, below: { type: 'summary', summaryOperations: { object: 'task', function: 'count' } } } },
];

describe('[#46117] a roll-up after two saves that overlap', () => {
  let db: ReturnType<typeof makeDatabase>;
  let one: ObjectQL;
  let two: ObjectQL;

  const makeEngine = async (): Promise<ObjectQL> => {
    const engine = new ObjectQL();
    engine.registerDriver(db.makeDriver(), true);
    await engine.init();
    for (const object of OBJECTS) engine.registry.registerObject(structuredClone(object) as any);
    (engine as any).summaryRetryOptions = { sleep: async () => {}, backoffBaseMs: 0 };
    return engine;
  };

  beforeEach(async () => {
    db = makeDatabase();
    one = await makeEngine();
    two = await makeEngine();
    await one.insert('region', { id: 'r1' } as any);
    for (const id of ['s1', 's2']) await one.insert('shelf', { id, region: 'r1' } as any);
    await one.insert('line', [{ id: 'l1', shelf: 's1', qty: 10 }, { id: 'l2', shelf: 's1', qty: 5 }] as any);
    db.writes.length = db.reads.length = 0;
  });

  const shelf = (id = 's1') => db.rowsOf('shelf').get(id)!;
  const written = (field = 'total', object = 'shelf') => db.writes.filter(([o, , data]) => o === object && field in data).map(([, , data]) => data[field]);

  /** Run `first` until it is about to do `step`; then all of `second`; then let `first` go on. */
  const passing = async (step: 'read' | 'write', object: string, first: () => Promise<unknown>, second: () => Promise<unknown>, skip = 0) => {
    let arrived: () => void = () => {};
    let goOn: () => void = () => {};
    const there = new Promise<void>((resolve) => { arrived = resolve; });
    const free = new Promise<void>((resolve) => { goOn = resolve; });
    let calls = 0;
    db.pause[step] = (o: string) => {
      if (o !== object || calls++ < skip) return undefined;
      db.pause[step] = undefined;
      arrived();
      return free;
    };
    const running = first();
    await there;
    await second();
    goOn();
    await running;
  };

  it('the older total, stored last, is written over', async () => {
    await passing('write', 'shelf',
      () => one.update('line', { id: 'l1', qty: 6 } as any),
      () => two.update('line', { id: 'l2', qty: 0 } as any));
    // The first save read 6 + 5 and waits. The second reads 6 + 0 and stores 6. Then the first stores its 11.
    expect(written()).toEqual([6, 11, 6]);
    expect(shelf()).toMatchObject({ total: 6, lines: 2 });
    expect(db.rowsOf('region').get('r1')).toMatchObject({ grand: 6 });
  });

  it.each<[string, (engine: ObjectQL) => Promise<unknown>, (engine: ObjectQL) => Promise<unknown>, Row, Row]>([
    ['two inserts', (e) => e.insert('line', { shelf: 's1', qty: 1 } as any), (e) => e.insert('line', { shelf: 's1', qty: 2 } as any), { total: 18, lines: 4 }, { total: 0, lines: 0 }],
    ['two deletes', (e) => e.delete('line', { where: { id: 'l1' } } as any), (e) => e.delete('line', { where: { id: 'l2' } } as any), { total: 0, lines: 0 }, { total: 0, lines: 0 }],
    ['a line that moves to another parent, and an insert', (e) => e.update('line', { id: 'l1', shelf: 's2' } as any), (e) => e.insert('line', { shelf: 's1', qty: 2 } as any), { total: 7, lines: 2 }, { total: 10, lines: 1 }],
    ['two lines that move to one other parent', (e) => e.update('line', { id: 'l1', shelf: 's2' } as any), (e) => e.update('line', { id: 'l2', shelf: 's2' } as any), { total: 0, lines: 0 }, { total: 15, lines: 2 }],
    ['a batch of lines, and an insert', (e) => e.insert('line', [{ shelf: 's1', qty: 1 }, { shelf: 's2', qty: 1 }] as any), (e) => e.insert('line', { shelf: 's2', qty: 2 } as any), { total: 16, lines: 3 }, { total: 3, lines: 2 }],
    ['a deferred batch, and an insert', (e) => e.deferSummaryRecompute(async () => { await e.update('line', { id: 'l1', qty: 1 } as any); await e.update('line', { id: 'l2', qty: 1 } as any); }), (e) => e.insert('line', { shelf: 's1', qty: 2 } as any), { total: 4, lines: 3 }, { total: 0, lines: 0 }],
  ])('%s: both parents and the total over them agree with the lines', async (_name, first, second, s1, s2) => {
    await passing('write', 'shelf', () => first(one), () => second(two));
    expect(shelf('s1')).toMatchObject(s1);
    if (s2.lines > 0) expect(shelf('s2')).toMatchObject(s2);
    expect(db.rowsOf('region').get('r1')!.grand).toBe(s1.total + s2.total);
  });

  it('a total over a total: two saves under two parents of one grandparent', async () => {
    await passing('write', 'region',
      () => one.insert('line', { shelf: 's1', qty: 1 } as any),
      () => two.insert('line', { shelf: 's2', qty: 2 } as any));
    expect([shelf('s1').total, shelf('s2').total]).toEqual([16, 2]);
    expect(db.rowsOf('region').get('r1')).toMatchObject({ grand: 18 });
  });

  it('a roll-up over its own object', async () => {
    await one.insert('task', { id: 'top' } as any);
    await passing('write', 'task',
      () => one.insert('task', { up: 'top' } as any),
      () => two.insert('task', { up: 'top' } as any));
    expect(db.rowsOf('task').get('top')).toMatchObject({ below: 2 });
  });

  it('a save that meets no other writes the parent once, runs its hooks once, and reads each total once more', async () => {
    let hooks = 0;
    for (const event of ['beforeUpdate', 'afterUpdate']) one.registerHook(event, async () => { hooks += 1; }, { object: 'shelf' });
    await one.update('line', { id: 'l1', qty: 6 } as any);
    expect(db.writes.map(([object]) => object)).toEqual(['line', 'shelf', 'region']);
    expect(hooks).toBe(2);
    // Two roll-ups over the same lines, one question (#46215): asked before the write, and once after it.
    expect(db.reads).toEqual(['line', 'line']);
  });

  it('one that finds the total moved leaves it to the save that has written it since', async () => {
    // The first save has written, and is about to read again; the second runs whole in between.
    await passing('read', 'line',
      () => one.update('line', { id: 'l1', qty: 6 } as any),
      () => two.update('line', { id: 'l2', qty: 0 } as any), 1);
    expect(written(), 'the first writes nothing more').toEqual([11, 6]);
    expect(shelf()).toMatchObject({ total: 6 });
  });

  it('writes only the total that moved, on the parent it moved on, and the hooks see that change', async () => {
    const seen: Row[] = [];
    one.registerHook('afterUpdate', async (ctx: any) => { seen.push({ id: ctx.input.id, was: ctx.previous.total, is: ctx.result.total }); }, { object: 'shelf' });
    await passing('write', 'shelf',
      () => one.insert('line', [{ shelf: 's1', qty: 1 }, { shelf: 's2', qty: 1 }] as any),
      () => two.update('line', { id: 'l1', qty: 0 } as any));
    expect(seen).toEqual([{ id: 's1', was: 15, is: 16 }, { id: 's2', was: 0, is: 1 }, { id: 's1', was: 16, is: 6 }]);
    expect(Object.keys(db.writes.filter(([object]) => object === 'shelf').at(-1)![2])).not.toContain('lines');
  });

  it('a parent that is removed in between has no total to keep', async () => {
    await passing('read', 'line',
      () => one.update('line', { id: 'l1', qty: 6 } as any),
      async () => { db.rowsOf('line').get('l1')!.shelf = 's2'; db.rowsOf('shelf').delete('s1'); }, 1);
    expect(db.rowsOf('shelf').has('s1')).toBe(false);
  });

  it('a total that never stands is reported as a recompute that failed, and the line is written', async () => {
    db.pause.written = (object) => { if (object === 'shelf') db.rowsOf('line').get('l2')!.qty += 1; };
    await expect(one.update('line', { id: 'l1', qty: 6 } as any)).rejects.toMatchObject({
      code: 'ERR_SUMMARY_RECOMPUTE',
      failures: [{ childObject: 'line', parentObject: 'shelf', parentId: 's1', field: 'total' }],
      written: { id: 'l1', qty: 6 },
    });
    expect(written()).toHaveLength(SUMMARY_SETTLE_WRITES + 1);
  });

  it('a total that cannot be read again is reported, never taken for right', async () => {
    let reads = 0;
    db.pause.read = () => { if (++reads > 1) throw new Error('no answer'); };
    await expect(one.update('line', { id: 'l1', qty: 6 } as any)).rejects.toMatchObject({
      code: 'ERR_SUMMARY_RECOMPUTE',
      failures: [{ field: 'total', error: { message: 'no answer' } }, { field: 'lines', error: { message: 'no answer' } }],
    });
  });

  describe('two totals that differ in the last digits of a double', () => {
    const desc = { parentObject: 'shelf', summaryField: 'total', childObject: 'line', fkField: 'shelf', fn: 'sum' } as SummaryDescriptor;
    /** Settle a total written as `first`, with `answers` read after each write, the last one from then on. */
    const settled = async (first: number, answers: number[]) => {
      let stored = first;
      let reads = 0;
      const failed: unknown[] = [];
      const parent: WrittenTotals = { parentObject: 'shelf', parentId: 's1', totals: new Map([[desc, first]]), answered: { total: first } };
      await settleTotals([parent], {
        read: async () => new Map([[desc, new Map([['s1', answers[Math.min(reads++, answers.length - 1)]]])]]),
        stored: async () => ({ total: stored }),
        write: async (_object, _id, fields) => { stored = fields.total as number; return { ...fields }; },
        failed: (_parent, _desc, error) => failed.push(error),
      });
      expect(failed).toEqual([]);
      return { stored, reads };
    };

    it('a cent of a very large total is written', async () => {
      expect(await settled(1_000_000_000_000, [1_000_000_000_000.01])).toEqual({ stored: 1_000_000_000_000.01, reads: 2 });
    });

    it('a sum that comes back another way at every read is settled', async () => {
      const { reads } = await settled(0.3, Array.from({ length: 50 }, (_, i) => (i % 2 ? 0.3 : 0.30000000000000004)));
      expect(reads).toBe(4);
    });
  });
});
