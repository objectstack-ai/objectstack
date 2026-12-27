// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45495] A switched-off package's hooks do not run: which package a bound
 * hook answers to, and when the switch is read.
 *
 * A REAL engine and registry: hooks go through `bindHooks`, and `run` asks
 * `triggerHooks`, the dispatch every write takes; a read is a real `find` over
 * a stub driver. The running server, with its doors and a restart, is
 * `packages/qa/dogfood/test/hook-switched-off-package-45495.dogfood.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { storedInEnvironment, withAppAutomationOwner } from '@objectstack/core';
import type { Hook, HookContext } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';

const APP = 'com.qa.app';
const MODULE = 'com.qa.module';
const OTHER = 'com.qa.other';
const logger: any = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), fatal: vi.fn() };
logger.child = () => logger;

let engine: ObjectQL;
let marks: string[];
const install = (...ids: string[]) => {
  for (const id of ids) {
    engine.registry.installPackage({ id, name: id, namespace: id.split('.').pop(), version: '1.0.0', type: 'app' } as never, 'code');
  }
};
beforeEach(() => {
  engine = new ObjectQL({ logger });
  marks = [];
  install(APP, MODULE, OTHER);
});

const hook = (mark: string, extra: Partial<Hook> = {}): Hook => ({
  name: 'stamp', object: 'account', events: ['beforeInsert'], priority: 100,
  handler: (async () => { marks.push(mark); }) as never, ...extra,
} as Hook);
/** A hook read off a stored row that names `packageId`, as the resync's read stamps it. */
const saved = (mark: string, packageId: string | null, extra: object = {}) =>
  withAppAutomationOwner({ ...hook(mark), ...extra }, storedInEnvironment(packageId));
/** Register the hook as an item `packageId` ships, as its install does. */
const ships = (packageId: string, name = 'stamp') =>
  engine.registry.registerItem('hook', { name, label: packageId, object: 'account', events: ['beforeInsert'] } as never, 'name', packageId);

const run = async (event = 'beforeInsert'): Promise<string[]> => {
  marks = [];
  await engine.triggerHooks(event, { object: 'account', event, input: {} } as unknown as HookContext);
  return marks;
};

describe('the hooks of a switched-off package (#45495)', () => {
  it('a shipped hook stops at the disable and starts at the enable, with no re-bind; the other package\'s of the name goes on', async () => {
    for (const id of [MODULE, OTHER]) { ships(id); engine.bindHooks([hook(id)], { packageId: `app:${id}` }); }
    expect(await run()).toEqual([MODULE, OTHER]);
    engine.registry.disablePackage(MODULE);
    expect(await run()).toEqual([OTHER]);
    engine.registry.enablePackage(MODULE);
    expect(await run()).toEqual([MODULE, OTHER]);
  });

  it('a saved hook answers to the package its row names, never to the one its body claims', async () => {
    engine.bindHooks(
      [saved('module', MODULE), saved('other', OTHER, { _packageId: MODULE }), saved('no package', null, { _packageId: MODULE })],
      { packageId: 'metadata-service' },
    );
    engine.registry.disablePackage(MODULE);
    expect(await run()).toEqual(['other', 'no package']);
  });

  it('a hook only the metadata service answered answers to the package its loader stamped', async () => {
    const loaded = (mark: string, _packageId?: string) => ({ ...hook(mark), ...(_packageId ? { _packageId } : {}) });
    engine.bindHooks([loaded('module', MODULE), loaded('file'), loaded('rehydrated', 'sys_metadata')], { packageId: 'metadata-service' });
    engine.registry.disablePackage(MODULE);
    expect(await run()).toEqual(['file', 'rehydrated']);
  });

  it('a host\'s own bind may name the package bare', async () => {
    engine.bindHooks([hook('module')], { packageId: MODULE });
    engine.registry.disablePackage(MODULE);
    expect(await run()).toEqual([]);
  });

  it('is read before the condition: a condition that cannot be evaluated refuses no write while the package is off', async () => {
    engine.bindHooks([hook('module', { condition: { dialect: 'cel', source: 'nowhere.at.all == 1' } as never })], { packageId: `app:${MODULE}` });
    await expect(run()).rejects.toMatchObject({ name: 'HookConditionError' });
    engine.registry.disablePackage(MODULE);
    expect(await run()).toEqual([]);
  });

  it('holds for an after* hook, an async one and a batch one', async () => {
    const after = (name: string, extra: Partial<Hook>) => hook(name, { name, events: ['afterInsert'], ...extra } as never);
    engine.bindHooks([after('blocking', {}), after('async', { async: true }), after('batch', { batch: true } as never)], { packageId: `app:${MODULE}` });
    expect((await run('afterInsert')).sort()).toEqual(['async', 'batch', 'blocking']);
    engine.registry.disablePackage(MODULE);
    expect(await run('afterInsert')).toEqual([]);
  });

  it.each([
    ['another package\'s object', APP],
    ['the package\'s own object', MODULE],
  ])('holds for a read: beforeFind and afterFind stop at the disable and start at the enable, on %s', async (_whose, owner) => {
    const stored = [{ id: 'a1', region: 'NA', phone: '555-0100' }, { id: 'a2', region: 'EU', phone: '555-0101' }];
    const matches = (row: object, where: object = {}) => Object.entries(where).every(([key, value]) => (row as Record<string, unknown>)[key] === value);
    engine.registerDriver({
      name: 'rows', version: '0.0.0', supports: {}, connect: async () => {}, disconnect: async () => {}, checkHealth: async () => true,
      find: async (_object: string, ast: { where?: object; limit?: number }) => {
        const rows = stored.filter((row) => matches(row, ast.where));
        return (typeof ast.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((row) => ({ ...row }));
      },
    } as never, true);
    await engine.init();
    engine.registry.registerObject({
      name: 'account', fields: { id: { type: 'text', primaryKey: true }, region: { type: 'text' }, phone: { type: 'text' } },
    } as never, owner);
    const reads = (name: string, event: string, handler: (ctx: any) => void) =>
      hook(name, { name, events: [event], handler: (async (ctx: unknown) => handler(ctx)) as never } as never);
    engine.bindHooks([
      reads('narrow', 'beforeFind', (ctx) => { ctx.input.ast.where = { region: 'NA' }; }),
      reads('mask', 'afterFind', (ctx) => { for (const row of ctx.result) row.phone = '***'; }),
    ], { packageId: `app:${MODULE}` });

    const read = () => engine.find('account', { fields: ['id', 'region', 'phone'] });
    const hooked = [{ id: 'a1', region: 'NA', phone: '***' }];
    expect(await read()).toEqual(hooked);
    engine.registry.disablePackage(MODULE);
    expect(await read(), 'the query as asked, the result as stored').toEqual(stored);
    engine.registry.enablePackage(MODULE);
    expect(await read(), 'the next read, with no write in between').toEqual(hooked);
  });

  it('leaves a hook a plugin registers in code alone, whatever owner it names', async () => {
    engine.registerHook('beforeInsert', async () => { marks.push('code'); }, { object: 'account', packageId: MODULE });
    engine.registry.disablePackage(MODULE);
    expect(await run()).toEqual(['code']);
  });

  it('before the package\'s row is registered, the recorded switch answers', async () => {
    const LATE = 'com.qa.late';
    engine.registry.setInitialDisabledPackageIds([LATE]);
    engine.bindHooks([saved('late', LATE)], { packageId: 'metadata-service' });
    expect(await run()).toEqual([]);
    install(LATE);
    expect(await run(), 'its row landed disabled').toEqual([]);
    engine.registry.enablePackage(LATE);
    expect(await run()).toEqual(['late']);
  });

  describe('a module\'s hook the runtime binds under the artifact\'s package, for a function they share', () => {
    const bindUnderApp = () => engine.bindHooks([hook('shared')], { packageId: `app:${APP}` });

    it('answers to the module, the one package that ships it', async () => {
      ships(MODULE);
      bindUnderApp();
      engine.registry.disablePackage(MODULE);
      expect(await run()).toEqual([]);
    });

    it.each([
      ['the artifact\'s own package ships the name too', [APP, MODULE]],
      ['two other packages ship the name', [MODULE, OTHER]],
    ])('goes on where nothing says it is the module\'s: %s', async (_when, shippers) => {
      for (const id of shippers) ships(id);
      bindUnderApp();
      engine.registry.disablePackage(MODULE);
      expect(await run()).toEqual(['shared']);
    });
  });
});
