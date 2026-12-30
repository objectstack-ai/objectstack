// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117] The company of the records that were there before the platform
 * wrote one, over the engine's own doors and the stand-in driver of
 * `owning-company-stamp.test.ts`, which answers a page in order as well.
 *
 * The organization is that file's: a group whose top unit is typed as a
 * company, 华东 (`east`) and 华南 (`south`) below it, a finance department
 * directly under the top. `zhang` sits in 华东, `chen` in 华南, `head` in finance.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';
import {
  OWNING_COMPANY_BACKFILL_DRY_RUN_NOTE,
  OWNING_COMPANY_BACKFILL_NOTE,
  backfillOwningCompanies,
  backfillOwningCompaniesInBatchesOf,
  formatOwningCompanyBackfillReport,
  owningCompanyFillOrder,
  type OwningCompanyBackfillEngine,
} from './owning-company-backfill.js';

type Row = Record<string, any>;

const lookup = (reference: string, extra: Row = {}) => ({ type: 'lookup', reference, label: reference, ...extra });
const master = (reference: string) => lookup(reference, { type: 'master_detail' });
const name = { type: 'text', label: 'Name' };
const silent = { info() {}, warn() {} };

function makeDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => { if (!stores.has(o)) stores.set(o, new Map()); return stores.get(o)!; };
  const reads: Array<{ object: string; where: any }> = [];
  const writes: Array<{ object: string; data: Row; rows: string[] }> = [];
  const holds = (value: unknown, wanted: any): boolean => {
    if (wanted && typeof wanted === 'object') {
      const [[op, operand], ...more] = Object.entries(wanted);
      if (more.length === 0 && op === '$in') return (operand as unknown[]).includes(value);
      if (more.length === 0 && op === '$gt') return String(value) > String(operand);
      throw new Error(`driver double: ${JSON.stringify(wanted)} is not implemented`);
    }
    return (value ?? null) === (wanted ?? null);
  };
  const matches = (row: Row, where: any): boolean => Object.entries(where ?? {}).every(([k, v]) => {
    if (k === '$and') return (v as any[]).every((part) => matches(row, part));
    if (k.startsWith('$')) throw new Error(`driver double: ${k} is not implemented`);
    return holds(row[k], v);
  });
  const answer = (o: string, ast: any) => {
    const rows = [...storeFor(o).values()].filter((r) => matches(r, ast?.where))
      .sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
    return (typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((r) => ({ ...r }));
  };
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) {
      reads.push({ object: o, where: ast?.where });
      return answer(o, ast);
    },
    async findOne(o: string, ast: any) { return answer(o, ast)[0] ?? null; },
    async create() { throw new Error('driver double: the run creates nothing'); },
    async update() { throw new Error('driver double: the run writes by condition only'); },
    async updateMany(o: string, ast: any, data: Row) {
      const rows = answer(o, ast);
      writes.push({ object: o, data: { ...data }, rows: rows.map((r) => r.id) });
      for (const r of rows) storeFor(o).set(r.id, { ...storeFor(o).get(r.id), ...data });
      return rows.length;
    },
    async delete() { throw new Error('driver double: the run deletes nothing'); },
    async count(o: string, ast: any) { return answer(o, { where: ast?.where }).length; },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; }, async commit() {}, async rollback() {},
  };
  return { driver, storeFor, reads, writes };
}

const UNITS: Array<[id: string, kind: string, parent: string | null, organization?: string]> = [
  ['group', 'company', null],
  ['finance', 'department', 'group'],
  ['east', 'company', 'group'],
  ['east_sales', 'department', 'east'],
  ['south', 'company', 'group'],
  ['south_sales', 'department', 'south'],
  ['foreign', 'company', null, 'org_2'],
  ['desk', 'department', null, 'org_3'],
];
const PEOPLE: Array<[id: string, unit: string | null]> = [
  ['zhang', 'east_sales'], ['chen', 'south_sales'], ['head', 'finance'], ['nobody', null], ['abroad', 'foreign'],
];

describe('[ADR-0117] the company of old records', () => {
  let engine: ObjectQL;
  let d: ReturnType<typeof makeDriver>;

  const define = (body: Row) => engine.registry.registerObject({ label: body.name, ...body } as any, 'pkg');
  /** A record as an upgrade finds it: stored, with no company. */
  const old = (object: string, id: string, row: Row = {}) => {
    d.storeFor(object).set(id, {
      id, name: id, organization_id: 'org_1', owner_id: null, owning_company_id: null,
      created_at: '2025-01-01T00:00:00.000Z', updated_at: '2025-02-02T00:00:00.000Z', ...row,
    });
  };
  const markOf = (object: string, id: string) => d.storeFor(object).get(id)!.owning_company_id;
  const marksOf = (object: string) => Object.fromEntries([...d.storeFor(object).values()].map((r) => [r.id, r.owning_company_id]));
  const run = (apply: boolean, over: OwningCompanyBackfillEngine = engine) => backfillOwningCompanies(over, silent, { apply });
  /** Five records at a time, not the run's own 500, so that a dozen cross a border and the time does not depend on the machine. */
  const runInFives = (apply: boolean) => backfillOwningCompaniesInBatchesOf(5, engine, silent, { apply });
  /** Per organization and object: how many get which company, and how many none. */
  const counts = (report: Awaited<ReturnType<typeof run>>) => report.organizations.flatMap(({ organizationId, objects }) => objects
    .map((o) => [organizationId, o.object, Object.fromEntries(o.companies.map((c) => [c.companyId, c.records])), o.undecided]));

  beforeEach(async () => {
    engine = new ObjectQL({ logger: { debug() {}, info() {}, warn() {}, error() {} } } as never);
    d = makeDriver();
    engine.registerDriver(d.driver, true);
    await engine.init();
    const platform = (body: Row) => engine.registry.registerObject({ label: body.name, ...body } as any, 'platform');
    platform({ name: 'sys_organization', fields: { name } });
    platform({ name: 'sys_user', fields: { name, primary_business_unit_id: lookup('sys_business_unit') } });
    platform({ name: 'sys_business_unit', fields: {
      name, kind: name, parent_business_unit_id: lookup('sys_business_unit'), organization_id: lookup('sys_organization') } });
    for (const id of ['org_1', 'org_2', 'org_3']) d.storeFor('sys_organization').set(id, { id, name: id });
    for (const [id, kind, parent, organization = 'org_1'] of UNITS) {
      d.storeFor('sys_business_unit').set(id, { id, name: `The ${id}`, kind, parent_business_unit_id: parent, organization_id: organization });
    }
    for (const [id, unit] of PEOPLE) d.storeFor('sys_user').set(id, { id, name: id, primary_business_unit_id: unit });

    // Named so that the alphabet is the wrong order: an invoice is made from an order.
    define({ name: 'account', fields: { name } });
    define({ name: 'a_invoice', owningCompany: { inheritFrom: ['order'] }, fields: { name, account: master('account'), order: lookup('b_order') } });
    define({ name: 'b_order', owningCompany: { inheritFrom: ['quote', 'contract'] }, fields: {
      name, account: master('account'), quote: lookup('quote'), contract: lookup('contract') } });
    define({ name: 'contract', owningCompany: { inheritFrom: ['order', 'quote'] }, fields: {
      name, account: master('account'), order: lookup('b_order'), quote: lookup('quote') } });
    define({ name: 'opportunity', fields: { name } });
    define({ name: 'quote', owningCompany: { inheritFrom: ['opportunity'] }, fields: { name, account: master('account'), opportunity: lookup('opportunity') } });
    define({ name: 'a_contact', fields: { name, account: master('account') } });
  });

  it('is the source document\'s, not the customer\'s: an old invoice of a 华南 order under a 华东 customer', async () => {
    old('account', 'acc', { owner_id: 'zhang' });
    old('b_order', 'ord', { owner_id: 'chen', account: 'acc' });
    old('a_invoice', 'inv', { owner_id: 'zhang', account: 'acc', order: 'ord' });
    old('a_contact', 'con', { owner_id: 'chen', account: 'acc' });
    await run(true);
    expect([markOf('account', 'acc'), markOf('b_order', 'ord'), markOf('a_invoice', 'inv')]).toEqual(['east', 'south', 'south']);
    // A detail that declares no source takes its master's.
    expect(markOf('a_contact', 'con')).toBe('east');
  });

  it('the dry run writes nothing and counts what the apply writes; a second run finds only the undecided', async () => {
    old('account', 'a1', { owner_id: 'zhang' });
    old('account', 'a2', { owner_id: 'chen' });
    old('account', 'a3', { owner_id: 'chen' });
    old('account', 'of_the_top', { owner_id: 'head' });
    old('account', 'unowned');
    old('account', 'of_nobody', { owner_id: 'nobody' });
    old('account', 'of_a_foreigner', { owner_id: 'abroad' });
    old('a_contact', 'c1', { account: 'a2', owner_id: 'zhang' });
    old('a_contact', 'c2', { account: 'of_the_top', owner_id: 'zhang' });
    const preview = await run(false);
    expect(d.writes).toEqual([]);
    expect(counts(preview)).toEqual([
      ['org_1', 'account', { south: 2, east: 1 }, 4],
      ['org_1', 'a_contact', { south: 1, east: 1 }, 0],
    ]);
    expect(preview).toMatchObject({ applied: false, empty: 9, decided: 5, undecided: 4, written: 0 });
    const result = await run(true);
    expect(counts(result)).toEqual(counts(preview));
    expect(result).toMatchObject({ applied: true, written: 5, undecided: 4, failures: [] });
    expect(marksOf('account')).toEqual({ a1: 'east', a2: 'south', a3: 'south', of_the_top: null, unowned: null, of_nobody: null, of_a_foreigner: null });
    d.writes.length = 0;
    expect(await run(true)).toMatchObject({ empty: 4, decided: 0, undecided: 4, written: 0 });
    expect(d.writes).toEqual([]);
  });

  it('writes the column and nothing else: the time of the last change stays, and no hook of the app runs', async () => {
    let ran = 0;
    engine.registerHook('beforeUpdate', async () => { ran += 1; }, { object: 'account', packageId: 'pkg', meta: { name: 'app_hook' } } as any);
    old('account', 'acc', { owner_id: 'zhang', updated_by: 'chen' });
    const before = { ...d.storeFor('account').get('acc') };
    await run(true);
    expect(d.storeFor('account').get('acc')).toEqual({ ...before, owning_company_id: 'east' });
    expect(ran).toBe(0);
  });

  describe('an edit between the read and the write', () => {
    const NEWER = '2026-12-27T08:00:00.000Z';
    /** The engine, with `edit` run once, right before the first write. */
    const editing = (edit: () => void) => Object.assign(Object.create(engine) as ObjectQL, {
      updateEach: (async (...args: Parameters<ObjectQL['updateEach']>) => {
        edit();
        edit = () => {};
        return engine.updateEach(...args);
      }) as ObjectQL['updateEach'],
    });

    it('keeps its own time and values, and the record gets its company', async () => {
      old('account', 'edited', { owner_id: 'zhang' });
      old('account', 'plain', { owner_id: 'zhang' });
      const report = await run(true, editing(() => Object.assign(d.storeFor('account').get('edited')!, { name: 'New name', updated_at: NEWER })));
      expect(report).toMatchObject({ decided: 2, written: 2, changedMeanwhile: 0, failures: [] });
      expect(d.storeFor('account').get('edited')).toMatchObject({ name: 'New name', updated_at: NEWER, owning_company_id: 'east' });
      expect(d.storeFor('account').get('plain')).toMatchObject({ updated_at: '2025-02-02T00:00:00.000Z', owning_company_id: 'east' });
    });

    it('is kept among records that name each other as well, which are all read first', async () => {
      old('b_order', 'ord', { owner_id: 'chen' });
      old('contract', 'con', { owner_id: 'zhang', order: 'ord' });
      await run(true, editing(() => { d.storeFor('contract').get('con')!.updated_at = NEWER; }));
      expect(d.storeFor('contract').get('con')).toMatchObject({ updated_at: NEWER, owning_company_id: 'south' });
    });

    it('a deleted record is left out', async () => {
      old('account', 'gone', { owner_id: 'zhang' });
      expect(await run(true, editing(() => { d.storeFor('account').delete('gone'); }))).toMatchObject({ decided: 1, written: 0, changedMeanwhile: 1 });
    });
  });

  it('a record whose stored time the database does not match with the one it answers is written all the same', async () => {
    old('account', 'fine', { owner_id: 'zhang', updated_at: '2025-02-02T00:00:00.000123Z' });
    const cut = Object.assign(Object.create(engine) as ObjectQL, {
      find: (async (object: string, options: any) => (await engine.find(object, options))
        .map((row: Row) => (row.updated_at ? { ...row, updated_at: new Date(row.updated_at).toISOString() } : row))) as ObjectQL['find'],
    });
    expect(await run(true, cut)).toMatchObject({ decided: 1, written: 1, changedMeanwhile: 0, failures: [] });
    expect(d.storeFor('account').get('fine')).toMatchObject({ updated_at: '2025-02-02T00:00:00.000Z', owning_company_id: 'east' });
  });

  it('a write that is stored while a roll-up above it fails counts as written, and the log names the roll-up', async () => {
    define({ name: 'account', fields: { name, placed: { type: 'summary', label: 'Placed', summaryOperations: {
      object: 'a_contact', function: 'count', filter: { owning_company_id: { $ne: null } } } } },
      validations: [{ type: 'script', name: 'closed', message: 'The account is closed', condition: 'record.name == "acc"', severity: 'error' }] });
    old('account', 'acc', { owner_id: 'zhang', owning_company_id: 'east', placed: 0 });
    old('a_contact', 'con', { account: 'acc' });
    const warnings: string[] = [];
    const report = await backfillOwningCompanies(engine, { info() {}, warn: (m) => { warnings.push(m); } }, { apply: true });
    expect(markOf('a_contact', 'con')).toBe('east');
    expect(report).toMatchObject({ decided: 1, written: 1, failures: [] });
    expect(warnings.join('\n')).toContain('account.placed of acc');
  });

  it('leaves a company that is there, and one that is written while it runs', async () => {
    old('account', 'kept', { owner_id: 'zhang', owning_company_id: 'south' });
    old('account', 'of_the_top', { owner_id: 'zhang', owning_company_id: 'group' });
    old('account', 'raced', { owner_id: 'zhang' });
    old('account', 'plain', { owner_id: 'zhang' });
    const racing = Object.assign(Object.create(engine) as ObjectQL, {
      updateEach: (async (...args: Parameters<ObjectQL['updateEach']>) => {
        d.storeFor('account').get('raced')!.owning_company_id = 'south';
        return engine.updateEach(...args);
      }) as ObjectQL['updateEach'],
    });
    expect(await run(true, racing)).toMatchObject({ empty: 2, decided: 2, written: 1, changedMeanwhile: 1, failures: [] });
    expect(marksOf('account')).toEqual({ kept: 'south', of_the_top: 'group', raced: 'south', plain: 'east' });
  });

  it('a record that cannot be written is listed, and what is made from it still takes its company', async () => {
    old('account', 'acc', { owner_id: 'zhang' });
    old('b_order', 'bad', { owner_id: 'chen', account: 'acc' });
    old('b_order', 'good', { owner_id: 'chen', account: 'acc' });
    old('a_invoice', 'inv', { owner_id: 'zhang', account: 'acc', order: 'bad' });
    const updateMany = d.driver.updateMany;
    d.driver.updateMany = async (o: string, ast: any, ...rest: any[]) => {
      if (JSON.stringify(ast.where).includes('"bad"')) throw new Error('refused');
      return updateMany(o, ast, ...rest);
    };
    const report = await run(true);
    expect(report).toMatchObject({ decided: 4, written: 3, failures: [{ object: 'b_order', recordId: 'bad', error: expect.any(String) }] });
    expect(markOf('a_invoice', 'inv')).toBe('south');
    d.driver.updateMany = updateMany;
    expect(await run(true)).toMatchObject({ empty: 1, written: 1, failures: [] });
    expect(markOf('b_order', 'bad')).toBe('south');
  });

  describe('[#46314] records the caller writes', () => {
    const elsewhere = (apply: boolean, object: string, write: (id: string, company: string) => Promise<'written' | 'left' | 'changedMeanwhile'>) => backfillOwningCompanies(engine, silent, {
      apply, handOver: { holds: (name) => name === object, write: ({ recordId, companyId }) => write(recordId, companyId), ends: (error) => String(error).includes('stop') },
    });

    it('come after the records they are made from; one left as it is still gives its company to what is made from it', async () => {
      old('account', 'acc', { owner_id: 'zhang' });
      old('b_order', 'ord', { owner_id: 'chen', account: 'acc' });
      old('b_order', 'none', { account: 'gone' });
      old('a_invoice', 'inv', { owner_id: 'zhang', account: 'acc', order: 'ord' });
      for (const apply of [false, true]) {
        const seen: unknown[] = [];
        const report = await elsewhere(apply, 'b_order', async (id, company) => { seen.push([id, company, markOf('account', 'acc')]); return 'left'; });
        expect(seen).toEqual([['ord', 'south', apply ? 'east' : null]]);
        expect(report).toMatchObject({ empty: 4, decided: 3, undecided: 1, written: apply ? 2 : 0, failures: [] });
        expect(counts(report)).toContainEqual(['org_1', 'a_invoice', { south: 1 }, 0]);
      }
      expect([markOf('b_order', 'ord'), markOf('a_invoice', 'inv'), markOf('account', 'acc')]).toEqual([null, 'south', 'east']);
    });

    it('count as written, changed meanwhile or failed, as the run\'s own do, and no driver text is listed', async () => {
      for (const id of ['ok', 'raced', 'gone', 'bad']) old('account', id, { owner_id: 'zhang' });
      const report = await elsewhere(true, 'account', async (id) => {
        if (id === 'raced') throw Object.assign(new Error('changed'), { code: 'CONCURRENT_UPDATE' });
        if (id === 'gone') return 'changedMeanwhile';
        if (id === 'bad') throw new Error('insert into "account" ("secret_column") values (1) - SQLITE_CONSTRAINT: NOT NULL constraint failed: account.secret_column');
        return 'written';
      });
      expect(report).toMatchObject({ decided: 4, written: 1, changedMeanwhile: 2, failures: [{ object: 'account', recordId: 'bad' }] });
      expect(report.failures[0]!.error).not.toMatch(/insert into|SQLITE/);
      await expect(elsewhere(true, 'account', async () => { throw new Error('stop'); })).rejects.toThrow('stop');
    });

    it('a number one of them does not take is free for the next, on the dry run as on the apply', async () => {
      define({ name: 'bill', fields: { name, number: { type: 'text', label: 'Number', unique: 'company' } } });
      for (const id of ['a', 'b', 'c']) old('bill', id, { owner_id: 'zhang', number: 'INV-1' });
      for (const apply of [false, true]) {
        const asked: string[] = [];
        const report = await elsewhere(apply, 'bill', async (id, company) => {
          asked.push(id);
          if (id === 'a') return 'left';
          if (apply) d.storeFor('bill').get(id)!.owning_company_id = company;
          return 'written';
        });
        expect(asked).toEqual(['a', 'b']);
        expect(report).toMatchObject({ decided: 2, written: apply ? 1 : 0, failures: [], duplicates: [{ object: 'bill', recordId: 'c' }] });
      }
    });

    it('a number the database refuses lists the record as a duplicate, not as a failure', async () => {
      define({ name: 'bill', fields: { name, number: { type: 'text', label: 'Number', unique: 'company' } } });
      old('bill', 'a', { owner_id: 'zhang', number: 'INV-1' });
      const report = await elsewhere(true, 'bill', async () => { throw Object.assign(new Error('UNIQUE constraint failed: bill.number'), { code: 'SQLITE_CONSTRAINT_UNIQUE' }); });
      expect(report).toMatchObject({ decided: 0, written: 0, failures: [], duplicates: [{ object: 'bill', recordId: 'a' }] });
    });
  });

  it('a record that a rule of its object refuses today is listed with the reason, and stays empty', async () => {
    define({ name: 'payment', fields: { name, amount: { type: 'number', label: 'Amount' } },
      validations: [{ type: 'script', name: 'positive', message: 'Amount is negative', condition: 'record.amount < 0', severity: 'error' }] });
    old('payment', 'p1', { owner_id: 'zhang', amount: -1 });
    old('payment', 'p2', { owner_id: 'zhang', amount: 1 });
    const report = await run(true);
    expect(report).toMatchObject({ decided: 2, written: 1, failures: [{ object: 'payment', recordId: 'p1', error: expect.stringContaining('Amount is negative') }] });
    expect(formatOwningCompanyBackfillReport(report).join('\n')).toMatch(/payment p1: .*Amount is negative/);
    expect(marksOf('payment')).toEqual({ p1: null, p2: 'east' });
  });

  describe('[#44085] a number that is unique inside a company', () => {
    const DUPLICATE = { object: 'bill', companyId: 'east', companyName: 'The east' };
    beforeEach(() => {
      define({ name: 'bill', fields: { name, number: { type: 'text', label: 'Number', unique: 'company' } } });
      define({ name: 'bill_line', fields: { name, bill: master('bill') } });
      old('bill', 'there', { owning_company_id: 'east', number: 'INV-001' });
      old('bill', 'same', { owner_id: 'zhang', number: 'INV-001' });
      old('bill', 'other_company', { owner_id: 'chen', number: 'INV-001' });
      old('bill', 'fine', { owner_id: 'zhang', number: 'INV-002' });
      old('bill', 'without', { owner_id: 'zhang', number: null });
      old('bill_line', 'line', { bill: 'same' });
    });

    it('leaves the one record empty and lists it, on the dry run as on the apply, and fills the others', async () => {
      const preview = await run(false);
      expect(d.writes).toEqual([]);
      const result = await run(true);
      for (const report of [preview, result]) {
        expect(report).toMatchObject({ empty: 5, decided: 4, undecided: 0, failures: [], duplicates: [{ ...DUPLICATE, recordId: 'same' }] });
        expect(report.organizations[0]!.objects[0]).toMatchObject({ object: 'bill', empty: 4, decided: 3, duplicates: 1 });
      }
      expect(counts(result)).toEqual(counts(preview));
      expect(marksOf('bill')).toEqual({ there: 'east', same: null, other_company: 'south', fine: 'east', without: 'east' });
      // What is made from it takes the company it would have had.
      expect(markOf('bill_line', 'line')).toBe('east');
    });

    it('says which records, that a person has to act, and does not call it a failed write', async () => {
      const preview = formatOwningCompanyBackfillReport(await run(false)).join('\n');
      expect(preview).toContain('number already used in their company, would stay empty: 1');
      expect(preview).toContain('1 record(s) would stay without a company: it already has a record with the same value');
      expect(preview).toContain('  • bill same: The east (east)');
      const result = formatOwningCompanyBackfillReport(await run(true)).join('\n');
      expect(result).toContain('1 record(s) stay without a company');
      expect(result).toContain('Change the value on one of the two records, then run it again.');
      expect(result).not.toContain('could not be written');
    });

    it('fills it once the number is another', async () => {
      await run(true);
      d.storeFor('bill').get('same')!.number = 'INV-003';
      expect(await run(true)).toMatchObject({ empty: 1, written: 1, duplicates: [] });
    });

    it('of two old records with one number the first is filled, across pages too', async () => {
      d.storeFor('bill').clear();
      for (let i = 0; i < 14; i += 1) old('bill', `b${String(i).padStart(2, '0')}`, { owner_id: 'zhang', number: `N${i % 12}` });
      const preview = await runInFives(false);
      const result = await runInFives(true);
      expect(preview.duplicates).toEqual([{ ...DUPLICATE, recordId: 'b12' }, { ...DUPLICATE, recordId: 'b13' }]);
      expect([result.duplicates, result.written]).toEqual([preview.duplicates, 12]);
    });

    it('a number whose write failed is free for the next record that has it', async () => {
      define({ name: 'bill', fields: { name, number: { type: 'text', label: 'Number', unique: 'company' } },
        validations: [{ type: 'script', name: 'closed', message: 'Closed', condition: 'record.name == "first"', severity: 'error' }] });
      old('bill', 'first', { owner_id: 'zhang', number: 'INV-009' });
      old('bill', 'second', { owner_id: 'zhang', number: 'INV-009' });
      const report = await run(true);
      expect(report.failures.map((f) => f.recordId)).toEqual(['first']);
      expect(report.duplicates.map((f) => f.recordId)).toEqual(['same']);
      expect([markOf('bill', 'first'), markOf('bill', 'second')]).toEqual([null, 'east']);
    });

    it('a number another writer takes meanwhile is a duplicate as well, and the rest of the batch is written', async () => {
      const updateMany = d.driver.updateMany;
      d.driver.updateMany = async (o: string, ast: any, ...rest: any[]) => {
        if (JSON.stringify(ast.where).includes('"fine"')) throw Object.assign(new Error('UNIQUE constraint failed: index'), { code: 'SQLITE_CONSTRAINT_UNIQUE' });
        return updateMany(o, ast, ...rest);
      };
      const report = await run(true);
      expect(report).toMatchObject({ empty: 5, decided: 3, written: 3, failures: [] });
      expect(report.duplicates.map((f) => f.recordId)).toEqual(['fine', 'same']);
      expect(counts(report)[0]).toEqual(['org_1', 'bill', { south: 1, east: 1 }, 0]);
      expect(markOf('bill', 'without')).toBe('east');
    });

    it('before the column is there, the old records are compared with each other only', async () => {
      old('bill', 'twin', { owner_id: 'zhang', number: 'INV-002' });
      for (const row of d.storeFor('bill').values()) delete row.owning_company_id;
      const report = await backfillOwningCompanies(engine, silent, { columnAbsent: () => true });
      expect(report.duplicates.map((f) => f.recordId)).toEqual(['twin']);
      expect(JSON.stringify(d.reads.filter(({ object }) => object === 'bill'))).not.toContain('owning_company_id');
    });
  });

  it('before the column is there, every record reads as empty', async () => {
    for (const [object, id, row] of [['b_order', 'ord', { owner_id: 'chen' }], ['a_invoice', 'inv', { owner_id: 'zhang', order: 'ord' }]] as const) {
      old(object, id, row);
      delete d.storeFor(object).get(id)!.owning_company_id;
    }
    const report = await backfillOwningCompanies(engine, silent, { columnAbsent: () => true });
    expect(counts(report)).toEqual([['org_1', 'b_order', { south: 1 }, 0], ['org_1', 'a_invoice', { south: 1 }, 0]]);
    expect(JSON.stringify(d.reads.filter(({ object }) => object === 'b_order'))).not.toContain('owning_company_id');
  });

  it('fills more records than one batch holds', async () => {
    for (let i = 0; i < 12; i += 1) old('account', `a${String(i).padStart(2, '0')}`, { owner_id: i % 3 ? 'zhang' : 'chen' });
    expect(counts(await runInFives(true))).toEqual([['org_1', 'account', { east: 8, south: 4 }, 0]]);
    expect(Object.values(marksOf('account')).filter((mark) => mark === null)).toEqual([]);
    // It did cross the border, twice: the second page starts after the fifth record, the third after the tenth.
    const starts = d.reads.filter(({ object }) => object === 'account').map(({ where }) => /"\$gt":"(\w+)"/.exec(JSON.stringify(where))?.[1]);
    expect(starts.filter((start) => start !== undefined)).toEqual(['a04', 'a09']);
  });

  describe('objects that name each other', () => {
    it('are filled together, after their other sources and before what is made from them', () => {
      expect(owningCompanyFillOrder(engine)).toEqual([
        { objects: ['account'], linked: false },
        { objects: ['a_contact'], linked: false },
        { objects: ['opportunity'], linked: false },
        { objects: ['quote'], linked: false },
        { objects: ['b_order', 'contract'], linked: true },
        { objects: ['a_invoice'], linked: false },
      ]);
    });

    it('an order from a contract and a contract from an order each take their source\'s', async () => {
      old('contract', 'c1', { owner_id: 'chen' });
      old('b_order', 'from_c1', { owner_id: 'zhang', contract: 'c1' });
      old('b_order', 'o2', { owner_id: 'zhang' });
      old('contract', 'from_o2', { owner_id: 'chen', order: 'o2' });
      old('b_order', 'third', { owner_id: 'chen', contract: 'from_o2' });
      await run(true);
      expect(marksOf('b_order')).toEqual({ from_c1: 'south', o2: 'east', third: 'east' });
      expect(marksOf('contract')).toEqual({ c1: 'south', from_o2: 'east' });
    });

    it('an earlier source that answers ends the wait: the pair is no ring', async () => {
      old('quote', 'q', { owner_id: 'chen' });
      old('b_order', 'o', { owner_id: 'zhang', quote: 'q', contract: 'c', created_at: '2025-03-01T00:00:00.000Z' });
      old('contract', 'c', { owner_id: 'zhang', order: 'o', created_at: '2025-01-01T00:00:00.000Z' });
      await run(true);
      expect([markOf('b_order', 'o'), markOf('contract', 'c')]).toEqual(['south', 'south']);
    });

    it('a ring takes the answer of its oldest record that has one', async () => {
      old('b_order', 'o', { owner_id: 'zhang', contract: 'c', created_at: '2025-03-01T00:00:00.000Z' });
      old('contract', 'c', { owner_id: 'chen', order: 'o', created_at: '2025-01-01T00:00:00.000Z' });
      // The oldest has no owner here, so the other decides, and the oldest follows.
      old('b_order', 'o2', { contract: 'c2', created_at: '2025-01-01T00:00:00.000Z' });
      old('contract', 'c2', { owner_id: 'chen', order: 'o2', created_at: '2025-03-01T00:00:00.000Z' });
      old('b_order', 'o3', { contract: 'c3' });
      old('contract', 'c3', { order: 'o3' });
      await run(true);
      expect(marksOf('b_order')).toEqual({ o: 'south', o2: 'south', o3: null });
      expect(marksOf('contract')).toEqual({ c: 'south', c2: 'south', c3: null });
    });

    it('an object that names itself: a chain follows its first record', async () => {
      define({ name: 'project', owningCompany: { inheritFrom: ['parent'] }, fields: { name, parent: lookup('project') } });
      old('project', 'p1', { owner_id: 'zhang', parent: 'p2' });
      old('project', 'p2', { owner_id: 'zhang', parent: 'p3' });
      old('project', 'p3', { owner_id: 'chen' });
      old('project', 'own', { owner_id: 'zhang', parent: 'own' });
      await run(true);
      expect(marksOf('project')).toEqual({ p1: 'south', p2: 'south', p3: 'south', own: 'east' });
    });
  });

  it('a run stopped after any write goes on where it ended, writes nothing twice and ends like one run', async () => {
    // A small generator with a fixed start, so a failure repeats.
    let seed = 7;
    const pick = <T,>(from: readonly T[]): T => { seed = (seed * 48271) % 2147483647; return from[seed % from.length]!; };
    const ids = ['1', '2', '3', '4', '5', '6'];
    const owners = ['zhang', 'chen', 'head', null, null];
    for (let round = 0; round < 30; round += 1) {
      const world: Array<[string, string, Row]> = ids.flatMap((id): Array<[string, string, Row]> => {
        const common = () => ({ owner_id: pick(owners), account: pick(ids), created_at: `2025-01-0${pick(ids)}T00:00:00.000Z` });
        return [
          ['account', id, common()],
          ['quote', id, common()],
          ['b_order', id, { ...common(), quote: pick([null, null, ...ids]), contract: pick([null, ...ids]) }],
          ['contract', id, { ...common(), quote: pick([null, null, ...ids]), order: pick([null, ...ids]) }],
          ['a_invoice', id, { ...common(), order: pick(ids) }],
        ];
      });
      const objects = ['account', 'quote', 'b_order', 'contract', 'a_invoice'];
      const reset = () => { for (const [object, id, row] of world) old(object, id, row); d.writes.length = 0; };
      const stored = () => objects.map(marksOf);

      reset();
      const preview = await run(false);
      const whole = await run(true);
      const wanted = stored();
      expect(counts(whole), `round ${round}`).toEqual(counts(preview));
      const total = d.writes.length;
      expect(total).toBe(whole.written);
      // Nothing is left that a second run would fill.
      expect(await run(true)).toMatchObject({ decided: 0 });

      reset();
      let allowed = 1 + (round % Math.max(1, total));
      const killed = Object.create(engine) as ObjectQL;
      killed.find = (async (...args: Parameters<ObjectQL['find']>) => {
        if (allowed <= 0) throw new Error('killed');
        return engine.find(...args);
      }) as ObjectQL['find'];
      const updateMany = d.driver.updateMany;
      d.driver.updateMany = async (...args: any[]) => {
        if (allowed <= 0) throw new Error('killed');
        allowed -= 1;
        return updateMany(...args);
      };
      await run(true, killed).catch((error: Error) => { expect(error.message).toContain('killed'); });
      d.driver.updateMany = updateMany;
      const first = d.writes.length;
      await run(true);
      expect(stored(), `round ${round}, stopped after ${first} of ${total}`).toEqual(wanted);
      const written = d.writes.flatMap((w) => w.rows.map((id) => `${w.object} ${id}`));
      expect(new Set(written).size).toBe(written.length);
    }
  }, 30_000);

  it('[#47057] a source whose object is not registered is passed over, and the report names it', async () => {
    define({ name: 'parcel', owningCompany: { inheritFrom: ['visit', 'order'] }, fields: { name, visit: lookup('of_a_plugin'), order: lookup('b_order') } });
    old('b_order', 'ord', { owner_id: 'chen' });
    old('parcel', 'by_the_order', { owner_id: 'zhang', visit: 'v1', order: 'ord' });
    old('parcel', 'by_the_owner', { owner_id: 'zhang', visit: 'v1' });
    old('parcel', 'by_none', { visit: 'v1' });
    const preview = await run(false);
    expect(d.writes).toEqual([]);
    expect(counts(preview)).toEqual([['org_1', 'b_order', { south: 1 }, 0], ['org_1', 'parcel', { east: 1, south: 1 }, 1]]);
    const result = await run(true);
    expect(counts(result)).toEqual(counts(preview));
    expect(result).toMatchObject({ written: 3, undecided: 1, failures: [] });
    expect(marksOf('parcel')).toEqual({ by_the_order: 'south', by_the_owner: 'east', by_none: null });
    for (const report of [preview, result]) {
      expect(report.notes.at(-1)).toContain('parcel.visit (of_a_plugin)');
      expect(formatOwningCompanyBackfillReport(report).join('\n').split('of_a_plugin')).toHaveLength(2);
    }
  });

  it('[#47057] objects that name each other: the source that is not registered is passed over there too', async () => {
    define({ name: 'x_offer', owningCompany: { inheritFrom: ['visit', 'deal'] }, fields: { name, visit: lookup('of_a_plugin'), deal: lookup('x_deal') } });
    define({ name: 'x_deal', owningCompany: { inheritFrom: ['offer'] }, fields: { name, offer: lookup('x_offer') } });
    old('x_offer', 'offer', { owner_id: 'zhang', visit: 'v1', deal: 'deal' });
    old('x_deal', 'deal', { owner_id: 'chen' });
    await run(true);
    expect([markOf('x_offer', 'offer'), markOf('x_deal', 'deal')]).toEqual(['south', 'south']);
  });

  it('[#47057] a source that is not registered is not named where no record holds a value in it', async () => {
    define({ name: 'parcel', owningCompany: { inheritFrom: ['visit'] }, fields: { name, visit: lookup('of_a_plugin') } });
    old('parcel', 'p', { owner_id: 'zhang' });
    expect((await run(true)).notes).toEqual([OWNING_COMPANY_BACKFILL_NOTE]);
    expect(markOf('parcel', 'p')).toBe('east');
  });

  describe('organizations', () => {
    it('are filled one after the other, each from its own units', async () => {
      old('account', 'ours', { owner_id: 'zhang' });
      old('account', 'theirs', { owner_id: 'abroad', organization_id: 'org_2' });
      old('account', 'of_our_person', { owner_id: 'zhang', organization_id: 'org_2' });
      old('account', 'without_company', { owner_id: 'zhang', organization_id: 'org_3' });
      old('account', 'of_none', { owner_id: 'zhang', organization_id: null });
      const report = await run(true);
      expect(counts(report)).toEqual([['org_1', 'account', { east: 1 }, 0], ['org_2', 'account', { foreign: 1 }, 1]]);
      expect(marksOf('account')).toEqual({ ours: 'east', theirs: 'foreign', of_our_person: null, without_company: null, of_none: null });
      // An organization without a company: said, and none of its records read.
      expect(report.organizations.at(-1)).toEqual({ organizationId: 'org_3', companies: 0, objects: [] });
      const scopes = (object: string) => new Set(d.reads.filter((read) => read.object === object)
        .map((read) => /"organization_id":(null|"\w+")/.exec(JSON.stringify(read.where))?.[1]));
      expect([scopes('account').has('"org_1"'), scopes('account').has('"org_3"')]).toEqual([true, false]);
      // Every read of the units names one organization.
      expect(scopes('sys_business_unit')).toEqual(new Set(['"org_1"', '"org_2"', '"org_3"', 'null']));
    });

    it('records with none are asked about units with none', async () => {
      d.storeFor('sys_business_unit').set('loose', { id: 'loose', name: 'Loose', kind: 'company', parent_business_unit_id: null, organization_id: null });
      d.storeFor('sys_user').set('li', { id: 'li', name: 'li', primary_business_unit_id: 'loose' });
      old('account', 'of_none', { owner_id: 'li', organization_id: null });
      expect(counts(await run(true))).toEqual([[null, 'account', { loose: 1 }, 0]]);
    });

    it('an object that stores none belongs to the only one, and to none of several', async () => {
      define({ name: 'price', systemFields: { tenant: false }, fields: { name } });
      const { organization_id: _none, ...bare } = { id: 'p', name: 'p', owner_id: 'zhang', owning_company_id: null, organization_id: null };
      d.storeFor('price').set('p', bare);
      expect(counts(await run(false))).toEqual([]);
      d.storeFor('sys_organization').delete('org_2');
      d.storeFor('sys_organization').delete('org_3');
      expect(counts(await run(true))).toEqual([['org_1', 'price', { east: 1 }, 0]]);
    });

    it('with no company anywhere there is nothing to do, and the report says so', async () => {
      for (const unit of d.storeFor('sys_business_unit').values()) unit.kind = 'department';
      old('account', 'acc', { owner_id: 'zhang' });
      const report = await run(true);
      expect(report).toMatchObject({ empty: 0, written: 0 });
      expect(d.reads.filter(({ object }) => object === 'account')).toEqual([]);
      expect(formatOwningCompanyBackfillReport(report).join('\n')).toContain('No organization has a business unit of kind Company');
    });
  });

  it('the dry run and the result both say that today\'s owners decide', async () => {
    old('account', 'a1', { owner_id: 'zhang' });
    old('account', 'a2');
    const preview = formatOwningCompanyBackfillReport(await run(false)).join('\n');
    expect(preview).toContain(OWNING_COMPANY_BACKFILL_NOTE);
    // Before the counts, so that nobody finds out from a total.
    expect(preview.indexOf(OWNING_COMPANY_BACKFILL_DRY_RUN_NOTE)).toBeGreaterThanOrEqual(0);
    expect(preview.indexOf(OWNING_COMPANY_BACKFILL_DRY_RUN_NOTE)).toBeLessThan(preview.indexOf('account: 2 record(s)'));
    expect(preview).toContain('would go to The east (east): 1');
    expect(preview).toContain('cannot be decided, would stay empty: 1 (e.g. a2)');
    expect(preview).toContain('Would write the company of 1 record(s); 1 cannot be decided and would stay empty.');
    expect(preview).toContain('Dry run: no record or table was written.');
    const result = formatOwningCompanyBackfillReport(await run(true)).join('\n');
    expect(result).toContain(OWNING_COMPANY_BACKFILL_NOTE);
    expect(result).not.toContain(OWNING_COMPANY_BACKFILL_DRY_RUN_NOTE);
    expect(result).toContain('Wrote the company of 1 record(s); 1 cannot be decided and stay empty.');
  });
});
