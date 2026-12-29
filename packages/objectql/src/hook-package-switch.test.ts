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
import { LATEST_PER } from './latest-per.js';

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

/**
 * [#39769] The engine also ASKS about its hooks, to size the work ahead of a
 * dispatch. These ask what the dispatch would run, so a withheld hook is not
 * counted and nothing is refused over it: the per-row ceiling of a bulk write,
 * one row per group, the import preview, the relation semi-join, a restore.
 */
describe('hasHooksFor and the import preview do not count the hooks of a switched-off package', () => {
  /** One matched row more than the per-row ceiling of a bulk write admits. */
  const MANY = Array.from({ length: ObjectQL.MAX_BULK_PER_ROW_HOOK_ROWS + 1 }, (_, i) => ({ id: `a${i}`, region: 'NA' }));
  const FEW = MANY.slice(0, 2);
  /** Runs inside the driver's own write: the switch may flip there. */
  let whileWriting: () => void;
  /** An engine over `stored`, by a driver the one-row-per-group read is served by. */
  const boot = async (stored: Array<Record<string, unknown>>) => {
    whileWriting = () => {};
    const write = async () => { whileWriting(); return stored.length; };
    engine.registerDriver({
      name: 'com.objectstack.driver.sql', version: '0.0.0', supports: {}, connect: async () => {}, disconnect: async () => {}, checkHealth: async () => true,
      find: async () => stored.map((row) => ({ ...row })), findOne: async () => ({ ...stored[0] }),
      create: async (_object: string, row: object) => row, updateMany: write, deleteMany: write,
    } as never, true);
    await engine.init();
    engine.registry.registerObject({
      name: 'account', fields: { id: { type: 'text', primaryKey: true }, title: { type: 'text', required: true }, region: { type: 'text' } },
    } as never, APP);
  };
  const bind = (id: string, event: string) =>
    engine.bindHooks([hook(id, { events: [event], handler: (async (ctx: any) => { marks.push(`${id}:${ctx.input.id}`); }) as never } as never)], { packageId: `app:${id}` });
  const refusalOf = (asked: Promise<unknown>) => asked.then(() => undefined, (e: { code?: string }) => e.code ?? String(e));

  const updateAll = () => engine.update('account', { region: 'EU' }, { multi: true, where: { region: 'NA' } } as never);
  const deleteAll = () => engine.delete('account', { multi: true, where: { region: 'NA' } } as never);
  const newestPerRegion = () => engine.find('account', {}, { [LATEST_PER]: { by: ['region'], orderBy: [{ field: 'id', order: 'desc' }] } } as never);

  it.each([
    ['a bulk update over the ceiling', 'beforeUpdate', 'ERR_BULK_PER_ROW_HOOK_LIMIT', updateAll],
    ['a bulk update over the ceiling', 'afterUpdate', 'ERR_BULK_PER_ROW_HOOK_LIMIT', updateAll],
    ['a bulk delete over the ceiling', 'beforeDelete', 'ERR_BULK_PER_ROW_HOOK_LIMIT', deleteAll],
    ['a bulk delete over the ceiling', 'afterDelete', 'ERR_BULK_PER_ROW_HOOK_LIMIT', deleteAll],
    ['one row per group', 'afterFind', 'INVALID_QUERY', newestPerRegion],
  ])('%s is refused for a %s hook only while something would run it', async (_what, event, code, ask) => {
    await boot(MANY);
    bind(MODULE, event);
    expect(await refusalOf(ask()), 'on').toBe(code);
    engine.registry.disablePackage(MODULE);
    expect(await refusalOf(ask()), 'off').toBeUndefined();
    expect(marks, 'and the hook did not run').toEqual([]);
    engine.registry.enablePackage(MODULE);
    expect(await refusalOf(ask()), 'on again, from the next one').toBe(code);

    engine.registry.disablePackage(MODULE);
    bind(OTHER, event);
    expect(await refusalOf(ask()), 'another package\'s hook still counts').toBe(code);
    engine.registry.disablePackage(OTHER);
    expect(await refusalOf(ask()), 'both off').toBeUndefined();
    engine.registerHook(event, async () => {}, { object: 'account', packageId: MODULE });
    expect(await refusalOf(ask()), 'a hook registered in code still counts').toBe(code);
  });

  it('the import preview calls a blank fillable only while a hook could fill it, as the write then judges', async () => {
    await boot([]);
    const fill = hook('fill', { handler: (async (ctx: any) => { ctx.input.data.title = 'filled'; }) as never });
    engine.bindHooks([fill], { packageId: `app:${MODULE}` });
    const preview = async () => (await engine.validate('account', { region: 'NA' })).valid;
    const write = () => refusalOf(engine.insert('account', { region: 'NA' }));

    expect([await preview(), await write()]).toEqual([true, undefined]);
    engine.registry.disablePackage(MODULE);
    expect([await preview(), await write()]).toEqual([false, 'VALIDATION_FAILED']);
    engine.bindHooks([fill], { packageId: `app:${OTHER}` });
    expect([await preview(), await write()], 'another package\'s hook still counts').toEqual([true, undefined]);
    engine.registry.disablePackage(OTHER);
    engine.registry.enablePackage(MODULE);
    expect([await preview(), await write()]).toEqual([true, undefined]);
  });

  it('the shared answer is what the dispatch runs, on every event an asker names', async () => {
    const asks = (event: string) => (engine as unknown as { hasHooksFor(event: string, object: string): boolean }).hasHooksFor(event, 'account');
    for (const event of ['beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete', 'afterFind', 'beforeRestore', 'afterRestore']) {
      for (const id of [MODULE, OTHER]) engine.bindHooks([hook(id, { events: [event] } as never)], { packageId: `app:${id}` });
      for (const off of [[], [MODULE], [OTHER], [MODULE, OTHER]]) {
        for (const id of off) engine.registry.disablePackage(id);
        expect(asks(event), `${event}, off: ${off}`).toBe((await run(event)).length > 0);
        for (const id of off) engine.registry.enablePackage(id);
      }
    }
  });

  it.each([['afterUpdate', updateAll], ['afterDelete', deleteAll]])(
    'a package switched on while a bulk write runs: its %s hook starts with the next write, once per row', async (event, ask) => {
      await boot(FEW);
      bind(MODULE, event);
      engine.registry.disablePackage(MODULE);
      whileWriting = () => { engine.registry.enablePackage(MODULE); };
      await ask();
      expect(marks, 'never once for the whole write, with no record named').toEqual([]);
      await ask();
      expect(marks).toEqual([`${MODULE}:a0`, `${MODULE}:a1`]);
    });
});

/**
 * [#39769] One asker stands AFTER its dispatch: did a `beforeUpdate` hook write
 * the row an `increment` adds to? The switch may flip while that hook runs, so
 * the question is asked on both sides. A store with a transaction and the
 * driver's one statement shows the number that stays; the real databases are in
 * `packages/rest/src/update-increment-dialects.test.ts`.
 */
describe('an increment is refused when a hook moved its row, whenever the package was switched', () => {
  /** The one stored row, the way a transaction leaves it. */
  let row: Record<string, any>;
  const boot = async (moves: (ctx: any) => Promise<unknown>) => {
    row = { id: 'a1', qty: 10 };
    engine.registerDriver({
      name: 'stock', version: '0.0.0', supports: { lockRows: true, atomicIncrement: true },
      connect: async () => {}, disconnect: async () => {}, checkHealth: async () => true,
      beginTransaction: async () => ({ undo: { ...row } }), commit: async () => {}, rollback: async (trx: { undo: typeof row }) => { row = trx.undo; },
      find: async () => [{ ...row }], findOne: async () => ({ ...row }),
      update: async (_object: string, _id: string, data: object) => ({ ...(row = { ...row, ...data }) }),
      incrementById: async (_object: string, _id: string, { increment, set }: { increment: { qty: { by: number } }; set: object }) =>
        ({ ...(row = { ...row, ...set, qty: row.qty + increment.qty.by }) }),
    } as never, true);
    await engine.init();
    engine.registry.registerObject({ name: 'account', fields: { id: { type: 'text', primaryKey: true }, qty: { type: 'number' } } } as never, APP);
    engine.bindHooks([hook(MODULE, {
      events: ['beforeUpdate'],
      handler: (async (ctx: any) => {
        if (ctx.input.data.qty === 100) return; // the hook's own write below
        marks.push(MODULE);
        await moves(ctx);
      }) as never,
    } as never)], { packageId: `app:${MODULE}` });
  };
  const moveRow = (ctx: any) => ctx.api.object('account').update({ id: 'a1', qty: 100 });
  const take3 = () => engine.update('account', { id: 'a1' }, { increment: { qty: { by: -3 } } } as never);

  it.each([
    ['stays on', () => {}, async (ctx: any) => { await moveRow(ctx); }],
    ['is switched off while its hook runs', () => {}, async (ctx: any) => { await moveRow(ctx); engine.registry.disablePackage(MODULE); }],
    ['is switched on just before its hook runs', () => {
      engine.registry.disablePackage(MODULE);
      const dispatch = engine.triggerHooks.bind(engine);
      vi.spyOn(engine, 'triggerHooks').mockImplementation(async (...args) => { engine.registry.enablePackage(MODULE); await dispatch(...args); });
    }, async (ctx: any) => { await moveRow(ctx); }],
  ])('the package %s: refused, and the stored number stays', async (_when, before, moves) => {
    await boot(moves);
    before();
    await expect(take3()).rejects.toMatchObject({ code: 'ERR_HOOK_MOVED_INCREMENT' });
    expect(marks, 'the hook ran').toEqual([MODULE]);
    expect(row.qty).toBe(10);
  });

  it('a hook that leaves the row alone refuses nothing, and neither does one that is off', async () => {
    await boot(async () => { engine.registry.disablePackage(MODULE); });
    await take3();
    expect([row.qty, marks]).toEqual([7, [MODULE]]);
    await take3();
    expect([row.qty, marks], 'off, so not run').toEqual([4, [MODULE]]);
  });
});

/**
 * [#47013] The write door asks about the hooks too: it opens a transaction for a
 * metadata hook that needs one, and a database without transactions (a
 * standalone MongoDB server) refuses that write. With the package switched off a
 * write answers as it does without the package's hooks. The real driver's
 * refusal is in `mongodb-standalone-unit.test.ts` (`@objectstack/driver-mongodb`).
 */
describe('the write door opens no transaction for the hooks of a switched-off package', () => {
  let rows: Record<string, Record<string, unknown>>;
  /** The transactions opened, by how each ended. */
  let units: string[];
  const boot = async (transactions = true) => {
    rows = { a1: { id: 'a1', title: 'seed' } };
    units = [];
    engine.registerDriver({
      name: 'units', version: '0.0.0', supports: {}, connect: async () => {}, disconnect: async () => {}, checkHealth: async () => true,
      ...(transactions ? {
        beginTransaction: async () => ({ undo: structuredClone(rows), at: units.push('open') - 1 }),
        commit: async (unit: { at: number }) => { units[unit.at] = 'stored'; },
        rollback: async (unit: { undo: typeof rows; at: number }) => { rows = unit.undo; units[unit.at] = 'undone'; },
      } : {}),
      find: async () => Object.values(rows).map((row) => ({ ...row })), findOne: async () => ({ ...rows.a1 }),
      create: async (_object: string, row: { id?: string }) => ({ ...(rows[row.id ?? 'new'] = { ...row }) }),
      update: async (_object: string, id: string, data: object) => ({ ...(rows[id] = { ...rows[id], ...data }) }),
      updateMany: async (_object: string, _ast: unknown, data: object) => { rows.a1 = { ...rows.a1, ...data }; return 1; },
      delete: async (_object: string, id: string) => { delete rows[id]; return true; },
    } as never, true);
    await engine.init();
    engine.registry.registerObject({
      name: 'account', fields: { id: { type: 'text', primaryKey: true }, title: { type: 'text' }, unit: { type: 'text' } },
    } as never, APP);
  };
  const bind = (event: string, extra: Partial<Hook> = {}) => engine.bindHooks([hook(MODULE, { events: [event], ...extra } as never)], { packageId: `app:${MODULE}` });
  /** Its hook refuses the write, which is what the transaction is for. */
  const refuses = { handler: (async () => { marks.push('refused'); throw new Error('refused by the hook'); }) as never };
  const outcome = (write: Promise<unknown>) => write.then(() => 'stored', (e: { code?: string; status?: number }) => (e.code ? `${e.code}/${e.status}` : 'refused'));
  const insert = () => outcome(engine.insert('account', { id: 'a2', title: 'new' }));
  const update = () => outcome(engine.update('account', { title: 'new' }, { where: { id: 'a1' } } as never));
  const remove = () => outcome(engine.delete('account', { where: { id: 'a1' } } as never));
  const EVENTS = [
    ['beforeInsert', insert], ['afterInsert', insert], ['beforeUpdate', update], ['afterUpdate', update], ['beforeDelete', remove], ['afterDelete', remove],
  ] as const;
  /** Switched on once the door has answered: the middleware chain runs after it. */
  const switchOnDuringTheWrite = () => engine.registerMiddleware(async (_ctx, next) => { engine.registry.enablePackage(MODULE); await next(); });

  it.each(EVENTS)('a %s hook: one transaction while its package is on, none while it is off, one again after the enable', async (event, write) => {
    await boot();
    bind(event);
    await write();
    expect(units, 'on').toEqual(['stored']);
    engine.registry.disablePackage(MODULE);
    await boot();
    expect(await write(), 'off').toBe('stored');
    expect(units, 'off').toEqual([]);
    engine.registry.enablePackage(MODULE);
    await boot();
    await write();
    expect(units, 'on again').toEqual(['stored']);
  });

  it('another package\'s hook, and one with a `condition` whatever its `onError`, still open one', async () => {
    await boot();
    bind('beforeUpdate');
    engine.bindHooks([hook(OTHER, { events: ['afterUpdate'], async: true, onError: 'log', condition: 'record.title == "x"' } as never)], { packageId: `app:${OTHER}` });
    engine.registry.disablePackage(MODULE);
    await update();
    expect(units).toEqual(['stored']);
    engine.registry.disablePackage(OTHER);
    await update();
    expect(units, 'both off').toEqual(['stored']);
  });

  it.each(EVENTS)('switched on while the write runs, a %s hook starts with the next write, which it can undo', async (event, write) => {
    await boot();
    bind(event, refuses);
    engine.registry.disablePackage(MODULE);
    switchOnDuringTheWrite();
    expect(await write(), 'began while the package was off').toBe('stored');
    expect([marks, units], 'not run without a transaction').toEqual([[], []]);
    await boot();
    const before = structuredClone(rows);
    expect(await write(), 'the next one').toBe('refused');
    expect([marks, units, rows]).toEqual([['refused'], ['undone'], before]);
  });

  it('switched on while the write runs: the same for a `batch: true` hook, for a write by predicate and for `updateEach`', async () => {
    await boot();
    engine.bindHooks([
      hook('batch', { name: 'batch', events: ['afterInsert'], batch: true, ...refuses } as never),
      hook('each', { name: 'each', events: ['beforeUpdate'], ...refuses } as never),
    ], { packageId: `app:${MODULE}` });
    engine.registry.disablePackage(MODULE);
    switchOnDuringTheWrite();
    expect(await outcome(engine.insert('account', [{ id: 'a2' }, { id: 'a3' }]))).toBe('stored');
    engine.registry.disablePackage(MODULE);
    expect(await outcome(engine.update('account', { title: 'new' }, { multi: true, where: { title: 'seed' } } as never))).toBe('stored');
    expect([marks, units]).toEqual([[], []]);
    // The call has a transaction whatever the hooks are, so the hook runs in that one.
    engine.registry.disablePackage(MODULE);
    expect(await outcome(engine.updateEach('account', [{ where: { id: 'a1' }, data: { title: 'newer' } }] as never))).toBe('refused');
    expect([marks, units]).toEqual([['refused'], ['undone']]);
  });

  it('switched on while the write runs, a hook that has all it needs does run', async () => {
    await boot();
    bind('beforeUpdate', refuses);
    engine.registry.disablePackage(MODULE);
    switchOnDuringTheWrite();
    expect(await outcome(engine.transaction(async () => { await engine.update('account', { title: 'new' }, { where: { id: 'a1' } } as never); })), 'in the caller\'s transaction').toBe('refused');
    expect([marks, units, rows.a1!.title]).toEqual([['refused'], ['undone'], 'seed']);

    bind('afterUpdate', { onError: 'log' });
    engine.registry.disablePackage(MODULE);
    marks = [];
    expect(await update(), 'one that cannot undo the write asks for no transaction').toBe('stored');
    expect(marks).toEqual([MODULE]);
  });

  it('on a store with no transactions at all, a hook switched on while the write runs runs in it, as any hook there', async () => {
    await boot(false);
    bind('beforeUpdate');
    engine.registry.disablePackage(MODULE);
    switchOnDuringTheWrite();
    expect(await update()).toBe('stored');
    expect(marks).toEqual([MODULE]);
  });

  it('a caller of `triggerHooks` went through no door: its hooks run as before', async () => {
    await boot();
    bind('beforeInsert');
    expect(await run()).toEqual([MODULE]);
  });

  describe('a hook registered in code beside it is answered as with no such hook', () => {
    /** The write beside a packaged `beforeUpdate` hook: switched on, switched off, and never bound. */
    const beside = async (state: 'on' | 'off' | 'none', register: () => void) => {
      engine = new ObjectQL({ logger });
      install(APP, MODULE);
      await boot();
      if (state !== 'none') bind('beforeUpdate');
      if (state === 'off') engine.registry.disablePackage(MODULE);
      register();
      return [await update(), units, rows.a1!.title];
    };
    const code = (event: string, handler: (ctx: any) => unknown, options: object = {}) =>
      engine.registerHook(event, (async (ctx: unknown) => { await handler(ctx); }) as never, { object: 'account', packageId: 'code', ...options } as never);

    it('one that asks with `requireTransaction` has its transaction in every state', async () => {
      for (const state of ['on', 'off', 'none'] as const) {
        expect(await beside(state, () => code('afterUpdate', () => { throw new Error('refused in code'); }, { requireTransaction: true })), state)
          .toEqual(['refused', ['undone'], 'seed']);
      }
    });

    it('one that asks nothing and refuses after the write: undone only in the transaction the packaged hook had opened', async () => {
      const refuse = () => code('afterUpdate', () => { throw new Error('refused in code'); });
      expect(await beside('on', refuse)).toEqual(['refused', ['undone'], 'seed']);
      expect(await beside('none', refuse)).toEqual(['refused', [], 'new']);
      expect(await beside('off', refuse)).toEqual(['refused', [], 'new']);
    });

    it('a `transactionFields` field set late is refused before anything is written, as with no such hook', async () => {
      const late = () => {
        code('afterUpdate', () => {}, { requireTransaction: 'savepoint', transactionFields: ['unit'] });
        code('beforeUpdate', (ctx) => { ctx.input.data.unit = 'late'; });
      };
      expect(await beside('on', late)).toEqual(['stored', ['stored'], 'new']);
      expect(await beside('none', late)).toEqual(['ERR_TRANSACTION_UNSUPPORTED/undefined', [], 'seed']);
      expect(await beside('off', late)).toEqual(['ERR_TRANSACTION_UNSUPPORTED/undefined', [], 'seed']);
    });
  });
});
