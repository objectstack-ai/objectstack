// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44094, ADR-0117 D6] The record depth `company`, end to end: the real engine,
// the real SecurityPlugin, the real SharingServicePlugin and the SQL driver.
//
//   Group (division, top)
//   ├─ Finance (department)
//   ├─ East (company)
//   │  ├─ East sales (department)
//   │  └─ Suzhou (company)
//   └─ South (company)
//      └─ Shop (department)
//
// Every person owns one record of each mark (a company, the group, a unit that
// is no company, none), and one record of each mark has no owner. What is asserted, person by person:
//
//   - a list, a count, a read by id, a bulk write and a write by id agree, and
//     are what a second, plain calculation from the posts gives;
//   - a queue, a share, a sharing rule's row and a pending approval reach across
//     companies, as they do beside every other depth;
//   - with one company left, `company` answers what `org` answers;
//   - nobody's statement asks for a company but that of who holds the depth.
//
// The resolver of the hierarchy depths, the approvals and the tenancy service
// are this file's own.
//
// The authorization conformance matrix row this file proves:
// authz-row: company-depth

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import {
  assembleExecutionContext, ObjectKernel, resolveAuthzContext, type Plugin, type PluginContext,
} from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import {
  MULTI_COMPANY_GATE_SERVICE, type HierarchyScopeContext, type IMultiCompanyGate, type ISecurityService, type ISharingService,
} from '@objectstack/spec/contracts';
import { PermissionSetSchema } from '@objectstack/spec/security';

type Row = Record<string, any>;
const ORG = 'org_cob';
const SYS = { isSystem: true, tenantId: ORG } as const;

const DEAL = 'cob_deal';
/** Everybody reads it; who changes it is the depth's question. */
const OPEN = 'cob_open';
const ORDER = 'cob_order';
/** Read and written through its order. */
const PART = 'cob_part';
/** Its records have no owning person, so they name no company. */
const SETTING = 'cob_setting';
const MARKED = [DEAL, OPEN, ORDER] as const;
const EVERY = [...MARKED, PART, SETTING] as const;

const UNITS = [
  ['cob_group', 'division', null], ['cob_finance', 'department', 'cob_group'],
  ['cob_east', 'company', 'cob_group'], ['cob_sales', 'department', 'cob_east'], ['cob_suzhou', 'company', 'cob_east'],
  ['cob_south', 'company', 'cob_group'], ['cob_shop', 'department', 'cob_south'],
] as const;
const MARKS = ['cob_east', 'cob_suzhou', 'cob_south', 'cob_group', 'cob_finance', null] as const;
/** Which marks a post at each unit reaches, written out by hand from the rule. */
const COVERS: Record<string, ReadonlyArray<string | null>> = {
  cob_sales: ['cob_east', 'cob_group'],
  cob_east: ['cob_east', 'cob_suzhou', 'cob_group'],
  cob_south: ['cob_south', 'cob_group'],
  cob_shop: ['cob_south', 'cob_group'],
  cob_finance: [],
  cob_group: [...MARKS],
};

/** The rights a post may bring; `cob_basic` is what everybody holds. */
const RIGHTS: Record<string, Row> = {
  cob_basic: {},
  cob_company: { readScope: 'company', writeScope: 'company' },
  cob_company_read: { readScope: 'company' },
  cob_modify_all: { viewAllRecords: true, modifyAllRecords: true },
  cob_org: { readScope: 'org', writeScope: 'org' },
  cob_unit: { readScope: 'unit', writeScope: 'unit' },
};
const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const SETS = Object.entries(RIGHTS).map(([name, bits]) => PermissionSetSchema.parse({
  name, label: name, objects: Object.fromEntries(EVERY.map((object) => [object, { ...CRUD, ...bits }])),
}));

type Right = keyof typeof RIGHTS;
interface Person { posts?: Array<[Right, string]>; direct?: Right; unit?: string; role?: string }
const PEOPLE: Record<string, Person> = {
  zhang: { posts: [['cob_company', 'cob_sales'], ['cob_basic', 'cob_shop']], unit: 'cob_sales' },
  li: { posts: [['cob_company', 'cob_south']], unit: 'cob_south' },
  // Reads a company, and changes their own records.
  chen: { posts: [['cob_company_read', 'cob_east']], unit: 'cob_sales' },
  // Colleagues of East sales in any company, and beside them all of South.
  wu: { posts: [['cob_unit', 'cob_sales'], ['cob_company', 'cob_shop']], unit: 'cob_sales' },
  sun: { posts: [['cob_company', 'cob_group']], unit: 'cob_group' },
  qian: { posts: [['cob_company', 'cob_finance']], unit: 'cob_finance' },
  // Granted directly: it counts for the units the person belongs to, here none.
  zhao: { direct: 'cob_company' },
  ma: { posts: [['cob_basic', 'cob_shop']], unit: 'cob_shop' },
  owner: { direct: 'cob_company', role: 'owner' },
  // The whole organization, whatever unit the post is at.
  office: { posts: [['cob_org', 'cob_sales']], unit: 'cob_sales' },
  admin: { posts: [['cob_modify_all', 'cob_shop']], unit: 'cob_shop' },
};
const NAMES = Object.keys(PEOPLE);
const OWNERS = [...NAMES, null];

const recordId = (object: string, owner: string | null, mark: string | null) => `${object}-${owner ?? 'nobody'}-${mark ?? 'none'}`;
const recordsOf = (object: string) => OWNERS.flatMap((owner) => MARKS.map((mark) => ({ id: recordId(object, owner, mark), owner, mark })));
const peopleIn = (...units: string[]) => NAMES.filter((name) => PEOPLE[name]!.unit !== undefined && units.includes(PEOPLE[name]!.unit!));

/** The second, plain calculation: does a right of `name` reach this record? */
function rightReaches(name: string, opClass: 'read' | 'write', record: { owner: string | null; mark: string | null }): boolean {
  const { posts = [], direct } = PEOPLE[name]!;
  const held: Array<[Right, string | null]> = [...posts, ...(direct ? [[direct, null] as [Right, string | null]] : [])];
  return held.some(([right, unit]) => {
    if (right === 'cob_modify_all') return true;
    if (opClass === 'write' && record.owner === null) return false;
    if (right === 'cob_org') return true;
    if (right === 'cob_unit') return record.owner !== null && peopleIn(unit!).includes(record.owner);
    const company = right === 'cob_company' || (right === 'cob_company_read' && opClass === 'read');
    return company && unit !== null && COVERS[unit]!.includes(record.mark);
  });
}
const expected = (object: string, name: string, opClass: 'read' | 'write') =>
  recordsOf(object).filter((record) => record.owner === name || rightReaches(name, opClass, record)).map(({ id }) => id).sort();

/** What reaches `ma` across companies beside the records they own. */
const SHARED_READ = recordId(DEAL, 'li', 'cob_east');
const SHARED_EDIT = recordId(DEAL, 'li', 'cob_suzhou');
const RULE_UNIT = recordId(DEAL, 'zhang', 'cob_east');
const QUEUED = recordId(DEAL, null, 'cob_suzhou');
const APPROVAL = recordId(DEAL, 'chen', 'cob_east');

const objectOf = (name: string, more: Row = {}, fields: Row = {}) => ({
  name, label: name, sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' }, ...fields }, ...more,
});

describe('[#44094] the record depth "company"', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let driver: SqlDriver;
  let security: ISecurityService;
  let sharing: ISharingService;
  const statements: string[] = [];

  /** The context a request of this person carries. */
  const as = async (name: string, organization: string | undefined = ORG): Promise<Row> => {
    const authz = await resolveAuthzContext({
      ql, headers: {},
      getSession: async () => ({ user: { id: name }, session: { id: `ses_${name}`, userId: name, ...(organization ? { activeOrganizationId: organization } : {}) } }),
    } as never);
    return assembleExecutionContext({ authz, oauth: undefined, localization: undefined, requestLocale: undefined, accessToken: undefined } as never) as Row;
  };
  const idsOf = (rows: unknown) => (rows as Row[]).map(({ id }) => String(id)).sort();
  const refused = async <T>(run: Promise<T>): Promise<T | null> => run.catch((e: any) => {
    if (['PERMISSION_DENIED', 'FORBIDDEN', 'RECORD_NOT_FOUND', 'NOT_FOUND'].includes(String(e?.code))) return null;
    throw e;
  });

  const list = async (object: string, context: Row) => idsOf(await ql.find(object, { fields: ['id'], limit: 1000 } as never, { context } as never));
  const readById = async (object: string, ids: readonly string[], context: Row) => {
    const got: string[] = [];
    for (const id of ids) if (await refused(ql.findOne(object, { where: { id } }, { context } as never))) got.push(id);
    return got.sort();
  };
  let marks = 0;
  const named = async (object: string, name: string) => idsOf(await driver.find(object, { where: { name } } as never));
  const updateById = async (object: string, ids: readonly string[], context: Row) => {
    const name = `by_id_${++marks}`;
    for (const id of ids) await refused(ql.update(object, { id, name }, { context } as never));
    return named(object, name);
  };
  const updateMany = async (object: string, context: Row) => {
    const name = `bulk_${++marks}`;
    await refused(ql.update(object, { name }, { where: { name: { $ne: '-' } }, multi: true, context } as never));
    return named(object, name);
  };
  const stored = async (object: string) => (await driver.find(object, {} as never)) as Row[];
  /** Deletes, says what went, and puts it back with the shares that went with it. */
  const deleted = async (object: string, run: () => Promise<unknown>) => {
    const before = { [object]: await stored(object), sys_record_share: await stored('sys_record_share') };
    await run();
    let went: string[] = [];
    for (const [table, rows] of Object.entries(before)) {
      const left = new Set(idsOf(await stored(table)));
      const gone = rows.filter(({ id }) => !left.has(String(id)));
      for (const row of gone) await driver.create(table, row as never);
      if (table === object) went = idsOf(gone);
    }
    return went;
  };
  const deleteById = (object: string, ids: readonly string[], context: Row) =>
    deleted(object, async () => { for (const id of ids) await refused(ql.delete(object, { where: { id }, context } as never)); });
  const deleteMany = (object: string, context: Row) =>
    deleted(object, () => refused(ql.delete(object, { where: { name: { $ne: '-' } }, multi: true, context } as never)));

  /** Everything one person reaches of one object, door by door. */
  const reached = async (object: string, name: string) => {
    const context = await as(name);
    const ids = object === PART ? recordsOf(ORDER).map(({ id }) => `part-${id}`)
      : object === SETTING ? ['setting-1', 'setting-2'] : recordsOf(object).map(({ id }) => id);
    const answer: Record<string, string[] | number> = {
      list: await list(object, context),
      count: await ql.count(object, {}, { context } as never),
      read: await readById(object, ids, context),
      update: await updateById(object, ids, context),
      updateMany: await updateMany(object, context),
    };
    if (object === DEAL) {
      answer.delete = await deleteById(object, ids, context);
      answer.deleteMany = await deleteMany(object, context);
    }
    return answer;
  };
  const wholeAnswer = async () => {
    const answer: Record<string, Record<string, string[] | number>> = {};
    for (const object of EVERY) for (const name of NAMES) answer[`${object} ${name}`] = await reached(object, name);
    return answer;
  };
  let answers: Awaited<ReturnType<typeof wholeAnswer>>;

  beforeAll(async () => {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
    kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
    const plugin = (name: string, init: (ctx: PluginContext) => void, dependencies?: string[]): Plugin =>
      ({ name, type: 'standard', version: '1.0.0', ...(dependencies ? { dependencies } : {}), async init(ctx: PluginContext) { init(ctx); } }) as Plugin;
    await kernel.use(plugin('test.driver', (ctx) => { ctx.registerService('driver.default', driver); }));
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(plugin('test.objects', (ctx) => {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.company-depth', namespace: 'cob', version: '1.0.0', type: 'plugin', name: 'Company depth fixture',
        objects: [
          SysUser, SysMember, SysOrganization,
          objectOf(DEAL), objectOf(OPEN, { sharingModel: 'public_read' }), objectOf(ORDER),
          objectOf(PART, { sharingModel: 'controlled_by_parent' }, { order: { type: 'master_detail', reference: ORDER, label: 'Order', required: true } }),
          objectOf(SETTING, { ownership: 'org', sharingModel: 'public_read_write' }),
        ],
        positions: Object.keys(RIGHTS).map((right) => ({ name: `at_${right}`, label: right, permissionSets: [right] })),
      });
      ctx.registerService('hierarchy-scope-resolver', {
        appliesDepthLegs: true,
        async resolveOwnerIds({ userId, depthLegs = [] }: HierarchyScopeContext) {
          const units = depthLegs.flatMap((leg) => ('units' in leg ? leg.units ?? [] : []));
          return [...new Set([userId, ...peopleIn(...units)])];
        },
      });
      ctx.registerService('tenancy', { posture: 'single', defaultOrgId: async () => ORG });
      // [ADR-0117 D9] Three companies in one organization, which may have only one without this.
      const anyNumber: IMultiCompanyGate = { companiesAllowed: () => ({ allowed: 'unlimited' }) };
      ctx.registerService(MULTI_COMPANY_GATE_SERVICE, anyNumber);
      ctx.registerService('approvals', {
        pendingApproverReadGrants: async (object: string, { userId }: Row) =>
          new Map(object === DEAL && userId === 'ma' ? [[APPROVAL, ['request-1']]] : []),
      });
    }, ['com.objectstack.engine.objectql']));
    await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, ...SETS] }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    security = kernel.getService<ISecurityService>('security');
    sharing = kernel.getService<ISharingService>('sharing');

    const sys = (object: string, row: Row) => ql.insert(object, row, { context: SYS } as never);
    await sys('sys_organization', { id: ORG, name: 'COB', slug: 'cob' });
    for (const [id, kind, parent] of UNITS) {
      await sys('sys_business_unit', { id, name: id, kind, parent_business_unit_id: parent, organization_id: ORG, active: true });
    }
    for (const [name, { posts = [], direct, unit, role }] of Object.entries(PEOPLE)) {
      await sys('sys_user', { id: name, name, email: `${name}@cob.test`, email_verified: true });
      await sys('sys_member', { user_id: name, organization_id: ORG, role: role ?? 'member' });
      for (const [right, at] of posts) {
        await sys('sys_user_position', { user_id: name, position: `at_${right}`, business_unit_id: at, organization_id: ORG });
      }
      if (direct) await sys('sys_user_permission_set', { user_id: name, permission_set: direct, organization_id: ORG });
      if (unit) await sys('sys_business_unit_member', { user_id: name, business_unit_id: unit, organization_id: ORG });
    }

    // Below the hooks, so every owner and every mark is as the scene says.
    const store = (object: string, row: Row) => driver.create(object, { organization_id: ORG, ...row } as never);
    for (const object of MARKED) {
      for (const { id, owner, mark } of recordsOf(object)) await store(object, { id, name: 'seed', owner_id: owner, owning_company_id: mark });
    }
    for (const { id, owner, mark } of recordsOf(ORDER)) await store(PART, { id: `part-${id}`, name: 'seed', order: id, owner_id: owner, owning_company_id: mark });
    for (const id of ['setting-1', 'setting-2']) await store(SETTING, { id, name: 'seed' });

    const share = (record: string, access_level: string, recipient: Row) => store('sys_record_share', {
      id: `s-${record}`, grant_key: record, object_name: DEAL, record_id: record, access_level, ...recipient,
    });
    await share(SHARED_READ, 'read', { recipient_type: 'user', recipient_id: 'ma', source: 'manual' });
    await share(SHARED_EDIT, 'edit', { recipient_type: 'user', recipient_id: 'ma', source: 'manual' });
    await share(RULE_UNIT, 'read', { recipient_type: 'business_unit', recipient_id: 'cob_shop', source: 'rule', source_id: 'rule_1' });
    await sys('sys_queue', { name: 'cob_queue', label: 'Queue', organization_id: ORG });
    await sys('sys_queue_member', { queue: 'cob_queue', recipient_type: 'user', recipient_id: 'ma', organization_id: ORG });
    await driver.update(DEAL, QUEUED, { queue: 'cob_queue' } as never);

    driver.getKnex().on('query', ({ sql }: { sql: string }) => { statements.push(sql); });
  }, 180_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 60_000);

  it('nobody\'s statement asks for a company but that of who holds the depth', async () => {
    const asked = async (name: string) => {
      const context = await as(name);
      statements.length = 0;
      await list(DEAL, context);
      await updateById(DEAL, [recordId(DEAL, 'ma', 'cob_south')], context);
      await list(PART, context);
      return statements.filter((sql) => /where.*owning_company_id/is.test(sql) || /\bkind\b.*from .?sys_business_unit\b/is.test(sql));
    };
    expect(await asked('zhang')).not.toEqual([]);
    for (const name of ['ma', 'office', 'admin']) expect(await asked(name), name).toEqual([]);
  });

  it('answers for everybody', async () => { answers = await wholeAnswer(); }, 300_000);

  it('every door agrees with the plain calculation', () => {
    const more = (object: string, name: string, ids: string[]) => (object === DEAL && name === 'ma' ? ids : []);
    for (const object of MARKED) {
      for (const name of NAMES) {
        const who = `${object} ${name}`;
        const reads = object === OPEN ? recordsOf(OPEN).map(({ id }) => id).sort()
          : [...new Set([...expected(object, name, 'read'), ...more(object, name, [SHARED_READ, SHARED_EDIT, RULE_UNIT, QUEUED, APPROVAL])])].sort();
        const writes = [...new Set([...expected(object, name, 'write'), ...more(object, name, [SHARED_EDIT, QUEUED])])].sort();
        expect.soft(answers[who]!.list, `${who} list`).toEqual(reads);
        expect.soft(answers[who]!.count, `${who} count`).toBe(reads.length);
        expect.soft(answers[who]!.read, `${who} read by id`).toEqual(reads);
        expect.soft(answers[who]!.update, `${who} write by id`).toEqual(writes);
        expect.soft(answers[who]!.updateMany, `${who} bulk write`).toEqual(writes);
        if (object === DEAL) {
          expect.soft(answers[who]!.delete, `${who} delete by id`).toEqual(expected(object, name, 'write'));
          expect.soft(answers[who]!.deleteMany, `${who} bulk delete`).toEqual(expected(object, name, 'write'));
        }
      }
    }
  });

  it('the calculation tells companies apart: East and South share nothing but the group\'s records', () => {
    const reads = (name: string) => expected(DEAL, name, 'read').filter((id) => !id.includes(`-${name}-`));
    const marksOf = (name: string) => [...new Set(reads(name).map((id) => id.split('-').at(-1)))].sort();
    expect(marksOf('zhang')).toEqual(['cob_east', 'cob_group']);
    expect(marksOf('li')).toEqual(['cob_group', 'cob_south']);
    for (const name of ['zhao', 'owner', 'qian']) expect(marksOf(name)).toEqual([]);
    expect(reads('sun')).toHaveLength((OWNERS.length - 1) * MARKS.length);
  });

  it('a detail follows its master, and an object whose records name no company is open as declared', () => {
    for (const name of NAMES) {
      const parts = (ids: unknown) => (ids as string[]).map((id) => `part-${id}`).sort();
      expect.soft(answers[`${PART} ${name}`]!.list, `${name} parts`).toEqual(parts(answers[`${ORDER} ${name}`]!.list));
      expect.soft(answers[`${PART} ${name}`]!.read, `${name} parts by id`).toEqual(parts(answers[`${ORDER} ${name}`]!.read));
      expect.soft(answers[`${PART} ${name}`]!.update, `${name} writes parts`).toEqual(parts(answers[`${ORDER} ${name}`]!.update));
      // A bulk write that selects a part the person reads and may not write is refused whole.
      const { list: reads, update: writes } = answers[`${ORDER} ${name}`]!;
      expect.soft(answers[`${PART} ${name}`]!.updateMany, `${name} writes parts in bulk`)
        .toEqual((reads as string[]).length === (writes as string[]).length ? parts(writes) : []);
      expect(answers[`${SETTING} ${name}`]!.list, `${name} settings`).toHaveLength(2);
    }
  });

  it('a request that names no organization is answered like one that names the only one', async () => {
    for (const name of ['zhang', 'chen', 'wu', 'owner']) {
      const context = { ...await as(name), tenantId: undefined, accessible_org_ids: undefined };
      expect(await list(DEAL, context), name).toEqual(answers[`${DEAL} ${name}`]!.list);
    }
  });

  it('who changes a record of their company manages its shares', async () => {
    for (const name of ['zhang', 'chen', 'li']) {
      const context = await as(name);
      for (const record of recordsOf(DEAL).filter(({ owner }) => owner === 'ma' || owner === null)) {
        expect(await sharing.canManageShares(DEAL, record.id, context as never), `${name} ${record.id}`).toBe(rightReaches(name, 'write', record));
      }
    }
  });

  it('the explanation names the companies', async () => {
    const context = await as('zhang');
    const { layers } = await security.explain({ object: DEAL, operation: 'read', userId: 'zhang' } as never, context as never) as Row;
    const depth = (layers as Row[]).find(({ layer }) => layer === 'depth')!.detail as string;
    expect(depth).toContain('company');
    expect(depth).toContain('cob_east, cob_group');
  });

  it('an agent whose own sets say `company` is held to the companies of the units the person belongs to', async () => {
    const context = {
      ...await as('office'), principalKind: 'agent', permissions: ['cob_company'], permissionSetAddresses: undefined, positions: [],
      onBehalfOf: { userId: 'office', principalKind: 'human' },
    };
    const held = recordsOf(DEAL).filter(({ owner, mark }) => owner === 'office' || COVERS.cob_sales!.includes(mark));
    expect(await list(DEAL, context)).toEqual(held.map(({ id }) => id).sort());
    // An agent writes only records its person created. Of those the depth takes the ones of the company.
    const made = [recordId(DEAL, 'li', 'cob_east'), recordId(DEAL, 'li', 'cob_south'), recordId(DEAL, null, 'cob_east')];
    for (const id of made) await driver.update(DEAL, id, { created_by: 'office' } as never);
    expect(await updateById(DEAL, recordsOf(DEAL).map(({ id }) => id), context)).toEqual([recordId(DEAL, 'li', 'cob_east')]);
    expect(await updateMany(DEAL, context)).toEqual([recordId(DEAL, 'li', 'cob_east')]);
    for (const id of made) await driver.update(DEAL, id, { created_by: null } as never);
  });

  it('with one company left, `company` answers what `org` answers', async () => {
    const kindOf = (kind: string) => Promise.all(['cob_suzhou', 'cob_south'].map((id) =>
      ql.update('sys_business_unit', { id, kind }, { context: SYS } as never)));
    await kindOf('department');
    try {
      const org = await reached(DEAL, 'office');
      for (const name of ['zhang', 'li', 'zhao']) expect(await reached(DEAL, name), name).toEqual(org);
    } finally { await kindOf('company'); }
    expect(await list(DEAL, await as('zhang'))).toEqual(answers[`${DEAL} zhang`]!.list);
  });
});
