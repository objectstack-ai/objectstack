// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// [#44086, ADR-0117] Moving records to another company: the target, the per-row
// report, the details that go along, and what the preview counts.

import { describe, expect, it } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { OWNER_FIELD_DEF, OWNING_COMPANY_FIELD_DEF } from '@objectstack/spec/data';
import {
  MOVE_OWNING_COMPANY,
  asksToMoveOwningCompany,
  moveRecordsToCompany,
  previewMoveToCompany,
  type MoveCompanyEngine,
} from './move-record-company.js';
import { USER_WORK_TRANSFER_ROW_CAP } from './user-assigned-work.js';
import { EVERY_COMPANY_NAMEABLE } from '../nameable-companies.js';
import { recordNotFoundError } from '../utils/record-not-found.js';

type Row = Record<string, any>;

const EAST = 'bu_east';
const SOUTH = 'bu_south';
const HK = 'bu_hk';

const owned = { owner_id: OWNER_FIELD_DEF, owning_company_id: OWNING_COMPANY_FIELD_DEF, organization_id: { type: 'text' } };
const under = (master: string, label = master) => ({ type: 'master_detail', reference: master, label, required: true });
const account = { name: 'account', label: 'Account', fields: { name: { type: 'text' }, ...owned } };
const contract = { name: 'contract', label: 'Contract', fields: { account: under('account'), ...owned } };
const contractLine = { name: 'contract_line', label: 'Contract line', fields: { contract: under('contract'), ...owned } };
const contact = { name: 'contact', label: 'Contact', fields: { account: under('account'), ...owned } };
// No detail of the account that a move could take along: a plain lookup, a
// junction with two masters, one the data API does not let anybody update, and
// one without the column.
const visit = { name: 'visit', fields: { account: { type: 'lookup', reference: 'account' }, ...owned } };
const link = { name: 'account_contract', fields: { account: under('account'), contract: under('contract'), ...owned } };
const sealed = { name: 'sealed_note', enable: { apiEnabled: false }, fields: { account: under('account'), ...owned } };
const plainRow = { name: 'account_row', ownership: 'org', fields: { account: under('account') } };

// #44085: numbers that are unique inside a company, on a record, its detail and what is under that.
const number = { number: { type: 'text', unique: 'company' } };
const order = { name: 'order', label: 'Order', fields: { ...number, ...owned } };
const invoice = { name: 'invoice', label: 'Invoice', fields: { order: under('order'), ...number, ...owned } };
const invoiceLine = { name: 'invoice_line', label: 'Invoice line', fields: { invoice: under('invoice'), ...number, ...owned } };
const parcel = { name: 'parcel', label: 'Parcel', fields: { order: under('order'), ...owned } };

const SCHEMAS: Record<string, unknown> = Object.fromEntries(
  [account, contract, contractLine, contact, visit, link, sealed, plainRow, order, invoice, invoiceLine, parcel].map((o) => [o.name, o]),
);

const CALLER = { userId: 'u_manager', tenantId: 'org_1' };
const COMPANIES = [{ id: EAST, name: 'East' }, { id: SOUTH, name: 'South' }, { id: HK, name: 'Hong Kong' }];

/** An in-memory engine: equality, `$in`, offset and limit; by-id updates that a test may refuse. */
function fakeEngine(tables: Record<string, Row[]>, opts: {
  refuse?: (object: string, id: string) => unknown;
  /** Thrown once the write is stored. */
  throwAfter?: (object: string, id: string) => unknown;
  refuseRead?: (object: string) => unknown;
  /** Thrown by the system's own read. */
  failSystemRead?: (object: string) => unknown;
  disabled?: string[];
  /** The companies the caller may name on an object, and take a record out of; every one where absent. */
  nameable?: (object: string) => string[] | undefined;
} = {}) {
  const updates: Array<{ object: string; data: Row; options: Row }> = [];
  const systemReads: Array<{ object: string; where: Row; fields: string[] }> = [];
  const targetsAsked: Array<{ object: string; organizationId?: string; context: unknown }> = [];
  const matches = (r: Row, where: Row | undefined) => Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`mock find: the ${k} combinator is not implemented`);
    if (v !== null && typeof v === 'object') {
      const [[op, operand], ...more] = Object.entries(v as Row);
      if (more.length > 0 || (op !== '$in' && op !== '$gt')) throw new Error('mock find: only $in and $gt are implemented');
      return op === '$gt' ? String(r[k]) > operand : operand.includes(r[k]);
    }
    return (r[k] ?? null) === v;
  });
  const read = (object: string, q: any): Row[] => {
    // Only the question whether a company holds a number is the system's, and it serves no field.
    if (q?.context?.isSystem === true) {
      systemReads.push({ object, where: q.where, fields: q.fields });
      const failure = opts.failSystemRead?.(object);
      if (failure) throw failure;
    } else {
      expect(q?.context, 'every other read runs as the caller').toBe(CALLER);
      const refusal = opts.refuseRead?.(object);
      if (refusal) throw refusal;
    }
    return (tables[object] ?? []).filter((r) => matches(r, q?.where));
  };
  const engine: MoveCompanyEngine = {
    getSchema: (name) => SCHEMAS[name],
    getConfigs: () => SCHEMAS,
    registry: { isObjectPackageDisabled: (name: string) => (opts.disabled ?? []).includes(name) },
    async owningCompanyTargets(object, options) {
      targetsAsked.push({ object, ...options });
      const ids = opts.nameable?.(object);
      return ids ? COMPANIES.filter(({ id }) => ids.includes(id)) : COMPANIES;
    },
    async nameableOwningCompanies(object) {
      const ids = opts.nameable?.(object);
      if (!ids) return EVERY_COMPANY_NAMEABLE;
      return { every: false, names: (id) => ids.includes(id), mayLeave: async (mark) => mark === null || ids.includes(mark) };
    },
    async count(object, q) { return read(object, q).length; },
    async find(object, q) {
      const start = q?.offset ?? 0;
      return read(object, q).slice(start, start + (q?.limit ?? Infinity)).map((r) => ({ ...r }));
    },
    async update(object, data, o) {
      assertEngineUpdateDispatch(data, o);
      updates.push({ object, data: { ...data }, options: o });
      const row = (tables[object] ?? []).find((r) => r.id === o?.where?.id);
      if (!row) throw recordNotFoundError(object, String(o?.where?.id), o?.context);
      const refusal = opts.refuse?.(object, row.id);
      if (refusal) throw refusal;
      Object.assign(row, data);
      const late = opts.throwAfter?.(object, row.id);
      if (late) throw late;
      return row;
    },
  };
  return { engine, tables, updates, targetsAsked, systemReads };
}

const row = (id: string, company: string | null, extra: Row = {}): Row =>
  ({ id, owning_company_id: company, organization_id: 'org_1', ...extra });
const denied = () => Object.assign(new Error('no transfer grant'), { code: 'PERMISSION_DENIED', status: 403 });
const refusalOf = (p: Promise<unknown>): Promise<any> => p.then(() => { throw new Error('expected a refusal'); }, (e) => e);
const companyOf = (tables: Record<string, Row[]>, object: string) =>
  Object.fromEntries(tables[object]!.map((r) => [r.id, r.owning_company_id]));

const scene = () => ({
  account: [row('a1', EAST), row('a2', EAST), row('a3', SOUTH), row('a4', null)],
  contract: [
    row('c1', EAST, { account: 'a1' }), row('c2', HK, { account: 'a1' }), row('c3', null, { account: 'a1' }),
    row('c4', EAST, { account: 'a2' }), row('c5', null, { account: 'a4' }),
  ],
  contract_line: [row('l1', EAST, { contract: 'c1' }), row('l2', HK, { contract: 'c1' }), row('l3', EAST, { contract: 'c2' })],
  contact: [row('p1', EAST, { account: 'a1' })],
});

describe('[#44086] moveRecordsToCompany', () => {
  it('writes the company alone, by id, as the caller, and says that the write asks for a move', async () => {
    const { engine, tables, updates } = fakeEngine(scene());
    const report = await moveRecordsToCompany(engine, 'account', ['a1'], SOUTH, CALLER);
    expect(report).toEqual({
      object: 'account', field: 'owning_company_id', companyId: SOUTH,
      updated: 1, unchanged: 0, failed: 0, failures: [], moved: [{ id: 'a1', from: EAST }],
    });
    expect(updates).toHaveLength(1);
    expect(updates[0]!.data).toEqual({ owning_company_id: SOUTH });
    expect(updates[0]!.options.where).toEqual({ id: 'a1' });
    expect(updates[0]!.options.context).toBe(CALLER);
    expect(asksToMoveOwningCompany(updates[0]!.options)).toBe(true);
    // The details keep their company unless the request names them.
    expect(companyOf(tables, 'contract')).toEqual({ c1: EAST, c2: HK, c3: null, c4: EAST, c5: null });
  });

  it('a refused record is reported with its id and the others still move; one already there is left alone', async () => {
    const { engine, tables, updates } = fakeEngine(scene(), { refuse: (_o, id) => (id === 'a1' ? denied() : undefined) });
    const report = await moveRecordsToCompany(engine, 'account', ['a1', 'a2', 'a3', 'a4', 'gone'], SOUTH, CALLER, {
      describeFailure: (err) => ({ code: String((err as Row).code), message: 'worded by the door' }),
    });
    expect(report).toMatchObject({ updated: 2, unchanged: 1, failed: 2 });
    expect(report.failures).toEqual([
      { id: 'a1', code: 'PERMISSION_DENIED', message: 'worded by the door' },
      { id: 'gone', code: 'RECORD_NOT_FOUND', message: 'worded by the door' },
    ]);
    expect(report.moved).toEqual([{ id: 'a2', from: EAST }, { id: 'a4', from: null }]);
    expect(companyOf(tables, 'account')).toEqual({ a1: EAST, a2: SOUTH, a3: SOUTH, a4: SOUTH });
    expect(updates.map((u) => u.options.where.id)).not.toContain('a3');
  });

  it('takes along the details it is asked for: only those of the record\'s own company, and what is under them', async () => {
    const { engine, tables } = fakeEngine(scene());
    const report = await moveRecordsToCompany(engine, 'account', ['a1', 'a4'], SOUTH, CALLER, { details: ['contract'] });
    expect(companyOf(tables, 'contract')).toEqual({ c1: SOUTH, c2: HK, c3: null, c4: EAST, c5: SOUTH });
    expect(companyOf(tables, 'contract_line')).toEqual({ l1: SOUTH, l2: HK, l3: EAST });
    expect(companyOf(tables, 'contact')).toEqual({ p1: EAST });
    expect(report.details).toEqual([
      { object: 'contract', field: 'account', updated: 2, failed: 0, failures: [], remaining: 0 },
      { object: 'contract_line', field: 'contract', updated: 1, failed: 0, failures: [], remaining: 0 },
    ]);
  });

  it('a record that did not move takes no detail along, and a refused detail keeps what is under it', async () => {
    const { engine, tables } = fakeEngine(scene(), { refuse: (_o, id) => (id === 'a1' || id === 'c4' ? denied() : undefined) });
    const report = await moveRecordsToCompany(engine, 'account', ['a1', 'a2'], SOUTH, CALLER, { details: ['contract'] });
    expect(companyOf(tables, 'contract')).toMatchObject({ c1: EAST, c4: EAST });
    expect(companyOf(tables, 'contract_line')).toMatchObject({ l1: EAST });
    expect(report.details).toEqual([{
      object: 'contract', field: 'account', updated: 0, failed: 1, remaining: 0,
      failures: [{ id: 'c4', code: 'PERMISSION_DENIED', message: 'no transfer grant' }],
    }]);
  });

  it('moves so many details in one call, counts the rest, and goes on from there when asked again', async () => {
    const tables = {
      account: [row('a1', EAST)],
      contract: Array.from({ length: 7 }, (_, i) => row(`c${i}`, EAST, { account: 'a1' })),
    };
    const { engine } = fakeEngine(tables, { refuse: (_o, id) => (id === 'c0' ? denied() : undefined) });
    const first = await moveRecordsToCompany(engine, 'account', ['a1'], SOUTH, CALLER, { details: ['contract'], rowCap: 3 });
    expect(first.details).toMatchObject([{ updated: 2, failed: 1, remaining: 4 }]);
    const again = await moveRecordsToCompany(engine, 'account', ['a1'], SOUTH, CALLER, { details: ['contract'], from: EAST });
    expect(again).toMatchObject({ updated: 0, unchanged: 1, failed: 0, moved: [] });
    expect(again.details).toMatchObject([{ updated: 4, failed: 1, remaining: 0 }]);
    expect(Object.values(companyOf(tables, 'contract')).filter((c) => c === SOUTH)).toHaveLength(6);
  });

  it('a write that is stored moved the record, also where a roll-up over it could not be computed', async () => {
    const stale = () => Object.assign(new Error('a roll-up was not recomputed'), { code: 'ERR_SUMMARY_RECOMPUTE', written: {} });
    const tables = {
      account: [row('a1', EAST)],
      contract: Array.from({ length: 150 }, (_, i) => row(`c${1000 + i}`, EAST, { account: 'a1' })),
      contract_line: [row('l1', EAST, { contract: 'c1000' }), row('l2', EAST, { contract: 'c1149' })],
    };
    const { engine } = fakeEngine(tables, { throwAfter: stale });
    const report = await moveRecordsToCompany(engine, 'account', ['a1'], SOUTH, CALLER, { details: ['contract'] });
    expect(report).toMatchObject({ updated: 1, failed: 0, failures: [], moved: [{ id: 'a1', from: EAST }] });
    expect(report.details).toEqual([
      { object: 'contract', field: 'account', updated: 150, failed: 0, failures: [], remaining: 0 },
      { object: 'contract_line', field: 'contract', updated: 2, failed: 0, failures: [], remaining: 0 },
    ]);
  });

  it('starts each row once, whatever its write answers and whoever else moves rows meanwhile', async () => {
    const tables = {
      account: [row('a1', EAST)],
      contract: Array.from({ length: 250 }, (_, i) => row(`c${1000 + i}`, EAST, { account: 'a1' })),
    };
    // Every third is refused, and another person moves an earlier refused row away.
    const { engine, updates } = fakeEngine(tables, {
      refuse: (object, id) => {
        if (id === 'c1050') tables.contract[0]!.owning_company_id = HK;
        return object === 'contract' && Number(id.slice(1)) % 3 === 1 ? denied() : undefined;
      },
    });
    const [contracts] = (await moveRecordsToCompany(engine, 'account', ['a1'], SOUTH, CALLER, { details: ['contract'] })).details!;
    expect(contracts!.updated + contracts!.failed).toBe(250);
    expect(new Set(updates.map((u) => u.options.where.id)).size).toBe(updates.length);
    expect(tables.contract.filter((r) => r.owning_company_id === EAST).length).toBe(contracts!.failed - 1);
  });

  it('a detail the caller may not read at all is reported, and the record still moves', async () => {
    const { engine } = fakeEngine(scene(), { refuseRead: (o) => (o === 'contract' ? denied() : undefined) });
    const report = await moveRecordsToCompany(engine, 'account', ['a1'], SOUTH, CALLER, { details: ['contract'] });
    expect(report.updated).toBe(1);
    expect(report.details).toMatchObject([{ object: 'contract', updated: 0, readFailure: { code: 'PERMISSION_DENIED' } }]);
  });

  describe('refuses the whole call before any write', () => {
    const cases: Array<[string, () => Promise<unknown>, string]> = [];
    const { engine, updates } = fakeEngine(scene(), { disabled: ['contact'] });
    const add = (name: string, call: () => Promise<unknown>, code = 'VALIDATION_ERROR') => cases.push([name, call, code]);
    add('no record', () => moveRecordsToCompany(engine, 'account', [], SOUTH, CALLER));
    add('a record named twice', () => moveRecordsToCompany(engine, 'account', ['a1', 'a1'], SOUTH, CALLER));
    add('more records than one call takes', () => moveRecordsToCompany(engine, 'account',
      Array.from({ length: USER_WORK_TRANSFER_ROW_CAP + 1 }, (_, i) => `x${i}`), SOUTH, CALLER));
    add('a target that is no company on offer', () => moveRecordsToCompany(engine, 'account', ['a1'], 'bu_group', CALLER));
    add('a detail that is not one', () => moveRecordsToCompany(engine, 'account', ['a1'], SOUTH, CALLER, { details: ['visit'] }));
    add('an object without the column', () => moveRecordsToCompany(engine, 'account_row', ['r1'], SOUTH, CALLER));
    add('an unknown object', () => moveRecordsToCompany(engine, 'nope', ['a1'], SOUTH, CALLER), 'OBJECT_NOT_FOUND');
    add('an object of a disabled package', () => moveRecordsToCompany(engine, 'contact', ['p1'], SOUTH, CALLER), 'OBJECT_PACKAGE_DISABLED');
    it.each(cases)('%s', async (_name, call, code) => {
      expect((await refusalOf(call())).code).toBe(code);
      expect(updates).toEqual([]);
    });
  });

  it('asks which companies are on offer in the organization the records are in', async () => {
    const { engine, targetsAsked } = fakeEngine(scene());
    await moveRecordsToCompany(engine, 'account', ['a1', 'a2'], SOUTH, CALLER);
    expect(targetsAsked).toEqual([{ object: 'account', organizationId: 'org_1', context: CALLER }]);
  });
});

describe('[#44086] previewMoveToCompany', () => {
  it('counts the records by the company they are in now, and the details by whether they share it', async () => {
    const { engine, updates } = fakeEngine(scene());
    const preview = await previewMoveToCompany(engine, 'account', ['a1', 'a2', 'a3', 'a4', 'gone'], CALLER);
    expect(preview).toEqual({
      object: 'account',
      companies: COMPANIES,
      records: [{ companyId: EAST, count: 2 }, { companyId: SOUTH, count: 1 }, { companyId: null, count: 1 }],
      unavailable: 1,
      details: [
        {
          object: 'contract', label: 'Contract', field: 'account',
          byCompany: [{ companyId: EAST, count: 2 }, { companyId: SOUTH, count: 0 }, { companyId: null, count: 1 }],
          none: 1, other: 1,
          below: [{ object: 'contract_line', label: 'Contract line' }],
        },
        {
          object: 'contact', label: 'Contact', field: 'account',
          byCompany: [{ companyId: EAST, count: 1 }, { companyId: SOUTH, count: 0 }, { companyId: null, count: 0 }],
          none: 0, other: 0, below: [],
        },
      ],
    });
    expect(updates).toEqual([]);
  });

  it('leaves out a detail the caller may not read, or that has no row here', async () => {
    const { engine } = fakeEngine(scene(), { refuseRead: (o) => (o === 'contract' ? denied() : undefined) });
    expect((await previewMoveToCompany(engine, 'account', ['a1'], CALLER)).details.map((d) => d.object)).toEqual(['contact']);
    expect((await previewMoveToCompany(engine, 'account', ['a3'], CALLER)).details).toEqual([]);
  });
});

describe('[#46272] a company the caller does not reach', () => {
  const ALL = ['a1', 'a2', 'a3', 'a4'];
  const MESSAGE = expect.stringMatching(/^You can move a record only between companies you belong to/);
  const masters = { ...contract, name: 'contract', sharingModel: 'controlled_by_parent' };

  it('the preview names the records that stay in it and counts their details, and asks once per company', async () => {
    const { engine } = fakeEngine(scene(), { nameable: () => [SOUTH] });
    const preview = await previewMoveToCompany(engine, 'account', ALL, CALLER, { companyId: SOUTH });
    expect(preview.unreached).toEqual({ ids: ['a1', 'a2'], message: MESSAGE });
    expect(preview.unreached!.message).not.toMatch(/East|bu_east/);
    // The records are counted where they are, as before: only what stays is added.
    expect(preview.records).toEqual([{ companyId: EAST, count: 2 }, { companyId: SOUTH, count: 1 }, { companyId: null, count: 1 }]);
    expect(preview.details.map((d) => [d.object, d.unreached])).toEqual([['contract', { count: 2, message: MESSAGE }], ['contact', { count: 1, message: MESSAGE }]]);
    for (const reaches of [[EAST, SOUTH], undefined]) {
      const all = await previewMoveToCompany(fakeEngine(scene(), { nameable: () => reaches }).engine, 'account', ALL, CALLER, { companyId: SOUTH });
      expect('unreached' in all || all.details.some((d) => 'unreached' in d)).toBe(false);
    }
  });

  it('a detail with scopes of its own is asked about on its own; one that follows the record is not', async () => {
    const nameable = (object: string) => (object === 'account' ? [EAST, SOUTH] : [SOUTH]);
    const of = async (target: string | undefined, ids: string[]) =>
      (await previewMoveToCompany(fakeEngine(scene(), { nameable }).engine, 'account', ids, CALLER, target ? { companyId: target } : {}))
        .details.find((d) => d.object === 'contract')!.unreached?.count;
    expect([await of(undefined, ['a1']), await of(SOUTH, ['a1'])]).toEqual([1, 1]);
    // Into a company they may not put it in.
    expect([await of(undefined, ['a4']), await of(EAST, ['a4']), await of(SOUTH, ['a4'])]).toEqual([undefined, 1, undefined]);
    SCHEMAS.contract = masters;
    try {
      expect(await of(SOUTH, ['a1'])).toBeUndefined();
    } finally {
      SCHEMAS.contract = contract;
    }
  });

  it('a target that is none says why only where the choice is limited', async () => {
    const said = async (nameable?: () => string[]) =>
      (await refusalOf(moveRecordsToCompany(fakeEngine(scene(), { nameable }).engine, 'account', ['a1'], 'nope', CALLER))).message;
    expect(await said()).toBe('companyId "nope" is no company of the organization that you can choose');
    expect(await said(() => [EAST])).toMatch(/you can choose a company you belong to/);
  });
});

describe('[#44085] a number that is unique inside a company', () => {
  const taken = () => Object.assign(new Error('UNIQUE constraint failed'), { code: 'UNIQUE_VIOLATION', status: 409 });
  /** South holds O-1 and I-1; East's order o1 carries O-1, o2 an invoice I-1, o3 nothing South has. */
  const orders = () => ({
    order: [
      row('o1', EAST, { number: 'O-1' }), row('o2', EAST, { number: 'O-2' }), row('o3', EAST, { number: 'O-3' }),
      row('s1', SOUTH, { number: 'O-1' }),
    ],
    invoice: [
      row('i1', EAST, { order: 'o1', number: 'I-1' }), row('i2', EAST, { order: 'o2', number: 'I-1' }),
      row('i3', EAST, { order: 'o3', number: 'I-3' }), row('i4', HK, { order: 'o3', number: 'I-1' }),
      row('j1', SOUTH, { order: 's1', number: 'I-1' }),
    ],
    invoice_line: [
      row('l2', EAST, { invoice: 'i2', number: 'L-1' }), row('l3', EAST, { invoice: 'i3', number: 'L-1' }),
      row('m1', SOUTH, { invoice: 'j1', number: 'L-1' }),
    ],
    parcel: [row('p3', EAST, { order: 'o3' })],
  });
  /** A store that enforces the numbers, as the drivers do. */
  const enforcing = (tables: Record<string, Row[]>) => (object: string, id: string) => {
    const mine = tables[object]!.find((r) => r.id === id)!;
    return tables[object]!.some((r) => r.id !== id && r.owning_company_id === SOUTH && r.number !== undefined && r.number === mine.number)
      ? taken() : undefined;
  };
  const ALL = ['o1', 'o2', 'o3'];

  it('the move refuses the record whose number the company has, it alone, and the preview named exactly those', async () => {
    const tables = orders();
    const { engine, updates } = fakeEngine(tables, { refuse: enforcing(tables) });
    const preview = await previewMoveToCompany(engine, 'order', ALL, CALLER, { companyId: SOUTH });
    expect(updates).toEqual([]);
    expect(preview.duplicates).toEqual(['o1']);
    expect(preview.details.map((d) => [d.object, d.duplicates, d.notCompared])).toEqual([
      ['invoice', [{ object: 'invoice', id: 'i2' }, { object: 'invoice_line', id: 'l3' }], 0],
      ['parcel', [], 0],
    ]);

    const report = await moveRecordsToCompany(engine, 'order', ALL, SOUTH, CALLER, { details: ['invoice', 'parcel'] });
    expect(report.failures).toMatchObject([{ id: 'o1', code: 'UNIQUE_VIOLATION' }]);
    expect(report.moved.map((m) => m.id)).toEqual(['o2', 'o3']);
    expect(report.details!.flatMap((d) => d.failures.map((f) => ({ object: d.object, id: f.id })))).toEqual(preview.details[0]!.duplicates);
    expect(companyOf(tables, 'invoice')).toMatchObject({ i1: EAST, i2: EAST, i3: SOUTH });
  });

  it('of two records with one number, named together, the second is the duplicate', async () => {
    const { engine } = fakeEngine({ order: [row('x', EAST, { number: 'N' }), row('y', HK, { number: 'N' })] });
    expect((await previewMoveToCompany(engine, 'order', ['x', 'y'], CALLER, { companyId: SOUTH })).duplicates).toEqual(['y']);
    expect((await previewMoveToCompany(engine, 'order', ['y', 'x'], CALLER, { companyId: SOUTH })).duplicates).toEqual(['x']);
  });

  it('a record that is in the company already is no duplicate of itself', async () => {
    const { engine } = fakeEngine(orders());
    expect((await previewMoveToCompany(engine, 'order', ['s1'], CALLER, { companyId: SOUTH })).duplicates).toEqual([]);
  });

  it('without a target nothing is compared, and an object without such a number costs no system read', async () => {
    const named = fakeEngine(orders());
    const preview = await previewMoveToCompany(named.engine, 'order', ALL, CALLER);
    expect('duplicates' in preview || preview.details.some((d) => 'duplicates' in d)).toBe(false);
    expect(named.systemReads).toEqual([]);

    const plain = fakeEngine(scene());
    const answer = await previewMoveToCompany(plain.engine, 'account', ['a1', 'a2'], CALLER, { companyId: SOUTH });
    expect([answer.duplicates, answer.details.map((d) => d.duplicates)]).toEqual([[], [[], []]]);
    expect(plain.systemReads).toEqual([]);
  });

  it('names none to a caller who may not move the records: not whether the company holds the number', async () => {
    const reader = fakeEngine(orders());
    const answer = await previewMoveToCompany(reader.engine, 'order', ALL, CALLER, { companyId: SOUTH, mayMove: () => false });
    expect('duplicates' in answer || answer.details.some((d) => 'duplicates' in d)).toBe(false);
    expect(reader.systemReads).toEqual([]);

    // Per object: who may not move the invoices is told nothing of them, nor of what would stay under them.
    const partly = await previewMoveToCompany(reader.engine, 'order', ALL, CALLER, { companyId: SOUTH, mayMove: (o) => o !== 'invoice' });
    expect(partly.duplicates).toEqual(['o1']);
    expect(partly.details.map((d) => [d.object, 'duplicates' in d])).toEqual([['invoice', false], ['parcel', true]]);
    const lines = await previewMoveToCompany(reader.engine, 'order', ALL, CALLER, { companyId: SOUTH, mayMove: (o) => o !== 'invoice_line' });
    expect(lines.details[0]!.duplicates).toEqual([{ object: 'invoice', id: 'i2' }]);
  });

  it('an error while comparing is thrown at every level, never answered as "none"; a detail the caller may not read is left out', async () => {
    const preview = (opts: Parameters<typeof fakeEngine>[1]) =>
      previewMoveToCompany(fakeEngine(orders(), opts).engine, 'order', ALL, CALLER, { companyId: SOUTH });
    const down = () => Object.assign(new Error('the store is gone'), { code: 'DRIVER_UNAVAILABLE' });
    for (const level of ['order', 'invoice', 'invoice_line']) {
      // Refused or broken, the system's read has no answer.
      for (const failure of [down(), denied()]) {
        expect(await refusalOf(preview({ failSystemRead: (o) => (o === level ? failure : undefined) })), level).toBe(failure);
      }
    }
    // The walk's own read under the invoices, broken: no answer. Refused to the caller: the rest is.
    const lines = (failure: unknown) => preview({ refuseRead: (o) => (o === 'invoice_line' ? failure : undefined) });
    expect((await refusalOf(lines(down()))).code).toBe('DRIVER_UNAVAILABLE');
    expect((await lines(denied())).details[0]).toMatchObject({ object: 'invoice', duplicates: [{ object: 'invoice', id: 'i2' }] });
  });

  it('says how many details it did not compare', async () => {
    const { engine } = fakeEngine({
      order: [row('o', EAST, { number: 'O' })],
      invoice: Array.from({ length: 5 }, (_, i) => row(`i${i}`, EAST, { order: 'o', number: `N${i}` })),
    });
    const { details } = await previewMoveToCompany(engine, 'order', ['o'], CALLER, { companyId: SOUTH, rowCap: 3 });
    expect(details).toMatchObject([{ duplicates: [], notCompared: 2 }]);
  });

  it('refuses a target that is not on offer, as the move does', async () => {
    const { engine } = fakeEngine(orders());
    expect((await refusalOf(previewMoveToCompany(engine, 'order', ['o1'], CALLER, { companyId: 'bu_group' }))).code).toBe('VALIDATION_ERROR');
  });
});

describe('[#44086] the option', () => {
  it('is a symbol no request body can carry, and any value but `true` does not ask', () => {
    expect(typeof MOVE_OWNING_COMPANY).toBe('symbol');
    expect(asksToMoveOwningCompany(JSON.parse('{"objectstack.engine.moveOwningCompany":true}'))).toBe(false);
    expect(asksToMoveOwningCompany({ [MOVE_OWNING_COMPANY]: 'yes' })).toBe(false);
    expect(asksToMoveOwningCompany(undefined)).toBe(false);
  });
});
