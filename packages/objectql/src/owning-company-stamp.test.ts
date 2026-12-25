// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117] The company a new record is marked with, through the engine's own
 * doors over a stand-in driver that scopes a read to the organization its
 * options name, as the SQL driver does.
 *
 * The organization: a group whose top unit is typed as a company, with 华东
 * (`east`) and 华南 (`south`) below it and a finance department directly under
 * the top. `zhang` sits in 华东, `chen` in 华南, `head` in finance.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { appAuthoredSystemContext } from '@objectstack/core';
import { ObjectQL } from './engine.js';
import { carriesOwningCompany } from './owning-company-stamp.js';

type Row = Record<string, any>;

const ORG = 'org_1';
const as = (userId: string) => ({ userId, tenantId: ORG, positions: [], permissions: [] });
const SYSTEM = { isSystem: true, tenantId: ORG, positions: [], permissions: [] };
const lookup = (reference: string, extra: Row = {}) => ({ type: 'lookup', reference, label: reference, ...extra });
const name = { type: 'text', label: 'Name' };

function makeDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => { if (!stores.has(o)) stores.set(o, new Map()); return stores.get(o)!; };
  const reads: Array<{ object: string; ast: any; options: any }> = [];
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
  const scoped = (o: string, options: any) => [...storeFor(o).values()]
    .filter((r) => o === 'sys_user' || options?.tenantId == null || r.organization_id === options.tenantId);
  let n = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any, options: any) {
      reads.push({ object: o, ast, options });
      const rows = scoped(o, options).filter((r) => matches(r, ast?.where));
      return (typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((r) => ({ ...r }));
    },
    async findOne(o: string, ast: any, options: any) {
      const row = scoped(o, options).find((r) => matches(r, ast?.where));
      return row ? { ...row } : null;
    },
    async create(o: string, data: Row, options: any) {
      const row: Row = { ...data, id: data.id ?? `${o}_${++n}` };
      if (row.organization_id == null && options?.tenantId != null) row.organization_id = options.tenantId;
      storeFor(o).set(row.id, row);
      return { ...row };
    },
    async bulkCreate(o: string, rows: Row[], options: any) { return Promise.all(rows.map((r) => driver.create(o, r, options))); },
    async update(o: string, id: string, data: Row) {
      const row = { ...storeFor(o).get(id), ...data, id };
      storeFor(o).set(id, row);
      return { ...row };
    },
    async updateMany(o: string, ast: any, data: Row, options: any) {
      const rows = scoped(o, options).filter((r) => matches(r, ast?.where));
      for (const r of rows) storeFor(o).set(r.id, { ...r, ...data });
      return rows.length;
    },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any, options: any) { return (await driver.find(o, ast, options)).length; },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; }, async commit() {}, async rollback() {},
  };
  return { driver, storeFor, reads };
}

const UNITS: Array<[id: string, kind: string, parent: string | null, organization?: string]> = [
  ['group', 'company', null],
  ['finance', 'department', 'group'],
  ['east', 'company', 'group'],
  ['east_sales', 'department', 'east'],
  ['south', 'company', 'group'],
  ['south_sales', 'department', 'south'],
  ['foreign', 'company', null, 'org_2'],
];
const PEOPLE: Array<[id: string, unit: string | null]> = [
  ['zhang', 'east_sales'], ['chen', 'south_sales'], ['head', 'finance'], ['nobody', null],
];

describe('[ADR-0117] the company of a new record', () => {
  let engine: ObjectQL;
  let d: ReturnType<typeof makeDriver>;

  const define = (body: Row) => engine.registry.registerObject({ label: body.name, ...body } as any, 'pkg');
  const create = (object: string, row: Row, context: any) => engine.insert(object, row as any, { context } as any) as Promise<Row>;
  const markOf = (object: string, id: string) => d.storeFor(object).get(id)?.owning_business_unit_id ?? null;
  /** Create, and answer the mark the stored row carries. */
  const marked = async (object: string, row: Row, context: any) => markOf(object, (await create(object, row, context)).id);
  const refusalOf = async (write: Promise<unknown>) => {
    const error: any = await write.then(() => { throw new Error('the write was not refused'); }, (e) => e);
    return { code: error.code, fields: (error.fields ?? error.details?.fields ?? []).map((f: any) => [f.field, f.code]), message: String(error.message) };
  };

  beforeEach(async () => {
    engine = new ObjectQL();
    d = makeDriver();
    engine.registerDriver(d.driver, true);
    await engine.init();
    const platform = (body: Row) => engine.registry.registerObject({ label: body.name, ...body } as any, 'platform');
    platform({ name: 'sys_user', fields: { name, primary_business_unit_id: lookup('sys_business_unit') } });
    platform({ name: 'sys_business_unit', fields: {
      name, kind: name, parent_business_unit_id: lookup('sys_business_unit'), organization_id: lookup('sys_organization') } });
    for (const [id, kind, parent, organization = ORG] of UNITS) {
      d.storeFor('sys_business_unit').set(id, { id, name: id, kind, parent_business_unit_id: parent, organization_id: organization });
    }
    for (const [id, unit] of PEOPLE) d.storeFor('sys_user').set(id, { id, name: id, primary_business_unit_id: unit });

    define({ name: 'account', fields: { name } });
    define({ name: 'opportunity', fields: { name, account: lookup('account') } });
    define({ name: 'contact', fields: { name, account: { ...lookup('account'), type: 'master_detail' } } });
    define({ name: 'quote', owningBusinessUnit: { inheritFrom: ['opportunity', 'order'] }, fields: {
      name, account: { ...lookup('account'), type: 'master_detail' }, opportunity: lookup('opportunity'), order: lookup('order') } });
    define({ name: 'quote_line', fields: { name, quote: { ...lookup('quote'), type: 'master_detail' } } });
    define({ name: 'order', fields: { name } });
  });

  it('is the company above the owner, for a person\'s create and an API caller\'s', async () => {
    expect(await marked('opportunity', { name: 'A', owner_id: 'zhang' }, as('zhang'))).toBe('east');
    // The owner's, not the acting person's; the acting person's where the record has no owner.
    expect(await marked('opportunity', { name: 'B', owner_id: 'chen' }, as('zhang'))).toBe('south');
    expect(await marked('opportunity', { name: 'C' }, as('chen'))).toBe('south');
  });

  it('is empty where no company stands above the person, the top unit of a group included', async () => {
    expect(await marked('opportunity', { name: 'A', owner_id: 'head' }, as('head'))).toBeNull();
    expect(await marked('opportunity', { name: 'B', owner_id: 'nobody' }, as('nobody'))).toBeNull();
  });

  it('is the top unit where that is the only company', async () => {
    for (const id of ['east', 'south']) d.storeFor('sys_business_unit').get(id)!.kind = 'division';
    expect(await marked('opportunity', { name: 'A', owner_id: 'zhang' }, as('zhang'))).toBe('group');
  });

  it('is read from the owner a beforeInsert hook wrote', async () => {
    engine.registerHook('beforeInsert', (ctx: any) => { ctx.input.data.owner_id = 'chen'; }, { object: 'opportunity' });
    expect(await marked('opportunity', { name: 'A' }, as('zhang'))).toBe('south');
  });

  it('a detail takes its master\'s; an object that declares its sources never does', async () => {
    const group = await create('account', { name: '甲集团', owner_id: 'zhang' }, as('zhang'));
    expect(markOf('account', group.id)).toBe('east');
    expect(await marked('contact', { name: 'c', account: group.id }, as('chen'))).toBe('east');
    expect(await marked('quote', { name: 'q1', account: group.id, owner_id: 'zhang' }, as('zhang'))).toBe('east');
    const south = await create('quote', { name: 'q2', account: group.id, owner_id: 'chen' }, as('chen'));
    expect(markOf('quote', south.id)).toBe('south');
    expect(await marked('quote_line', { name: 'l', quote: south.id }, as('zhang'))).toBe('south');
  });

  it('asks the declared sources in order, and passes over one that is empty or has no mark', async () => {
    const account = await create('account', { name: 'a', owner_id: 'zhang' }, as('zhang'));
    const unmarked = await create('opportunity', { name: 'o', owner_id: 'head' }, as('head'));
    const order = await create('order', { name: 'so', owner_id: 'chen' }, as('chen'));
    const east = await create('opportunity', { name: 'o2', owner_id: 'zhang' }, as('zhang'));
    const quote = (row: Row) => marked('quote', { name: 'q', account: account.id, owner_id: 'head', ...row }, as('head'));

    expect(await quote({ opportunity: east.id, order: order.id })).toBe('east');
    expect(await quote({ order: order.id })).toBe('south');
    expect(await quote({ opportunity: unmarked.id, order: order.id })).toBe('south');
    expect(await quote({})).toBeNull();
  });

  it('a source whose mark is no company any more answers nothing', async () => {
    const account = await create('account', { name: 'a', owner_id: 'zhang' }, as('zhang'));
    const order = await create('order', { name: 'so', owner_id: 'chen' }, as('chen'));
    d.storeFor('sys_business_unit').get('south')!.kind = 'division';
    expect(await marked('quote', { name: 'q', account: account.id, order: order.id, owner_id: 'zhang' }, as('zhang'))).toBe('east');
  });

  it('a batch marks each row by its own answer, with one read per object', async () => {
    d.reads.length = 0;
    const rows = await engine.insert('opportunity', [
      { name: 'a', owner_id: 'zhang' }, { name: 'b', owner_id: 'chen' }, { name: 'c', owner_id: 'head' }, { name: 'd', owner_id: 'zhang' },
    ] as any, { context: as('zhang') } as any) as Row[];
    expect(rows.map((r) => markOf('opportunity', r.id))).toEqual(['east', 'south', null, 'east']);
    const stamped = d.reads.filter((r) => r.object === 'sys_user' && r.ast?.fields?.includes('primary_business_unit_id'));
    expect(stamped).toHaveLength(1);
  });

  it('does not move when the owner or the source changes, and a caller\'s update cannot set it', async () => {
    const opportunity = await create('opportunity', { name: 'o', owner_id: 'zhang' }, as('zhang'));
    await engine.update('opportunity', { id: opportunity.id, owner_id: 'chen' } as any, { context: as('zhang') } as any);
    expect(markOf('opportunity', opportunity.id)).toBe('east');
    await engine.update('opportunity', { id: opportunity.id, owning_business_unit_id: 'south', name: 'renamed' } as any, { context: as('zhang') } as any);
    expect(d.storeFor('opportunity').get(opportunity.id)).toMatchObject({ name: 'renamed', owning_business_unit_id: 'east' });
  });

  it('an action body\'s create is a person\'s; any other system write derives nothing', async () => {
    const action = appAuthoredSystemContext('action', { userId: 'zhang', tenantId: ORG } as any);
    expect(await marked('opportunity', { name: 'a', owner_id: 'zhang' }, action)).toBe('east');
    expect(await marked('opportunity', { name: 'b', owner_id: 'zhang' }, SYSTEM)).toBeNull();
    expect(await marked('opportunity', { name: 'c', owner_id: 'zhang' }, appAuthoredSystemContext('hook', { userId: 'zhang', tenantId: ORG } as any))).toBeNull();
  });

  describe('a company the write names', () => {
    it('wins over every other answer', async () => {
      const order = await create('order', { name: 'so', owner_id: 'chen' }, as('chen'));
      const account = await create('account', { name: 'a', owner_id: 'chen' }, as('chen'));
      expect(await marked('quote', { name: 'q', account: account.id, order: order.id, owner_id: 'chen', owning_business_unit_id: 'east' }, as('chen'))).toBe('east');
      expect(await marked('opportunity', { name: 's', owning_business_unit_id: 'south' }, SYSTEM)).toBe('south');
    });

    it.each([['group'], ['finance']])('is refused where it is %s: the top unit of the group, a department', async (unit) => {
      for (const context of [as('zhang'), SYSTEM]) {
        const refusal = await refusalOf(create('opportunity', { name: 'a', owning_business_unit_id: unit }, context));
        expect(refusal).toMatchObject({ code: 'VALIDATION_FAILED', fields: [['owning_business_unit_id', 'invalid_value']] });
      }
      expect(d.storeFor('opportunity').size).toBe(0);
    });

    it('is refused in the preview as in the write', async () => {
      const verdict: any = await engine.validate('opportunity', { name: 'a', owning_business_unit_id: 'finance' } as any, { context: as('zhang') } as any);
      expect(JSON.stringify(verdict)).toContain('owning_business_unit_id');
      expect(verdict.valid).toBe(false);
    });

    it('is not the guest\'s to name: it is dropped, and the record takes its source\'s', async () => {
      const order = await create('order', { name: 'O', owner_id: 'chen' }, as('chen'));
      const account = await create('account', { name: 'a', owner_id: 'zhang' }, as('zhang'));
      const guest = { principalKind: 'guest', tenantId: ORG, positions: ['guest'], permissions: [] };
      expect(await marked('order', { name: 'G', owning_business_unit_id: 'east' }, guest)).toBeNull();
      expect(await marked('quote', { name: 'G', account: account.id, order: order.id, owning_business_unit_id: 'east' }, guest)).toBe('south');
    });

    it('refuses its own row of a partial batch and lets the others land', async () => {
      const results: any[] = await engine.insertMany('opportunity', [
        { name: 'a', owner_id: 'zhang' }, { name: 'b', owning_business_unit_id: 'finance' }, { name: 'c', owner_id: 'chen' },
      ] as any, { context: as('zhang') } as any);
      expect(results.map((r) => r.ok)).toEqual([true, false, true]);
      expect([...d.storeFor('opportunity').values()].map((r) => r.owning_business_unit_id)).toEqual(['east', 'south']);
    });
  });

  // ⛔ A unit of another organization is never read, by a system write too: it
  // answers exactly as a unit that does not exist.
  describe('a unit of another organization', () => {
    const sameButForTheId = async (write: (unit: string) => Promise<unknown>) => {
      const foreign = await refusalOf(write('foreign'));
      const missing = await refusalOf(write('no_such_unit'));
      expect({ ...foreign, message: foreign.message.replaceAll('foreign', '*') })
        .toEqual({ ...missing, message: missing.message.replaceAll('no_such_unit', '*') });
      expect(foreign.fields.map(([field]: [string]) => field)).toEqual(['owning_business_unit_id']);
    };
    const noForeignRead = () => {
      const units = d.reads.filter((r) => r.object === 'sys_business_unit');
      expect(units.length).toBeGreaterThan(0);
      for (const read of units) expect([read.options?.tenantId, read.ast.where.organization_id]).toContain(ORG);
    };
    beforeEach(() => engine.setTenancyPostureProvider(() => 'isolated'));

    it.each([['a system write', SYSTEM], ['a caller', as('zhang')]])('on create, by %s', async (_who, context) => {
      await sameButForTheId((unit) => create('opportunity', { name: 'a', owning_business_unit_id: unit }, context));
      noForeignRead();
      expect(d.storeFor('opportunity').size).toBe(0);
    });

    it('on create, by a system write whose row names that organization itself', async () => {
      await sameButForTheId((unit) => create('opportunity', { name: 'a', organization_id: 'org_2', owning_business_unit_id: unit }, SYSTEM));
      expect(d.reads.filter((r) => r.object === 'sys_business_unit')).toEqual([]);
    });

    it('on update, by a system write, by id and by predicate', async () => {
      const row = await create('opportunity', { name: 'a', owner_id: 'zhang' }, as('zhang'));
      d.reads.length = 0;
      await sameButForTheId((unit) => engine.update('opportunity', { id: row.id, owning_business_unit_id: unit } as any, { context: SYSTEM } as any));
      await sameButForTheId((unit) => engine.update('opportunity', { owning_business_unit_id: unit } as any, { where: { name: 'a' }, multi: true, context: SYSTEM } as any));
      noForeignRead();
      expect(markOf('opportunity', row.id)).toBe('east');
    });

    it('by a system write that names no organization: the record\'s decides', async () => {
      const row = await create('opportunity', { name: 'a', owner_id: 'zhang' }, as('zhang'));
      const context = { isSystem: true, positions: [], permissions: [] };
      await sameButForTheId((unit) => engine.update('opportunity', { id: row.id, owning_business_unit_id: unit } as any, { context } as any));
      await engine.update('opportunity', { id: row.id, owning_business_unit_id: 'south' } as any, { context } as any);
      expect(markOf('opportunity', row.id)).toBe('south');
    });

    it('by a system write on a deployment without a wall, where the driver scopes no read', async () => {
      engine.setTenancyPostureProvider(() => 'single');
      const row = await create('opportunity', { name: 'a', owner_id: 'zhang' }, as('zhang'));
      d.reads.length = 0;
      await sameButForTheId((unit) => create('opportunity', { name: 'b', owning_business_unit_id: unit }, SYSTEM));
      await sameButForTheId((unit) => engine.update('opportunity', { id: row.id, owning_business_unit_id: unit } as any, { context: SYSTEM } as any));
      expect(d.reads.filter((r) => r.object === 'sys_business_unit').map((r) => r.options?.tenantId)).not.toContain(ORG);
      noForeignRead();
    });
  });

  it('a system update to a company of the organization lands; one to a department is refused; the stored value passes', async () => {
    const row = await create('opportunity', { name: 'a', owner_id: 'zhang' }, as('zhang'));
    const update = (patch: Row) => engine.update('opportunity', { id: row.id, ...patch } as any, { context: SYSTEM } as any);
    await update({ owning_business_unit_id: 'south' });
    expect(markOf('opportunity', row.id)).toBe('south');
    expect((await refusalOf(update({ owning_business_unit_id: 'finance' }))).fields).toEqual([['owning_business_unit_id', 'invalid_value']]);
    d.storeFor('sys_business_unit').get('south')!.kind = 'division';
    await update({ owning_business_unit_id: 'south', name: 'b' });
    expect(d.storeFor('opportunity').get(row.id)!.name).toBe('b');
    await update({ owning_business_unit_id: null });
    expect(markOf('opportunity', row.id)).toBeNull();
  });

  it('leaves the objects the platform stamps no company on alone', async () => {
    define({ name: 'stock', ownership: 'business_unit', sharingModel: 'public_read', fields: { name } });
    define({ name: 'code', ownership: 'none', sharingModel: 'public_read', fields: { name } });
    define({ name: 'remote', external: { remoteName: 'remote' }, fields: { name } });
    expect(['opportunity', 'stock', 'code', 'remote', 'sys_user'].map((o) => carriesOwningCompany(engine.registry.getObject(o))))
      .toEqual([true, false, false, false, false]);
    expect(await marked('stock', { name: 's' }, as('zhang'))).toBeNull();
    // Still read-only to a caller there: no level is ruled for it.
    expect(await marked('stock', { name: 's', owning_business_unit_id: 'east' }, as('zhang'))).toBeNull();
  });
});
