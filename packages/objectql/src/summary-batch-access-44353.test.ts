// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44353] When a `readsCurrent` scope reads the record shares, a pending
// roll-up runs first only if its recompute could move them: when a hook on the
// object that holds it does not say what its effect on access depends on, or
// names a field the recompute writes. The same on the real route, with the
// sharing plugin, is in `batch-roll-up-sharing-rule-44239.dogfood.test.ts`.

import { describe, it, expect } from 'vitest';
import { ObjectQL } from './engine.js';
import { applyDriverQueryInMemory } from './driver-query-in-memory.js';

type Row = Record<string, any>;
type Reads = readonly unknown[] | undefined;

const TOTAL = { type: 'summary', summaryOperations: { object: 'line', field: 'amount', function: 'sum' } };
const INV = {
  region: { type: 'text' }, total: TOTAL,
  gross: { type: 'number', expression: 'double(round(record.total * 110)) / 100' },
  label: { type: 'formula', expression: 'record.region' },
  account: { type: 'lookup', reference: 'account' },
};

async function rig() {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => { if (!stores.has(o)) stores.set(o, new Map()); return stores.get(o)!; };
  const select = (o: string, ast: any) => applyDriverQueryInMemory([...storeFor(o).values()], { where: ast?.where, orderBy: ast?.orderBy, limit: ast?.limit, offset: ast?.offset });
  const writes: string[] = [];
  let n = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: { transactions: true },
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async syncSchema() {}, async execute() { return null; },
    async find(o: string, ast: any) { return select(o, ast).map((r: Row) => ({ ...r })); },
    async findOne(o: string, ast: any) { const [r] = select(o, { ...ast, limit: 1 }); return r ? { ...r } : null; },
    async count(o: string, ast: any) { return select(o, ast).length; },
    async create(o: string, data: Row) { n += 1; const row = { ...data, id: data.id ?? `r${n}` }; storeFor(o).set(row.id, row); return { ...row }; },
    async update(o: string, id: string, data: Row) { writes.push(o); const row = { ...storeFor(o).get(id), ...data, id }; storeFor(o).set(id, row); return { ...row }; },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async beginTransaction() { return { __trx: true }; }, async commit() {}, async rollback() {},
  };
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  const register = (name: string, fields: object) => engine.registry.registerObject({ name, fields } as any);
  register('account', { sum: { type: 'summary', summaryOperations: { object: 'inv', field: 'total', function: 'sum' } } });
  register('inv', INV);
  register('line', { amount: { type: 'number' }, inv: { type: 'master_detail', reference: 'inv' } });
  register('sys_record_share', { record_id: { type: 'text' } });
  register('sys_sharing_rule', { name: { type: 'text' }, total: { type: 'number' } });
  await engine.insert('account', { id: 'a1' });
  await engine.insert('inv', { id: 'i1', region: 'north', account: 'a1' });
  writes.length = 0;
  const line = () => engine.insert('line', { inv: 'i1', amount: 1 });
  const shares = () => engine.find('sys_record_share', { where: { record_id: 'i1' } });
  /** Three lines, the shares read before each as an access check reads them; answers how often `inv` was written. */
  const batch = async (between: () => Promise<unknown> = async () => {}, unit = true) => {
    writes.length = 0;
    const work = () => engine.deferSummaryRecompute(async () => { for (let i = 0; i < 3; i += 1) { await shares(); await line(); await between(); } }, { readsCurrent: true });
    await (unit ? engine.transaction(work) : work());
    return writes.filter((o) => o === 'inv').length;
  };
  return { engine, batch, line, shares };
}
const noop = () => {};

describe('[#44353] a read of the record shares beside a pending roll-up', () => {
  it.each<[string, Reads, number]>([
    ['nothing', [], 1],
    ['another field', [{ region: 'north' }], 1],
    ['the roll-up', [{ region: 'north' }, { $or: [{ total: { $gt: 5 } }] }], 3],
    ['a field it is compared with', [{ region: { $eq: { $field: 'total' } } }], 3],
    ['a field name', ['total'], 3],
    ['a stored calculated field', [{ gross: 5 }], 3],
    ['a formula', [{ label: 'x' }], 3],
    ['who changed the record', [{ updated_by: 'u1' }], 3],
    ['when it was changed', [{ updated_at: { $gt: 1 } }], 3],
    ['the hidden search column', [{ __search: 'x' }], 3],
    ['anything', undefined, 3],
    ['an answer that is not a list', { region: 'north' } as never, 3],
    ['an answer that is a bare name', 'region' as never, 3],
  ])('a hook that decides by %s', async (_name, reads, writes) => {
    const { engine, batch } = await rig();
    engine.registerHook('afterUpdate', noop, { object: 'inv', accessReads: () => reads });
    expect(await batch()).toBe(writes);
  });

  it.each<[string, Reads, number]>([['the roll-up over it', [{ sum: 5 }], 3], ['another field', [{ name: 'x' }], 1]])(
    'a hook further up the chain that decides by %s', async (_name, reads, writes) => {
      const { engine, batch } = await rig();
      engine.registerHook('afterUpdate', noop, { object: 'account', accessReads: () => reads });
      expect(await batch()).toBe(writes);
    });

  it('a hook that says nothing, or cannot answer, decides by anything; one on every object is not asked', async () => {
    const { engine, batch } = await rig();
    engine.registerHook('afterUpdate', noop, { packageId: 'global' });
    expect(await batch()).toBe(1);
    engine.registerHook('afterUpdate', noop, { object: ['inv', 'line'], packageId: 'silent' });
    expect(await batch()).toBe(3);
    engine.unregisterHooksByPackage('silent');
    engine.registerHook('afterUpdate', noop, { object: 'inv', accessReads: async () => { throw new Error('unreadable'); } });
    expect(await batch()).toBe(3);
  });

  it('a hook before the update counts once a grant depends on a field it may set', async () => {
    const { engine, batch } = await rig();
    engine.registerHook('beforeUpdate', noop, { object: 'inv', packageId: 'before' });
    expect(await batch(), 'no hook grants by a field').toBe(1);
    engine.registerHook('afterUpdate', noop, { object: 'inv', accessReads: () => [{ region: 'north' }] });
    expect(await batch()).toBe(3);
    engine.unregisterHooksByPackage('before');
    engine.registerHook('beforeUpdate', noop, { object: 'inv', accessReads: () => [] });
    expect(await batch()).toBe(1);
  });

  it('the hook is asked once per scope, and again after a sharing rule is written', async () => {
    const { engine, batch, shares } = await rig();
    let asked = 0;
    let reads: Reads = [{ region: 'north' }];
    engine.registerHook('afterUpdate', noop, {
      object: 'inv',
      // Reads through the engine, as the sharing plugin does, by a name that would run what is pending if it were asked inside the scope.
      accessReads: async () => { asked += 1; await engine.find('sys_sharing_rule', { where: { total: 5 } }); return reads; },
    });
    expect([await batch(), asked]).toEqual([1, 1]);
    asked = 0;
    let rules = 0;
    const writes = await batch(async () => { if (rules++ === 1) { reads = ['total']; await engine.insert('sys_sharing_rule', { name: 'r' }); } });
    // Lines 1 and 2 are pending when the rule changes; the next check runs them, and line 3 is the end's.
    expect([writes, asked]).toEqual([2, 2]);
    // A raw command may write a rule, and its text is not read: the hook is asked again at the next check.
    reads = [{ region: 'north' }];
    asked = 0;
    let step = 0;
    await batch(async () => {
      if (step === 1) { reads = ['total']; await engine.execute('UPDATE sys_sharing_rule SET active = 1', { object: 'inv' }); }
      if (step === 2) await shares();
      step += 1;
    });
    expect(asked).toBe(2);
  });

  it('outside a transaction every hook decides by anything: one that waits for the commit does not wait', async () => {
    const { engine, batch } = await rig();
    engine.registerHook('afterUpdate', noop, { object: 'inv', accessReads: () => [] });
    expect(await batch(undefined, false)).toBe(3);
  });
});
