// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1, note of 2026-12-27] "Own company" in an object's default
 * visibility, on a real engine over SQLite: the list, a record by its id, a
 * bulk write and a write by id answer the same rows, for every kind of person
 * the rule names. The HTTP doors are dogfood
 * `own-company-default-46270.dogfood.test.ts`.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { withOwnCompanyDefaultWithheld, withOwnCompanyDefaultWithheldFromTransfer } from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SharingService, type SharingServiceOptions } from './sharing-service.js';
import { OwnCompanyDefault, defaultOpensToOwnCompany } from './own-company-default.js';
import { SysRecordShare } from './objects/sys-record-share.object.js';

const ORG = 'org_a';
const OTHER = 'org_b';
const MODELS = {
  oc_private: 'private', oc_read: 'company_read', oc_both: 'company_read_write',
  oc_open: 'public_read', oc_customer: 'public_read_company_write',
} as const;
type Model = keyof typeof MODELS;
/** Records of ORG by the company they are marked with; `null` names none. `nobody` has no owner. */
const MARKS = ['east', 'south', 'group', null] as const;
const OWNERS = ['ann', 'sam', null] as const;
const idOf = (owner: string | null, mark: string | null) => `${owner ?? 'nobody'}_${mark ?? 'none'}`;
const ALL = OWNERS.flatMap((owner) => MARKS.map((mark) => idOf(owner, mark))).sort();
const inCompanies = (...marks: string[]) => ALL.filter((id) => marks.some((mark) => id.endsWith(`_${mark}`)));
const ownedBy = (owner: string) => ALL.filter((id) => id.startsWith(`${owner}_`));
const union = (...lists: string[][]) => [...new Set(lists.flat())].sort();

const table = (name: string, fields: string[], more: Record<string, unknown> = {}) => ({
  name, label: name, isSystem: true, ownership: 'none', fields: Object.fromEntries(fields.map((field) => [field, { type: 'text', label: field }])), ...more,
});
let ql: ObjectQL;
let driver: SqlDriver;

beforeAll(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  const objects = [
    ...Object.entries(MODELS).map(([name, sharingModel]) => ({ name, label: name, sharingModel, fields: { name: { type: 'text', label: 'Name' } } })),
    table('sys_business_unit', ['name', 'kind', 'parent_business_unit_id', 'organization_id', 'active']),
    table('sys_business_unit_member', ['user_id', 'business_unit_id', 'organization_id', 'effective_from', 'effective_to']),
    SysRecordShare,
  ];
  for (const object of objects) ql.registerObject(object as never);
  await driver.initObjects(objects.map(({ name }) => ql.getSchema(name) as never));
  for (const [id, kind, parent, organization_id] of [
    ['group', 'division', null, ORG], ['east', 'company', 'group', ORG], ['east_sales', 'department', 'east', ORG], ['south', 'company', 'group', ORG],
    ['solo', 'company', null, OTHER],
  ] as const) await driver.create('sys_business_unit', { id, name: id, kind, parent_business_unit_id: parent, organization_id } as never);
  for (const [user_id, business_unit_id, organization_id] of [
    ['ann', 'east_sales', ORG], ['sam', 'south', ORG], ['both', 'east_sales', ORG], ['both', 'south', ORG], ['head', 'group', ORG], ['ann', 'solo', OTHER],
  ] as const) await driver.create('sys_business_unit_member', { id: `${user_id}_${business_unit_id}`, user_id, business_unit_id, organization_id } as never);
  for (const object of Object.keys(MODELS)) {
    for (const owner of OWNERS) for (const mark of MARKS) {
      await driver.create(object, { id: idOf(owner, mark), name: 'seed', owner_id: owner, owning_company_id: mark, organization_id: ORG } as never);
    }
  }
  await driver.create('oc_both', { id: 'elsewhere', name: 'seed', owner_id: 'zoe', owning_company_id: null, organization_id: OTHER } as never);
});
afterAll(async () => { await ql.destroy(); });

afterEach(() => { vi.restoreAllMocks(); });

const service = (more: Partial<SharingServiceOptions> = {}) =>
  new SharingService({ engine: ql as never, tenancy: () => ({ posture: 'single', defaultOrgId: async () => ORG }) as never, ...more });
/** The reads that ask for companies: those of units and memberships in a named organization. */
const companyReads = (find: { mock: { calls: unknown[][] } }) => find.mock.calls
  .filter(([object, query]) => String(object).startsWith('sys_business_unit') && 'organization_id' in ((query as any)?.where ?? {})).length;
const as = (userId: string, more: Record<string, unknown> = {}) => ({ userId, tenantId: ORG, ...more }) as unknown as ExecutionContext;
const idsOf = (rows: unknown) => (rows as Array<{ id: string }>).map(({ id }) => id).filter((id) => id !== 'elsewhere').sort();
const matching = async (object: string, where: unknown) =>
  idsOf(await ql.find(object, { where: where ?? {}, fields: ['id'] } as never, { context: { isSystem: true } } as never));
/** The rows a bulk write under this scope reaches: a write scope is a predicate update's, no read takes it. */
let writes = 0;
const reachedByWrite = async (object: string, where: unknown) => {
  const name = `write_${++writes}`;
  await ql.update(object, { name }, { where: where ?? { name: { $ne: '-' } }, multi: true, context: { isSystem: true } } as never);
  return matching(object, { name });
};

/** What one person reads and changes, by the list and by id, which have to agree. */
async function answers(object: Model, context: ExecutionContext, svc = service()) {
  const read = await matching(object, await svc.buildReadFilter(object, context));
  const byFilter = await reachedByWrite(object, await svc.buildWriteFilter(object, context, 'update'));
  const byId: string[] = [];
  for (const id of ALL) if (await svc.canEdit(object, id, context)) byId.push(id);
  expect(byId, `${object}: the write by id and the bulk write`).toEqual(byFilter);
  return { read, change: byId };
}

describe('[ADR-0168 D3.1] own company as record sharing applies it', () => {
  it('a colleague of the record\'s company reads or changes it as the value says; the group\'s records are every company\'s', async () => {
    const mine = ownedBy('ann');
    const company = union(mine, inCompanies('east', 'group'));
    // A record nobody owns and nobody claims is read by an open default, and changed by "own company" alone.
    expect(await answers('oc_read', as('ann'))).toEqual({ read: company, change: mine });
    expect(await answers('oc_both', as('ann'))).toEqual({ read: company, change: company });
    expect(await answers('oc_customer', as('ann'))).toEqual({ read: ALL, change: company });
  });

  it('a member of two companies has both, a member of the group\'s top every company, and neither a record of none', async () => {
    const every = inCompanies('east', 'south', 'group');
    for (const person of ['both', 'head']) {
      expect(await answers('oc_both', as(person)), person).toEqual({ read: every, change: every });
      expect((await answers('oc_customer', as(person))).change, person).toEqual(every);
    }
  });

  it('a person in no unit has only their own', async () => {
    expect(await answers('oc_both', as('free'))).toEqual({ read: [], change: [] });
    expect(await answers('oc_customer', as('free'))).toEqual({ read: ALL, change: [] });
  });

  it('an external member and a guest get nothing by it, with one company as well', async () => {
    for (const organization of [ORG, OTHER]) {
      for (const more of [{ audience: 'external' }, { principalKind: 'guest' }]) {
        const context = as('ann', { tenantId: organization, ...more });
        const { change } = await answers('oc_customer', context);
        expect(change.filter((id) => !id.startsWith('ann_')), JSON.stringify({ organization, more })).toEqual([]);
      }
    }
  });

  it('with fewer than two companies it reads as "everyone", for a person in no unit too', async () => {
    const context = as('free', { tenantId: OTHER });
    expect(await answers('oc_both', context)).toEqual({ read: ALL, change: ALL });
    expect(await answers('oc_read', context)).toEqual({ read: ALL, change: [] });
  });

  it('CONTROL: the values of today answer as they did, and no unit is read for them', async () => {
    const find = vi.spyOn(ql, 'find');
    expect(await service().buildReadFilter('oc_open', as('ann'))).toBeNull();
    expect((await answers('oc_open', as('ann'))).change).toEqual(ownedBy('ann'));
    expect((await answers('oc_private', as('ann'))).read).toEqual(ownedBy('ann'));
    expect(companyReads(find)).toBe(0);
  });

  it('only an update: delete and the right to share stay with the owner', async () => {
    const svc = service();
    const deletes = await reachedByWrite('oc_both', await svc.buildWriteFilter('oc_both', as('ann'), 'delete'));
    expect(deletes).toEqual(ownedBy('ann'));
    // With one company "own company" is everyone, for an update; a delete by condition is still the owner's.
    const alone = await svc.buildWriteFilter('oc_both', as('ann', { tenantId: OTHER }), 'delete');
    expect(await reachedByWrite('oc_both', alone)).toEqual(ownedBy('ann'));
    expect(await svc.canManageShares!('oc_both', 'sam_east', as('ann'))).toBe(false);
    expect(await svc.canManageShares!('oc_both', 'ann_east', as('ann'))).toBe(true);
  });

  it('a request marked to ask without the default gets the answer without it', async () => {
    const context = withOwnCompanyDefaultWithheld(as('ann'));
    expect(await service().canEdit('oc_both', 'nobody_east', context)).toBe(false);
    expect(await service().canEdit('oc_both', 'nobody_east', as('ann'))).toBe(true);
  });

  it('a request marked as a change of owner loses what a colleague changes, and neither the read nor "everyone" of one company', async () => {
    const context = withOwnCompanyDefaultWithheldFromTransfer(as('ann'));
    expect(await service().canEdit('oc_both', 'sam_east', as('ann'))).toBe(true);
    expect(await service().canEdit('oc_both', 'sam_east', context)).toBe(false);
    expect(await service().canEdit('oc_both', 'ann_east', context)).toBe(true);
    expect(await reachedByWrite('oc_both', await service().buildWriteFilter('oc_both', context, 'update'))).toEqual(ownedBy('ann'));
    const reach = new OwnCompanyDefault({ engine: ql as never });
    const schema = ql.getSchema('oc_both');
    expect(await reach.reach(schema, context, 'read')).toEqual(await reach.reach(schema, as('ann'), 'read'));
    expect(await reach.reach(schema, withOwnCompanyDefaultWithheldFromTransfer(as('ann', { tenantId: OTHER })), 'write')).toBe('every');
  });

  it('an object whose records name no company opens nothing by it, with one company as well', async () => {
    const declared = { name: 'oc_rate', ownership: 'org', sharingModel: 'company_read_write', fields: { name: { type: 'text' } } };
    const reach = new OwnCompanyDefault({ engine: ql as never });
    for (const opClass of ['read', 'write'] as const) {
      expect(await reach.reach(ql.getSchema('oc_both'), as('ann', { tenantId: OTHER }), opClass)).toBe('every');
      expect(defaultOpensToOwnCompany(declared, opClass)).toBe(false);
      expect(await reach.reach(declared, as('ann', { tenantId: OTHER }), opClass)).toBeNull();
    }
  });

  it('an agent acting for a person has that person\'s companies', async () => {
    const context = as('agent_1', { principalKind: 'agent', onBehalfOf: { userId: 'sam' } });
    const { read } = await answers('oc_read', context);
    expect(read).toEqual(expect.arrayContaining(inCompanies('south')));
    expect(read).not.toContain('nobody_east');
  });

  it('a request that reads several organizations judges each record by its own', async () => {
    const svc = service({ tenancy: () => ({ posture: 'group', defaultOrgId: async () => ORG }) as never });
    const context = as('ann', { accessible_org_ids: [ORG, OTHER] });
    // OTHER has one company: all of it is one company's. ORG has two: only ann's.
    expect(await svc.canEdit('oc_both', 'elsewhere', context)).toBe(true);
    expect((await answers('oc_both', context, svc)).change).toEqual(union(ownedBy('ann'), inCompanies('east', 'group')));
    expect(await svc.canEdit('oc_both', 'elsewhere', as('ann', { accessible_org_ids: [ORG] }))).toBe(false);
    // A change of owner is judged the same way: open in the organization of one company, the owner's in the other.
    const transfer = withOwnCompanyDefaultWithheldFromTransfer(context);
    expect(await svc.canEdit('oc_both', 'elsewhere', transfer)).toBe(true);
    expect((await answers('oc_both', transfer, svc)).change).toEqual(ownedBy('ann'));
  });

  it('units that cannot be read add nothing, and the log says so', async () => {
    const warn = vi.fn();
    const broken = new Proxy(ql, {
      get(target, key) {
        if (key === 'find') {
          return (object: string, ...rest: unknown[]) => (object === 'sys_business_unit'
            ? Promise.reject(new Error('the disk is gone')) : (target.find as any)(object, ...rest));
        }
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const svc = service({ engine: broken as never, logger: { warn } as never });
    expect(await answers('oc_both', as('ann'), svc)).toEqual({ read: ownedBy('ann'), change: ownedBy('ann') });
    expect(warn.mock.calls.map(([message]) => message).join()).toContain('"own company" adds no records');
  });

  describe('what it costs', () => {
    const reads = async (run: () => Promise<unknown>) => {
      const find = vi.spyOn(ql, 'find');
      await run();
      const asked = companyReads(find);
      find.mockRestore();
      return asked;
    };
    let svc: SharingService;
    beforeEach(() => { svc = service(); });

    it('four reads for a person of a department where there are several companies, two for a person in no unit, once for a request', async () => {
      const context = as('ann');
      expect(await reads(() => svc.buildReadFilter('oc_read', context))).toBe(4);
      expect(await reads(async () => {
        await svc.buildReadFilter('oc_both', context);
        await svc.canEdit('oc_both', 'sam_east', context);
      })).toBe(0);
      expect(await reads(() => svc.buildReadFilter('oc_read', as('free', { tenantId: OTHER })))).toBe(2);
    });

    it('the kept answer is one person\'s in the organizations they asked in, and ends with the next write', async () => {
      // One list of set addresses, as the copies of one request's context share it.
      const permissionSetAddresses: unknown[] = [];
      const asked = async (person: string, more: Record<string, unknown> = {}) =>
        matching('oc_read', await svc.buildReadFilter('oc_read', as(person, { permissionSetAddresses, ...more })));
      const south = union(ownedBy('sam'), inCompanies('south', 'group'));
      expect(await asked('ann')).toEqual(union(ownedBy('ann'), inCompanies('east', 'group')));
      expect(await asked('sam')).toEqual(south);
      expect(await asked('sam', { tenantId: OTHER })).toEqual(ALL);
      expect(await asked('sam')).toEqual(south);

      const SYS = { context: { isSystem: true } } as never;
      await ql.insert('sys_business_unit_member', { id: 'sam_east', user_id: 'sam', business_unit_id: 'east', organization_id: ORG } as never, SYS);
      expect(await asked('sam')).toEqual(union(ownedBy('sam'), inCompanies('east', 'south', 'group')));
      await ql.delete('sys_business_unit_member', { where: { id: 'sam_east' }, context: { isSystem: true } } as never);
      expect(await asked('sam')).toEqual(south);
    });
  });
});
