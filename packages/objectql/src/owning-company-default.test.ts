// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44086, ADR-0117] What a create form asks before the record exists: the
 * company the insert would derive, and the companies to choose from. Asked of
 * the engine over a stand-in driver, beside the insert itself, so the two are
 * held to one answer.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL, SECURITY_SERVICE_SOURCE_SLOT } from './engine.js';

type Row = Record<string, any>;

const ORG = 'org_1';
const as = (userId: string) => ({ userId, tenantId: ORG, positions: [], permissions: [] });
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
    async count(o: string, ast: any) { return (await driver.find(o, ast)).length; },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; }, async commit() {}, async rollback() {},
  };
  return { driver, storeFor };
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
const PEOPLE: Array<[id: string, unit: string | null]> = [['zhang', 'east_sales'], ['chen', 'south_sales'], ['head', 'finance']];

describe('[#44086] the company a create form offers', () => {
  let engine: ObjectQL;
  let d: ReturnType<typeof makeDriver>;
  /** Rows a person's read does not return, by object. */
  let hidden: Record<string, string[]>;
  /** Objects whose company column a person's read leaves out. */
  let masked: string[];

  beforeEach(async () => {
    hidden = {};
    masked = [];
    engine = new ObjectQL();
    d = makeDriver();
    engine.registerDriver(d.driver, true);
    await engine.init();
    engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
      await next();
      if (op.context?.isSystem || op.operation !== 'find') return;
      if (masked.includes(op.object)) for (const r of op.result) delete r.owning_company_id;
      const out = hidden[op.object];
      if (out && Array.isArray(op.result)) op.result = op.result.filter((r: Row) => !out.includes(r.id));
    });
    const platform = (body: Row) => engine.registry.registerObject({ label: body.name, ...body } as any, 'platform');
    const define = (body: Row) => engine.registry.registerObject({ label: body.name, ...body } as any, 'pkg');
    platform({ name: 'sys_user', fields: { name, primary_business_unit_id: lookup('sys_business_unit') } });
    platform({ name: 'sys_business_unit', fields: {
      name, kind: name, parent_business_unit_id: lookup('sys_business_unit'), organization_id: lookup('sys_organization') } });
    for (const [id, kind, parent, organization = ORG] of UNITS) {
      d.storeFor('sys_business_unit').set(id, { id, name: `${id} Ltd`, kind, parent_business_unit_id: parent, organization_id: organization });
    }
    for (const [id, unit] of PEOPLE) d.storeFor('sys_user').set(id, { id, name: id, primary_business_unit_id: unit });
    define({ name: 'account', fields: { name } });
    define({ name: 'contact', fields: { name, account: master('account') } });
    define({ name: 'opportunity', fields: { name, account: lookup('account') } });
    define({ name: 'quote', owningCompany: { inheritFrom: ['opportunity'] }, fields: { name, account: master('account'), opportunity: lookup('opportunity') } });
    define({ name: 'setting', ownership: 'org', fields: { name } });
  });

  const created = async (object: string, row: Row, who: string) =>
    (await engine.insert(object, { name: 'x', ...row } as any, { context: as(who) } as any) as Row);
  const asked = (object: string, record: Row, who: string) => engine.defaultOwningCompany(object, record, as(who) as any);

  it('is what the insert writes, for every line of the derivation', async () => {
    const east = await created('account', {}, 'zhang');
    const deal = await created('opportunity', {}, 'chen');
    const cases: Array<[string, Row, string]> = [
      ['opportunity', {}, 'chen'],
      ['opportunity', { owner_id: 'zhang' }, 'chen'],
      ['opportunity', {}, 'head'],
      ['contact', { account: east.id }, 'chen'],
      ['quote', { account: east.id, opportunity: deal.id }, 'zhang'],
      ['quote', { account: east.id }, 'chen'],
    ];
    const answers = [];
    for (const [object, record, who] of cases) {
      const answer = await asked(object, record, who);
      expect(answer).toBe((await created(object, record, who)).owning_company_id ?? null);
      answers.push(answer);
    }
    expect(answers).toEqual(['south', 'east', null, 'east', 'south', 'south']);
  });

  it('stores nothing, and leaves the form\'s own record as it was', async () => {
    const record = { name: 'draft' };
    await asked('opportunity', record, 'zhang');
    expect(record).toEqual({ name: 'draft' });
    expect(d.storeFor('opportunity').size).toBe(0);
  });

  it('tells nothing about a master, a source or an owner the person cannot read', async () => {
    const east = await created('account', {}, 'zhang');
    const deal = await created('opportunity', {}, 'zhang');
    hidden = { account: [east.id], opportunity: [deal.id], sys_user: ['zhang'] };
    // As if the field were empty: the asking person's own company.
    expect(await asked('contact', { account: east.id }, 'chen')).toBe('south');
    expect(await asked('quote', { opportunity: deal.id }, 'chen')).toBe('south');
    expect(await asked('contact', { account: 'no_such' }, 'chen')).toBe('south');
    // An owner nobody showed them: no answer, so the form asks.
    expect(await asked('opportunity', { owner_id: 'zhang' }, 'chen')).toBeNull();
    expect(await asked('opportunity', { owner_id: 'no_such' }, 'chen')).toBeNull();
  });

  it('names no company that the person cannot read on the master, on the source or at all', async () => {
    const east = await created('account', {}, 'zhang');
    const deal = await created('opportunity', {}, 'zhang');
    expect(await asked('contact', { account: east.id }, 'chen')).toBe('east');
    masked = ['account', 'opportunity'];
    // The insert would take it from there, so no other company is suggested either.
    expect(await asked('contact', { account: east.id }, 'chen')).toBeNull();
    expect(await asked('quote', { opportunity: deal.id }, 'chen')).toBeNull();
    expect(await asked('contact', {}, 'chen')).toBe('south');
    masked = [];
    hidden = { sys_business_unit: ['east'] };
    expect(await asked('contact', { account: east.id }, 'chen')).toBeNull();
    expect(await asked('opportunity', { owner_id: 'zhang' }, 'chen')).toBeNull();
    expect(await asked('opportunity', {}, 'chen')).toBe('south');
  });

  it('has no answer for a guest, a system context, or an object without the column', async () => {
    expect(await engine.defaultOwningCompany('opportunity', { owner_id: 'zhang' }, { principalKind: 'guest', tenantId: ORG, positions: [], permissions: [] } as any)).toBeNull();
    expect(await engine.defaultOwningCompany('opportunity', { owner_id: 'zhang' }, { isSystem: true, tenantId: ORG } as any)).toBeNull();
    expect(await asked('setting', {}, 'zhang')).toBeNull();
  });

  describe('owningCompanyTargets', () => {
    const targets = (who: string, organizationId?: string) =>
      engine.owningCompanyTargets('account', { context: as(who) as any, ...(organizationId ? { organizationId } : {}) });

    it('are the companies of the organization by name, without the top unit of the group', async () => {
      expect(await targets('head')).toEqual([{ id: 'east', name: 'east Ltd' }, { id: 'south', name: 'south Ltd' }]);
    });

    it('are the ones the person can read', async () => {
      hidden = { sys_business_unit: ['south'] };
      expect(await targets('zhang')).toEqual([{ id: 'east', name: 'east Ltd' }]);
    });

    describe('[#46272] are the ones the person may name, where a security service answers their write depth', () => {
      const ids = async (who: string, more: Row = {}) =>
        (await engine.owningCompanyTargets('account', { context: { ...as(who), ...more } as any })).map((t) => t.id);
      const answers = (service: unknown) => {
        (engine as unknown as Record<symbol, unknown>)[SECURITY_SERVICE_SOURCE_SLOT] = async () => service;
      };
      beforeEach(() => {
        const platform = (body: Row) => engine.registry.registerObject({ label: body.name, ...body } as any, 'platform');
        platform({ name: 'sys_business_unit_member', fields: {
          user_id: lookup('sys_user'), business_unit_id: lookup('sys_business_unit'), organization_id: lookup('sys_organization'),
        } });
        for (const [id, unit] of PEOPLE) d.storeFor('sys_business_unit_member').set(id, { id, user_id: id, business_unit_id: unit, organization_id: ORG });
      });

      it('their own under a narrower depth, also for one who acts for them, and every one under `org`', async () => {
        const depth = { scope: 'own' };
        answers({ resolveWriteDepth: async () => depth });
        expect([await ids('zhang'), await ids('chen'), await ids('head')]).toEqual([['east'], ['south'], []]);
        expect(await ids('bot', { onBehalfOf: { userId: 'chen' } })).toEqual(['south']);
        depth.scope = 'org';
        expect(await ids('head')).toEqual(['east', 'south']);
      });

      it('of an older service, which tells the scope alone; and a depth that cannot be told offers nothing', async () => {
        answers({ resolveWriteScope: async () => 'own' });
        expect(await ids('zhang')).toEqual(['east']);
        answers({ resolveWriteDepth: async () => { throw new Error('the store is away'); } });
        await expect(ids('zhang')).rejects.toThrow('the store is away');
      });

      it('on a detail that follows its master by the write depth on the master, which has to be stated there', async () => {
        const detail = { sharingModel: 'controlled_by_parent', ownership: 'user' };
        engine.registry.registerObject({ name: 'line', label: 'line', ...detail, fields: { name, account: { ...master('account'), required: true } } } as any, 'pkg');
        engine.registry.registerObject({ name: 'batch', label: 'batch', ...detail, fields: { name, line: { ...master('line'), required: true } } } as any, 'pkg');
        const on = (object: string, who = 'zhang') =>
          engine.owningCompanyTargets(object, { context: as(who) as any }).then((all) => all.map(({ id }) => id));
        let scopes: Row = { account: 'org', line: 'own' };
        let writable = true;
        let bypass: string[] = [];
        answers({
          resolveWriteDepth: async (object: string) => ({ scope: scopes[object] ?? 'org' }),
          canWriteObject: async (object: string) => (object === 'account' ? writable : true),
          hasWriteBypass: async (object: string) => bypass.includes(object),
        });
        expect([await on('line'), await on('batch')]).toEqual([['east', 'south'], ['east', 'south']]);
        scopes = { account: 'own', line: 'org', batch: 'org' };
        expect([await on('line'), await on('batch'), await on('line', 'head')]).toEqual([['east'], ['east'], []]);
        // Modify All on the detail is no scope.
        bypass = ['batch'];
        expect([await on('line'), await on('batch')]).toEqual([['east'], ['east', 'south']]);
        // `org` of a service that knows no grant on the master is a scope nobody stated.
        scopes = {};
        writable = false;
        expect(await on('line')).toEqual(['east']);
      });
    });

    it('include a top unit that is the only company', async () => {
      for (const id of ['east', 'south']) d.storeFor('sys_business_unit').get(id)!.kind = 'division';
      expect((await targets('head')).map((t) => t.id)).toEqual(['group']);
    });

    it('never reach into another organization', async () => {
      expect(await targets('head', 'org_2')).toEqual([]);
      const nowhere = { userId: 'head', positions: [], permissions: [] } as any;
      expect(await engine.owningCompanyTargets('account', { context: nowhere })).toEqual([]);
      expect((await engine.owningCompanyTargets('account', { context: nowhere, organizationId: ORG })).map((t) => t.id)).toEqual(['east', 'south']);
    });

    it('are none for an object without the column', async () => {
      expect(await engine.owningCompanyTargets('setting', { context: as('head') as any })).toEqual([]);
    });
  });
});
