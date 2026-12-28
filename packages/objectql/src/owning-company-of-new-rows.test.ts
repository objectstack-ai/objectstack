// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44091] The company a create would give a row, asked before the create. That
 * the two agree line by line of the derivation is held where the derivation is
 * tested: `markedAsAsked` in `owning-company-stamp.test.ts` asks both every time. Here is
 * what the insert does to a row BEFORE the mark, and what asking leaves behind.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';

type Row = Record<string, any>;

const ORG = 'org_1';
const as = (userId: string) => ({ userId, tenantId: ORG, positions: [], permissions: [] }) as any;
const SYSTEM = { isSystem: true, tenantId: ORG, positions: [], permissions: [] } as any;
const lookup = (reference: string, extra: Row = {}) => ({ type: 'lookup', reference, label: reference, ...extra });
const name = { type: 'text', label: 'Name' };

/** Equality and `$in` over rows held in memory: all these reads ask. */
function memoryDriver(stores: Record<string, Row[]>) {
  const holds = (value: unknown, wanted: any) => (wanted?.$in ? wanted.$in.includes(value) : (value ?? null) === (wanted ?? null));
  const matches = (row: Row, where: any): boolean => Object.entries(where ?? {}).every(([k, v]) => {
    if (k === '$and') return (v as any[]).every((part) => matches(row, part));
    if (k.startsWith('$')) throw new Error(`driver double: ${k} is not implemented`);
    return holds(row[k], v);
  });
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    connect: async () => {}, disconnect: async () => {}, checkHealth: async () => true, execute: async () => null,
    find: async (o: string, ast: any) => {
      const rows = (stores[o] ?? []).filter((r) => matches(r, ast?.where));
      return (typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((r) => ({ ...r }));
    },
    findOne: async (o: string, ast: any) => (await driver.find(o, ast))[0] ?? null,
    create: async (o: string, data: Row) => {
      const row: Row = { ...data, id: data.id ?? `${o}_${(stores[o] ??= []).length + 1}` };
      stores[o].push(row);
      return { ...row };
    },
    count: async (o: string, ast: any) => (await driver.find(o, ast)).length,
    beginTransaction: async () => ({ commit: async () => {}, rollback: async () => {} }), commit: async () => {}, rollback: async () => {},
  };
  return driver;
}

describe('[#44091] the company a create would give a row', () => {
  let engine: ObjectQL;
  let stores: Record<string, Row[]>;
  const asked = (object: string, rows: Row[], context: any) => engine.owningCompaniesOfNewRows(object, rows, context);
  const created = async (object: string, row: Row, context: any) => {
    const { id } = (await engine.insert(object, row as any, { context } as any)) as Row;
    return stores[object]!.find((r) => r.id === id)!.owning_company_id ?? null;
  };

  beforeEach(async () => {
    const unit = (id: string, kind: string, parent: string | null) => ({ id, name: id, kind, parent_business_unit_id: parent, organization_id: ORG });
    stores = {
      sys_business_unit: [unit('group', 'company', null), unit('east', 'company', 'group'), unit('south', 'company', 'group')],
      sys_user: [{ id: 'zhang', name: 'zhang', primary_business_unit_id: 'east' }, { id: 'chen', name: 'chen', primary_business_unit_id: 'south' }],
      contract: [{ id: 'c_east', name: 'c', owning_company_id: 'east', organization_id: ORG }],
    };
    engine = new ObjectQL();
    engine.registerDriver(memoryDriver(stores), true);
    await engine.init();
    const define = (body: Row, pkg = 'pkg') => engine.registry.registerObject({ label: body.name, ...body } as any, pkg);
    define({ name: 'sys_user', fields: { name, primary_business_unit_id: lookup('sys_business_unit') } }, 'platform');
    define({ name: 'sys_business_unit', fields: { name, kind: name, parent_business_unit_id: lookup('sys_business_unit'), organization_id: lookup('sys_organization') } }, 'platform');
    define({ name: 'contract', fields: { name } });
    define({ name: 'invoice', owningCompany: { inheritFrom: ['contract'] }, fields: { name, contract: lookup('contract') } });
    define({ name: 'defaulted', owningCompany: { inheritFrom: ['contract'] }, fields: { name, contract: lookup('contract', { defaultValue: 'c_east' }) } });
    define({ name: 'guarded', owningCompany: { inheritFrom: ['contract'] }, fields: { name, contract: lookup('contract', { readonly: true }) } });
    define({ name: 'setting', ownership: 'org', fields: { name } });
  });

  it('counts a default the insert fills, and not a value the insert would take from the caller', async () => {
    const cases: Array<[string, Row, any, string]> = [
      ['invoice', { name: 'a', contract: 'c_east' }, as('chen'), 'east'],
      ['defaulted', { name: 'b' }, as('chen'), 'east'],
      ['guarded', { name: 'c', contract: 'c_east' }, as('chen'), 'south'],
      ['guarded', { name: 'd', contract: 'c_east' }, SYSTEM, 'east'],
    ];
    for (const [object, row, context, company] of cases) {
      expect([await asked(object, [row], context), await created(object, row, context)], `${object} ${row.name}`).toEqual([[company], company]);
    }
  });

  it('a default reads what the insert would store, not the read-only or computed value the caller sent', async () => {
    const byKind = { defaultValue: { dialect: 'cel', source: "record.kind == 'a' ? 'c_south' : 'c_east'" } };
    stores.contract!.push({ id: 'c_south', name: 'c', owning_company_id: 'south', organization_id: ORG });
    for (const [object, kind] of [['conditional', { type: 'text', readonly: true }], ['computed', { type: 'formula', expression: { dialect: 'cel', source: "'b'" } }]] as const) {
      engine.registry.registerObject({
        name: object, label: object, owningCompany: { inheritFrom: ['contract'] }, fields: { name, kind: { label: 'Kind', ...kind }, contract: lookup('contract', byKind) },
      } as any, 'pkg');
      const row = { name: 'a', kind: 'a' };
      expect([await asked(object, [row], as('zhang')), await created(object, row, as('zhang'))], object).toEqual([['east'], 'east']);
    }
    // Every value the system sends is stored, so a default reads it.
    const row = { name: 'a', kind: 'a' };
    expect([await asked('conditional', [row], SYSTEM), await created('conditional', row, SYSTEM)]).toEqual([['south'], 'south']);
  });

  it('a system write without an organization is of the one the insert finds', async () => {
    engine.registry.registerObject({ name: 'sys_organization', label: 'Organization', fields: { name } } as any, 'platform');
    stores.sys_organization = [{ id: ORG, name: 'Group' }];
    const row = { name: 'a', contract: 'c_east' };
    const system = { isSystem: true, positions: [], permissions: [] } as any;
    expect([await asked('invoice', [row], system), await created('invoice', row, system)]).toEqual([['east'], 'east']);
  });

  it('answers row by row in order, stores nothing and leaves the rows as they were', async () => {
    const rows = [{ name: 'a' }, { name: 'b', owning_company_id: 'south' }, { name: 'c', owner_id: 'chen' }, { name: 'd', contract: 'c_east' }];
    const before = structuredClone(rows);
    expect(await asked('invoice', rows, as('zhang'))).toEqual(['east', 'south', 'south', 'east']);
    expect(rows).toEqual(before);
    expect(stores.invoice).toBeUndefined();
  });

  it('is none for an object without the column, for the system with nothing to go by, and in an organization without a company', async () => {
    expect(await asked('setting', [{ name: 'a' }], as('zhang'))).toEqual([null]);
    expect(await asked('invoice', [{ name: 'a' }], SYSTEM)).toEqual([null]);
    for (const unit of stores.sys_business_unit!) unit.kind = 'department';
    expect(await asked('invoice', [{ name: 'a' }, { name: 'b', contract: 'c_east' }], as('zhang'))).toEqual([null, null]);
  });

  it('answers a company the row names as named, also one the insert then refuses', async () => {
    const row = { name: 'a', owning_company_id: 'group' };
    expect(await asked('invoice', [row], SYSTEM)).toEqual(['group']);
    await expect(created('invoice', row, SYSTEM)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
