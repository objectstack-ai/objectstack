// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #44245 — `openUnitOfWrite(engine, 'rec', object, transaction)`: the unit of work a
 * write to `object` rides, and its `beforeCommit(run)`, which runs `run` INSIDE that unit once
 * everything else in it is done and before the driver commits.
 *
 * Every owner is covered: `ObjectQL.transaction`, `ScopedContext.transaction`
 * and the `beginTransaction` / `commitTransaction` / `rollbackTransaction`
 * trio. So are the places with no answer: no unit, a unit that is over, a
 * savepoint, and a handle this engine never opened.
 */

import { describe, it, expect } from 'vitest';
import { ObjectQL, ScopedContext } from './engine.js';
import { openUnitOfWrite, runInSavepoint } from './index.js';

/** A driver whose one job is to record when a unit begins, ends, and carries a write. */
function makeDriver(log: string[]) {
  let n = 0;
  const driver: any = {
    name: 'primary', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async syncSchema() {},
    async find() { return []; }, async findOne() { return null; }, async count() { return 0; },
    async create(_o: string, data: Record<string, unknown>, options: any) {
      log.push(`create ${String(data.name)} ${options?.transaction ? 'in a unit' : 'on its own'}`);
      return { ...data, id: `r_${++n}` };
    },
    async update(_o: string, id: string, data: Record<string, unknown>) { return { ...data, id }; },
    async delete() { return true; },
    async bulkCreate(o: string, rows: Record<string, unknown>[], options: any) { return Promise.all(rows.map((r) => this.create(o, r, options))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() {
      log.push('begin');
      return { trx: ++n, transaction: async (body: (nested: object) => Promise<unknown>) => body({ nested: ++n }) };
    },
    async commit() { log.push('commit'); },
    async rollback() { log.push('rollback'); },
  };
  return driver;
}

async function makeEngine() {
  const log: string[] = [];
  const noop = () => {};
  const engine = new ObjectQL({ logger: { debug: noop, info: noop, warn: noop, error: noop } } as any);
  engine.registerDriver(makeDriver(log), true);
  await engine.init();
  engine.registry.registerObject({
    name: 'rec', label: 'rec', fields: { id: { name: 'id', type: 'text', primaryKey: true }, name: { name: 'name', type: 'text' } },
  } as any, '__test__');
  const api = new ScopedContext({ isSystem: true } as any, engine as any);
  /** Write one row through the engine with no handle of its own, as work left for the commit may. */
  const write = (name: string) => engine.insert('rec', { name }, { context: { isSystem: true } } as any);
  return { engine, api, log, write };
}

describe('#44245 — openUnitOfWrite().beforeCommit', () => {
  it('engine.transaction: runs in the unit, in order, after the callback and before the commit', async () => {
    const { engine, log, write } = await makeEngine();
    await engine.transaction(async () => {
      openUnitOfWrite(engine, 'rec')!.beforeCommit(async () => { await write('one'); });
      openUnitOfWrite(engine, 'rec')!.beforeCommit(async () => { await write('two'); });
      await write('business');
      log.push('callback ends');
    });
    expect(log).toEqual([
      'begin', 'create business in a unit', 'callback ends', 'create one in a unit', 'create two in a unit', 'commit',
    ]);
  });

  it('ScopedContext.transaction and a transaction() that joins it: runs before the OUTER commit', async () => {
    const { engine, api, log, write } = await makeEngine();
    await api.transaction(async () => {
      await engine.transaction(async () => { openUnitOfWrite(engine, 'rec')!.beforeCommit(async () => { await write('late'); }); });
      log.push('inner returned');
    });
    expect(log).toEqual(['begin', 'inner returned', 'create late in a unit', 'commit']);
  });

  it('the trio: commitTransaction runs it in the unit, a write without a handle included; rollbackTransaction drops it', async () => {
    const { engine, api, log, write } = await makeEngine();
    engine.registerHook('afterInsert', async (ctx: any) => {
      if (ctx.input.data.name === 'late') return;
      openUnitOfWrite(engine, 'rec', ctx.transaction)!.beforeCommit(async () => { await write('late'); });
    }, { object: 'rec' });
    const first = (await api.beginTransaction())!;
    await first.ctx.object('rec').insert({ name: 'kept' });
    await api.commitTransaction(first.handle);
    const second = (await api.beginTransaction())!;
    await second.ctx.object('rec').insert({ name: 'undone' });
    await api.rollbackTransaction(second.handle);
    expect(log).toEqual([
      'begin', 'create kept in a unit', 'create late in a unit', 'commit',
      'begin', 'create undone in a unit', 'rollback',
    ]);
  });

  it('the trio: a handle passed from outside any engine call names its unit', async () => {
    const { engine, api, log, write } = await makeEngine();
    const { handle } = (await api.beginTransaction())!;
    openUnitOfWrite(engine, 'rec', handle)!.beforeCommit(async () => { await write('late'); });
    await api.commitTransaction(handle);
    expect(log).toEqual(['begin', 'create late in a unit', 'commit']);
    expect(openUnitOfWrite(engine, 'rec', handle)).toBeUndefined();
  });

  it('answers the same unit for every write in it, and another for the next unit', async () => {
    const { engine } = await makeEngine();
    const seen: unknown[] = [];
    for (let i = 0; i < 2; i++) {
      await engine.transaction(async (trx: any) => { seen.push(openUnitOfWrite(engine, 'rec'), openUnitOfWrite(engine, 'rec', trx.transaction)); });
    }
    expect(seen[0]).toBe(seen[1]);
    expect(seen[2]).toBe(seen[3]);
    expect(seen[0]).not.toBe(seen[2]);
  });

  it('work that leaves more work: the unit commits once nothing is left', async () => {
    const { engine, log, write } = await makeEngine();
    await engine.transaction(async () => {
      openUnitOfWrite(engine, 'rec')!.beforeCommit(async () => {
        await write('one');
        openUnitOfWrite(engine, 'rec')!.beforeCommit(async () => { await write('left by one'); });
      });
    });
    expect(log).toEqual(['begin', 'create one in a unit', 'create left by one in a unit', 'commit']);
  });

  it('a callback that throws drops the work', async () => {
    const { engine, log, write } = await makeEngine();
    await expect(engine.transaction(async () => {
      openUnitOfWrite(engine, 'rec')!.beforeCommit(async () => { await write('late'); });
      throw new Error('refused');
    })).rejects.toThrow('refused');
    expect(log).toEqual(['begin', 'rollback']);
  });

  it('work that throws rolls the unit back, on all three owners', async () => {
    const { engine, api, log } = await makeEngine();
    const refuse = async () => { throw new Error('not now'); };
    await expect(engine.transaction(async () => { openUnitOfWrite(engine, 'rec')!.beforeCommit(refuse); })).rejects.toThrow('not now');
    await expect(api.transaction(async () => { openUnitOfWrite(engine, 'rec')!.beforeCommit(refuse); })).rejects.toThrow('not now');
    expect(log).toEqual(['begin', 'rollback', 'begin', 'rollback']);
    // A caller of the trio forgets the handle when it asks for the commit, so the commit rolls back itself.
    const { handle } = (await api.beginTransaction())!;
    openUnitOfWrite(engine, 'rec', handle)!.beforeCommit(refuse);
    await expect(api.commitTransaction(handle)).rejects.toThrow('not now');
    expect(log).toEqual(['begin', 'rollback', 'begin', 'rollback', 'begin', 'rollback']);
    expect(openUnitOfWrite(engine, 'rec', handle)).toBeUndefined();
  });

  it('answers nothing for an object on another datasource: its rows are not in the unit', async () => {
    const { engine, api } = await makeEngine();
    engine.registerDriver({ ...makeDriver([]), name: 'elsewhere' });
    engine.registry.registerObject({
      name: 'far', label: 'far', datasource: 'elsewhere', fields: { id: { name: 'id', type: 'text', primaryKey: true } },
    } as any, '__test__');
    await engine.transaction(async (trx: any) => {
      expect(openUnitOfWrite(engine, 'far')).toBeUndefined();
      expect(openUnitOfWrite(engine, 'far', trx.transaction)).toBeUndefined();
      expect(openUnitOfWrite(engine, 'rec')).toBeDefined();
    });
    const { handle } = (await api.beginTransaction())!;
    expect(openUnitOfWrite(engine, 'far', handle)).toBeUndefined();
    expect(openUnitOfWrite(engine, 'rec', handle)).toBeDefined();
    await api.rollbackTransaction(handle);
  });

  it('answers nothing with no unit open, in a savepoint, after the unit, and for a handle the engine never opened', async () => {
    const { engine } = await makeEngine();
    expect(openUnitOfWrite(engine, 'rec')).toBeUndefined();
    expect(openUnitOfWrite(undefined, 'rec')).toBeUndefined();
    let handle: unknown;
    await engine.transaction(async (trx: any) => {
      handle = trx.transaction;
      expect(openUnitOfWrite(engine, 'rec', { foreign: true })).toBeUndefined();
      await runInSavepoint(engine, async () => {
        expect(openUnitOfWrite(engine, 'rec')).toBeUndefined();
        expect(openUnitOfWrite(engine, 'rec', handle)).toBeUndefined();
      });
      expect(openUnitOfWrite(engine, 'rec')).toBeDefined();
    });
    expect(openUnitOfWrite(engine, 'rec', handle)).toBeUndefined();
  });
});
