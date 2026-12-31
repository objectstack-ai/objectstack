// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47276] Where a unit of work opens (`unit-datasource.ts`), asked of the
 * engine itself on recording drivers: what each kind of `datasourceMapping`
 * makes of it, and which datasource a refusal or a degrade names. That a unit
 * really commits and rolls back on a declared database is
 * `packages/cli/src/utils/schema-migration-lock.default-datasource-unit.integration.test.ts`,
 * on real ones.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveUnitOf } from '@objectstack/core';
import { ObjectQL, ScopedContext } from './engine.js';
import { CROSS_DATASOURCE_TRANSACTION_WRITE_CODE, TRANSACTION_UNSUPPORTED_CODE } from './transaction-errors.js';

type Rules = Parameters<ObjectQL['setDatasourceMapping']>[0];
type Transactions = 'full' | 'none' | 'short';

const DEFAULT_TO_HOME: Rules = [{ default: true, datasource: 'home' }];

function driverOf(name: string, transactions: Transactions) {
  const rows = new Map<string, Record<string, unknown>>();
  const log: string[] = [];
  let ids = 0;
  const ridesOf = (options: any) => (options?.transaction ? ` in ${options.transaction.of}` : '');
  const driver: any = {
    name,
    version: '0.0.0',
    supports: transactions === 'full' ? {} : { transactionsUnsupported: true, ...(transactions === 'short' ? { shortTransactions: true } : {}) },
    log,
    async connect() {},
    async disconnect() {},
    async checkHealth() { return true; },
    async execute(command: unknown, _params: unknown, options: any) { log.push(`execute ${String(command)}${ridesOf(options)}`); return null; },
    async find() { return [...rows.values()]; },
    async findOne() { return [...rows.values()][0] ?? null; },
    async create(object: string, data: Record<string, unknown>, options: any) {
      log.push(`create ${object}${ridesOf(options)}`);
      const row = { ...data, id: (data.id as string) ?? `${name}_${(ids += 1)}` };
      rows.set(row.id, row);
      return row;
    },
    async update(object: string, id: string, data: Record<string, unknown>, options: any) {
      log.push(`update ${object}${ridesOf(options)}`);
      const row = { ...rows.get(id), ...data, id };
      rows.set(id, row);
      return row;
    },
    async delete(object: string, id: string, options: any) { log.push(`delete ${object}${ridesOf(options)}`); return rows.delete(id); },
    async count() { return rows.size; },
    async syncSchema() {},
    async beginTransaction() { log.push('begin'); return { of: name }; },
    async commit() { log.push('commit'); },
    async rollback() { log.push('rollback'); },
  };
  if (transactions === 'short') driver.beginShortTransaction = async () => { log.push('begin short'); return { of: name }; };
  return driver;
}

const warned: Array<{ message: string; meta: any }> = [];
const engines: ObjectQL[] = [];

/** `primary` holds the engine's first store; `home` is what a rule may name. */
async function engineOf(rules: Rules | undefined, opts: {
  primary?: Transactions; home?: Transactions | 'unregistered'; pinned?: string;
} = {}) {
  const logger = { debug() {}, info() {}, error() {}, warn: (message: string, meta: unknown) => void warned.push({ message, meta }) };
  const engine = new ObjectQL({ logger } as any);
  engines.push(engine);
  const primary = driverOf('primary', opts.primary ?? 'full');
  engine.registerDriver(primary, true);
  const home = driverOf('home', opts.home === 'unregistered' ? 'full' : opts.home ?? 'full');
  if (opts.home !== 'unregistered') engine.registerDriver(home);
  await engine.init();
  if (rules) engine.setDatasourceMapping(rules);
  engine.registry.registerObject({ name: 'thing', fields: { title: { type: 'text' } } } as any, '__test__');
  engine.registry.registerObject({ name: 'part', fields: { thing: { type: 'master_detail', reference: 'thing', deleteBehavior: 'cascade' } } } as any, '__test__');
  engine.registry.registerObject({ name: 'local_note', ...(opts.pinned ? { datasource: opts.pinned } : {}), fields: { title: { type: 'text' } } } as any, '__test__');
  return { engine, primary, home };
}

const refusalOf = (work: Promise<unknown>) => work.then(
  () => { throw new Error('expected a refusal, and the call returned'); },
  (error: any) => ({ code: error.code, status: error.status, datasource: error.datasource }),
);
const degradesNamed = () => warned.filter((w) => w.message.includes('transaction')).map((w) => w.meta?.datasource);
const insertThing = (engine: ObjectQL) => engine.transaction((tx: any) => engine.insert('thing', { title: 'a' }, { context: tx }), { isSystem: true });

beforeEach(() => { warned.length = 0; });
afterEach(async () => { for (const engine of engines.splice(0)) await engine.destroy(); });

describe('a deployment that keeps its records in a declared datasource (#47276)', () => {
  it('opens, writes and commits there, and the primary is not touched', async () => {
    const { engine, primary, home } = await engineOf(DEFAULT_TO_HOME);
    await insertThing(engine);
    expect(home.log).toEqual(['begin', 'create thing in home', 'commit']);
    expect(primary.log).toEqual([]);
  });

  it('rolls back there on a throw, on both callback faces', async () => {
    const { engine, primary, home } = await engineOf(DEFAULT_TO_HOME);
    const boom = async (tx: any) => { await engine.insert('thing', { title: 'a' }, { context: tx.executionContext ?? tx }); throw new Error('boom'); };
    await expect(engine.transaction(boom, { isSystem: true })).rejects.toThrow('boom');
    await expect(new ScopedContext({ isSystem: true } as any, engine).transaction(boom)).rejects.toThrow('boom');
    expect(home.log).toEqual(['begin', 'create thing in home', 'rollback', 'begin', 'create thing in home', 'rollback']);
    expect(primary.log).toEqual([]);
  });

  it('opens the discrete trio of a sandboxed body there', async () => {
    const { engine, primary, home } = await engineOf(DEFAULT_TO_HOME);
    const api = new ScopedContext({ isSystem: true } as any, engine);
    const begun: any = await api.beginTransaction();
    await begun.ctx.object('thing').insert({ title: 'a' });
    await api.commitTransaction(begun.handle);
    expect(home.log).toEqual(['begin', 'create thing in home', 'commit']);
    expect(primary.log).toEqual([]);
  });

  it('says a unit covers an object that lives there', async () => {
    const { engine } = await engineOf(DEFAULT_TO_HOME);
    expect(engine.canRequireTransaction('thing')).toBe(true);
  });

  it('sends a raw statement that carries the handle to the driver that opened it, and one that carries none to the primary', async () => {
    const { engine, primary, home } = await engineOf(DEFAULT_TO_HOME);
    await engine.transaction(async (tx: any) => { await engine.execute('select 1', { transaction: tx.transaction }); }, { isSystem: true });
    await engine.execute('select 2');
    expect(home.log).toEqual(['begin', 'execute select 1 in home', 'commit']);
    expect(primary.log).toEqual(['execute select 2']);
  });
});

// Control: green before the change too. These deployments worked, and a unit
// that followed the `default: true` rule regardless would stop them.
describe('a deployment that keeps some objects in the primary too', () => {
  const mixed: Array<[string, Rules, string | undefined]> = [
    ['a rule names `default`', [{ objectPattern: 'local_*', datasource: 'default' }, ...DEFAULT_TO_HOME], undefined],
    ['a rule names the primary itself', [{ objectPattern: 'local_*', datasource: 'primary' }, ...DEFAULT_TO_HOME], undefined],
    ['an object names the primary itself', DEFAULT_TO_HOME, 'primary'],
  ];
  it.each(mixed)('keeps its units on the primary where %s, and refuses the other datasource inside one', async (_name, rules, pinned) => {
    const { engine, primary, home } = await engineOf(rules, { pinned });
    await engine.transaction((tx: any) => engine.insert('local_note', { title: 'a' }, { context: tx }), { isSystem: true });
    expect(primary.log).toEqual(['begin', 'create local_note in primary', 'commit']);
    expect(await refusalOf(insertThing(engine))).toMatchObject({ code: CROSS_DATASOURCE_TRANSACTION_WRITE_CODE });
    expect(home.log).toEqual([]);
  });
});

// `canRequireTransaction` answers for an object by where a unit opens now.
describe('what decides it is seen at once, on an engine that has answered already', () => {
  const inHome = (engine: ObjectQL) => engine.canRequireTransaction('thing');
  const pinned = { name: 'pinned', datasource: 'primary', fields: { title: { type: 'text' } } } as any;

  it('an object that moves into the primary, and its leaving', async () => {
    const { engine } = await engineOf(DEFAULT_TO_HOME);
    expect(inHome(engine)).toBe(true);
    engine.registry.registerObject(pinned, '__pinned__');
    expect(inHome(engine)).toBe(false);
    engine.registry.unregisterObjectsByPackage('__pinned__');
    expect(inHome(engine)).toBe(true);
  });

  it('the mapping', async () => {
    const { engine, primary, home } = await engineOf(DEFAULT_TO_HOME);
    expect(inHome(engine)).toBe(true);
    engine.setDatasourceMapping([{ objectPattern: 'local_*', datasource: 'default' }, ...DEFAULT_TO_HOME]);
    expect(inHome(engine)).toBe(false);
    engine.setDatasourceMapping([]);
    await insertThing(engine);
    expect(primary.log).toEqual(['begin', 'create thing in primary', 'commit']);
    expect(home.log).toEqual([]);
  });

  it('the drivers', async () => {
    const { engine, home } = await engineOf(DEFAULT_TO_HOME);
    expect(inHome(engine)).toBe(true);
    engine.unregisterDriver('home');
    expect(inHome(engine)).toBe(false);
    engine.registerDriver(home);
    expect(inHome(engine)).toBe(true);
    const other = driverOf('home', 'full');
    engine.unregisterDriver('home');
    engine.registerDriver(other);
    await insertThing(engine);
    expect(other.log).toEqual(['begin', 'create thing in home', 'commit']);
    expect(home.log).toEqual([]);
  });

  it('the primary', async () => {
    const { engine } = await engineOf(DEFAULT_TO_HOME, { pinned: 'second' });
    expect(inHome(engine)).toBe(true);
    // The object named a third datasource; with the primary replaced, it names the primary.
    engine.unregisterDriver('primary');
    engine.registerDriver(driverOf('second', 'full'), true);
    expect(inHome(engine)).toBe(false);
  });

  it('and the objects are resolved again only when the registry changes', async () => {
    const { engine } = await engineOf(DEFAULT_TO_HOME);
    const resolved = vi.spyOn(engine.registry, 'getAllObjects');
    for (let i = 0; i < 5; i++) inHome(engine);
    expect(resolved.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

// Control: green before the change too. No unit opens there, so nothing is refused.
it('a primary with no transactions, with an object in a third datasource: a unit still writes to both, without a rollback', async () => {
  const { engine, primary, home } = await engineOf(DEFAULT_TO_HOME, { primary: 'none', pinned: 'third' });
  const third = driverOf('third', 'full');
  engine.registerDriver(third);
  const both = async (tx: any) => {
    await engine.insert('thing', { title: 'a' }, { context: tx.executionContext ?? tx });
    await engine.insert('local_note', { title: 'b' }, { context: tx.executionContext ?? tx });
  };
  await engine.transaction(both, { isSystem: true });
  await new ScopedContext({ isSystem: true } as any, engine).transaction(both);
  expect(home.log).toEqual(['create thing', 'create thing']);
  expect(third.log).toEqual(['create local_note', 'create local_note']);
  expect(primary.log).toEqual([]);
});

describe('a write that crosses two datasources stays refused, in both directions', () => {
  it('into a third datasource, from a unit on the declared one', async () => {
    const { engine, home } = await engineOf([{ objectPattern: 'local_*', datasource: 'third' }, ...DEFAULT_TO_HOME]);
    const third = driverOf('third', 'full');
    engine.registerDriver(third);
    const crossing = engine.transaction(async (tx: any) => {
      await engine.insert('thing', { title: 'a' }, { context: tx });
      await engine.insert('local_note', { title: 'b' }, { context: tx });
    }, { isSystem: true });
    expect(await refusalOf(crossing)).toMatchObject({ code: CROSS_DATASOURCE_TRANSACTION_WRITE_CODE });
    expect(home.log).toEqual(['begin', 'create thing in home', 'rollback']);
    expect(third.log).toEqual([]);
  });

  it('into the primary, from a unit on the declared one opened before the object was bound there', async () => {
    const { engine, primary, home } = await engineOf(DEFAULT_TO_HOME);
    const crossing = engine.transaction(async (tx: any) => {
      engine.registry.registerObject({ name: 'late', datasource: 'primary', fields: { title: { type: 'text' } } } as any, '__test__');
      await engine.insert('thing', { title: 'a' }, { context: tx });
      await engine.insert('late', { title: 'b' }, { context: tx });
    }, { isSystem: true });
    expect(await refusalOf(crossing)).toMatchObject({ code: CROSS_DATASOURCE_TRANSACTION_WRITE_CODE });
    expect(home.log).toEqual(['begin', 'create thing in home', 'rollback']);
    expect(primary.log).toEqual([]);
  });
});

describe('a declared datasource that cannot hold the unit', () => {
  it('with no driver: the unit stays on the primary, and the write names what is missing', async () => {
    const { engine, primary } = await engineOf(DEFAULT_TO_HOME, { home: 'unregistered' });
    await expect(insertThing(engine)).rejects.toThrow("Datasource 'home' mapped for object 'thing' is not registered");
    expect(primary.log).toEqual(['begin', 'rollback']);
  });

  it('with no transactions: `require: true` writes nothing, and names it', async () => {
    const { engine, primary, home } = await engineOf(DEFAULT_TO_HOME, { home: 'none' });
    const work = vi.fn();
    expect(await refusalOf(engine.transaction(work, { isSystem: true }, { require: true })))
      .toEqual({ code: TRANSACTION_UNSUPPORTED_CODE, status: undefined, datasource: 'home' });
    expect(await refusalOf(new ScopedContext({ isSystem: true } as any, engine).transaction(work, { require: true })))
      .toEqual({ code: TRANSACTION_UNSUPPORTED_CODE, status: undefined, datasource: 'home' });
    expect(work).not.toHaveBeenCalled();
    expect([...primary.log, ...home.log]).toEqual([]);
    expect(engine.canRequireTransaction('thing')).toBe(false);
  });

  it('on a primary with no transactions, a declared datasource that has them holds the unit', async () => {
    const { engine, home } = await engineOf(DEFAULT_TO_HOME, { primary: 'none' });
    await insertThing(engine);
    expect(home.log).toEqual(['begin', 'create thing in home', 'commit']);
  });

  it('with no transactions on either: the unit runs without one, and the warning names it', async () => {
    const { engine, home } = await engineOf(DEFAULT_TO_HOME, { primary: 'none', home: 'none' });
    await insertThing(engine);
    expect(home.log).toEqual(['create thing']);
    expect(degradesNamed()).toEqual(['home']);
  });

  it('with no transactions: `ctx.api.transaction` runs without one, says it owns none, and the warning names it', async () => {
    const { engine, primary, home } = await engineOf(DEFAULT_TO_HOME, { home: 'none' });
    const owned = await new ScopedContext({ isSystem: true } as any, engine).transaction(async (tx: any, info: any) => {
      await tx.object('thing').insert({ title: 'a' });
      return info.owned;
    });
    expect(owned).toBe(false);
    expect(home.log).toEqual(['create thing']);
    expect(primary.log).toEqual([]);
    expect(degradesNamed()).toEqual(['home']);
  });

  // `engineCanRollBack` (`@objectstack/core`) asks the primary: an atomic batch
  // it lets through must not run without a rollback, so its write is refused.
  it('with no transactions, where the primary has them: a plain unit stays on the primary, and the write is refused', async () => {
    const { engine, primary, home } = await engineOf(DEFAULT_TO_HOME, { home: 'none' });
    expect(await refusalOf(insertThing(engine))).toMatchObject({ code: CROSS_DATASOURCE_TRANSACTION_WRITE_CODE });
    expect(primary.log).toEqual(['begin', 'rollback']);
    expect(home.log).toEqual([]);
  });

  it('with only short ones: `ctx.api.transaction` opens one there', async () => {
    const { engine, primary, home } = await engineOf(DEFAULT_TO_HOME, { home: 'short' });
    await new ScopedContext({ isSystem: true } as any, engine).transaction((tx: any) => tx.object('thing').insert({ title: 'a' }));
    expect(home.log).toEqual(['begin short', 'create thing in home', 'commit']);
    expect(primary.log).toEqual([]);
  });
});

describe('a save the caller may send twice, on a primary with only short transactions', () => {
  const receipt = { id: 'r1', fingerprint: 'f1' };
  const save = (engine: ObjectQL, named?: typeof receipt) => saveUnitOf(engine, named && { ...named, records: () => [] })!(
    (tx: any) => engine.insert('thing', { title: 'a' }, { context: tx }), { isSystem: true }, { require: true },
  );

  // An ordinary unit keeps no receipt, so the repeat would be stored too.
  it('is refused where the declared datasource opens ordinary ones; without a receipt it is stored there', async () => {
    const { engine, home } = await engineOf(DEFAULT_TO_HOME, { primary: 'short' });
    expect(await refusalOf(save(engine, receipt))).toMatchObject({ code: CROSS_DATASOURCE_TRANSACTION_WRITE_CODE });
    expect(home.log).toEqual([]);
    await save(engine);
    expect(home.log).toEqual(['begin', 'create thing in home', 'commit']);
  });

  it('is stored in a short one where the declared datasource opens those', async () => {
    const { engine, primary, home } = await engineOf(DEFAULT_TO_HOME, { primary: 'short', home: 'short' });
    await save(engine, receipt);
    expect(home.log).toEqual(['begin short', 'create thing in home', 'commit']);
    expect(primary.log).toEqual([]);
  });
});

// Control: green before the change too.
describe('a deployment that keeps everything in the primary', () => {
  const same: Array<[string, Rules | undefined]> = [
    ['no mapping', undefined],
    ['an empty mapping', []],
    ['a rule for everything else that names `default`', [{ default: true, datasource: 'default' }]],
    ['a rule for everything else that names the primary itself', [{ default: true, datasource: 'primary' }]],
    ['rules, and none for everything else', [{ objectPattern: 'other_*', datasource: 'home' }]],
  ];
  it.each(same)('%s: opens, writes and commits on the primary', async (_name, rules) => {
    const { engine, primary, home } = await engineOf(rules);
    await insertThing(engine);
    expect(primary.log).toEqual(['begin', 'create thing in primary', 'commit']);
    expect(home.log).toEqual([]);
    expect(engine.canRequireTransaction('thing')).toBe(true);
  });

  it.each(same)('%s: a primary with no transactions is what the refusal and the warning name', async (_name, rules) => {
    const { engine, primary } = await engineOf(rules, { primary: 'none' });
    expect(await refusalOf(engine.transaction(async () => undefined, { isSystem: true }, { require: true })))
      .toMatchObject({ code: TRANSACTION_UNSUPPORTED_CODE, datasource: 'primary' });
    await insertThing(engine);
    expect(primary.log).toEqual(['create thing']);
    expect(degradesNamed()).toEqual(['primary']);
  });
});

