// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6] The `company` depth as record sharing applies it, on a real
 * engine over SQLite: a list, a record by its id, a bulk write and a write by id
 * answer the same rows, and those rows are what a plain reading of the rule says.
 * A share and a queue carry no company.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { CompanyReach, RecordDepth } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SharingService, type SharingSecurityProbe, type SharingServiceOptions } from './sharing-service.js';
import { SysRecordShare } from './objects/sys-record-share.object.js';

const DEAL = 'company_deal';
const ORG = 'org_a';
const QUEUE = 'q_sales';
const COMPANIES = ['east', 'south', 'group', null] as const;
/** `null` is a record nobody owns. */
const OWNERS = ['zhang', 'li', 'wang', null] as const;
/** The people of each unit. */
const PEOPLE: Record<string, string[]> = { sales: ['zhang', 'li'], shop: ['wang'] };

interface Deal { id: string; owner_id: string | null; owning_company_id: string | null; queue?: string }
const ROWS: Deal[] = OWNERS.flatMap((owner) => COMPANIES.map((company) => ({
  id: `${owner ?? 'nobody'}_${company ?? 'none'}`, owner_id: owner, owning_company_id: company,
})));

const reach = (withoutCompany: boolean, ...companies: string[]): CompanyReach => ({ companies, withoutCompany });
const byCompany = (companies: CompanyReach, more: Partial<RecordDepth> = {}): RecordDepth => ({ scope: 'own', ...more, companies });
const inUnit = (unit: string): Partial<RecordDepth> => ({ scope: 'unit', legs: [{ scope: 'unit', units: [unit] }] });

let ql: ObjectQL;
let driver: SqlDriver;

beforeAll(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  // The engine adds the owner, the queue and the company columns.
  const deal = { name: DEAL, label: 'Deal', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } };
  for (const object of [deal, SysRecordShare]) ql.registerObject(object as never);
  await driver.initObjects([DEAL, SysRecordShare.name].map((name) => ql.getSchema(name) as never));
  for (const row of ROWS) await driver.create(DEAL, { ...row, name: 'seed', organization_id: ORG } as never);
});
afterAll(async () => { await ql.destroy(); });

function service(more: Partial<SharingServiceOptions> = {}) {
  return new SharingService({
    engine: ql as never,
    hierarchyResolver: () => ({
      appliesDepthLegs: true,
      resolveOwnerIds: async (ctx: { userId: string; depthLegs?: ReadonlyArray<{ units?: readonly string[] | null }> }) =>
        [ctx.userId, ...(ctx.depthLegs ?? []).flatMap((leg) => leg.units ?? []).flatMap((unit) => PEOPLE[unit] ?? [])],
    }) as never,
    tenancy: () => ({ posture: 'single' }),
    ...more,
  });
}

const as = (depth?: RecordDepth, userId = 'zhang') =>
  ({ userId, tenantId: ORG, ...(depth ? { __readScope: depth, __writeScope: depth } : {}) }) as unknown as ExecutionContext;
const idsOf = (rows: unknown) => (rows as Array<{ id: string }>).map(({ id }) => id).sort();
const matching = async (where: unknown) => idsOf(await ql.find(DEAL, { where, fields: ['id'] } as never, { context: { isSystem: true } } as never));
/** The rows a bulk write under this scope reaches. */
let writes = 0;
const reachedByWrite = async (where: unknown) => {
  const name = `write_${++writes}`;
  await ql.update(DEAL, { name }, { where, multi: true, context: { isSystem: true } } as never);
  return matching({ name });
};
const ALL = ROWS.map(({ id }) => id);
const allowed = (verdicts: readonly unknown[]) => ALL.filter((_, i) => verdicts[i] === 'allow').sort();

/** The rule, said plainly: my own records, those of my unit, and every record of my companies, on a write with an owner. */
function expected({ legs = [], companies }: RecordDepth, opClass: 'read' | 'write'): string[] {
  const colleagues = legs.flatMap((leg) => ('units' in leg ? leg.units ?? [] : [])).flatMap((unit) => PEOPLE[unit] ?? []);
  return ROWS.filter(({ owner_id: owner, owning_company_id: company }) => {
    if (owner === 'zhang' || (owner !== null && colleagues.includes(owner))) return true;
    if (!companies || companies === 'every') return false;
    const { withoutCompany, countedUnits, organization = ORG, wholeOrganizations = [] } = companies;
    const namesNone = company === null || (countedUnits !== undefined && !countedUnits.includes(company));
    const reached = wholeOrganizations.includes(ORG) || (withoutCompany && organization === ORG && namesNone)
      || (company !== null && companies.companies.includes(company));
    return reached && (opClass === 'read' || owner !== null);
  }).map(({ id }) => id).sort();
}

const CASES: Array<[string, RecordDepth]> = [
  ['no company', byCompany(reach(false))],
  ['one company', byCompany(reach(false, 'east'))],
  ['one company and the group', byCompany(reach(false, 'east', 'group'))],
  ['only the records marked with no company', byCompany(reach(true))],
  ['every company', byCompany(reach(true, 'east', 'south', 'group'))],
  ['a mark that names no company now', byCompany({ ...reach(true, 'group'), countedUnits: ['east', 'group'] })],
  ['the records without a company of another organization', byCompany({ ...reach(true, 'east'), organization: 'org_other' })],
  ['an organization reached whole', byCompany({ ...reach(false), wholeOrganizations: [ORG] })],
  ['one company beside the people of a unit', byCompany(reach(false, 'east'), inUnit('shop'))],
];

describe('[ADR-0117 D6] a list, a record by id and a write answer the same rows', () => {
  it.each(CASES)('%s', async (_name, depth) => {
    const svc = service();
    const context = as(depth);
    expect(await matching(await svc.buildReadFilter(DEAL, context))).toEqual(expected(depth, 'read'));
    const writable = expected(depth, 'write');
    for (const verb of ['update', 'delete'] as const) {
      expect(await reachedByWrite(await svc.buildWriteFilter(DEAL, context, verb))).toEqual(writable);
    }
    expect(allowed(await svc.checkEditMany(DEAL, ALL, context))).toEqual(writable);
    expect(allowed(await svc.checkDeleteMany(DEAL, ALL, context))).toEqual(writable);
    for (const id of ALL) expect(await svc.canEdit(DEAL, id, context)).toBe(writable.includes(id));
  });

  it('a record without an owner is read by its company, and written by nobody through it', async () => {
    const depth = byCompany(reach(true, 'east', 'south', 'group'));
    expect(expected(depth, 'read')).toContain('nobody_east');
    expect(expected(depth, 'write').filter((id) => id.startsWith('nobody'))).toEqual([]);
  });

  it('with fewer than two companies it is `org`', async () => {
    const svc = service();
    const org = as({ scope: 'org' });
    const every = as({ scope: 'org', companies: 'every' });
    expect(await svc.buildReadFilter(DEAL, every)).toEqual(await svc.buildReadFilter(DEAL, org));
    expect(await svc.buildWriteFilter(DEAL, every, 'update')).toEqual(await svc.buildWriteFilter(DEAL, org, 'update'));
    expect(await svc.checkEditMany(DEAL, ALL, every)).toEqual(await svc.checkEditMany(DEAL, ALL, org));
  });

  it('the company column is read only for who holds the depth', async () => {
    const svc = service();
    const find = vi.spyOn(ql, 'find');
    try {
      await svc.checkEditMany(DEAL, ALL, as({ scope: 'own' }));
      await svc.buildReadFilter(DEAL, as({ scope: 'own' }));
      expect(JSON.stringify(find.mock.calls)).not.toContain('owning_company_id');
      await svc.checkEditMany(DEAL, ALL, as(byCompany(reach(false, 'east'))));
      expect(JSON.stringify(find.mock.calls)).toContain('owning_company_id');
    } finally { find.mockRestore(); }
  });
});

describe('[ADR-0117 D6] shares and queues carry no company', () => {
  const EAST = byCompany(reach(false, 'east'));
  beforeAll(async () => {
    const share = (record: string, access_level: string) => driver.create('sys_record_share', {
      id: `s_${record}`, grant_key: record, object_name: DEAL, record_id: record, recipient_type: 'user', recipient_id: 'zhang',
      access_level, source: 'manual', organization_id: ORG,
    } as never);
    await share('wang_south', 'read');
    await share('li_group', 'edit');
  });
  afterAll(async () => { await driver.execute('DELETE FROM sys_record_share'); });

  it('a share opens a record of any company, at its level', async () => {
    const svc = service();
    expect(await matching(await svc.buildReadFilter(DEAL, as(EAST)))).toEqual([...expected(EAST, 'read'), 'li_group', 'wang_south'].sort());
    expect(await reachedByWrite(await svc.buildWriteFilter(DEAL, as(EAST), 'update'))).toEqual([...expected(EAST, 'write'), 'li_group'].sort());
    expect(await reachedByWrite(await svc.buildWriteFilter(DEAL, as(EAST), 'delete'))).toEqual(expected(EAST, 'write'));
    expect(await svc.canEdit(DEAL, 'li_group', as(EAST))).toBe(true);
    expect(await svc.canEdit(DEAL, 'wang_south', as(EAST))).toBe(false);
    expect(await svc.canDelete(DEAL, 'li_group', as(EAST))).toBe(false);
  });

  it('so does a queue the person sits in', async () => {
    await driver.create(DEAL, { id: 'queued', name: 'seed', owner_id: null, owning_company_id: 'south', queue: QUEUE, organization_id: ORG } as never);
    try {
      const svc = service({ ownershipQueues: () => ({ queuesOf: async () => [QUEUE], isMember: async (_u: string, q: string) => q === QUEUE }) as never });
      expect(await matching(await svc.buildReadFilter(DEAL, as(EAST)))).toContain('queued');
      expect(await svc.canEdit(DEAL, 'queued', as(EAST))).toBe(true);
    } finally { await driver.delete(DEAL, 'queued'); }
  });
});

describe('[ADR-0117 D6] who manages the shares of a record', () => {
  const managerOf = (answers: Partial<SharingSecurityProbe>) => {
    const svc = service({
      securityService: () => ({
        hasWriteBypass: async () => false,
        explain: (async () => ({ layers: [{ layer: 'required_permissions', verdict: 'neutral' }] })) as never,
        ...answers,
      }),
    });
    return (id: string) => svc.canManageShares(DEAL, id, as());
  };

  it('a `company` write depth manages those of the records it writes', async () => {
    const depth = byCompany(reach(false, 'east'), inUnit('shop'));
    const manages = managerOf({ resolveWriteDepth: async () => depth });
    for (const id of ALL) expect(await manages(id), id).toBe(expected(depth, 'write').includes(id));
  });

  it('also where the depth is `org` for want of a second company; a plain `org` depth manages none', async () => {
    const every = managerOf({ resolveWriteDepth: async () => ({ scope: 'org', companies: 'every' }) });
    const org = managerOf({ resolveWriteDepth: async () => ({ scope: 'org' }) });
    expect([await every('wang_south'), await every('nobody_south')]).toEqual([true, false]);
    expect(await org('wang_south')).toBe(false);
  });

  it('a depth that cannot be read gives nothing', async () => {
    expect(await managerOf({ resolveWriteDepth: async () => { throw new Error('down'); } })('wang_south')).toBe(false);
  });
});
