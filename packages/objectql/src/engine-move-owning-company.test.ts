// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44086, ADR-0117] A person's update of `owning_company_id`, with and without
 * the option that asks for a move, and the move of `@objectstack/core` over the
 * real engine. Who may ask is plugin-security's to decide and is tested there.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { MOVE_OWNING_COMPANY, moveRecordsToCompany, previewMoveToCompany, type MoveCompanyEngine } from '@objectstack/core';
import { ObjectQL } from './engine.js';

type Row = Record<string, any>;

const ORG = 'org_1';
const COLUMN = 'owning_company_id';
const CALLER = { userId: 'zhang', tenantId: ORG, positions: [], permissions: [] };
const lookup = (reference: string, extra: Row = {}) => ({ type: 'lookup', reference, label: reference, ...extra });
const master = (reference: string) => ({ type: 'master_detail', reference, label: reference });
const name = { type: 'text', label: 'Name' };

function makeDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => { if (!stores.has(o)) stores.set(o, new Map()); return stores.get(o)!; };
  const holds = (value: unknown, wanted: any): boolean => {
    if (wanted && typeof wanted === 'object') {
      const [[op, operand], ...more] = Object.entries(wanted);
      if (op !== '$in' || more.length > 0) throw new Error(`driver double: ${JSON.stringify(wanted)} is not implemented`);
      return (operand as unknown[]).includes(value);
    }
    return (value ?? null) === (wanted ?? null);
  };
  const matches = (row: Row, where: any): boolean => Object.entries(where ?? {}).every(([k, v]) => {
    if (k === '$and') return (v as any[]).every((part) => matches(row, part));
    if (k.startsWith('$')) throw new Error(`driver double: ${k} is not implemented`);
    return holds(row[k], v);
  });
  let n = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) {
      const rows = [...storeFor(o).values()].filter((r) => matches(r, ast?.where));
      return (typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((r) => ({ ...r }));
    },
    async findOne(o: string, ast: any) { return (await driver.find(o, ast))[0] ?? null; },
    async create(o: string, data: Row, options: any) {
      const row: Row = { ...data, id: data.id ?? `${o}_${++n}` };
      if (row.organization_id == null && options?.tenantId != null) row.organization_id = options.tenantId;
      storeFor(o).set(row.id, row);
      return { ...row };
    },
    async update(o: string, id: string, data: Row) {
      const row = { ...storeFor(o).get(id), ...data, id };
      storeFor(o).set(id, row);
      return { ...row };
    },
    async updateMany(o: string, ast: any, data: Row) {
      const rows = [...storeFor(o).values()].filter((r) => matches(r, ast?.where));
      for (const r of rows) storeFor(o).set(r.id, { ...r, ...data });
      return rows.length;
    },
    async count(o: string, ast: any) { return (await driver.find(o, ast)).length; },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; }, async commit() {}, async rollback() {},
  };
  return { driver, storeFor };
}

const UNITS: Array<[id: string, kind: string, parent: string | null, organization?: string]> = [
  ['group', 'company', null],
  ['finance', 'department', 'group'],
  ['east', 'company', 'group'],
  ['south', 'company', 'group'],
  ['foreign', 'company', null, 'org_2'],
];

describe('[#44086] moving a record to another company, in the engine', () => {
  let engine: ObjectQL;
  let d: ReturnType<typeof makeDriver>;

  const markOf = (object: string, id: string) => d.storeFor(object).get(id)?.[COLUMN] ?? null;
  const put = (object: string, id: string, company: string | null, extra: Row = {}) =>
    d.storeFor(object).set(id, { id, name: id, organization_id: ORG, [COLUMN]: company, ...extra });
  const update = (data: Row, options: Row = {}) =>
    engine.update('account', data, { where: { id: 'a1' }, context: CALLER, ...options } as any);
  const refusalOf = (p: Promise<unknown>): Promise<any> => p.then(() => { throw new Error('expected a refusal'); }, (e) => e);

  beforeEach(async () => {
    engine = new ObjectQL();
    d = makeDriver();
    engine.registerDriver(d.driver, true);
    await engine.init();
    const platform = (body: Row) => engine.registry.registerObject({ label: body.name, ...body } as any, 'platform');
    const define = (body: Row) => engine.registry.registerObject({ label: body.name, ...body } as any, 'pkg');
    platform({ name: 'sys_business_unit', fields: {
      name, kind: name, parent_business_unit_id: lookup('sys_business_unit'), organization_id: lookup('sys_organization') } });
    for (const [id, kind, parent, organization = ORG] of UNITS) {
      d.storeFor('sys_business_unit').set(id, { id, name: id, kind, parent_business_unit_id: parent, organization_id: organization });
    }
    define({ name: 'account', fields: { name } });
    define({ name: 'contract', fields: { name, account: master('account') } });
    define({ name: 'contract_line', fields: { name, contract: master('contract') } });
    put('account', 'a1', 'east');
    put('account', 'a2', 'south');
    put('contract', 'c1', 'east', { account: 'a1' });
    put('contract', 'c2', 'south', { account: 'a1' });
    put('contract_line', 'l1', 'east', { contract: 'c1' });
  });

  it('an update that does not ask for a move keeps the company, and says that it did', async () => {
    const dropped: Row[] = [];
    await update({ name: 'renamed', [COLUMN]: 'south' }, { onFieldsDropped: (e: Row) => dropped.push(e) });
    expect(d.storeFor('account').get('a1')).toMatchObject({ name: 'renamed', [COLUMN]: 'east' });
    expect(dropped).toEqual([{ object: 'account', fields: [COLUMN], reason: 'readonly' }]);
  });

  it('one that asks stores it, and the hooks of the object see the change', async () => {
    const seen: Row[] = [];
    engine.registerHook('beforeUpdate', (ctx: any) => { seen.push({ ...ctx.input.data }); }, { object: 'account' });
    await update({ [COLUMN]: 'south' }, { [MOVE_OWNING_COMPANY]: true, strictReadonlyWrites: true });
    expect(markOf('account', 'a1')).toBe('south');
    expect(seen[0]).toMatchObject({ [COLUMN]: 'south' });
  });

  it('opens this one column and no other the platform keeps', async () => {
    await update({ [COLUMN]: 'south', created_by: 'somebody', owning_business_unit_id: 'finance' }, { [MOVE_OWNING_COMPANY]: true });
    const row = d.storeFor('account').get('a1')!;
    expect(row[COLUMN]).toBe('south');
    expect(row.created_by).toBeUndefined();
    expect(row.owning_business_unit_id).toBeUndefined();
  });

  it.each(['group', 'finance', 'foreign', 'no_such'])('refuses %s, which is no company of the organization', async (unit) => {
    const error = await refusalOf(update({ [COLUMN]: unit }, { [MOVE_OWNING_COMPANY]: true }));
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(markOf('account', 'a1')).toBe('east');
  });

  it('is asked of one record by its id: an update over a filter keeps the column whatever it asks', async () => {
    await engine.update('account', { name: 'n', [COLUMN]: 'south' }, { where: { name: 'a1' }, multi: true, context: CALLER, [MOVE_OWNING_COMPANY]: true } as any);
    expect(d.storeFor('account').get('a1')).toMatchObject({ name: 'n', [COLUMN]: 'east' });
  });

  it('moveRecordsToCompany and its preview work on the engine as they are', async () => {
    const asEngine = engine as unknown as MoveCompanyEngine;
    const preview = await previewMoveToCompany(asEngine, 'account', ['a1', 'a2'], CALLER);
    expect(preview.companies.map((c) => c.id)).toEqual(['east', 'south']);
    expect(preview.records).toEqual([{ companyId: 'east', count: 1 }, { companyId: 'south', count: 1 }]);
    expect(preview.details).toMatchObject([{ object: 'contract', none: 0, other: 1, below: [{ object: 'contract_line' }] }]);

    const report = await moveRecordsToCompany(asEngine, 'account', ['a1', 'a2'], 'south', CALLER, { details: ['contract'] });
    expect(report).toMatchObject({ updated: 1, unchanged: 1, failed: 0 });
    expect([markOf('account', 'a1'), markOf('contract', 'c1'), markOf('contract_line', 'l1')]).toEqual(['south', 'south', 'south']);
  });
});
