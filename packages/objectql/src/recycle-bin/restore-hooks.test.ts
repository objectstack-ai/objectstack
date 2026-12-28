// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45882] `beforeRestore` / `afterRestore` at the engine: the context the raw
 * `registerHook` handler gets, what a handler may do with it, and a restore no
 * hook asks about. The driver has no transactions, so a refusal takes the
 * writes back one by one. The same events through the HTTP routes, the sandbox
 * and real databases: `packages/runtime/src/restore-hook-events.integration.test.ts` and
 * `hook-write-unit-real-driver-45882.integration.test.ts` beside it.
 */

import { describe, expect, it, vi } from 'vitest';
import { RECYCLE_BIN_ENTRY_FIELDS, RECYCLE_BIN_OBJECT, type HookContext } from '@objectstack/spec/data';
import { CONTEXT_TIMEZONE_SLOT } from '../context-timezone.js';
import { ObjectQL } from '../engine.js';
import { bindHooksToEngine } from '../hook-binder.js';

type Row = Record<string, any>;

const SYSTEM = { context: { isSystem: true } };

const text = (name: string) => ({ name, type: 'text' as const });
const OBJECTS: Row[] = [
  { name: 'account', label: 'Account', fields: { id: text('id'), name: text('name'), vip: { name: 'vip', type: 'boolean' }, tags: { name: 'tags', type: 'json' }, size: { name: 'size', type: 'summary', summaryOperations: { object: 'contact', field: 'id', function: 'count', relationshipField: 'account' } } } },
  { name: 'contact', label: 'Contact', fields: { id: text('id'), name: text('name'), account: { name: 'account', type: 'master_detail', reference: 'account' } } },
  { name: 'deal', label: 'Deal', fields: { id: text('id'), account: { name: 'account', type: 'lookup', reference: 'account', deleteBehavior: 'set_null' } } },
  { name: RECYCLE_BIN_OBJECT, label: 'Bin', managedBy: 'engine-owned', fields: RECYCLE_BIN_ENTRY_FIELDS },
];

/** Rows by object; `calls` names every write in order. */
function makeDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const of = (o: string) => stores.get(o) ?? stores.set(o, new Map()).get(o)!;
  const calls: string[] = [];
  let next = 0;
  const holds = (row: Row, where: Row | undefined): boolean => Object.entries(where ?? {}).every(([key, want]) => {
    if (key === '$and') return (want as Row[]).every((w) => holds(row, w));
    if (key.startsWith('$')) throw new Error(`the test driver has no ${key}`);
    if (want && typeof want === 'object' && Array.isArray(want.$in)) return want.$in.includes(row[key]);
    return (row[key] ?? null) === (want ?? null);
  });
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {}, calls,
    rows: (o: string) => [...of(o).values()].map((r) => ({ ...r })),
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; }, async syncSchema() {},
    async find(o: string, ast: any) {
      const rows = driver.rows(o).filter((r: Row) => holds(r, ast?.where));
      return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
    },
    async findOne(o: string, ast: any) { return (await driver.find(o, ast))[0] ?? null; },
    async count(o: string, ast: any) { return (await driver.find(o, ast)).length; },
    async create(o: string, data: Row) {
      const row = structuredClone({ ...data, id: data.id ?? `r${++next}` });
      of(o).set(row.id, row);
      calls.push(`create ${o} ${row.id}`);
      // A driver may answer with the values it was given, so a hook must not get them.
      return { ...data, id: row.id };
    },
    async update(o: string, id: string, data: Row) {
      const row = { ...of(o).get(id), ...data, id };
      of(o).set(id, row);
      calls.push(`update ${o} ${id}`);
      return { ...row };
    },
    async delete(o: string, id: string) { calls.push(`delete ${o} ${id}`); return of(o).delete(id); },
  };
  return driver;
}

/** An account with a contact and a deal, deleted: one entry of two records and one cleared reference. */
async function boot(transactions = false) {
  const logs: string[] = [];
  const engine = new ObjectQL({ logger: { debug() {}, info() {}, warn: (m: string) => void logs.push(m), error: (m: string) => void logs.push(m) } } as never);
  const driver = makeDriver();
  if (transactions) Object.assign(driver, { supports: { transactions: true }, beginTransaction: async () => ({}), commit: async () => {}, rollback: async () => {} });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const o of OBJECTS) engine.registry.registerObject(o as never, '__test__');
  await engine.insert('account', { id: 'a1', name: 'Acme', vip: 1, tags: { tier: ['gold'] } } as never);
  await engine.insert('contact', { id: 'c1', name: 'Ann', account: 'a1' } as never);
  await engine.insert('deal', { id: 'd1', account: 'a1' } as never);
  await engine.delete('account', { where: { id: 'a1' } } as never);
  const [entry] = driver.rows(RECYCLE_BIN_OBJECT);
  driver.calls.length = 0;
  logs.length = 0;
  return { engine, driver, logs, entry: entry.id as string };
}

describe('the context of a restore hook', () => {
  it('is an insert hook\'s: one object through both phases, no previous, and the stored record as the result', async () => {
    const { engine, entry } = await boot();
    const seen: HookContext[] = [];
    const at: Row[] = [];
    const look = (ctx: HookContext) => { seen.push(ctx); at.push({ ...ctx, input: undefined, result: ctx.result }); };
    for (const event of ['beforeRestore', 'afterRestore']) engine.registerHook(event, look, { object: ['account', 'contact'] });
    await engine.restore(entry, { context: { userId: 'u1', isSystem: true } });

    expect(at.map((c) => [c.event, c.object, c.dispatch.mode, c.dispatch.index])).toEqual([
      ['beforeRestore', 'account', 'per-row', 0], ['beforeRestore', 'contact', 'per-row', 0],
      ['afterRestore', 'account', 'per-row', 0], ['afterRestore', 'contact', 'per-row', 0],
    ]);
    expect(seen[2]).toBe(seen[0]);
    expect(new Set(at.map((c) => c.dispatch.scope)).size).toBe(1);
    expect(at[0]).toMatchObject({ user: { id: 'u1' }, session: { userId: 'u1' }, result: undefined });
    expect('previous' in seen[0]!).toBe(false);
    expect('notice' in seen[0]!).toBe(false);
    expect((seen[0]!.input as Row).data).toMatchObject({ id: 'a1', name: 'Acme', vip: true, tags: { tier: ['gold'] } });
    expect(at[2]!.result).toMatchObject({ id: 'a1', name: 'Acme', vip: true });
  });

  it('runs each phase where the contract says: before the first write, and before the roll-ups and the event', async () => {
    const { engine, driver, entry } = await boot();
    // [#46412] A contact the entry does not hold: the account comes back with a total of 1, and only a total that moves is written.
    await driver.create('contact', { id: 'c2', name: 'Bob', account: 'a1' });
    driver.calls.length = 0;
    for (const event of ['beforeRestore', 'afterRestore']) engine.registerHook(event, (ctx: HookContext) => void driver.calls.push(`${event} ${ctx.object}`), { object: ['account', 'contact'] });
    engine.setRealtimeService({ publish: async (e: Row) => void driver.calls.push(`${e.type} ${e.object}`) } as never);
    await engine.restore(entry, SYSTEM);
    const order: string[] = driver.calls;
    expect(order.slice(0, 5)).toEqual(['beforeRestore account', 'beforeRestore contact', 'create account a1', 'create contact c1', 'update deal d1']);
    const first = (start: string) => order.findIndex((c) => c.startsWith(start));
    expect(first('afterRestore account')).toBeGreaterThan(first('update deal'));
    expect(first('delete sys_recycle_bin')).toBeGreaterThan(first('afterRestore contact'));
    expect(first('update account a1')).toBeGreaterThan(first('afterRestore contact'));
    expect(first('data.record.restored')).toBeGreaterThan(first('update account a1'));
  });

  it('a system restore judges a condition in the organization\'s time zone', async () => {
    const { engine, entry } = await boot();
    (engine as any)[CONTEXT_TIMEZONE_SLOT] = async (context: Row) => ({ ...context, timezone: 'Asia/Shanghai' });
    const zones: unknown[] = [];
    engine.registerHook('beforeRestore', (ctx: HookContext) => void zones.push((ctx.api as any).executionContext.timezone), { object: 'account' });
    await engine.restore(entry, { context: { isSystem: true } });
    expect(zones).toEqual(['Asia/Shanghai']);
  });
});

describe('a beforeRestore hook cannot change the record', () => {
  const changes: Array<[string, (data: Row, ctx: HookContext) => void, string[]]> = [
    ['a field assigned', (d) => { d.name = 'Other'; }, ['name']],
    ['a field added', (d) => { d.extra = 1; }, ['extra']],
    ['a field deleted', (d) => { delete d.name; }, ['name']],
    ['its id', (d) => { d.id = 'other'; }, ['id']],
    ['a value inside a value', (d) => { d.tags.tier.push('silver'); }, ['tags']],
    ['the payload replaced', (d, ctx) => { (ctx.input as Row).data = { ...d, name: 'Other' }; }, ['name']],
  ];
  it.each(changes)('%s refuses the restore, and nothing is written', async (_what, change, fields) => {
    const { engine, driver, entry } = await boot();
    engine.registerHook('beforeRestore', (ctx: HookContext) => change((ctx.input as Row).data, ctx), { object: 'account' });
    await expect(engine.restore(entry, SYSTEM)).rejects.toMatchObject({ code: 'ERR_HOOK_CHANGED_RESTORED_ROW', object: 'account', recordId: 'a1', fields });
    expect(driver.calls).toEqual([]);
    expect(driver.rows(RECYCLE_BIN_OBJECT)).toHaveLength(1);
  });

  it('CONTROL: an equal value is no change', async () => {
    const { engine, driver, entry } = await boot();
    engine.registerHook('beforeRestore', (ctx: HookContext) => { (ctx.input as Row).data = { ...structuredClone((ctx.input as Row).data), name: 'Acme', none: undefined }; }, { object: 'account' });
    await engine.restore(entry, SYSTEM);
    expect(driver.rows('account')).toMatchObject([{ id: 'a1', name: 'Acme' }]);
  });

  it('and what an afterRestore hook does to its result reaches neither the store nor the event', async () => {
    const { engine, driver, entry } = await boot();
    const published: Row[] = [];
    engine.setRealtimeService({ publish: async (e: Row) => { if (e.type === 'data.record.restored') published.push(e.payload.after); } } as never);
    engine.registerHook('afterRestore', (ctx: HookContext) => { const row = ctx.result as Row; row.name = 'Other'; row.tags.tier.push('silver'); ctx.result = { id: 'x' }; }, { object: 'account' });
    expect(await engine.restore(entry, SYSTEM)).toMatchObject({ recordId: 'a1' });
    expect(driver.rows('account')).toMatchObject([{ name: 'Acme', tags: { tier: ['gold'] } }]);
    expect(published[0]).toMatchObject({ id: 'a1', name: 'Acme', tags: { tier: ['gold'] } });
  });
});

describe('a refusal, on a driver without transactions', () => {
  it('from afterRestore takes back the records and the reference, and keeps the entry', async () => {
    const { engine, driver, entry } = await boot();
    const refusal = Object.assign(new Error('no'), { code: 'NOT_NOW', status: 409 });
    engine.registerHook('afterRestore', () => { throw refusal; }, { object: 'contact' });
    await expect(engine.restore(entry, SYSTEM)).rejects.toBe(refusal);
    expect([driver.rows('account'), driver.rows('contact')]).toEqual([[], []]);
    expect(driver.rows('deal')).toMatchObject([{ id: 'd1', account: null }]);
    expect(driver.rows(RECYCLE_BIN_OBJECT).map((r: Row) => r.id)).toEqual([entry]);
  });
});

describe('who is asked, and who is not', () => {
  it('CONTROL: with no hook on the pair no hook is dispatched and no context is built', async () => {
    const { engine, driver, entry } = await boot();
    const other = vi.fn();
    for (const event of ['beforeInsert', 'afterInsert']) engine.registerHook(event, other, { object: ['account', 'contact'] });
    engine.registerHook('beforeRestore', other, { object: 'deal' });
    const built = vi.spyOn(engine as any, 'buildSession');
    const dispatched = vi.spyOn(engine, 'triggerHooks');
    await engine.restore(entry, SYSTEM);
    expect(driver.rows('account')).toHaveLength(1);
    expect(other).not.toHaveBeenCalled();
    // The one update dispatch is the re-link's, on the deal.
    expect(new Set(dispatched.mock.calls.map(([event, ctx]) => `${event} ${ctx.object}`)).has('beforeRestore account')).toBe(false);
    expect(dispatched.mock.calls.some(([event]) => /Restore$|Insert$/.test(event))).toBe(false);
    built.mockRestore();
  });

  it('a handler registered under the name before the engine had it is now called on a restore, with no warning', async () => {
    const { engine, logs, entry } = await boot();
    const handler = vi.fn();
    engine.registerHook('beforeRestore', handler, { object: 'account' });
    expect(logs.filter((l) => l.includes('beforeRestore'))).toEqual([]);
    await engine.restore(entry, SYSTEM);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('a condition reads the whole record, and previous as null', async () => {
    const { engine, entry } = await boot();
    const ran: string[] = [];
    const rule = (name: string, condition: string) => ({ name, object: 'account', events: ['beforeRestore', 'afterRestore'], condition, handler: async (ctx: HookContext) => { ran.push(`${name} ${ctx.event}`); } });
    bindHooksToEngine(engine, [rule('match', "previous == null && record.name == 'Acme'"), rule('other', "record.name == 'Other'")] as never, { packageId: 'app' } as never);
    await engine.restore(entry, SYSTEM);
    expect(ran).toEqual(['match beforeRestore', 'match afterRestore']);
  });

  it.each([[false, 1], [true, 0]])('an async afterRestore hook runs only for a restore that commits (refused: %s)', async (refused, runs) => {
    const { engine, entry } = await boot(true);
    const later = vi.fn(async () => {});
    bindHooksToEngine(engine, [{ name: 'later', object: 'account', events: ['afterRestore'], async: true, handler: later }] as never, { packageId: 'app' } as never);
    if (refused) engine.registerHook('afterRestore', () => { throw new Error('no'); }, { object: 'contact' });
    await engine.restore(entry, SYSTEM).catch(() => {});
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(later).toHaveBeenCalledTimes(runs);
  });

  it('skipAutomations leaves an app\'s hooks out and a plugin\'s in, as on an insert', async () => {
    const { engine, entry } = await boot();
    const ran: string[] = [];
    bindHooksToEngine(engine, [{ name: 'app_rule', object: 'account', events: ['beforeRestore'], handler: async () => { ran.push('app'); } }] as never, { packageId: 'app' } as never);
    engine.registerHook('beforeRestore', () => void ran.push('plugin'), { object: 'account' });
    await engine.restore(entry, { context: { isSystem: true, skipAutomations: true } as never });
    expect(ran).toEqual(['plugin']);
  });
});
