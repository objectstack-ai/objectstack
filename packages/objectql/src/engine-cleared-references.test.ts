// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47369] `ObjectQL.getClearedReferences` names the references a delete
 * CLEARS, so a delete confirmation can say what it unlinks. The other half of
 * `getCascadeDeleteObjects` (#28001), held to the same standard: it agrees with
 * what a real delete does to the rows, relation by relation.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectQL } from './engine.js';

type Row = Record<string, unknown>;

function makeDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string): Map<string, Row> => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  let nextId = 0;
  const matches = (row: Row, where: unknown): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where as Row)) {
      if (k === '$and' && Array.isArray(v)) {
        if (!v.every((w) => matches(row, w))) return false;
        continue;
      }
      if (k === '$or' && Array.isArray(v)) {
        if (!v.some((w) => matches(row, w))) return false;
        continue;
      }
      if (k.startsWith('$')) continue;
      // The delete's collection probes the records of one depth together.
      if (v && typeof v === 'object' && Array.isArray((v as Row).$in)) {
        if (!((v as Row).$in as unknown[]).some((x) => String(x) === String(row[k]))) return false;
        continue;
      }
      // The probe of a multi-value reference: membership.
      if (v && typeof v === 'object' && '$contains' in (v as Row)) {
        const held = row[k];
        if (!Array.isArray(held) || !held.some((x) => String(x) === String((v as Row).$contains))) return false;
        continue;
      }
      const exp = v && typeof v === 'object' && '$eq' in (v as Row) ? (v as Row).$eq : v;
      if ((row[k] ?? null) !== (exp ?? null)) return false;
    }
    return true;
  };
  const driver: any = {
    name: 'primary', version: '0.0.0', supports: {},
    rowIds: (o: string): string[] => Array.from(storeFor(o).keys()).sort(),
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async syncSchema() {},
    async find(o: string, ast: { where?: unknown; limit?: unknown } | undefined) {
      const rows = Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where));
      return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
    },
    async findOne(o: string, ast: { where?: unknown } | undefined) {
      for (const r of storeFor(o).values()) if (matches(r, ast?.where)) return r;
      return null;
    },
    async create(o: string, data: Row) {
      nextId += 1;
      const id = (data.id as string | undefined) ?? `r_${nextId}`;
      const row = { ...data, id };
      storeFor(o).set(id, row);
      return row;
    },
    async update(o: string, id: string, data: Row) {
      const cur = storeFor(o).get(String(id));
      if (!cur) throw new Error(`not found ${o}/${id}`);
      const up = { ...cur, ...data, id };
      storeFor(o).set(String(id), up);
      return up;
    },
    async upsert(o: string, data: Row) {
      const id = data.id as string | undefined;
      if (id && storeFor(o).has(id)) return this.update(o, id, data);
      return this.create(o, data);
    },
    async delete(o: string, id: string) { return storeFor(o).delete(String(id)); },
    async count(o: string, ast: { where?: unknown } | undefined) { return (await this.find(o, ast)).length; },
    async bulkCreate(o: string, rows: Row[]) { return Promise.all(rows.map((r) => this.create(o, r))); },
    async bulkUpdate() { return []; },
    async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {},
    async rollback() {},
  };
  return driver;
}

const id = { name: 'id', type: 'text' as const, primaryKey: true };
const name = { name: 'name', type: 'text' as const };
const ref = (field: string, type: string, extra: Row = {}) => ({ [field]: { name: field, type, reference: 'cr_company', ...extra } });

const OBJECTS = [
  { name: 'cr_company', label: 'Company', fields: { id, name, ...ref('parent_company', 'tree') } },
  // Two relations from one object: each is its own reference.
  { name: 'cr_contact', label: 'Contact', fields: { id, name, ...ref('company', 'lookup'), ...ref('former_company', 'lookup', { deleteBehavior: 'set_null' }) } },
  // A required single value cannot be emptied: the delete is refused instead.
  { name: 'cr_invoice', label: 'Invoice', fields: { id, name, ...ref('company', 'lookup', { required: true }) } },
  // A required SET loses the member, and is named.
  { name: 'cr_event', label: 'Event', fields: { id, name, ...ref('companies', 'lookup', { required: true, multiple: true }) } },
  { name: 'cr_contract', label: 'Contract', fields: { id, name, ...ref('company', 'lookup', { deleteBehavior: 'restrict' }) } },
  { name: 'cr_address', label: 'Address', fields: { id, name, ...ref('company', 'master_detail') } },
  // Points at the cascade's child, not at the company.
  { name: 'cr_visit', label: 'Visit', fields: { id, name, address: { name: 'address', type: 'lookup', reference: 'cr_address' } } },
  { name: 'cr_loner', label: 'Loner', fields: { id, name } },
];

async function makeEngine(objects: readonly unknown[] = OBJECTS) {
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const engine = new ObjectQL({ logger } as any);
  const driver = makeDriver();
  engine.registerDriver(driver, true);
  await engine.init();
  for (const o of objects) engine.registry.registerObject(o as any, '__test__');
  return { engine, driver };
}

const SYSTEM = { context: { isSystem: true } } as any;
/** The authored relations only: the registry injects audit and owner lookups of its own. */
const EXPECTED = [
  { object: 'cr_company', field: 'parent_company' },
  { object: 'cr_contact', field: 'company' },
  { object: 'cr_contact', field: 'former_company' },
  { object: 'cr_event', field: 'companies' },
];

describe('[#47369] getClearedReferences: the references a delete clears, by the delete\'s own rule', () => {
  it('names each default and authored set_null relation, and no cascade, restrict or required single-value one', async () => {
    const { engine } = await makeEngine();
    expect(engine.getClearedReferences('cr_company')).toEqual(EXPECTED);
  });

  it('`[]` where a delete clears nothing; `undefined` for a name the registry does not hold', async () => {
    const { engine } = await makeEngine();
    expect(engine.getClearedReferences('cr_loner')).toEqual([]);
    expect(engine.getClearedReferences('cr_no_such_object')).toBeUndefined();
  });

  it('agrees with a real delete: every named single-value reference is emptied, and its row stays', async () => {
    const { engine, driver } = await makeEngine();
    const company = await engine.insert('cr_company', { name: 'Northwind' }, SYSTEM);
    await engine.insert('cr_company', { name: 'Branch', parent_company: company.id }, SYSTEM);
    await engine.insert('cr_contact', { name: 'Ada', company: company.id, former_company: company.id }, SYSTEM);
    const address = await engine.insert('cr_address', { name: 'HQ', company: company.id }, SYSTEM);
    await engine.insert('cr_visit', { name: 'V', address: address.id }, SYSTEM);

    await engine.delete('cr_company', { where: { id: company.id }, context: { isSystem: true } } as any);

    const row = async (object: string) => (await driver.find(object, undefined))[0];
    for (const { object, field } of EXPECTED.filter((r) => r.object !== 'cr_event')) {
      const kept = await row(object);
      expect(kept, object).toBeDefined();
      expect(kept[field], `${object}.${field}`).toBeNull();
    }
    // The cascade removed its child, which is the other list's to name.
    expect(await row('cr_address')).toBeUndefined();
    expect(engine.getCascadeDeleteObjects('cr_company')).toEqual(['cr_address']);
  });

  it('agrees with a real delete: a required single-value reference and a restrict one refuse it', async () => {
    for (const object of ['cr_invoice', 'cr_contract']) {
      const { engine, driver } = await makeEngine();
      const company = await engine.insert('cr_company', { name: 'Northwind' }, SYSTEM);
      await engine.insert(object, { name: 'X', company: company.id }, SYSTEM);
      await expect(engine.delete('cr_company', { where: { id: company.id }, context: { isSystem: true } } as any), object)
        .rejects.toMatchObject({ code: 'DELETE_RESTRICTED' });
      expect(driver.rowIds('cr_company')).toHaveLength(1);
    }
  });

  it('agrees with a real delete: a required multi-value reference loses the record, and refuses only a row it would empty', async () => {
    const { engine, driver } = await makeEngine();
    const [a, b] = [await engine.insert('cr_company', { name: 'A' }, SYSTEM), await engine.insert('cr_company', { name: 'B' }, SYSTEM)];
    await engine.insert('cr_event', { name: 'E', companies: [a.id, b.id] }, SYSTEM);
    const remove = (id: unknown) => engine.delete('cr_company', { where: { id }, context: { isSystem: true } } as any);

    await remove(a.id);
    expect((await driver.find('cr_event', undefined))[0].companies).toEqual([b.id]);
    await expect(remove(b.id)).rejects.toMatchObject({ code: 'DELETE_RESTRICTED' });
    expect((await driver.find('cr_event', undefined))[0].companies).toEqual([b.id]);
  });

  it('an organization delete keeps its rows\' tenant column, so it is not named', async () => {
    const org = (field: string) => ({ [field]: { name: field, type: 'lookup', reference: 'sys_organization' } });
    const { engine } = await makeEngine([
      { name: 'sys_organization', label: 'Organization', fields: { id, name } },
      { name: 'cr_deal', label: 'Deal', fields: { id, name, ...org('organization_id'), ...org('partner_org') } },
      { name: 'cr_ledger', label: 'Ledger', managedBy: 'append-only', fields: { id, name, ...org('source_org') } },
    ]);
    expect(engine.getClearedReferences('sys_organization')).toEqual([{ object: 'cr_deal', field: 'partner_org' }]);
  });

  it('is computed once per registry revision, a relation registered later is named, and a caller\'s copy is its own', async () => {
    const { engine } = await makeEngine();
    const judge = vi.spyOn(engine as any, 'cascadeRelationBehavior');
    const mine = engine.getClearedReferences('cr_company')!;
    const asked = judge.mock.calls.length;
    expect(asked).toBeGreaterThan(0);
    mine[0]!.field = 'edited';
    mine.length = 1;
    expect(engine.getClearedReferences('cr_company')).toEqual(EXPECTED);
    expect(judge.mock.calls.length).toBe(asked);

    engine.registry.registerObject({ name: 'cr_note', label: 'Note', fields: { id, name, ...ref('about', 'lookup') } } as any, '__test__');
    expect(engine.getClearedReferences('cr_company')).toEqual([...EXPECTED, { object: 'cr_note', field: 'about' }]);
  });
});
