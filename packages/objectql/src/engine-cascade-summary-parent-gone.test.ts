// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44986] A roll-up without a parent record does not fail the child's write.
 *
 * A delete whose cascade reaches both a roll-up's parent and its children
 * completes whichever of the two it removes first.
 *
 * An order belongs to an account and names a contract; the contract belongs to
 * the same account and totals its orders. Deleting the account walked the
 * contract first, and the order's delete then recomputed a total on a contract
 * that was already gone. That write answered "not found", and the refusal
 * stopped the whole delete.
 *
 * The same holds for a child whose stored link names no record, or a record of
 * another organization: its create, update and delete go through, and the
 * answer is the same for both.
 *
 * Control: a parent that is stored and refuses the write keeps the refusal,
 * also when what its hook answers is "not found" about another record.
 */

import { describe, it, expect } from 'vitest';
import { ObjectQL } from './engine.js';

type Row = Record<string, unknown>;

function matches(row: Row, where: any): boolean {
  if (!where || typeof where !== 'object') return true;
  return Object.entries(where).every(([k, v]) => {
    if (k === '$and') return (v as any[]).every((w) => matches(row, w));
    if (k === '$or') return (v as any[]).some((w) => matches(row, w));
    if (k.startsWith('$')) return true;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const ops = v as Record<string, unknown>;
      if ('$in' in ops) return (ops.$in as unknown[]).map(String).includes(String(row[k]));
      if ('$eq' in ops) return String(row[k]) === String(ops.$eq);
      if ('$ne' in ops) return String(row[k]) !== String(ops.$ne);
      return true;
    }
    return row[k] === v || (row[k] != null && v != null && String(row[k]) === String(v));
  });
}

function makeDriver(transactional: boolean) {
  let stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => stores.get(o) ?? (stores.set(o, new Map()), stores.get(o)!);
  const begun: unknown[] = [];
  const rolledBack: unknown[] = [];
  const snapshots = new Map<unknown, typeof stores>();
  const state = { refuseContract: false, unreadable: 0 };
  let n = 0;
  const driver: any = {
    name: 'primary', version: '0.0.0', supports: {}, begun, rolledBack, state,
    rowsOf: (o: string) => Array.from(storeFor(o).values()),
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async syncSchema() {},
    // The SQL driver's tenant wall: `options.tenantId` against the row's own.
    async find(o: string, ast: any, options?: any) {
      // Every read of a contract after the first fails, when asked to.
      if (state.unreadable && o === 'contract' && state.unreadable++ > 1) throw new Error('contract store cannot be read');
      const own = (r: Row) => !options?.tenantId || r.organization_id == null || r.organization_id === options.tenantId;
      const rows = Array.from(storeFor(o).values()).filter((r) => own(r) && matches(r, ast?.where));
      return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
    },
    async findOne(o: string, ast: any, options?: any) { return (await this.find(o, ast, options))[0] ?? null; },
    async create(o: string, data: Row) {
      const row = { ...data, id: (data.id as string) ?? `${o}_${++n}` };
      storeFor(o).set(String(row.id), row);
      return row;
    },
    async update(o: string, id: string, data: Row) {
      if (state.refuseContract && o === 'contract') throw new Error('contract store refused the write');
      const row = { ...storeFor(o).get(String(id)), ...data, id };
      storeFor(o).set(String(id), row);
      return row;
    },
    async delete(o: string, id: string) { return storeFor(o).delete(String(id)); },
    async deleteMany(o: string, ast: any) {
      const doomed = Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where));
      for (const r of doomed) storeFor(o).delete(String(r.id));
      return doomed.length;
    },
    async count(o: string, ast: any) { return (await this.find(o, ast)).length; },
    async bulkCreate(o: string, rows: Row[]) { return Promise.all(rows.map((r) => this.create(o, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
  };
  if (transactional) {
    driver.beginTransaction = async () => {
      const handle = { trx: begun.length + 1 };
      snapshots.set(handle, new Map(Array.from(stores, ([o, s]) => [o, new Map(Array.from(s, ([k, v]) => [k, { ...v }]))])));
      begun.push(handle);
      return handle;
    };
    driver.commit = async (h: unknown) => { snapshots.delete(h); };
    driver.rollback = async (h: unknown) => { stores = snapshots.get(h) ?? stores; rolledBack.push(h); };
  }
  return driver;
}

async function makeEngine(transactional: boolean, first: 'contract' | 'order') {
  const log = () => {};
  const engine = new ObjectQL({ logger: { debug: log, info: log, warn: log, error: log } } as any);
  const driver = makeDriver(transactional);
  engine.registerDriver(driver, true);
  await engine.init();
  const text = (name: string) => ({ name, type: 'text' });
  const id = { ...text('id'), primaryKey: true };
  const acct = { name: 'acct', type: 'master_detail', reference: 'acct', deleteBehavior: 'cascade' };
  engine.registry.registerObject({ name: 'acct', label: 'acct', fields: { id, name: text('name') } } as any, '__test__');
  const contract = {
    name: 'contract', label: 'contract',
    fields: {
      id, name: text('name'), acct,
      total: { name: 'total', type: 'summary', summaryOperations: { object: 'order', function: 'sum', field: 'amount', relationshipField: 'contract' } },
    },
  };
  const order = {
    name: 'order', label: 'order',
    fields: { id, amount: { name: 'amount', type: 'number' }, acct, contract: { name: 'contract', type: 'lookup', reference: 'contract' } },
  };
  // The cascade walks the dependents in the order their objects were registered.
  for (const object of first === 'contract' ? [contract, order] : [order, contract]) {
    engine.registry.registerObject(object as any, '__test__');
  }
  await engine.insert('acct', { id: 'a1', name: 'A' });
  await engine.insert('acct', { id: 'a2', name: 'B' });
  await engine.insert('contract', { id: 'c1', name: 'C1', acct: 'a1' });
  await engine.insert('contract', { id: 'c2', name: 'C2', acct: 'a2' });
  return { engine, driver };
}

const outcome = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as any);
const ids = (rows: Row[]) => rows.map((r) => r.id).sort();

describe('a cascade that removes a roll-up\'s parent before its children', () => {
  for (const transactional of [true, false]) {
    const plan = transactional ? 'atomic plan' : 'a runtime that cannot roll back';
    for (const first of ['contract', 'order'] as const) {
      it(`${plan}, ${first} first: the account and everything under it is deleted`, async () => {
        const { engine, driver } = await makeEngine(transactional, first);
        await engine.insert('order', { id: 'o1', amount: 5, acct: 'a1', contract: 'c1' });
        await engine.insert('order', { id: 'o2', amount: 7, acct: 'a1', contract: 'c1' });
        expect(await outcome(engine.delete('acct', { where: { id: 'a1' } }))).toBeNull();
        expect(ids(driver.rowsOf('acct'))).toEqual(['a2']);
        expect(ids(driver.rowsOf('contract'))).toEqual(['c2']);
        expect(ids(driver.rowsOf('order'))).toEqual([]);
      });
    }

    it(`${plan}: another account's contract the same batch reaches still gets its new total`, async () => {
      const { engine, driver } = await makeEngine(transactional, 'contract');
      await engine.insert('order', { id: 'o1', amount: 5, acct: 'a1', contract: 'c1' });
      await engine.insert('order', { id: 'o2', amount: 7, acct: 'a1', contract: 'c2' });
      await engine.insert('order', { id: 'o3', amount: 9, acct: 'a2', contract: 'c2' });
      expect(await outcome(engine.delete('acct', { where: { id: 'a1' } }))).toBeNull();
      expect(ids(driver.rowsOf('order'))).toEqual(['o3']);
      expect(driver.rowsOf('contract').map((r: Row) => [r.id, r.total])).toEqual([['c2', 9]]);
    });
  }

  it('control: a contract that is still stored and refuses its new total stops the delete', async () => {
    const { engine, driver } = await makeEngine(true, 'contract');
    await engine.insert('order', { id: 'o1', amount: 5, acct: 'a1', contract: 'c2' });
    driver.state.refuseContract = true;
    const err = await outcome(engine.delete('acct', { where: { id: 'a1' } }));
    expect(err?.cause?.code).toBe('ERR_SUMMARY_RECOMPUTE');
    expect(ids(driver.rowsOf('acct'))).toEqual(['a1', 'a2']);
    expect(ids(driver.rowsOf('order'))).toEqual(['o1']);
  });
});

describe('a child whose link names no parent record in reach', () => {
  const org1 = { isSystem: true, tenantId: 'org_1' } as any;
  const cases = [
    { which: 'a record that is not there', contract: 'nowhere' },
    { which: 'a record of another organization', contract: 'c9' },
  ];
  for (const { which, contract } of cases) {
    it(`${which}: create, update, delete and a batch go through`, async () => {
      const { engine, driver } = await makeEngine(true, 'contract');
      await driver.create('contract', { id: 'c9', name: 'C9', organization_id: 'org_2' });
      // Under `single`, the default, there is no wall between organizations.
      engine.setTenancyPostureProvider(() => 'isolated');
      const before = driver.rowsOf('contract').find((r: Row) => r.id === 'c9');

      expect(await outcome(engine.insert('order', { id: 'o1', amount: 5, contract }, { context: org1 }))).toBeNull();
      expect(await outcome(engine.update('order', { id: 'o1', amount: 6 }, { context: org1 }))).toBeNull();
      expect(driver.rowsOf('order').map((r: Row) => [r.id, r.amount])).toEqual([['o1', 6]]);
      expect(await outcome(engine.delete('order', { where: { id: 'o1' }, context: org1 }))).toBeNull();
      expect(driver.rowsOf('order')).toEqual([]);

      expect(await outcome(engine.insert('order', [{ id: 'o2', amount: 7, contract: 'c1' }, { id: 'o3', amount: 9, contract }], { context: org1 }))).toBeNull();
      expect(driver.rowsOf('contract').find((r: Row) => r.id === 'c1').total).toBe(7);
      expect(driver.rowsOf('contract').find((r: Row) => r.id === 'c9')).toEqual(before);
    });
  }

  it('control: a contract that cannot be read is not taken for one that is not there', async () => {
    const { engine, driver } = await makeEngine(true, 'contract');
    driver.state.unreadable = 1;
    const err = await outcome(engine.insert('order', { id: 'o1', amount: 5, contract: 'nowhere' }, { context: org1 }));
    expect(driver.state.unreadable).toBeGreaterThan(2);
    expect(err?.code).toBe('ERR_SUMMARY_RECOMPUTE');
  });

  it('control: a stored contract whose hook misses another record keeps the failure', async () => {
    const { engine } = await makeEngine(true, 'contract');
    engine.registerHook('beforeUpdate', async () => { await engine.update('acct', { id: 'nowhere', name: 'x' }); }, { object: 'contract' });
    const err = await outcome(engine.insert('order', { id: 'o1', amount: 5, contract: 'c1' }, { context: org1 }));
    expect(err?.code).toBe('ERR_SUMMARY_RECOMPUTE');
  });
});
