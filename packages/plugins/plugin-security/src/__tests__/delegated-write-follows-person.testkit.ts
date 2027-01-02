// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46791, ADR-0090 D10, ruling of record 5578140650] The stack and the cells
 * the `delegated-write-*-46791` suites ask: an assistant a person connected
 * with write access changes and deletes what that person may change and delete.
 *
 * A cell is one write, made twice about records of its own made alike: once as
 * the person, once as their assistant. {@link table} compares what the store
 * holds afterwards and the refusal's code and status, over the write scopes,
 * the three share levels, a `controlled_by_parent` child, objects without an
 * owner and an authored row rule, by id and by condition.
 *
 * Real stack: an `ObjectKernel` with `ObjectQLPlugin` over better-sqlite3, the
 * real `SecurityPlugin` and `SharingServicePlugin`, and contexts assembled by
 * `resolveAuthzContext` and `assembleExecutionContext`. The door itself, with
 * real tokens over HTTP, is
 * `packages/qa/dogfood/test/delegated-agent-record-write-46791.dogfood.test.ts`.
 */

import { assembleExecutionContext, ObjectKernel, resolveAuthzContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import {
  MULTI_COMPANY_GATE_SERVICE, type HierarchyScopeContext, type IMultiCompanyGate, type ISecurityService, type ISharingService,
} from '@objectstack/spec/contracts';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from '../security-plugin.js';
import { defaultPermissionSets } from '../objects/default-permission-sets.js';

export type Row = Record<string, any>;
export const ORG = 'org_dwp';
export const ELSEWHERE = 'org_dwp_other';

/** `private`. */
export const DEAL = 'dwp_deal';
/** `public_read`. */
export const NOTICE = 'dwp_notice';
/** `public_read_write`. */
export const WIDE = 'dwp_wide';
/** "Own company" by default: everybody reads and the record's company edits; the record's company reads and edits. */
export const CUSTOMER = 'dwp_customer';
export const QUOTE = 'dwp_quote';
/** `private`, its records have no owner. */
export const MEMO = 'dwp_memo';
/** Everybody's, its records have no owner. */
export const SETTING = 'dwp_setting';
/** `private` and `public_read`, each with an authored update and delete rule that admits an `open` record. */
export const RULED = 'dwp_ruled';
export const RULED_NOTICE = 'dwp_ruled_notice';
/** `private`, with a detail that derives from it, and one whose owner may change it with read on the order. */
export const ORDER = 'dwp_order';
export const PART = 'dwp_part';
export const OWNED_PART = 'dwp_owned_part';
/** A detail that may stand under no order: its parent is optional. */
export const LOOSE_PART = 'dwp_loose_part';
/** A private object: a wildcard grant does not reach it. */
export const VAULT = 'dwp_vault';
export const OWNED = [DEAL, NOTICE, WIDE, CUSTOMER, QUOTE, RULED, RULED_NOTICE, ORDER] as const;

export const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
export const SCOPES = ['own', 'own_and_reports', 'unit', 'unit_and_below', 'company', 'org'] as const;
export const RULES = [RULED, RULED_NOTICE].flatMap((object) => (['update', 'delete'] as const).map((operation) => ({
  name: `${object}_${operation}_open`, object, operation, using: "stage == 'open'",
})));
export const right = (name: string, bits: Row) => PermissionSetSchema.parse({
  name, label: name, rowLevelSecurity: RULES,
  objects: Object.fromEntries([...OWNED, MEMO, SETTING, PART, OWNED_PART, LOOSE_PART, VAULT].map((object) => [object, { ...CRUD, ...bits }])),
  fields: { [`${DEAL}.sealed`]: { readable: true, editable: false } },
});
export const RIGHTS = [
  ...SCOPES.map((scope) => right(`dwp_${scope}`, { readScope: scope, writeScope: scope })),
  right('dwp_modify_all', { viewAllRecords: true, modifyAllRecords: true }),
  right('dwp_viewer', { viewAllRecords: true }),
  right('dwp_giver', { readScope: 'org', writeScope: 'org', allowTransfer: true }),
];
/** Read on a deal and nothing else: what a person needs to be given one. */
const RECEIVES_DEALS = PermissionSetSchema.parse({ name: 'dwp_receives_deals', label: 'Receives deals', objects: { [DEAL]: { allowRead: true } } });
/** A ceiling with a rule of its own, which no OAuth scope carries: for a context built by hand. */
const CHECKING_CEILING = PermissionSetSchema.parse({
  name: 'dwp_ceiling_checks', label: 'Checks', objects: { '*': CRUD },
  rowLevelSecurity: [{ name: 'dwp_never_sealed', object: DEAL, operation: 'update', using: "stage != 'sealed'", check: "stage != 'sealed'" }],
});

/** Who asks, by the right each holds. All of them stand at one unit; `portal` is an external member with the scope `own`, `giver` holds `allowTransfer`, `viewer` View All and no write scope. */
export const PEOPLE = [...SCOPES, 'modify_all', 'portal', 'giver', 'viewer'] as const;
export type Person = (typeof PEOPLE)[number];
export const rightOf = (person: Person) => `dwp_${person === 'portal' ? 'own' : person}`;
export const REPORT = 'p_report', COLLEAGUE = 'p_colleague', BELOW = 'p_below', NEARBY = 'p_nearby', FAR = 'p_far';

export const RULE_ADMITS = ' (the rule admits it)';
/** Whose the record is. `mine` etc. are read for the person who asks. */
export interface Kind { owner: string | null; creator?: string; company?: string; share?: 'read' | 'edit' | 'full'; stage?: string }
export const KINDS: Record<string, Kind> = {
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
/** On the objects with an authored rule: some of them, as the rule leaves them out and as it admits them. */
export const RULED_KINDS: Record<string, Kind> = Object.fromEntries(
  ['mine, someone else created it', 'my company\'s', 'another company\'s', 'nobody\'s', 'another company\'s, edit share'].flatMap((name) => [
    [name, KINDS[name]!], [`${name}${RULE_ADMITS}`, { ...KINDS[name]!, stage: 'open' }],
  ]),
);
export const kindsOf = (object: string) => (object === RULED || object === RULED_NOTICE ? RULED_KINDS : KINDS);

export const objectOf = (name: string, more: Row = {}, fields: Row = {}) => ({
  name, label: name, sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' }, batch: { type: 'text', label: 'Batch' }, stage: { type: 'text', label: 'Stage' }, ...fields },
  ...more,
});

export interface World { name: string; posture: 'single' | 'isolated'; companies: 1 | 2; asked: Array<[readonly Person[], readonly string[]]> }
export type Verb = 'update' | 'delete' | 'bulk update' | 'bulk delete';
export const VERBS: Verb[] = ['update', 'delete', 'bulk update', 'bulk delete'];

export async function boot({ posture, companies, bin = false }: Pick<World, 'posture' | 'companies'> & { bin?: boolean }) {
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
        SysUser, SysMember, SysOrganization, ...(bin ? [SysRecycleBin] : []),
        objectOf(DEAL, {}, { sealed: { type: 'text', label: 'Sealed' } }), objectOf(VAULT, { access: { default: 'private' } }), objectOf(NOTICE, { sharingModel: 'public_read' }), objectOf(WIDE, { sharingModel: 'public_read_write' }),
        objectOf(CUSTOMER, { sharingModel: 'public_read_company_write' }), objectOf(QUOTE, { sharingModel: 'company_read_write' }),
        objectOf(MEMO, { ownership: 'none' }), objectOf(SETTING, { ownership: 'org', sharingModel: 'public_read_write' }),
        objectOf(RULED), objectOf(RULED_NOTICE, { sharingModel: 'public_read' }), objectOf(ORDER),
        objectOf(PART, { sharingModel: 'controlled_by_parent' }, { order: { type: 'master_detail', reference: ORDER, label: 'Order', required: true } }),
        objectOf(OWNED_PART, { sharingModel: 'controlled_by_parent', sharing: { controlledByParent: { ownerMayEdit: true } } }, { order: { type: 'master_detail', reference: ORDER, label: 'Order', required: true } }),
        objectOf(LOOSE_PART, { sharingModel: 'controlled_by_parent' }, { order: { type: 'master_detail', reference: ORDER, label: 'Order', required: false } }),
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
  await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...defaultPermissionSets, ...RIGHTS, RECEIVES_DEALS, CHECKING_CEILING] }));
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  const security = kernel.getService<ISecurityService>('security');
  const sharing = kernel.getService<ISharingService>('sharing');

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
    await sys('sys_member', { user_id: id, organization_id: ORG, role: id === 'portal' ? 'external' : 'member' });
    await sys('sys_business_unit_member', { user_id: id, business_unit_id: unit, organization_id: ORG });
  }
  // A deal is given to these two below, and to nobody who may not read one. They never write.
  for (const receiver of [NEARBY, FAR]) await sys('sys_user_permission_set', { user_id: receiver, permission_set: RECEIVES_DEALS.name });
  for (const person of PEOPLE) {
    await sys('sys_user_position', { user_id: person, position: `at_${rightOf(person)}`, business_unit_id: 'east_dept', organization_id: ORG });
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
      const record = object === PART ? `m${id}` : id;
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
  const told = async (object: string, operation: 'update' | 'delete', recordId: string, context: Row): Promise<Said> => {
    const decision = await security.explain({ object, operation, recordId }, context as never);
    return decision.allowed === true && decision.record?.visible === true ? 'yes' : 'no';
  };
  return { ql, driver, kernel, security, sharing, seed, write, told, contextOf, answerOf, nextBatch: () => `b${++n}` };
}
export type Rig = Awaited<ReturnType<typeof boot>>;

/** What the access explanation says of a by-id write before it is made: `yes`, or `no`. */
export type Said = 'yes' | 'no';
export interface Table {
  /** The person's answer, then the assistant's. */
  cells: Map<string, [string, string]>;
  /** The same cells, by id only: what each was told beforehand. */
  told: Map<string, [Said, Said]>;
}
/** Every cell a world asks, by the person and by their assistant, each on records of their own. */
export async function table(rig: Rig, asked: World['asked']): Promise<Table> {
  const cells: Table['cells'] = new Map();
  const told: Table['told'] = new Map();
  for (const [people, objects] of asked) for (const person of people) {
    const contexts = [await rig.contextOf(person, false), await rig.contextOf(person, true)];
    for (const object of objects) {
      const kinds = Object.entries(kindsOf(object));
      for (const verb of VERBS) {
        // A bulk write of details is refused whole for one master, so each kind is a write of its own there.
        const groups = object === PART && verb.startsWith('bulk') ? kinds.map((kind) => [kind]) : [kinds];
        for (const group of groups) {
          const answers: string[][] = [];
          const said: Said[][] = [];
          for (const context of contexts) {
            const batch = rig.nextBatch();
            const ids: string[] = [];
            for (const [, kind] of group) ids.push(await rig.seed(object, person, kind, batch));
            if (verb === 'update' || verb === 'delete') {
              said.push(await Promise.all(ids.map((id) => rig.told(object, verb, id, { ...context }))));
            }
            answers.push(await rig.write(object, verb, ids, batch, { ...context }));
          }
          group.forEach(([kind], i) => {
            const cell = `${object} | ${person} | ${verb} | ${kind}`;
            cells.set(cell, [answers[0]![i]!, answers[1]![i]!]);
            if (said.length > 0) told.set(cell, [said[0]![i]!, said[1]![i]!]);
          });
        }
      }
    }
  }
  return { cells, told };
}

/**
 * Which written subtraction accounts for a cell the person is given and the
 * assistant is not; `null` for a difference nobody wrote down.
 *
 * - `rule`: the record is outside the sharing model for this person, and an
 *   authored row rule alone admits it. The sharing service asks the rule for
 *   nobody who acts for someone else (`probeAuthoredRowWrite`, and the bulk
 *   write scope beside it).
 * - `unowned`: the person holds Modify All and the record has no owner. The
 *   assistant's own half of the sharing gate has no owner to compare, and the
 *   bypass that admits the person is not delegated.
 */
export function writtenSubtraction(cell: string): 'rule' | 'unowned' | null {
  const [, person, , kind] = cell.split(' | ');
  if (kind!.endsWith(RULE_ADMITS) && person !== 'modify_all') return 'rule';
  return person === 'modify_all' && kind!.startsWith('nobody\'s') ? 'unowned' : null;
}
