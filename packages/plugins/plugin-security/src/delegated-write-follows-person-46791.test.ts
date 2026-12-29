// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assembleExecutionContext, ObjectKernel, resolveAuthzContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { MULTI_COMPANY_GATE_SERVICE, type HierarchyScopeContext, type IMultiCompanyGate } from '@objectstack/spec/contracts';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

type Row = Record<string, any>;
const ORG = 'org_dwp';
const ELSEWHERE = 'org_dwp_other';

const DEAL = 'dwp_deal';
const NOTICE = 'dwp_notice';
const WIDE = 'dwp_wide';
const MEMO = 'dwp_memo';
const SETTING = 'dwp_setting';
const RULED = 'dwp_ruled';
const RULED_NOTICE = 'dwp_ruled_notice';
const ORDER = 'dwp_order';
const PART = 'dwp_part';
const OWNED = [DEAL, NOTICE, WIDE, RULED, RULED_NOTICE, ORDER] as const;
const OBJECTS = [DEAL, NOTICE, WIDE, MEMO, SETTING, RULED, RULED_NOTICE, PART] as const;

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const SCOPES = ['own', 'own_and_reports', 'unit', 'unit_and_below', 'company', 'org'] as const;
const RULES = [RULED, RULED_NOTICE].flatMap((object) => (['update', 'delete'] as const).map((operation) => ({
  name: `${object}_${operation}_open`, object, operation, using: "stage == 'open'",
})));
const right = (name: string, bits: Row) => PermissionSetSchema.parse({
  name, label: name, rowLevelSecurity: RULES,
  objects: Object.fromEntries([...OWNED, MEMO, SETTING, PART].map((object) => [object, { ...CRUD, ...bits }])),
});
const RIGHTS = [
  ...SCOPES.map((scope) => right(`dwp_${scope}`, { readScope: scope, writeScope: scope })),
  right('dwp_modify_all', { viewAllRecords: true, modifyAllRecords: true }),
];

/** Who asks, and where each stands. Every one of them holds a post at the same unit. */
const PEOPLE = [...SCOPES, 'modify_all'] as const;
type Person = (typeof PEOPLE)[number];
const REPORT = 'p_report', COLLEAGUE = 'p_colleague', BELOW = 'p_below', NEARBY = 'p_nearby', FAR = 'p_far';

/** Whose the record is. `mine` etc. are read for the person who asks. */
interface Kind { owner: string | null; creator?: string; company?: string; share?: 'read' | 'edit' | 'full'; stage?: string }
const KINDS: Record<string, Kind> = {
  'mine': { owner: 'me' },
  'mine, someone else created it': { owner: 'me', creator: FAR },
  'someone else\'s, I created it': { owner: FAR, creator: 'me', company: 'south' },
  'my report\'s': { owner: REPORT, company: 'south' },
  'my colleague\'s': { owner: COLLEAGUE },
  'a unit below': { owner: BELOW },
  'my company\'s': { owner: NEARBY },
  'another company\'s': { owner: FAR, company: 'south' },
  'nobody\'s': { owner: null, creator: FAR },
  'another company\'s, read share': { owner: FAR, company: 'south', share: 'read' },
  'another company\'s, edit share': { owner: FAR, company: 'south', share: 'edit' },
  'another company\'s, full share': { owner: FAR, company: 'south', share: 'full' },
};
/** On the objects with an authored rule: the same, as the rule admits it. */
const RULED_KINDS: Record<string, Kind> = {
  ...KINDS,
  ...Object.fromEntries(Object.entries(KINDS).map(([name, kind]) => [`${name} (rule admits)`, { ...kind, stage: 'open' }])),
};
const kindsOf = (object: string) => (object === RULED || object === RULED_NOTICE ? RULED_KINDS : KINDS);

const objectOf = (name: string, more: Row = {}, fields: Row = {}) => ({
  name, label: name, sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' }, batch: { type: 'text', label: 'Batch' }, stage: { type: 'text', label: 'Stage' }, ...fields },
  ...more,
});

interface World { name: string; posture: 'single' | 'isolated'; companies: 1 | 2 }
const WORLDS: World[] = [
  { name: 'one company', posture: 'single', companies: 1 },
  { name: 'two companies', posture: 'single', companies: 2 },
  { name: 'two companies, two organizations with a wall', posture: 'isolated', companies: 2 },
];

type Verb = 'update' | 'delete' | 'bulk update' | 'bulk delete';
const VERBS: Verb[] = ['update', 'delete', 'bulk update', 'bulk delete'];

async function boot({ posture, companies }: World) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
  const plugin = (name: string, init: (ctx: PluginContext) => void, dependencies?: string[]): Plugin =>
    ({ name, type: 'standard', version: '1.0.0', ...(dependencies ? { dependencies } : {}), async init(ctx: PluginContext) { init(ctx); } }) as Plugin;
  await kernel.use(plugin('test.driver', (ctx) => { ctx.registerService('driver.default', driver); }));
  await kernel.use(new ObjectQLPlugin());
  const members: Record<string, string> = {
    [REPORT]: 'south_dept', [COLLEAGUE]: 'east_dept', [BELOW]: 'east_team', [NEARBY]: 'east_other', [FAR]: 'south_dept',
    ...Object.fromEntries(PEOPLE.map((person) => [person, 'east_dept'])),
  };
  const below: Record<string, string[]> = { east_dept: ['east_dept', 'east_team'] };
  const peopleIn = (units: string[]) => Object.keys(members).filter((user) => units.includes(members[user]!));
  await kernel.use(plugin('test.objects', (ctx) => {
    ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
      id: 'test.delegated-write-follows-person', namespace: 'dwp', version: '1.0.0', type: 'plugin', name: 'Delegated writes',
      objects: [
        SysUser, SysMember, SysOrganization,
        objectOf(DEAL), objectOf(NOTICE, { sharingModel: 'public_read' }), objectOf(WIDE, { sharingModel: 'public_read_write' }),
        objectOf(MEMO, { ownership: 'none' }), objectOf(SETTING, { ownership: 'org', sharingModel: 'public_read_write' }),
        objectOf(RULED), objectOf(RULED_NOTICE, { sharingModel: 'public_read' }), objectOf(ORDER),
        objectOf(PART, { sharingModel: 'controlled_by_parent' }, { order: { type: 'master_detail', reference: ORDER, label: 'Order', required: true } }),
      ],
      positions: RIGHTS.map(({ name }) => ({ name: `at_${name}`, label: name, permissionSets: [name] })),
    });
    ctx.registerService('hierarchy-scope-resolver', {
      appliesDepthLegs: true,
      async resolveOwnerIds({ userId, depthLegs = [{ scope: 'own_and_reports' }] }: HierarchyScopeContext) {
        return [...new Set([userId, ...depthLegs.flatMap((leg) =>
          !('units' in leg) ? [REPORT] : peopleIn((leg.units ?? []).flatMap((unit) => (leg.scope === 'unit_and_below' ? below[unit] ?? [unit] : [unit]))))])];
      },
    });
    ctx.registerService('tenancy', { posture, defaultOrgId: async () => ORG });
    const anyNumber: IMultiCompanyGate = { companiesAllowed: () => ({ allowed: 'unlimited' }) };
    ctx.registerService(MULTI_COMPANY_GATE_SERVICE, anyNumber);
  }, ['com.objectstack.engine.objectql']));
  await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...defaultPermissionSets, ...RIGHTS] }));
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');

  const sys = (object: string, row: Row) => ql.insert(object, row, { context: { isSystem: true, tenantId: ORG } } as never);
  for (const id of [ORG, ELSEWHERE]) await sys('sys_organization', { id, name: id, slug: id });
  const units: Array<[string, string, string | null]> = [
    ['east', 'company', null], ['east_dept', 'department', 'east'], ['east_team', 'department', 'east_dept'], ['east_other', 'department', 'east'],
    ...(companies === 2 ? [['south', 'company', null] as [string, string, null], ['south_dept', 'department', 'south'] as [string, string, string]] : [['south_dept', 'department', 'east'] as [string, string, string]]),
  ];
  for (const [id, kind, parent] of units) {
    await sys('sys_business_unit', { id, name: id, kind, parent_business_unit_id: parent, organization_id: ORG, active: true });
  }
  for (const [id, unit] of Object.entries(members)) {
    await sys('sys_user', { id, name: id, email: `${id}@dwp.test`, email_verified: true });
    await sys('sys_member', { user_id: id, organization_id: ORG, role: 'member' });
    await sys('sys_business_unit_member', { user_id: id, business_unit_id: unit, organization_id: ORG });
  }
  for (const person of PEOPLE) {
    await sys('sys_user_position', { user_id: person, position: `at_dwp_${person}`, business_unit_id: 'east_dept', organization_id: ORG });
  }

  const contextOf = async (userId: string, assistant: boolean, scopes = ['data:write'], sets = ['mcp_agent_data_write']): Promise<Row> => {
    const authz = await resolveAuthzContext({
      ql, headers: {}, tenancyPosture: posture,
      getSession: async () => ({ user: { id: userId }, session: { id: `ses_${userId}`, userId, activeOrganizationId: ORG } }),
    } as never);
    return assembleExecutionContext({
      authz,
      oauth: assistant ? { userId, scopes, clientId: 'an_assistant', scopePermissions: sets, delegatesActions: false } : undefined,
      localization: undefined, requestLocale: undefined, accessToken: undefined,
    } as never) as Row;
  };

  let n = 0;
  const company = (mark: string | undefined) => (companies === 1 ? 'east' : mark ?? 'east');
  /** Stores one record of a kind for `me`, below every hook. */
  const seed = async (object: string, me: string, kind: Kind, batch: string, organization = ORG): Promise<string> => {
    const id = `r${++n}`;
    const base = {
      name: 'before', batch, stage: kind.stage ?? 'closed', organization_id: organization,
      created_by: kind.creator === 'me' ? me : kind.creator ?? (kind.owner === 'me' ? me : kind.owner),
    };
    const owned = { owner_id: kind.owner === 'me' ? me : kind.owner, owning_company_id: company(kind.company) };
    let shared = object;
    if (object === PART) {
      await driver.create(ORDER, { ...base, ...owned, id: `m${id}` } as never);
      await driver.create(PART, { ...base, ...owned, id, order: `m${id}`, created_by: FAR } as never);
      shared = ORDER;
    } else {
      await driver.create(object, { ...base, id, ...(object === MEMO || object === SETTING ? {} : owned) } as never);
    }
    if (kind.share) {
      const record = shared === ORDER ? `m${id}` : id;
      await driver.create('sys_record_share', {
        id: `s${id}`, grant_key: `s${id}`, object_name: shared, record_id: record, access_level: kind.share,
        recipient_type: 'user', recipient_id: me, source: 'manual', organization_id: organization,
      } as never);
    }
    return id;
  };
  const answerOf = async (run: () => Promise<unknown>) => {
    try { await run(); return ''; } catch (e: any) { return `${e?.code}/${e?.statusCode ?? e?.status}`; }
  };
  /** What a write of `ids` did: `yes`, or the refusal's code and status, or `skipped` where a bulk write left the row alone. */
  const write = async (object: string, verb: Verb, ids: string[], batch: string, context: Row): Promise<string[]> => {
    const single = async (id: string) => answerOf(() => (verb === 'update'
      ? ql.update(object, { id, name: 'after' }, { context } as never)
      : ql.delete(object, { where: { id }, context } as never)));
    const bulk = async () => answerOf(() => (verb === 'bulk update'
      ? ql.update(object, { name: 'after' }, { where: { batch }, multi: true, context } as never)
      : ql.delete(object, { where: { batch }, multi: true, context } as never)));
    const errors: string[] = [];
    if (verb === 'update' || verb === 'delete') for (const id of ids) errors.push(await single(id));
    else { const e = await bulk(); for (const _ of ids) errors.push(e); }
    const left = new Map(((await driver.find(object, { where: { batch } } as never)) as Row[]).map((row) => [String(row.id), row]));
    return ids.map((id, i) => {
      const row = left.get(id);
      const done = verb.endsWith('delete') ? !row : row?.name === 'after';
      return done ? 'yes' : errors[i] || 'skipped';
    });
  };
  return { ql, driver, kernel, seed, write, contextOf, nextBatch: () => `b${++n}` };
}
type Rig = Awaited<ReturnType<typeof boot>>;

/** Every cell of one world, asked by the person and by their assistant, each on rows of their own. */
async function table(rig: Rig, people: readonly Person[] = PEOPLE, objects: readonly string[] = OBJECTS): Promise<Map<string, [string, string]>> {
  const cells = new Map<string, [string, string]>();
  for (const person of people) {
    const contexts = [await rig.contextOf(person, false), await rig.contextOf(person, true)];
    for (const object of objects) {
      const kinds = Object.entries(kindsOf(object));
      for (const verb of VERBS) {
        // A bulk write of details is refused whole for one master, so each kind is a write of its own there.
        const groups = object === PART && verb.startsWith('bulk') ? kinds.map((kind) => [kind]) : [kinds];
        for (const group of groups) {
          const answers: string[][] = [];
          for (const context of contexts) {
            const batch = rig.nextBatch();
            const ids: string[] = [];
            for (const [, kind] of group) ids.push(await rig.seed(object, person, kind, batch));
            answers.push(await rig.write(object, verb, ids, batch, { ...context }));
          }
          group.forEach(([kind], i) => cells.set(`${object} | ${person} | ${verb} | ${kind}`, [answers[0]![i]!, answers[1]![i]!]));
        }
      }
    }
  }
  return cells;
}

describe.each(WORLDS.filter((w) => !process.env.DWP_WORLD || w.name.includes(process.env.DWP_WORLD)))('$name', (world) => {
  let rig: Rig;
  let cells: Map<string, [string, string]>;
  beforeAll(async () => {
    rig = await boot(world);
    cells = await table(rig);
  }, 600_000);
  afterAll(async () => { await rig?.kernel.shutdown(); }, 60_000);

  it('the assistant answers as the person', async () => {
    const out = process.env.DWP_OUT;
    if (out) (await import('node:fs')).writeFileSync(`${out}-${world.name.replace(/\W+/g, '-')}.json`, JSON.stringify([...cells], null, 0));
    const differ = [...cells].filter(([, [person, assistant]]) => person !== assistant).map(([cell, [p, a]]) => `${cell}: ${p} -> ${a}`);
    expect(differ).toEqual([]);
  });
});
