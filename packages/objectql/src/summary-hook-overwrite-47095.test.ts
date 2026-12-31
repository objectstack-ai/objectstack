// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47095] A hook of the parent does not change the total the engine stores.
 *
 * A child changes, and the engine writes the parent's new total. That write runs
 * the parent's hooks, and what one of them left on the roll-up used to be stored:
 * wrong until the next change of a child, and carried into every total above.
 * The engine's value stands now, as it does for a stored computed field.
 *
 * [#47162] So it does on every other write of a stored parent, and no other
 * application code stores a total either: the last block, below.
 *
 * Each case compares the stored rows with those of the same change with no hook.
 * The same on SQLite, PostgreSQL and MySQL, for `updateEach`:
 * `packages/rest/src/update-each-dialects-one-sum-46908.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appAuthoredSystemContext } from '@objectstack/core';
import { ObjectQL } from './engine.js';
import { appCodeRollUpWarning } from './app-code-roll-up.js';
import { bindHooksToEngine } from './hook-binder.js';
import { backfillSummaryNulls } from './summary-backfill.js';
import { readonlyStripWarning } from './validation/rule-validator.js';

type Row = Record<string, any>;
type Hook = (ctx: any) => Promise<void> | void;

function makeDatabase() {
  const stores = new Map<string, Map<string, Row>>();
  const rowsOf = (object: string) => {
    if (!stores.has(object)) stores.set(object, new Map());
    return stores.get(object)!;
  };
  const matches = (row: Row, where: any): boolean => Object.entries(where ?? {}).every(([key, value]: [string, any]) => {
    if (key === '$and') return value.every((part: any) => matches(row, part));
    if (key.startsWith('$')) throw new Error(`fake driver: unsupported operator ${key}`);
    if (value === null || typeof value !== 'object') return row[key] === value;
    if (Array.isArray(value.$in) && Object.keys(value).length === 1) return value.$in.includes(row[key]);
    throw new Error(`fake driver: unsupported condition on ${key}: ${JSON.stringify(value)}`);
  });
  const calls: string[] = [];
  let made = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) {
      calls.push(`find ${object}`);
      const rows = [...rowsOf(object).values()].filter((row) => matches(row, ast?.where));
      return (typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((row) => ({ ...row }));
    },
    async findOne(object: string, ast: any) {
      calls.push(`findOne ${object}`);
      const row = [...rowsOf(object).values()].find((one) => matches(one, ast?.where));
      return row ? { ...row } : null;
    },
    async create(object: string, data: Row) {
      calls.push(`create ${object}`);
      const row = { ...data, id: data.id ?? `r_${++made}` };
      rowsOf(object).set(row.id, row);
      return { ...row };
    },
    async update(object: string, id: string, data: Row) {
      calls.push(`update ${object}`);
      const row = { ...rowsOf(object).get(id), ...data, id };
      rowsOf(object).set(id, row);
      return { ...row };
    },
    async updateMany(object: string, ast: any, data: Row) {
      calls.push(`updateMany ${object}`);
      const rows = [...rowsOf(object).values()].filter((row) => matches(row, ast?.where));
      for (const row of rows) rowsOf(object).set(row.id, { ...row, ...data });
      return rows.length;
    },
    async delete(object: string, id: string) { calls.push(`delete ${object}`); return rowsOf(object).delete(id); },
    async count(object: string) { return rowsOf(object).size; },
    async bulkCreate(object: string, rows: Row[]) { return Promise.all(rows.map((row) => this.create(object, row))); },
  };
  return { rowsOf, calls, driver };
}

const rollUp = (object: string, fn: string, relationshipField: string, field?: string) =>
  ({ type: 'summary', summaryOperations: { object, function: fn, relationshipField, ...(field ? { field } : {}) } });
const OBJECTS = [
  { name: 'region', fields: { grand: rollUp('shelf', 'sum', 'region', 'total') } },
  {
    name: 'shelf',
    fields: {
      note: { type: 'text' }, region: { type: 'lookup', reference: 'region' },
      total: rollUp('line', 'sum', 'shelf', 'amount'), peak: rollUp('line', 'max', 'shelf', 'amount'),
      // Over other rows than the lines, so a line's recompute does not carry it.
      tasks: rollUp('task', 'count', 'shelf'),
    },
  },
  { name: 'line', fields: { shelf: { type: 'lookup', reference: 'shelf' }, amount: { type: 'number' } } },
  { name: 'task', fields: { shelf: { type: 'lookup', reference: 'shelf' } } },
];
const SYS = { context: { isSystem: true } } as any;
const USER = { context: { userId: 'u1' } } as any;

/** The changes of a child, one for each way the engine recomputes the parent. */
const CHANGES: Array<[title: string, change: (engine: any) => Promise<unknown>]> = [
  ['an insert', (e) => e.insert('line', { id: 'l9', shelf: 's1', amount: 5 }, USER)],
  ['an insert of many', (e) => e.insert('line', [{ id: 'l8', shelf: 's1', amount: 5 }, { id: 'l9', shelf: 's2', amount: 6 }], USER)],
  ['an update', (e) => e.update('line', { id: 'l1', amount: 11 }, USER)],
  ['a delete', (e) => e.delete('line', { where: { id: 'l1' }, ...USER })],
  ['a move from one parent to another', (e) => e.update('line', { id: 'l1', shelf: 's2' }, USER)],
  ['an update by condition', (e) => e.update('line', { amount: 3 }, { ...USER, where: { shelf: 's1' }, multi: true })],
  ['`updateEach`', (e) => e.updateEach('line', [{ where: { id: 'l1' }, data: { amount: 2 } }, { where: { id: 'l2' }, data: { amount: 2 } }], USER)],
  ['several writes whose totals are stored once at the end', (e) => e.deferSummaryRecompute(async () => {
    await e.update('line', { id: 'l1', amount: 2 }, USER);
    await e.update('line', { id: 'l2', shelf: 's2' }, USER);
  })],
];

const total999: Hook = (ctx) => { ctx.input.data.total = 999; };
const note: Hook = (ctx) => { ctx.input.data.note = 'kept'; };
/** `same` is the hook whose stored rows are the expected ones, where that is not a hook that does nothing. */
const HOOKS: Array<[title: string, hook: Hook, priority?: number, same?: Hook]> = [
  ['sets a constant', total999],
  ['sets a constant, ahead of every other hook', total999, 1],
  ['sets a constant, after every other hook', total999, 9000],
  ['changes the engine\'s value', (ctx) => { ctx.input.data.total *= 1.1; }],
  ['replaces the payload', (ctx) => { ctx.input.data = { ...ctx.input.data, total: 999, peak: 999 }; }],
  ['removes the total', (ctx) => { delete ctx.input.data.total; }],
  ['sets a roll-up over other rows', (ctx) => { ctx.input.data.tasks = 77; }],
  ['hands back a frozen payload with another field changed', (ctx) => { ctx.input.data = Object.freeze({ ...ctx.input.data, note: 'kept' }); }, undefined, note],
  ['changes another field and freezes the payload it got', (ctx) => { note(ctx); Object.freeze(ctx.input.data); }, undefined, note],
];

describe('[#47095] a hook of the parent that writes over a roll-up on its recompute', () => {
  let db: ReturnType<typeof makeDatabase>;
  let engine: any;

  const boot = async (objects: readonly any[] = OBJECTS) => {
    db = makeDatabase();
    engine = new ObjectQL();
    engine.registerDriver(db.driver, true);
    await engine.init();
    for (const object of objects) engine.registry.registerObject(structuredClone(object));
    await engine.insert('region', { id: 'r1' }, SYS);
    for (const id of ['s1', 's2']) await engine.insert('shelf', { id, region: 'r1' }, SYS);
    await engine.insert('line', [{ id: 'l1', shelf: 's1', amount: 10 }, { id: 'l2', shelf: 's1', amount: 20 }, { id: 'l3', shelf: 's2', amount: 10 }], SYS);
    await engine.insert('task', { id: 't1', shelf: 's1' }, SYS);
    db.calls.length = 0;
  };
  const beforeUpdate = (hook: Hook, priority?: number) =>
    engine.registerHook('beforeUpdate', async (ctx: any) => { await hook(ctx); }, { object: 'shelf', ...(priority ? { priority } : {}) });
  const stored = () => JSON.parse(JSON.stringify(['region', 'shelf'].map((object) =>
    [...db.rowsOf(object).values()].map(({ updated_at: _a, created_at: _c, ...row }) => row).sort((a, b) => (a.id < b.id ? -1 : 1)))));

  /** What `change` stores and sends with no hook but `same`, one that does nothing by default, and with `hook`. */
  const withAndWithout = async (change: (engine: any) => Promise<unknown>, hook: Hook, priority?: number, objects?: readonly any[], same: Hook = () => {}) => {
    const run = async (one: Hook, at?: number) => {
      await boot(objects);
      beforeUpdate(one, at);
      await change(engine);
      return { rows: stored(), calls: [...db.calls] };
    };
    const without = await run(same);
    return { without, with: await run(hook, priority) };
  };

  beforeEach(() => boot());

  describe.each(HOOKS)('that %s', (_title, hook, priority, same) => {
    it.each(CHANGES)('changes no total that is stored: %s', async (_change, change) => {
      const runs = await withAndWithout(change, hook, priority, undefined, same);
      expect(runs.with.rows).toEqual(runs.without.rows);
      // Nothing is read or written for it.
      expect(runs.with.calls).toEqual(runs.without.calls);
      if (same) expect(db.rowsOf('shelf').get('s1')!.note).toBe('kept');
    });
  });

  it('the total above is the sum of the engine\'s totals, not of the hook\'s value', async () => {
    beforeUpdate(total999);
    await engine.insert('line', { shelf: 's1', amount: 5 }, USER);
    expect(db.rowsOf('shelf').get('s1')!.total).toBe(35);
    expect(db.rowsOf('region').get('r1')!.grand).toBe(45);
  });

  it('the hook reads the engine\'s total, and every other field it writes is stored', async () => {
    const read: unknown[] = [];
    beforeUpdate((ctx) => {
      read.push(ctx.input.data.total);
      ctx.input.data.note = `${ctx.input.data.total} in all`;
      ctx.input.data.total = 999;
    });
    await engine.update('line', { id: 'l1', amount: 11 }, USER);
    expect(read).toEqual([31]);
    expect(db.rowsOf('shelf').get('s1')).toMatchObject({ total: 31, note: '31 in all' });
  });

  it('a stored computed field and a validation rule read the engine\'s total', async () => {
    const objects = OBJECTS.map((object) => (object.name !== 'shelf' ? object : {
      ...object,
      fields: { ...object.fields, twice: { type: 'number', expression: 'record.total * 2' } },
      validations: [{ type: 'script', name: 'limit', message: 'over the limit', severity: 'error', condition: 'record.total > 100' }],
    }));
    const runs = await withAndWithout(CHANGES[0]![1], total999, undefined, objects);
    expect(runs.with.rows).toEqual(runs.without.rows);
    expect(db.rowsOf('shelf').get('s1')).toMatchObject({ total: 35, twice: 70 });
    // And it cannot be passed by a hook that sets a smaller one.
    await boot(objects);
    beforeUpdate((ctx) => { if ('total' in ctx.input.data) ctx.input.data.total = 1; });
    await expect(engine.insert('line', { shelf: 's1', amount: 500 }, USER)).rejects.toMatchObject({ code: 'ERR_SUMMARY_RECOMPUTE' });
    expect(db.rowsOf('shelf').get('s1')!.total).toBe(30);
  });

  it('nothing is reported: the caller of the child\'s write sent no value for the roll-up', async () => {
    const dropped: unknown[] = [];
    beforeUpdate(total999);
    await engine.update('line', { id: 'l1', amount: 11 }, { ...USER, onFieldsDropped: (event: unknown) => { dropped.push(event); } });
    expect(dropped).toEqual([]);
    // Nor refused, for a caller that asks for a refusal of every dropped field.
    await engine.update('line', { id: 'l1', amount: 12 }, { ...USER, strictReadonlyWrites: true });
    expect(db.rowsOf('shelf').get('s1')!.total).toBe(32);
  });

  it('an ordinary write of the parent is as before: the caller\'s total is dropped and reported', async () => {
    const dropped: unknown[] = [];
    await engine.update('shelf', { id: 's1', note: 'x', total: 5 }, { ...USER, onFieldsDropped: (event: unknown) => { dropped.push(event); } });
    expect(db.rowsOf('shelf').get('s1')).toMatchObject({ total: 30, note: 'x' });
    expect(dropped).toEqual([{ object: 'shelf', fields: ['total'], reason: 'readonly' }]);
  });

  /**
   * [#47162] The same on every other write of a stored parent. The one value of
   * a roll-up that is not the engine's is one that system code sent itself.
   */
  describe('[#47162] on a write of the parent that is no recompute', () => {
    const WRITES: Array<[title: string, write: (engine: any) => Promise<unknown>]> = [
      ['an edit by a person', (e) => e.update('shelf', { id: 's1', note: 'x' }, USER)],
      ['an edit that sends the total along', (e) => e.update('shelf', { id: 's1', note: 'x', total: 5 }, USER)],
      ['an edit by the system', (e) => e.update('shelf', { id: 's1', note: 'x' }, SYS)],
      ['a system write that sends a total', (e) => e.update('shelf', { id: 's1', note: 'x', total: 5 }, SYS)],
      ['an update by condition', (e) => e.update('shelf', { note: 'x' }, { ...USER, where: { region: 'r1' }, multi: true })],
      ['a system update by condition that sends a total', (e) => e.update('shelf', { note: 'x', total: 5 }, { ...SYS, where: { region: 'r1' }, multi: true })],
      ['`updateEach`', (e) => e.updateEach('shelf', [{ where: { id: 's1' }, data: { note: 'x' } }, { where: { id: 's2' }, data: { note: 'y' } }], USER)],
      ['a batch with a change of a child', (e) => e.deferSummaryRecompute(async () => {
        await e.update('shelf', { id: 's1', note: 'x' }, USER);
        await e.update('line', { id: 'l1', amount: 2 }, USER);
        await e.update('shelf', { id: 's1', note: 'z' }, USER);
      })],
    ];

    // Less the hooks that freeze the payload: the engine cannot hand a caller's own value back to one.
    describe.each(HOOKS.filter(([, , , same]) => !same))('a hook that %s', (_title, hook, priority) => {
      it.each(WRITES)('changes no total that is stored: %s', async (_write, write) => {
        const runs = await withAndWithout(write, hook, priority);
        expect(runs.with.rows).toEqual(runs.without.rows);
        // No read of the children, and no other statement, is added for it.
        expect(runs.with.calls).toEqual(runs.without.calls);
      });
    });

    it('a hook that hands back a frozen payload with another total', async () => {
      beforeUpdate((ctx) => { ctx.input.data = Object.freeze({ ...ctx.input.data, note: 'kept', total: 999 }); });
      await engine.update('shelf', { id: 's1', note: 'x' }, USER);
      expect(db.rowsOf('shelf').get('s1')).toMatchObject({ total: 30, note: 'kept' });
    });

    it('stores the total that system code sends, on one record and on many', async () => {
      await engine.update('shelf', { id: 's1', total: 5 }, SYS);
      expect(db.rowsOf('shelf').get('s1')!.total).toBe(5);
      await engine.update('shelf', { total: 6 }, { ...SYS, where: { region: 'r1' }, multi: true });
      expect([...db.rowsOf('shelf').values()].map((row) => row.total)).toEqual([6, 6]);
    });

    it('leaves the value that a beforeInsert hook sets on the creation of a parent, and keeps it on an edit', async () => {
      engine.registerHook('beforeInsert', async (ctx: any) => { ctx.input.data.total = 99; }, { object: 'shelf' });
      beforeUpdate(total999);
      await engine.insert('shelf', { id: 's3' }, USER);
      expect(db.rowsOf('shelf').get('s3')!.total).toBe(99);
      await engine.update('shelf', { id: 's3', note: 'x' }, USER);
      expect(db.rowsOf('shelf').get('s3')).toMatchObject({ total: 99, note: 'x' });
    });

    it('a caller\'s total is dropped, reported and refused as with no hook', async () => {
      beforeUpdate(total999);
      const dropped: unknown[] = [];
      await engine.update('shelf', { id: 's1', note: 'x', total: 5 }, { ...USER, onFieldsDropped: (event: unknown) => { dropped.push(event); } });
      expect(db.rowsOf('shelf').get('s1')).toMatchObject({ total: 30, note: 'x' });
      expect(dropped).toEqual([{ object: 'shelf', fields: ['total'], reason: 'readonly' }]);
      await expect(engine.update('shelf', { id: 's1', note: 'y', total: 5 }, { ...USER, strictReadonlyWrites: true }))
        .rejects.toMatchObject({ code: 'ERR_READONLY_FIELD_REJECTED' });
      expect(db.rowsOf('shelf').get('s1')!.note).toBe('x');
      // The hook's own value is no field the caller sent.
      dropped.length = 0;
      await engine.update('shelf', { id: 's1', note: 'z' }, { ...USER, strictReadonlyWrites: true, onFieldsDropped: (event: unknown) => { dropped.push(event); } });
      expect(dropped).toEqual([]);
    });

    it('the log line for the caller\'s total does not name a hook as the way to write it', async () => {
      beforeUpdate(total999);
      const warn = vi.spyOn(engine.logger, 'warn').mockImplementation(() => {});
      await engine.update('shelf', { id: 's1', note: 'x', total: 5 }, USER);
      expect(warn.mock.calls.map(([line]) => line)).toEqual([readonlyStripWarning('total', 'shelf', { preserveAuditApplies: true, rollUp: true })]);
    });

    it('a stored computed field, a validation rule and the total above read the stored total', async () => {
      const objects = OBJECTS.map((object) => (object.name !== 'shelf' ? object : {
        ...object,
        fields: { ...object.fields, twice: { type: 'number', expression: 'record.total * 2' } },
        validations: [{ type: 'script', name: 'limit', message: 'over the limit', severity: 'error', condition: 'record.total > 100' }],
      }));
      await boot(objects);
      beforeUpdate(total999);
      await engine.update('shelf', { id: 's1', note: 'x' }, USER);
      expect(db.rowsOf('shelf').get('s1')).toMatchObject({ total: 30, twice: 60, note: 'x' });
      expect(db.rowsOf('region').get('r1')!.grand).toBe(40);
    });

    it('the backfill of empty totals stores the sum', async () => {
      db.rowsOf('shelf').get('s1')!.total = null;
      beforeUpdate(total999);
      const report = await backfillSummaryNulls(engine, { info() {}, warn() {} }, { apply: true, objects: ['shelf'] });
      expect(report).toMatchObject({ filled: 1, failures: [] });
      expect(db.rowsOf('shelf').get('s1')!.total).toBe(30);
    });
  });
});

/**
 * [#47162] The ruling 「应用代码都不能改」 (2026-12-30): on an update of a stored
 * record, no hook, flow, action or job stores a value of its own in a roll-up,
 * though each writes with a system context. The writes below carry the contexts
 * those really run under. The sandboxed bodies, a job run and a flow run are
 * driven in `packages/runtime` and `packages/services/service-automation`.
 */
describe('[#47162] application code that writes a roll-up with a system context', () => {
  let db: ReturnType<typeof makeDatabase>;
  let engine: any;
  beforeEach(async () => {
    db = makeDatabase();
    engine = new ObjectQL();
    engine.registerDriver(db.driver, true);
    await engine.init();
    for (const object of OBJECTS) engine.registry.registerObject(structuredClone(object));
    await engine.insert('region', { id: 'r1' }, SYS);
    for (const id of ['s1', 's2']) await engine.insert('shelf', { id, region: 'r1' }, SYS);
    await engine.insert('line', [{ id: 'l1', shelf: 's1', amount: 10 }, { id: 'l2', shelf: 's1', amount: 20 }, { id: 'l3', shelf: 's2', amount: 10 }], SYS);
    db.calls.length = 0;
  });
  const shelf = (id = 's1') => db.rowsOf('shelf').get(id)!;
  const totals = () => [shelf('s1').total, shelf('s2').total];

  const WRITERS: Array<[title: string, context: any, writer: 'hook' | 'action' | 'job' | 'flow']> = [
    ['a hook', appAuthoredSystemContext('hook', { userId: 'u1' }), 'hook'],
    ['an action', appAuthoredSystemContext('action', { userId: 'u1' }), 'action'],
    ['a job', appAuthoredSystemContext('job'), 'job'],
    ['a flow', { isSystem: true, flowRunId: 'run_1' }, 'flow'],
  ];
  /** Each door an application reaches the engine by, with what it sends beside the total. */
  const DOORS: Array<[title: string, write: (context: any, options: any) => Promise<unknown>, many?: true]> = [
    ['by id', (context, options) => engine.update('shelf', { id: 's1', note: 'x', total: 999 }, { ...options, context })],
    ['by id in `where`', (context, options) => engine.update('shelf', { note: 'x', total: 999 }, { ...options, where: { id: 's1' }, context })],
    ['by condition', (context, options) => engine.update('shelf', { note: 'x', total: 999 }, { ...options, where: { region: 'r1' }, multi: true, context }), true],
  ];

  describe.each(WRITERS)('%s', (_title, context, writer) => {
    it.each(DOORS)('%s: the total stays, the rest is stored, and the drop is reported and logged', async (_door, write, many) => {
      const dropped: unknown[] = [];
      const warn = vi.spyOn(engine.logger, 'warn').mockImplementation(() => {});
      await write(context, { onFieldsDropped: (event: unknown) => { dropped.push(event); } });
      expect(totals()).toEqual([30, 10]);
      expect([shelf('s1').note, shelf('s2').note]).toEqual(['x', many ? 'x' : undefined]);
      expect(dropped).toEqual([{ object: 'shelf', fields: ['total'], reason: 'readonly' }]);
      expect(warn.mock.calls.map(([line]) => line)).toEqual([appCodeRollUpWarning('total', 'shelf', writer, false)]);
    });

    it.each(DOORS)('%s: refused as a whole under strictReadonlyWrites', async (_door, write) => {
      vi.spyOn(engine.logger, 'warn').mockImplementation(() => {});
      await expect(write(context, { strictReadonlyWrites: true })).rejects.toMatchObject({
        code: 'ERR_READONLY_FIELD_REJECTED', fields: ['total'], drops: [{ object: 'shelf', fields: ['total'], reason: 'readonly' }],
      });
      expect(shelf()).toMatchObject({ total: 30 });
      expect(shelf().note).toBeUndefined();
      expect(db.calls.filter((call) => call.startsWith('update'))).toEqual([]);
    });

    it('`updateEach`, a batch, and the api it is handed', async () => {
      await engine.updateEach('shelf', [{ where: { id: 's1' }, data: { note: 'a', total: 999 } }, { where: { id: 's2' }, data: { note: 'b', total: 998 } }], { context });
      expect(totals()).toEqual([30, 10]);
      await engine.deferSummaryRecompute(async () => {
        await engine.update('shelf', { id: 's1', total: 999 }, { context });
        await engine.update('line', { id: 'l1', amount: 11 }, { context });
        await engine.update('shelf', { id: 's1', note: 'c', total: 999 }, { context });
      });
      expect(totals()).toEqual([31, 10]);
      const api = engine.createContext(context);
      for (const one of [api, api.sudo()]) {
        await one.object('shelf').update({ id: 's1', total: 999 });
        await one.object('shelf').updateById('s1', { total: 999 });
        await one.object('shelf').updateEach([{ where: { id: 's1' }, data: { total: 999 } }]);
      }
      expect(totals()).toEqual([31, 10]);
      expect([shelf('s1').note, shelf('s2').note]).toEqual(['c', 'b']);
    });

    it('a change of a line it makes still moves the total, and the total above', async () => {
      await engine.update('line', { id: 'l1', amount: 15 }, { context });
      expect(shelf().total).toBe(35);
      expect(db.rowsOf('region').get('r1')!.grand).toBe(45);
    });

    it('keeps the value it creates a record with, and sends as many statements as without the total', async () => {
      await engine.insert('shelf', { id: 's3', total: 7 }, { context });
      expect(shelf('s3').total).toBe(7);
      const sent = async (data: Row) => { db.calls.length = 0; await engine.update('shelf', { id: 's1', ...data }, { context }); return [...db.calls]; };
      const without = await sent({ note: 'p' });
      expect(await sent({ note: 'q', total: 999 })).toEqual(without);
      // Nothing else was sent: nothing is written.
      expect((await sent({ total: 999 })).filter((call) => call.startsWith('update'))).toEqual([]);
    });
  });

  describe('a bound hook of the parent, through `ctx.api`', () => {
    const bind = (hook: Row, write: (api: any) => Promise<unknown>) => {
      let inside = false;
      bindHooksToEngine(engine, [{
        name: 'own_total', object: 'shelf', events: ['afterUpdate'], ...hook,
        handler: async (ctx: any) => {
          if (inside) return;
          inside = true;
          try { await write(ctx.api); } finally { inside = false; }
        },
      } as any], { packageId: 'app:test' });
    };
    const own = (api: any) => api.object('shelf').update({ id: 's1', note: 'hook', total: 999 });
    const TRIGGERS: Array<[title: string, total: number, trigger: () => Promise<unknown>]> = [
      ['a person changes a line', 35, () => engine.update('line', { id: 'l1', amount: 15 }, USER)],
      ['a person edits the parent', 30, () => engine.update('shelf', { id: 's1', region: 'r1' }, USER)],
      ['the system edits the parent', 30, () => engine.update('shelf', { id: 's1', region: 'r1' }, SYS)],
      ['a historical import writes the parent', 30, () => engine.update('shelf', { id: 's1', region: 'r1' }, { context: { isSystem: true, preserveAudit: true, skipStateMachine: true } })],
      ['a flow edits the parent', 30, () => engine.update('shelf', { id: 's1', region: 'r1' }, { context: { isSystem: true, flowRunId: 'run_1' } })],
    ];
    const HOOK_FORMS: Array<[title: string, hook: Row, write: (api: any) => Promise<unknown>]> = [
      ['with no `runAs`', {}, own],
      ['with `runAs: \'system\'`', { runAs: 'system' }, own],
      ['through `sudo()`', {}, (api) => own(api.sudo())],
    ];
    describe.each(HOOK_FORMS)('%s', (_form, hook, write) => {
      it.each(TRIGGERS)('%s: the total is the sum of the lines', async (_trigger, total, trigger) => {
        bind(hook, write);
        await trigger();
        expect(shelf()).toMatchObject({ total, note: 'hook' });
      });
    });

    it.each([['with no `runAs`', {}], ['with `runAs: \'system\'`', { runAs: 'system' }]])('%s: application code\'s options are taken by name', async (_form, hook) => {
      const writes: string[] = [];
      bindHooksToEngine(engine, [{
        name: 'own_total', object: 'shelf', events: ['afterUpdate'], ...hook,
        handler: async (ctx: any) => {
          if (writes.length > 0) return;
          writes.push(ctx.input.id);
          await ctx.api.object('shelf').update({ id: 's1', note: 'hook', total: 999 }, ctx.input.options);
        },
      } as any], { packageId: 'app:test' });
      // The engine's own recompute runs the hook, and stores the sum.
      await engine.update('line', { id: 'l1', amount: 15 }, USER);
      expect(writes).toEqual(['s1']);
      expect(shelf()).toMatchObject({ total: 35, note: 'hook' });
      expect(db.rowsOf('region').get('r1')!.grand).toBe(45);
    });

    it('platform code: a hook registered with no metadata binding still writes one through `sudo()`', async () => {
      let inside = false;
      engine.registerHook('afterUpdate', async (ctx: any) => {
        if (inside) return;
        inside = true;
        try { await own(ctx.api.sudo()); } finally { inside = false; }
      }, { object: 'shelf' });
      await engine.update('shelf', { id: 's1', region: 'r1' }, USER);
      expect(shelf().total).toBe(999);
    });
  });

  it('the backfill of empty totals stores the sum, also beside a hook that writes its own', async () => {
    bindHooksToEngine(engine, [{
      name: 'own_total', object: 'shelf', events: ['beforeUpdate'], runAs: 'system', handler: async (ctx: any) => { ctx.input.total = 999; },
    } as any], { packageId: 'app:test' });
    shelf().total = null;
    const report = await backfillSummaryNulls(engine, { info() {}, warn() {} }, { apply: true, objects: ['shelf'] });
    expect(report).toMatchObject({ filled: 1, failures: [] });
    expect(shelf().total).toBe(30);
  });

  it('the hooks of the write are not shown the value it does not store, and read it in `ctx.submitted`', async () => {
    const seen: unknown[] = [];
    engine.registerHook('beforeUpdate', async (ctx: any) => { seen.push(['total' in ctx.input.data, ctx.submitted.total]); }, { object: 'shelf' });
    await engine.update('shelf', { id: 's1', note: 'x', total: 999 }, { context: WRITERS[1]![1] });
    expect(seen).toEqual([[false, 999]]);
  });

  describe('options are taken by name', () => {
    const EXTRA = Symbol('extra');
    const CONTEXT = { userId: 'u1', isSystem: false, positions: [], permissions: [] };
    const where = { id: 's1' };
    /** What `verb` of the engine is handed when `call` runs on a repository. */
    const handed = async (verb: string, call: (repo: any) => Promise<unknown>) => {
      const spy = vi.spyOn(engine, verb).mockResolvedValue([] as never);
      await call(engine.createContext(CONTEXT).object('shelf'));
      return spy.mock.calls[0]!.slice(1) as any[];
    };
    const symbolsOf = (bag: object) => Reflect.ownKeys(bag).filter((key) => typeof key === 'symbol');

    it.each<[verb: string, call: (repo: any, bag: any) => Promise<unknown>, bag: Row]>([
      ['find', (repo, bag) => repo.find(bag), { where, limit: 5 }],
      ['findOne', (repo, bag) => repo.findOne(bag), { where, fields: ['id'] }],
      ['count', (repo, bag) => repo.count(bag), { where }],
      ['aggregate', (repo, bag) => repo.aggregate(bag), { where, groupBy: ['region'] }],
      ['update', (repo, bag) => repo.update({ note: 'x' }, bag), { where, multi: true, strictReadonlyWrites: true }],
      ['delete', (repo, bag) => repo.delete(bag), { where, multi: true }],
    ])('%s hands on every named key, with the repository\'s own context', async (verb, call, bag) => {
      const options = (await handed(verb, (repo) => call(repo, { ...bag, [EXTRA]: true, context: SYS.context }))).at(-1);
      expect(options).toEqual({ ...bag, context: CONTEXT });
      expect(symbolsOf(options)).toEqual([]);
    });

    it.each(['find', 'findOne'])('%s with `lockRows`, and a call with no query', async (verb) => {
      const [query, options] = await handed(verb, (repo) => repo[verb]({ where, lockRows: true, [EXTRA]: true }));
      expect([query, options]).toEqual([{ where, context: CONTEXT }, { lockRows: true }]);
      expect(symbolsOf(query)).toEqual([]);
      vi.restoreAllMocks();
      expect(await handed(verb, (repo) => repo[verb](null))).toEqual([{ context: CONTEXT }]);
    });
  });
});
