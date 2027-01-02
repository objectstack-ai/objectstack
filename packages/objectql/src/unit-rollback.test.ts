// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48296] A write still under way when its unit is rolled back is stopped at its
 * next statement (`unit-rollback.ts`). Before, the rest of it found the unit
 * closed, ran outside any transaction and was stored.
 *
 * Every case holds a write at a known point, ends its unit, and only then lets
 * the write go on, so the order is made and not waited for. The driver refuses a
 * finished handle as a knex transaction does, and a rollback restores the rows
 * its unit began from. The sandbox twin, with a body cut off at its time limit on
 * a real database, is `packages/runtime/src/sandbox/hook-write-unit-real-driver-48296.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { ObjectQL, ScopedContext } from './engine.js';
import { runInSavepoint } from './open-transaction.js';

type Row = Record<string, unknown>;

function makeDriver() {
  let stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => stores.get(o) ?? (stores.set(o, new Map()), stores.get(o)!);
  const copy = () => new Map(Array.from(stores, ([o, rows]) => [o, new Map(rows)]));
  const finished = new WeakSet<object>();
  const snapshots = new Map<object, typeof stores>();
  const use = (options: any) => {
    if (options?.transaction && finished.has(options.transaction)) throw new Error('Transaction query already complete');
  };
  let n = 0;
  const open = () => {
    const handle: any = {
      // The nested form of a knex handle: a savepoint.
      transaction: async (body: (nested: object) => Promise<unknown>) => {
        const nested = open();
        try { const value = await body(nested); finished.add(nested); return value; } catch (e) { stores = snapshots.get(nested)!; finished.add(nested); throw e; }
      },
    };
    snapshots.set(handle, copy());
    return handle;
  };
  const driver: any = {
    name: 'primary', version: '0.0.0', supports: {}, failCommit: false,
    names: (o: string) => Array.from(storeFor(o).values(), (r) => r.name),
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; }, async syncSchema() {},
    async find(o: string, ast: any, options: any) {
      use(options);
      const asked = Object.entries(ast?.where ?? {}).filter(([key]) => !key.startsWith('$'));
      const rows = Array.from(storeFor(o).values()).filter((r) => asked.every(([key, value]) => r[key] === value));
      return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
    },
    async findOne(o: string, ast: any, options: any) { return (await this.find(o, ast, options))[0] ?? null; },
    async create(o: string, data: Row, options: any) {
      use(options);
      const row = { ...data, id: (data.id as string) ?? `${o}_${++n}` };
      storeFor(o).set(row.id, row);
      return row;
    },
    async update(o: string, id: string, data: Row, options: any) {
      use(options);
      const row = { ...storeFor(o).get(id), ...data, id };
      storeFor(o).set(id, row);
      return row;
    },
    async delete(o: string, id: string, options: any) { use(options); return storeFor(o).delete(id); },
    async count(o: string, ast: any, options: any) { return (await this.find(o, ast, options)).length; },
    async bulkCreate(o: string, rows: Row[], options: any) { return Promise.all(rows.map((r) => this.create(o, r, options))); },
    async beginTransaction() { return open(); },
    async commit(h: object) { finished.add(h); if (driver.failCommit) { stores = snapshots.get(h)!; throw new Error('commit refused'); } },
    async rollback(h: object) { if (!finished.has(h)) stores = snapshots.get(h)!; finished.add(h); },
  };
  return driver;
}

const obj = (name: string) => ({
  name, label: name, fields: { id: { name: 'id', type: 'text', primaryKey: true }, name: { name: 'name', type: 'text' } },
});

/** `hold.reached` resolves when a write to `note` is held on its way, past the door; `hold.release()` lets it go on. */
async function makeEngine() {
  const warnings: string[] = [];
  const quiet = () => {};
  const engine = new ObjectQL({ logger: { debug: quiet, info: quiet, error: quiet, warn: (line: string) => { warnings.push(line); } } } as any);
  const driver = makeDriver();
  engine.registerDriver(driver, true);
  await engine.init();
  for (const name of ['rec', 'note', 'trail']) engine.registry.registerObject(obj(name) as any, '__test__');
  let release!: () => void;
  let arrived!: () => void;
  const released = new Promise<void>((r) => { release = r; });
  const hold = { reached: new Promise<void>((r) => { arrived = r; }), release };
  const writes = new Set(['insert', 'update', 'delete']);
  engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
    if (ctx.object === 'note' && writes.has(ctx.operation)) { arrived(); await released; }
    await next();
  });
  // What a stored write sets off goes with it: the trail of every note.
  engine.registerHook('afterInsert', async (ctx: any) => { await ctx.api.object('trail').insert({ name: `trail of ${ctx.input.data.name}` }); }, { object: 'note' } as any);
  const api = new ScopedContext({ isSystem: true } as any, engine as any);
  return { engine, driver, api, hold, warnings };
}

type Made = Awaited<ReturnType<typeof makeEngine>>;
/** How a write ended, where nobody waits for it. */
const outcomeOf = (write: Promise<unknown>) => write.then(() => 'stored', (e: any) => ({ code: e.code, status: e.status }));
const STOPPED = { code: 'ERR_TRANSACTION_ENDED', status: 409 };
const SYSTEM = { context: { isSystem: true } } as any;

/** Each way a unit is opened and its writes reach it. `write` is what the unit leaves under way, and `end` how its body ends. */
const UNITS: Array<[string, (made: Made, write: (api: ScopedContext) => void, end: () => void) => Promise<unknown>]> = [
  ['engine.transaction(), reached through the ambient store', ({ engine, api, hold }, write, end) =>
    engine.transaction(async () => { write(api); await hold.reached; end(); })],
  ['engine.transaction(), its handle in the context', ({ engine, api, hold }, write, end) =>
    engine.transaction(async (trx: any) => {
      write(new ScopedContext({ ...(api as any).executionContext, transaction: trx.transaction } as any, engine as any));
      await hold.reached; end();
    })],
  ['ctx.api.transaction()', ({ api, hold }, write, end) =>
    api.transaction(async (tx) => { write(tx); await hold.reached; end(); })],
  ['the discrete calls of the sandbox', async ({ api, hold }, write, end) => {
    const unit = (await api.beginTransaction())!;
    write(unit.ctx);
    await hold.reached;
    try { end(); } catch (e) { await api.rollbackTransaction(unit.handle); throw e; }
    await api.commitTransaction(unit.handle);
  }],
  ['the unit a save opens for its hook', ({ engine, api, hold }, write, end) => {
    engine.registerHook('afterInsert', async (ctx: any) => { write(ctx.api); await hold.reached; end(); }, { object: 'rec', requireTransaction: true } as any);
    return api.object('rec').insert({ name: 'r1' });
  }],
];

describe.each(UNITS)('a write under way when its unit ends: %s', (name, unit) => {
  it('rolled back: it is stopped, and nothing of it is stored', async () => {
    const made = await makeEngine();
    let late!: Promise<unknown>;
    await expect(unit(made, (api) => { late = outcomeOf(api.object('note').insert({ name: 'late' })); }, () => { throw new Error('cut off'); })).rejects.toThrow();
    made.hold.release();
    expect(await late).toEqual(STOPPED);
    expect([made.driver.names('rec'), made.driver.names('note'), made.driver.names('trail')]).toEqual([[], [], []]);
    expect(made.warnings.filter((line) => /rolled back/.test(line))).toHaveLength(1);
  });

  // Of the discrete calls, a write under way at the commit keeps the handle it was published
  // with (`publishTrioHandleFor`), and the driver refuses it. That is so without this file's rule.
  it.skipIf(name.startsWith('the discrete calls'))('committed: it goes on by itself and is stored, with what it sets off', async () => {
    const made = await makeEngine();
    let late!: Promise<unknown>;
    await unit(made, (api) => { late = outcomeOf(api.object('note').insert({ name: 'late' })); }, () => {});
    made.hold.release();
    expect(await late).toBe('stored');
    expect([made.driver.names('note'), made.driver.names('trail')]).toEqual([['late'], ['trail of late']]);
    expect(made.warnings.filter((line) => /rolled back/.test(line))).toEqual([]);
  });
});

describe('a write under way when its unit is rolled back, by its kind', () => {
  const KINDS: Array<[string, (api: ScopedContext, engine: ObjectQL) => Promise<unknown>]> = [
    ['insertMany', (_, engine) => engine.insertMany('note', [{ name: 'a' }, { name: 'b' }], SYSTEM)],
    ['update', (api) => api.object('note').updateById('n1', { name: 'changed' })],
    ['updateEach', (api) => api.object('note').updateEach([{ where: { id: 'n1' }, data: { name: 'changed' } }] as any)],
    ['delete', (api) => api.object('note').deleteById('n1')],
  ];
  it.each(KINDS)('%s', async (_, write) => {
    const { engine, driver, api, hold } = await makeEngine();
    driver.updateMany = async (o: string, _ast: any, data: Row, options: any) => { await driver.update(o, 'n1', data, options); return 1; };
    await driver.create('note', { id: 'n1', name: 'before' }, undefined);
    let late!: Promise<unknown>;
    await expect(engine.transaction(async () => { late = outcomeOf(write(api, engine)); await hold.reached; throw new Error('cut off'); })).rejects.toThrow('cut off');
    hold.release();
    expect(await late).toEqual(STOPPED);
    expect(driver.names('note')).toEqual(['before']);
  });

  it('a commit that failed counts as a rollback', async () => {
    const { engine, driver, api, hold } = await makeEngine();
    driver.failCommit = true;
    let late!: Promise<unknown>;
    await expect(engine.transaction(async () => { late = outcomeOf(api.object('note').insert({ name: 'late' })); await hold.reached; })).rejects.toThrow('commit refused');
    hold.release();
    expect(await late).toEqual(STOPPED);
    expect(driver.names('note')).toEqual([]);
  });

  it('a savepoint alone is rolled back: its write is stopped, and the transaction goes on', async () => {
    const { engine, driver, api, hold } = await makeEngine();
    let late!: Promise<unknown>;
    await engine.transaction(async () => {
      await runInSavepoint(engine, async () => { late = outcomeOf(api.object('note').insert({ name: 'late' })); await hold.reached; throw new Error('cut off'); }).catch(() => {});
      hold.release();
      expect(await late).toEqual(STOPPED);
      await api.object('rec').insert({ name: 'after' });
    });
    expect([driver.names('note'), driver.names('rec')]).toEqual([[], ['after']]);
  });

  it('what a write that reached the store sets off afterwards is stopped too', async () => {
    const { engine, driver, api, hold } = await makeEngine();
    hold.release();
    let go!: () => void;
    let arrived!: () => void;
    const gate = new Promise<void>((r) => { go = r; });
    const inHook = new Promise<void>((r) => { arrived = r; });
    engine.registerHook('afterInsert', async () => { arrived(); await gate; }, { object: 'note', priority: 1 } as any);
    let late!: Promise<unknown>;
    await expect(engine.transaction(async () => { late = outcomeOf(api.object('note').insert({ name: 'late' })); await inHook; throw new Error('cut off'); })).rejects.toThrow('cut off');
    go();
    await late;
    expect([driver.names('note'), driver.names('trail')]).toEqual([[], []]);
  });
});

describe('what a rollback does not stop', () => {
  /** Runs `body` in a unit that is rolled back. */
  const rollBack = (engine: ObjectQL, body: (trx: any) => unknown) =>
    expect(engine.transaction(async (trx: any) => { await body(trx); throw new Error('cut off'); })).rejects.toThrow('cut off');

  it('work that says it runs outside the unit', async () => {
    const { engine, driver, api, hold } = await makeEngine();
    let late!: Promise<unknown>;
    await rollBack(engine, async () => { late = outcomeOf(engine.runOutsideOpenUnits(() => api.object('note').insert({ name: 'record of the failure' }))); await hold.reached; });
    hold.release();
    expect(await late).toBe('stored');
    expect(driver.names('note')).toEqual(['record of the failure']);
  });

  it('work that says so from inside a write of the unit', async () => {
    const { engine, driver, api, hold } = await makeEngine();
    let late!: Promise<unknown>;
    engine.registerHook('beforeInsert', async () => { late = outcomeOf(engine.runOutsideOpenUnits(() => api.object('note').insert({ name: 'outside' }))); await hold.reached; }, { object: 'rec' } as any);
    await rollBack(engine, () => api.object('rec').insert({ name: 'r1' }));
    hold.release();
    expect(await late).toBe('stored');
    expect([driver.names('rec'), driver.names('note')]).toEqual([[], ['outside']]);
  });

  it('a later write of a timer that was first started in the unit, in a write of it', async () => {
    const { engine, driver, api, hold } = await makeEngine();
    hold.release();
    let tick!: () => void;
    let ticked!: Promise<unknown>;
    engine.registerHook('afterInsert', () => {
      ticked = new Promise<void>((r) => { tick = r; }).then(() => outcomeOf(api.object('note').insert({ name: 'of the whole process' })));
    }, { object: 'rec' } as any);
    await rollBack(engine, () => api.object('rec').insert({ name: 'r1' }));
    tick();
    expect(await ticked).toBe('stored');
    expect([driver.names('rec'), driver.names('note')]).toEqual([[], ['of the whole process']]);
  });

  it('a later call that names the handle of the unit: it counts as none (#22855)', async () => {
    const { engine, driver } = await makeEngine();
    let context: any;
    await rollBack(engine, (trx) => { context = { ...trx, isSystem: true }; });
    expect(await engine.find('rec', {}, { context } as any)).toEqual([]);
    expect(await outcomeOf(engine.insert('rec', { name: 'late' }, { context }))).toBe('stored');
    expect(driver.names('rec')).toEqual(['late']);
  });
});
