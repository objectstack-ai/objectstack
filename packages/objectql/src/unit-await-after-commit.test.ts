// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #42804 — `ObjectQL.runAwaitedAfterOpenUnitsCommit(body)`: work dispatched
 * inside a unit of work runs once that unit has committed, outside it, and the
 * unit's owner still answers only when the work has returned.
 *
 * Every owner is covered: `ObjectQL.transaction`, `ScopedContext.transaction`
 * and the `beginTransaction` / `commitTransaction` / `rollbackTransaction`
 * trio. So is the write that is in no unit the engine will be told the end of:
 * there the work runs where it is, as it always did.
 */

import { describe, it, expect } from 'vitest';
import { ObjectQL, ScopedContext } from './engine.js';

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
    async beginTransaction() { log.push('begin'); return { trx: ++n }; },
    async commit() { log.push('commit'); },
    async rollback() { log.push('rollback'); },
  };
  return driver;
}

const tick = () => new Promise((r) => setTimeout(r, 5));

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
  /** Hand the engine one piece of slow work, named in the log as it starts and ends. */
  const defer = (name: string, body: () => Promise<void> = async () => {}) =>
    engine.runAwaitedAfterOpenUnitsCommit(async () => {
      log.push(`${name} starts`);
      await tick();
      await body();
      log.push(`${name} ends`);
    });
  return { engine, api, log, defer };
}

describe('#42804 — runAwaitedAfterOpenUnitsCommit', () => {
  it('engine.transaction: runs after the commit, in dispatch order, one at a time, before the owner answers', async () => {
    const { engine, log, defer } = await makeEngine();
    await engine.transaction(async () => {
      await defer('one');
      await defer('two');
      log.push('callback ends');
    });
    log.push('answered');
    expect(log).toEqual([
      'begin', 'callback ends', 'commit', 'one starts', 'one ends', 'two starts', 'two ends', 'answered',
    ]);
  });

  it('the work is outside the unit: its write is not enrolled in it', async () => {
    const { engine, log, defer } = await makeEngine();
    await engine.transaction(async (trx: any) => {
      await engine.insert('rec', { name: 'row' }, { context: { ...trx, isSystem: true } } as any);
      await defer('work', async () => { await engine.insert('rec', { name: 'late' }, { context: { isSystem: true } } as any); });
    });
    expect(log).toEqual(['begin', 'create row in a unit', 'commit', 'work starts', 'create late on its own', 'work ends']);
  });

  it('a rollback drops the work', async () => {
    const { engine, log, defer } = await makeEngine();
    await expect(engine.transaction(async () => { await defer('work'); throw new Error('refused'); })).rejects.toThrow('refused');
    await tick();
    expect(log).toEqual(['begin', 'rollback']);
  });

  it('a nested transaction() joins, so the work waits for the OUTER commit', async () => {
    const { engine, api, log, defer } = await makeEngine();
    await engine.transaction(async () => {
      await api.transaction(async () => { await defer('work'); });
      log.push('inner returned');
    });
    expect(log).toEqual(['begin', 'inner returned', 'commit', 'work starts', 'work ends']);
  });

  it('ScopedContext.transaction awaits it too', async () => {
    const { api, log, defer } = await makeEngine();
    await api.transaction(async () => { await defer('work'); });
    log.push('answered');
    expect(log).toEqual(['begin', 'commit', 'work starts', 'work ends', 'answered']);
  });

  it('the trio: commitTransaction awaits it, rollbackTransaction drops it', async () => {
    const { engine, api, log, defer } = await makeEngine();
    engine.registerHook('afterInsert', async () => { await defer('work'); }, { object: 'rec' });
    const first = (await api.beginTransaction())!;
    await first.ctx.object('rec').insert({ name: 'kept' });
    await api.commitTransaction(first.handle);
    log.push('answered');
    const second = (await api.beginTransaction())!;
    await second.ctx.object('rec').insert({ name: 'undone' });
    await api.rollbackTransaction(second.handle);
    await tick();
    expect(log).toEqual([
      'begin', 'create kept in a unit', 'commit', 'work starts', 'work ends', 'answered',
      'begin', 'create undone in a unit', 'rollback',
    ]);
  });

  it('work that throws neither fails the committed unit nor costs the next its turn', async () => {
    const { engine, log, defer } = await makeEngine();
    const answer = await engine.transaction(async () => {
      await defer('one', async () => { throw new Error('the outside service is down'); });
      await defer('two');
      return 'stored';
    });
    expect(answer).toBe('stored');
    expect(log).toEqual(['begin', 'commit', 'one starts', 'two starts', 'two ends']);
  });

  it('work dispatched by the work itself runs at once: the unit it came from is over', async () => {
    const { engine, log, defer } = await makeEngine();
    await engine.transaction(async () => { await defer('outer', () => defer('inner')); });
    expect(log).toEqual(['begin', 'commit', 'outer starts', 'inner starts', 'inner ends', 'outer ends']);
  });

  it('no unit open: runs in place, awaited by the caller, and its failure reaches the caller', async () => {
    const { log, defer } = await makeEngine();
    await defer('work');
    log.push('answered');
    expect(log).toEqual(['work starts', 'work ends', 'answered']);
    await expect(defer('bad', async () => { throw new Error('down'); })).rejects.toThrow('down');
  });

  it('a handle opened on the driver directly: runs in place, because this engine never learns that unit\'s end', async () => {
    const { engine, log, defer } = await makeEngine();
    engine.registerHook('afterInsert', async () => { await defer('work'); }, { object: 'rec' });
    const driver: any = (engine as any).drivers.get('primary');
    const transaction = await driver.beginTransaction();
    await engine.insert('rec', { name: 'row' }, { context: { isSystem: true, transaction } } as any);
    log.push('insert answered');
    await driver.commit(transaction);
    expect(log).toEqual(['begin', 'create row in a unit', 'work starts', 'work ends', 'insert answered', 'commit']);
  });
});
