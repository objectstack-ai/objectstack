// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#48183] `sharing.controlledByParent.withinRecordCompany`, on the real engine
// over SQL: a detail that follows a record shared between companies, held to
// its own company.
//
// The scene: a group with East and South, one customer shared with both, and
// one record of each kind under it: East's, South's, the group's own and one of
// no company. Each detail object stands beside a twin without the key, so what
// the key adds is read off as the difference.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assembleExecutionContext, ObjectKernel, resolveAuthzContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { MULTI_COMPANY_GATE_SERVICE, type IMultiCompanyGate, type ISecurityService } from '@objectstack/spec/contracts';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';
import { securityDefaultPermissionSets } from './manifest.js';

type Row = Record<string, any>;
const ORG = 'org_dwc';
const SYS = { isSystem: true, tenantId: ORG } as const;

const CUSTOMER = 'dwc_customer';
/** Follows the customer and declares the key. */
const QUOTE = 'dwc_quote';
/** The same without the key. */
const PLAIN = 'dwc_plain';
/** Follows a quote: three levels with the key on the top detail, and a fourth below. */
const LINE = 'dwc_line';
const PART = 'dwc_part';
/** Follows the plain detail and declares the key: the key in the middle. */
const MIDDLE = 'dwc_middle';
const LEAF = 'dwc_leaf';
/** The key beside each of the other two refinements. */
const READ_MASTER = 'dwc_read_master';
const OWNER_EDITS = 'dwc_owner_edits';
/** The customer is optional here. */
const MEMO = 'dwc_memo';
const DETAILS = [QUOTE, PLAIN, LINE, PART, MIDDLE, LEAF, READ_MASTER, OWNER_EDITS, MEMO];

const UNITS = [
  ['dwc_group', 'division', null], ['dwc_hq', 'department', 'dwc_group'],
  ['dwc_east', 'company', 'dwc_group'], ['dwc_east_sales', 'department', 'dwc_east'],
  ['dwc_south', 'company', 'dwc_group'],
] as const;
const MARK: Record<string, string | null> = { east: 'dwc_east', south: 'dwc_south', group: 'dwc_group', none: null };
const KEYS = Object.keys(MARK);

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true };
/** Everything but deletion, on every object; each set changes the quote alone. */
const setOf = (name: string, quote: Row = {}, customer: Row = {}) => PermissionSetSchema.parse({
  name, label: name,
  objects: Object.fromEntries([CUSTOMER, ...DETAILS].map((object) => [object, {
    ...CRUD, allowTransfer: true, allowDelete: object !== CUSTOMER, ...(object === QUOTE ? quote : {}), ...(object === CUSTOMER ? customer : {}),
  }])),
});
const SETS = [
  setOf('dwc_seller'),
  setOf('dwc_view_all', { viewAllRecords: true }),
  setOf('dwc_modify_all', { viewAllRecords: true, modifyAllRecords: true }),
  setOf('dwc_org', { readScope: 'org' }),
  setOf('dwc_unit', { readScope: 'unit_and_below' }),
  setOf('dwc_company', { readScope: 'company' }),
  { ...setOf('dwc_admin'), systemPermissions: ['manage_users'] },
  // Reads the customer and no quote.
  PermissionSetSchema.parse({ name: 'dwc_clerk', label: 'clerk', objects: { [CUSTOMER]: { allowRead: true } } }),
  // Deletes the customers they own, and no detail.
  PermissionSetSchema.parse({
    name: 'dwc_own_delete', label: 'own delete',
    objects: Object.fromEntries([CUSTOMER, ...DETAILS].map((object) => [object, { ...CRUD, ...(object === CUSTOMER ? { allowDeleteOwn: true } : {}) }])),
  }),
  setOf('dwc_full_delete', { allowDelete: true }, { allowDelete: true }),
  // Carries a rule of its own on what is changed and deleted, which every row meets.
  PermissionSetSchema.parse({
    ...setOf('dwc_ruled'),
    rowLevelSecurity: [CUSTOMER, ...DETAILS].flatMap((object) => (['update', 'delete'] as const).map((operation) => (
      { name: `dwc_${operation}_${object}`, object, operation, using: object === CUSTOMER ? "name == 'Shared'" : 'amount >= 1' }))),
  }),
];

interface Person { posts?: Array<[string, string]>; direct?: string; unit?: string; noCustomer?: true }
const PEOPLE: Record<string, Person> = {
  ann: { posts: [['dwc_seller', 'dwc_east_sales']], unit: 'dwc_east_sales' },
  sam: { posts: [['dwc_seller', 'dwc_south']], unit: 'dwc_south' },
  boss: { posts: [['dwc_seller', 'dwc_group']], unit: 'dwc_group' },
  hanna: { posts: [['dwc_seller', 'dwc_hq']], unit: 'dwc_hq' },
  vera: { posts: [['dwc_view_all', 'dwc_east']], unit: 'dwc_east' },
  olga: { posts: [['dwc_org', 'dwc_east']], unit: 'dwc_east' },
  uma: { posts: [['dwc_unit', 'dwc_east']], unit: 'dwc_east' },
  carl: { posts: [['dwc_company', 'dwc_east']], unit: 'dwc_east' },
  // Sells in East, and is a clerk in South without the quotes.
  li: { posts: [['dwc_seller', 'dwc_east'], ['dwc_clerk', 'dwc_south']], unit: 'dwc_east' },
  // Held directly: it counts at the units the person belongs to.
  dora: { direct: 'dwc_seller', unit: 'dwc_south' },
  // Held directly, by somebody who belongs to no unit.
  pat: { direct: 'dwc_seller' },
  // Not one of the customers is theirs to read.
  nick: { posts: [['dwc_seller', 'dwc_east']], unit: 'dwc_east', noCustomer: true },
  // A pending approver of South's quote.
  amy: { posts: [['dwc_seller', 'dwc_east']], unit: 'dwc_east' },
  owen: { posts: [['dwc_own_delete', 'dwc_east']], unit: 'dwc_east' },
  fred: { posts: [['dwc_full_delete', 'dwc_east']], unit: 'dwc_east' },
  rita: { posts: [['dwc_ruled', 'dwc_east']], unit: 'dwc_east' },
  rolf: { posts: [['dwc_ruled', 'dwc_group']], unit: 'dwc_group' },
  // Reads every quote, and may explain anybody.
  admin: { posts: [['dwc_admin', 'dwc_group']], unit: 'dwc_group' },
  keeper: {},
};
const READERS = Object.keys(PEOPLE).filter((name) => !['keeper', 'owen', 'fred', 'rita', 'rolf', 'admin'].includes(name));

const detail = (name: string, master: string, controlledByParent?: Row, required = true) => ({
  name, label: name, sharingModel: 'controlled_by_parent',
  ...(controlledByParent ? { sharing: { controlledByParent } } : {}),
  fields: {
    name: { type: 'text', label: 'Name' },
    amount: { type: 'number', label: 'Amount' },
    parent: { type: 'master_detail', reference: master, label: 'Parent', required, ...(required ? {} : { deleteBehavior: 'set_null' }) },
  },
});
const KEY = { withinRecordCompany: true };

let kernel: ObjectKernel;
let ql: ObjectQL;
let driver: SqlDriver;
let security: ISecurityService;
let failUnits = false;

const as = async (name: string): Promise<Row> => {
  const authz = await resolveAuthzContext({
    ql, headers: {},
    getSession: async () => ({ user: { id: name }, session: { id: `ses_${name}`, userId: name, activeOrganizationId: ORG } }),
  } as never);
  return assembleExecutionContext({ authz, oauth: undefined, localization: undefined, requestLocale: undefined, accessToken: undefined } as never) as Row;
};
const store = (object: string, row: Row) => driver.create(object, { organization_id: ORG, ...row } as never);
const idsOf = (rows: unknown) => (rows as Row[]).map(({ id }) => String(id)).sort();
const keysOf = (rows: unknown) => idsOf(rows).map((id) => id.split('-').pop()!).sort();
const list = async (object: string, name: string, where: Row = {}) =>
  keysOf(await ql.find(object, { where, limit: 100 } as never, { context: await as(name) } as never));
/** What an answer says, for two refusals that have to be the same one. The id that was asked about is the asker's own. */
const said = async (run: Promise<unknown>, asked: string): Promise<Row> => {
  const error = await run.then(() => null, (e: any) => e);
  if (error === null) return { done: true };
  const plain = JSON.stringify({
    code: error.code, status: error.status ?? error.statusCode, message: error.message, developerMessage: error.developerMessage, details: error.details, name: error.name,
  });
  return JSON.parse(plain.split(asked).join('<id>'));
};
const sorted = (...keys: string[]) => keys.sort();

beforeAll(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
  kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
  const plugin = (name: string, init: (ctx: PluginContext) => void, dependencies?: string[]): Plugin =>
    ({ name, type: 'standard', version: '1.0.0', ...(dependencies ? { dependencies } : {}), async init(ctx: PluginContext) { init(ctx); } }) as Plugin;
  await kernel.use(plugin('test.driver', (ctx) => { ctx.registerService('driver.default', driver); }));
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(plugin('test.objects', (ctx) => {
    ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
      id: 'test.detail-company', namespace: 'dwc', version: '1.0.0', type: 'plugin', name: 'Detail company fixture',
      objects: [
        SysUser, SysMember, SysOrganization,
        // The delete of an own record is offered where a recycle bin keeps it.
        SysRecycleBin,
        { name: CUSTOMER, label: 'Customer', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } },
        detail(QUOTE, CUSTOMER, KEY), detail(PLAIN, CUSTOMER), detail(LINE, QUOTE), detail(PART, LINE),
        detail(MIDDLE, PLAIN, KEY), detail(LEAF, MIDDLE),
        detail(READ_MASTER, CUSTOMER, { ...KEY, writeRequiresMasterRead: true }),
        detail(OWNER_EDITS, CUSTOMER, { ...KEY, ownerMayEdit: true }),
        detail(MEMO, CUSTOMER, KEY, false),
      ],
      positions: SETS.map(({ name }) => ({ name: `at_${name}`, label: name, permissionSets: [name] })),
    });
    ctx.registerService('tenancy', { posture: 'single', defaultOrgId: async () => ORG });
    const anyNumber: IMultiCompanyGate = { companiesAllowed: () => ({ allowed: 'unlimited' }) };
    ctx.registerService(MULTI_COMPANY_GATE_SERVICE, anyNumber);
    ctx.registerService('approvals', {
      pendingApproverReadGrants: async (object: string, { userId }: Row) =>
        new Map(object === QUOTE && userId === 'amy' ? [[`${QUOTE}-south`, ['request-1']]] : []),
    });
  }, ['com.objectstack.engine.objectql']));
  await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, ...SETS] }));
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
  security = kernel.getService<ISecurityService>('security');

  const sys = (object: string, row: Row) => ql.insert(object, row, { context: SYS } as never);
  await sys('sys_organization', { id: ORG, name: 'DWC', slug: 'dwc' });
  for (const [id, kind, parent] of UNITS) {
    await sys('sys_business_unit', { id, name: id, kind, parent_business_unit_id: parent, organization_id: ORG, active: true });
  }
  await store(CUSTOMER, { id: 'shared', name: 'Shared', owner_id: 'keeper' });
  for (const [name, { posts = [], direct, unit, noCustomer }] of Object.entries(PEOPLE)) {
    await sys('sys_user', { id: name, name, email: `${name}@dwc.test`, email_verified: true });
    await sys('sys_member', { user_id: name, organization_id: ORG, role: 'member' });
    for (const [set, at] of posts) await sys('sys_user_position', { user_id: name, position: `at_${set}`, business_unit_id: at, organization_id: ORG });
    if (direct) await sys('sys_user_permission_set', { user_id: name, permission_set: direct, organization_id: ORG });
    if (unit) await sys('sys_business_unit_member', { user_id: name, business_unit_id: unit, organization_id: ORG });
    if (!noCustomer && name !== 'keeper') {
      await store('sys_record_share', {
        id: `s-${name}`, grant_key: name, object_name: CUSTOMER, record_id: 'shared', access_level: 'edit', recipient_type: 'user', recipient_id: name, source: 'manual',
      });
    }
  }
  // Below the hooks, so every owner and every company is as the scene says.
  const parentOf: Record<string, string> = { [LINE]: QUOTE, [PART]: LINE, [MIDDLE]: PLAIN, [LEAF]: MIDDLE };
  for (const object of DETAILS) {
    for (const key of KEYS) {
      await store(object, {
        id: `${object}-${key}`, name: 'seed', amount: 1, owner_id: 'keeper', owning_company_id: MARK[key],
        parent: parentOf[object] ? `${parentOf[object]}-${key}` : 'shared',
      });
    }
  }
  // South's record, owned by somebody of East, and one owned by somebody who reads no customer.
  await store(QUOTE, { id: `${QUOTE}-annsouth`, name: 'seed', amount: 1, owner_id: 'ann', owning_company_id: 'dwc_south', parent: 'shared' });
  await store(QUOTE, { id: `${QUOTE}-nicks`, name: 'seed', amount: 1, owner_id: 'nick', owning_company_id: 'dwc_east', parent: 'shared' });
  await store(MEMO, { id: `${MEMO}-loose`, name: 'seed', amount: 1, owner_id: 'ann', owning_company_id: 'dwc_south', parent: null });
  await store(MEMO, { id: `${MEMO}-looseeast`, name: 'seed', amount: 1, owner_id: 'keeper', owning_company_id: 'dwc_east', parent: null });

  const find = driver.find.bind(driver);
  (driver as any).find = (object: string, ...rest: unknown[]) => {
    if (failUnits && object === 'sys_business_unit') throw new Error('units are out of reach');
    return (find as any)(object, ...rest);
  };
}, 180_000);

afterAll(async () => {
  if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
}, 60_000);

const ALL = [...KEYS, 'annsouth', 'nicks'];
const EAST = ['east', 'group', 'nicks'];
const SOUTH = ['south', 'group', 'annsouth'];
/** Each row of the table, written out by hand. */
const READS: Record<string, string[]> = {
  ann: [...EAST, 'annsouth'],
  sam: SOUTH,
  boss: ALL,
  hanna: [],
  vera: ALL,
  olga: ALL,
  uma: EAST,
  carl: EAST,
  li: EAST,
  dora: SOUTH,
  pat: [],
  nick: [],
  amy: [...EAST, 'south'],
};

describe('[#48183] two companies: what is read', () => {
  it('is what the table gives, by list, by count, by sum and by id', async () => {
    for (const name of READERS) {
      const context = await as(name);
      const want = sorted(...READS[name]!);
      expect.soft(await list(QUOTE, name), name).toEqual(want);
      expect.soft(await ql.count(QUOTE, {}, { context } as never), `${name} count`).toBe(want.length);
      const sum = (await ql.aggregate(QUOTE, { aggregations: [{ function: 'sum', field: 'amount', alias: 'total' }] } as never, { context } as never)) as Row[];
      expect.soft(Number(sum[0]?.total ?? 0), `${name} sum`).toBe(want.length);
      const byId: string[] = [];
      for (const key of ALL) if (await ql.findOne(QUOTE, { where: { id: `${QUOTE}-${key}` } } as never, { context } as never)) byId.push(key);
      expect.soft(byId.sort(), `${name} by id`).toEqual(want);
    }
  });

  it('the twin without the key is read whole by everybody who reads the customer', async () => {
    for (const name of READERS) expect.soft(await list(PLAIN, name), name).toEqual(name === 'nick' ? [] : sorted(...KEYS));
  });

  it('a row that is moved, or given away, is read by the new company at once', async () => {
    const id = `${QUOTE}-east`;
    await driver.update(QUOTE, id, { owning_company_id: 'dwc_south' } as never);
    expect(await list(QUOTE, 'sam')).toContain('east');
    expect(await list(QUOTE, 'ann')).not.toContain('east');
    await driver.update(QUOTE, id, { owner_id: 'ann' } as never);
    expect(await list(QUOTE, 'ann')).toContain('east');
    await driver.update(QUOTE, id, { owning_company_id: 'dwc_east', owner_id: 'keeper' } as never);
  });

  it('a detail of a detail follows its master, with the key above it or in the middle', async () => {
    for (const object of [LINE, PART, MIDDLE, LEAF]) {
      expect.soft(await list(object, 'ann'), object).toEqual(sorted('east', 'group'));
      expect.soft(await list(object, 'sam'), object).toEqual(sorted('south', 'group'));
      expect.soft(await list(object, 'boss'), object).toEqual(sorted(...KEYS));
    }
    // View All on the quote reaches the lines of the quotes it opens.
    expect(await list(LINE, 'vera')).toEqual(sorted(...KEYS));
  });

  it('a row under no customer is its owner\'s, whatever its company', async () => {
    expect(await list(MEMO, 'ann')).toEqual(sorted('east', 'group', 'loose'));
    expect(await list(MEMO, 'sam')).toEqual(sorted('south', 'group'));
  });

  it('whoever acts for a person reads no wider than that person', async () => {
    const mine = await as('ann');
    const context = { ...(await as('boss')), userId: 'boss', onBehalfOf: { userId: 'ann' }, tenantId: mine.tenantId };
    expect(keysOf(await ql.find(QUOTE, { limit: 100 } as never, { context } as never))).toEqual(sorted(...READS.ann!));
  });

  it('nobody held to a company reads every record', async () => {
    const every = async (object: string, name: string) => security.canReadEveryRecord!(object, await as(name));
    for (const name of ['ann', 'sam', 'hanna', 'amy']) expect.soft(await every(QUOTE, name), name).toBe(false);
  });

  it('units that cannot be read leave the own rows, and never open the rest', async () => {
    failUnits = true;
    try {
      const context = await as('ann');
      const read = await ql.find(QUOTE, { limit: 100 } as never, { context } as never).then(keysOf, () => []);
      expect(read.filter((key) => key !== 'annsouth')).toEqual([]);
    } finally { failUnits = false; }
  });
});

describe('[#48183] two companies: what is not read is not written', () => {
  const MISSING = 'dwc_no_such_row';

  it('a change or a deletion by id answers as for an id that does not exist', async () => {
    for (const object of [QUOTE, READ_MASTER, OWNER_EDITS]) {
      const context = await as('ann');
      const other = `${object}-south`;
      const change = (id: string) => said(ql.update(object, { id, name: 'changed' } as never, { context } as never), id);
      const remove = (id: string) => said(ql.delete(object, { where: { id }, context } as never), id);
      expect.soft(await change(other), object).toEqual(await change(MISSING));
      expect.soft(await remove(other), object).toEqual(await remove(MISSING));
      expect.soft(await change(other), object).not.toEqual({ done: true });
      expect.soft((await driver.findOne(object, { where: { id: other } } as never) as Row)?.name, object).toBe('seed');
      expect.soft(await change(`${object}-east`), object).toEqual({ done: true });
    }
  });

  it('a change by a condition takes the rows that are read', async () => {
    const context = await as('ann');
    await ql.update(QUOTE, { name: 'bulk' } as never, { where: { amount: 1 }, multi: true, context } as never);
    expect(keysOf(await driver.find(QUOTE, { where: { name: 'bulk' } } as never))).toEqual(sorted(...READS.ann!));
    await ql.update(QUOTE, { name: 'seed' } as never, { where: { amount: 1 }, multi: true, context: SYS } as never);
  });

  describe('a write by a condition that runs inside another', () => {
    /** Runs `write` from a hook of a change `context` makes to another record. */
    const inside = async (context: Row, write: (context: Row) => Promise<unknown>) => {
      const packageId = 'test.detail-company.inside';
      let ran = 0;
      ql.registerHook('beforeUpdate', (async () => { ran += 1; await write(context); }) as never, { object: MEMO, packageId } as never);
      try {
        await ql.update(MEMO, { id: `${MEMO}-east`, name: 'seed' } as never, { context } as never);
      } finally {
        ql.unregisterHooksByPackage(packageId);
      }
      expect(ran).toBe(1);
    };
    const parentOf: Record<string, string> = { [LINE]: `${QUOTE}-`, [LEAF]: `${MIDDLE}-` };
    /** One row of each company, for one test. `created_by` is what the platform's own floor goes by. */
    const scene = async (object: string, createdBy: string) => {
      for (const key of KEYS) {
        await store(object, {
          id: `${object}-in-${key}`, name: 'seed', amount: 7, owner_id: 'keeper', created_by: createdBy, owning_company_id: MARK[key],
          parent: parentOf[object] ? `${parentOf[object]}${key}` : 'shared',
        });
      }
    };
    const left = async (object: string, where: Row) => keysOf(await driver.find(object, { where: { amount: 7, ...where } } as never));
    const clear = async (object: string) => {
      for (const { id } of await driver.find(object, { where: { amount: 7 } } as never) as Row[]) await driver.delete(object, id);
    };
    const mine = sorted('east', 'group');
    const others = sorted('south', 'none');

    it.each([['rita', 'keeper'], ['ann', 'ann']])('takes the rows that are read, for %s', async (name, createdBy) => {
      const context = await as(name);
      for (const object of [QUOTE, LINE, LEAF]) {
        await scene(object, createdBy);
        await inside(context, (own) => ql.update(object, { name: 'bulk' } as never, { where: { amount: 7 }, multi: true, context: own } as never));
        expect.soft(await left(object, { name: 'bulk' }), `${object} change`).toEqual(mine);
        await inside(context, (own) => ql.delete(object, { where: { amount: 7 }, multi: true, context: own } as never));
        expect.soft(await left(object, {}), `${object} deletion`).toEqual(others);
        await clear(object);
      }
    });

    it('for whoever acts for a person, those the person reads', async () => {
      const context = { ...(await as('rolf')), onBehalfOf: { userId: 'rita' } };
      await scene(QUOTE, 'keeper');
      await inside(context, (own) => ql.update(QUOTE, { name: 'bulk' } as never, { where: { amount: 7 }, multi: true, context: own } as never));
      expect(await left(QUOTE, { name: 'bulk' })).toEqual(mine);
      await clear(QUOTE);
    });

    it.each([['rita', PLAIN], ['rolf', QUOTE]])('is as it was for %s on %s, which no company holds', async (name, object) => {
      const context = await as(name);
      await scene(object, 'keeper');
      await inside(context, (own) => ql.update(object, { name: 'bulk' } as never, { where: { amount: 7 }, multi: true, context: own } as never));
      expect(await left(object, { name: 'bulk' })).toEqual(sorted(...KEYS));
      await inside(context, (own) => ql.delete(object, { where: { amount: 7 }, multi: true, context: own } as never));
      expect(await left(object, {})).toEqual([]);
      await clear(object);
    });
  });

  it('a line under another company\'s quote is refused as one under a quote that does not exist', async () => {
    const context = await as('ann');
    for (const [object, above] of [[LINE, QUOTE], [PART, LINE], [LEAF, MIDDLE]] as const) {
      const other = `${above}-south`;
      const one = (parent: string) => said(ql.insert(object, { name: 'new', parent } as never, { context } as never), parent);
      const many = (parent: string) => said(ql.insert(object, [{ name: 'new', parent: `${above}-east` }, { name: 'new', parent }] as never, { context } as never), parent);
      const point = (parent: string) => said(ql.update(object, { id: `${object}-east`, parent } as never, { context } as never), parent);
      for (const [door, ask] of Object.entries({ one, many, point })) {
        const answer = await ask(other);
        expect.soft(answer, `${object} ${door}`).not.toEqual({ done: true });
        expect.soft(answer, `${object} ${door}`).toEqual(await ask(MISSING));
      }
      expect.soft(await driver.find(object, { where: { name: 'new' } } as never), object).toEqual([]);
      expect.soft(await one(`${above}-east`), object).toEqual({ done: true });
      for (const { id } of await driver.find(object, { where: { name: 'new' } } as never) as Row[]) await driver.delete(object, id);
    }
  });

  it('the check other doors ask answers the same', async () => {
    const context = await as('ann');
    const check = (object: string, id: string) => security.checkControlledByParentWrite!(object, id, context);
    for (const object of [QUOTE, LINE, PART, MIDDLE, LEAF, READ_MASTER, OWNER_EDITS]) {
      expect.soft((await check(object, `${object}-east`)).outcome, object).toBe('allow');
      expect.soft((await check(object, `${object}-south`)).outcome, object).not.toBe('allow');
    }
  });

  it('a pending approver reads the row and does not change it by that', async () => {
    const context = await as('amy');
    expect(await said(ql.update(QUOTE, { id: `${QUOTE}-south`, name: 'changed' } as never, { context } as never), 'x')).not.toEqual({ done: true });
  });

  it('a new row may name a company the writer\'s posts reach, and no other', async () => {
    const context = await as('ann');
    const make = (company?: string) => said(ql.insert(QUOTE, { name: 'made', parent: 'shared', ...(company ? { owning_company_id: company } : {}) } as never, { context } as never), 'x');
    expect(await make('dwc_south')).not.toEqual({ done: true });
    expect(await make()).toEqual({ done: true });
    const rows = await driver.find(QUOTE, { where: { name: 'made' } } as never) as Row[];
    expect(rows.map((row) => row.owning_company_id)).toEqual(['dwc_east']);
    for (const { id } of rows) await driver.delete(QUOTE, id);
  });

  it('a row given to somebody else stays readable to the company it names', async () => {
    const id = `${QUOTE}-annsouth`;
    await ql.update(QUOTE, { id, owner_id: 'sam' } as never, { context: await as('ann') } as never);
    // Ann held it as its owner alone; what the save leaves is South's.
    expect(await list(QUOTE, 'ann')).not.toContain('annsouth');
    expect(await list(QUOTE, 'sam')).toContain('annsouth');
    await driver.update(QUOTE, id, { owner_id: 'ann', owning_company_id: 'dwc_south' } as never);
  });
});

describe('[#48183] two companies: what the explanation says', () => {
  const explained = async (userId: string, recordId: string, operation = 'read', object = QUOTE) =>
    security.explain({ object, operation, recordId, userId }, await as('admin'));

  it('names the company as the reason, and its name to an asker who reads the record', async () => {
    for (const operation of ['read', 'update']) {
      const answer = await explained('ann', `${QUOTE}-south`, operation);
      expect.soft(answer.record, operation).toMatchObject({ visible: false, decidedBy: 'sharing' });
      expect.soft(answer.reason, operation).toEqual({ kind: 'other_company' });
      expect.soft(answer.companies, operation).toMatchObject({ record: { id: 'dwc_south', name: 'dwc_south' }, reason: { kind: 'other_company' } });
      const said = answer.layers.find((layer: Row) => layer.layer === 'sharing')?.record?.detail;
      expect.soft(said, operation).toContain('withinRecordCompany');
      expect.soft(said, operation).not.toContain('its master is outside');
    }
  });

  it('keeps the record it follows as the reason where that decides', async () => {
    expect((await explained('ann', `${QUOTE}-east`)).reason).toEqual({ kind: 'parent' });
    expect((await explained('nick', `${QUOTE}-south`)).reason).toEqual({ kind: 'parent' });
    expect((await explained('ann', `${LINE}-south`, 'read', LINE)).reason).toEqual({ kind: 'parent' });
    expect((await explained('amy', `${QUOTE}-south`)).reason).toEqual({ kind: 'approval' });
  });

  it('a person who asks about themselves is told what an id of nothing gets', async () => {
    const context = await as('ann');
    const ask = async (recordId: string) => JSON.stringify(await security.explain({ object: QUOTE, operation: 'read', recordId }, context)).split(recordId).join('<id>');
    expect(await ask(`${QUOTE}-south`)).toBe(await ask('dwc_no_such_row'));
  });
});

describe('[#48183] deleting the customer', () => {
  const customer = async (id: string, owner: string, companies: string[]) => {
    await store(CUSTOMER, { id, name: id, owner_id: owner, owning_company_id: 'dwc_east' });
    for (const company of companies) await store(QUOTE, { id: `${id}-${company}`, name: 'below', owner_id: 'keeper', owning_company_id: `dwc_${company}`, parent: id });
  };
  const left = async (id: string) => (await driver.find(QUOTE, { where: { parent: id } } as never) as Row[]).length;

  it('the own customer goes with the quotes its owner reads', async () => {
    await customer('own1', 'owen', ['east']);
    expect(await said(ql.delete(CUSTOMER, { where: { id: 'own1' }, context: await as('owen') } as never), 'own1')).toEqual({ done: true });
    expect(await left('own1')).toBe(0);
  });

  it('and stays where one under it is not read: that takes the delete right', async () => {
    await customer('own2', 'owen', ['east', 'south']);
    const answer = await said(ql.delete(CUSTOMER, { where: { id: 'own2' }, context: await as('owen') } as never), 'own2');
    expect(answer.code).toBe('PERMISSION_DENIED');
    expect(answer.message).not.toMatch(/quote|\d/i);
    expect(await left('own2')).toBe(2);
  });

  it('the full delete right takes what is under the customer, as before', async () => {
    await customer('own3', 'fred', ['east', 'south']);
    expect(await said(ql.delete(CUSTOMER, { where: { id: 'own3' }, context: await as('fred') } as never), 'own3')).toEqual({ done: true });
    expect(await left('own3')).toBe(0);
  });
});

describe('[#48183] one company', () => {
  beforeAll(async () => { await ql.update('sys_business_unit', { id: 'dwc_south', kind: 'division' } as never, { context: SYS } as never); });

  it('the condition on the rows is the one without the key', async () => {
    for (const name of READERS) {
      const context = await as(name);
      const [keyed, plain] = await Promise.all([QUOTE, PLAIN].map((object) => security.getReadFilter(object, context)));
      if (name !== 'amy') expect.soft(JSON.stringify(keyed), name).toBe(JSON.stringify(plain));
      expect.soft(await list(QUOTE, name), name).toEqual(name === 'nick' ? [] : sorted(...ALL));
    }
  });
});
