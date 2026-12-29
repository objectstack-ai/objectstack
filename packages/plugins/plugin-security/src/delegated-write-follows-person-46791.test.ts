// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46791, ADR-0090 D10, ruling of record 5578140650] An assistant a person
 * connected with write access changes and deletes what that person may change
 * and delete. The ceiling it runs under only takes away, and what it takes away
 * is written down above the ceiling sets
 * (`objects/default-permission-sets.ts`, "WHAT EACH SCOPE STILL SUBTRACTS").
 *
 * The table asks every write twice, each time about records of its own made
 * alike: once as the person, once as their assistant. It compares what the
 * store holds afterwards and the refusal's code and status, over every write
 * scope, the three share levels, a `controlled_by_parent` child, objects
 * without an owner and an authored row rule, by id and by condition. The two
 * answers are the same but for the two written subtractions of
 * {@link writtenSubtraction}; both live in `@objectstack/plugin-sharing`, and
 * the table turns red the day either is lifted.
 *
 * Below it, one test for each thing that stays closed.
 *
 * Real stack: an `ObjectKernel` with `ObjectQLPlugin` over better-sqlite3, the
 * real `SecurityPlugin` and `SharingServicePlugin`, and contexts assembled by
 * `resolveAuthzContext` and `assembleExecutionContext`. The door itself, with
 * real tokens over HTTP, is
 * `packages/qa/dogfood/test/delegated-agent-record-write-46791.dogfood.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assembleExecutionContext, MOVE_OWNING_COMPANY, ObjectKernel, resolveAuthzContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import {
  MULTI_COMPANY_GATE_SERVICE, type HierarchyScopeContext, type IMultiCompanyGate, type ISecurityService, type ISharingService,
} from '@objectstack/spec/contracts';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

type Row = Record<string, any>;
const ORG = 'org_dwp';
const ELSEWHERE = 'org_dwp_other';

/** `private`. */
const DEAL = 'dwp_deal';
/** `public_read`. */
const NOTICE = 'dwp_notice';
/** `public_read_write`. */
const WIDE = 'dwp_wide';
/** "Own company" by default: everybody reads and the record's company edits; the record's company reads and edits. */
const CUSTOMER = 'dwp_customer';
const QUOTE = 'dwp_quote';
/** `private`, its records have no owner. */
const MEMO = 'dwp_memo';
/** Everybody's, its records have no owner. */
const SETTING = 'dwp_setting';
/** `private` and `public_read`, each with an authored update and delete rule that admits an `open` record. */
const RULED = 'dwp_ruled';
const RULED_NOTICE = 'dwp_ruled_notice';
/** `private`, with a detail that derives from it, and one whose owner may change it with read on the order. */
const ORDER = 'dwp_order';
const PART = 'dwp_part';
const OWNED_PART = 'dwp_owned_part';
/** A private object: a wildcard grant does not reach it. */
const VAULT = 'dwp_vault';
const OWNED = [DEAL, NOTICE, WIDE, CUSTOMER, QUOTE, RULED, RULED_NOTICE, ORDER] as const;

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const SCOPES = ['own', 'own_and_reports', 'unit', 'unit_and_below', 'company', 'org'] as const;
const RULES = [RULED, RULED_NOTICE].flatMap((object) => (['update', 'delete'] as const).map((operation) => ({
  name: `${object}_${operation}_open`, object, operation, using: "stage == 'open'",
})));
const right = (name: string, bits: Row) => PermissionSetSchema.parse({
  name, label: name, rowLevelSecurity: RULES,
  objects: Object.fromEntries([...OWNED, MEMO, SETTING, PART, OWNED_PART, VAULT].map((object) => [object, { ...CRUD, ...bits }])),
  fields: { [`${DEAL}.sealed`]: { readable: true, editable: false } },
});
const RIGHTS = [
  ...SCOPES.map((scope) => right(`dwp_${scope}`, { readScope: scope, writeScope: scope })),
  right('dwp_modify_all', { viewAllRecords: true, modifyAllRecords: true }),
];

/** Who asks, by the right each holds. All of them stand at one unit; `portal` is an external member with the scope `own`. */
const PEOPLE = [...SCOPES, 'modify_all', 'portal'] as const;
type Person = (typeof PEOPLE)[number];
const rightOf = (person: Person) => `dwp_${person === 'portal' ? 'own' : person}`;
const REPORT = 'p_report', COLLEAGUE = 'p_colleague', BELOW = 'p_below', NEARBY = 'p_nearby', FAR = 'p_far';

const RULE_ADMITS = ' (the rule admits it)';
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
/** On the objects with an authored rule: some of them, as the rule leaves them out and as it admits them. */
const RULED_KINDS: Record<string, Kind> = Object.fromEntries(
  ['mine, someone else created it', 'my company\'s', 'another company\'s', 'nobody\'s', 'another company\'s, edit share'].flatMap((name) => [
    [name, KINDS[name]!], [`${name}${RULE_ADMITS}`, { ...KINDS[name]!, stage: 'open' }],
  ]),
);
const kindsOf = (object: string) => (object === RULED || object === RULED_NOTICE ? RULED_KINDS : KINDS);

const objectOf = (name: string, more: Row = {}, fields: Row = {}) => ({
  name, label: name, sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' }, batch: { type: 'text', label: 'Batch' }, stage: { type: 'text', label: 'Stage' }, ...fields },
  ...more,
});

interface World { name: string; posture: 'single' | 'isolated'; companies: 1 | 2; asked: Array<[readonly Person[], readonly string[]]> }
const WORLDS: World[] = [
  { name: 'one company', posture: 'single', companies: 1, asked: [[['company'], [DEAL, PART]], [['own'], [CUSTOMER, QUOTE]]] },
  {
    name: 'two companies', posture: 'single', companies: 2,
    asked: [[PEOPLE, [DEAL, PART, RULED_NOTICE]], [['own', 'company'], [NOTICE, WIDE, MEMO, SETTING, RULED]], [['own', 'portal'], [CUSTOMER, QUOTE]], [['portal'], [NOTICE, WIDE, MEMO]]],
  },
  { name: 'two companies, and a wall between organizations', posture: 'isolated', companies: 2, asked: [[['company', 'modify_all'], [DEAL, PART]]] },
];

type Verb = 'update' | 'delete' | 'bulk update' | 'bulk delete';
const VERBS: Verb[] = ['update', 'delete', 'bulk update', 'bulk delete'];

async function boot({ posture, companies, bin = false }: Pick<World, 'posture' | 'companies'> & { bin?: boolean }) {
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
type Rig = Awaited<ReturnType<typeof boot>>;

/** What the access explanation says of a by-id write before it is made: `yes`, or `no`. */
type Said = 'yes' | 'no';
interface Table {
  /** The person's answer, then the assistant's. */
  cells: Map<string, [string, string]>;
  /** The same cells, by id only: what each was told beforehand. */
  told: Map<string, [Said, Said]>;
}
/** Every cell a world asks, by the person and by their assistant, each on records of their own. */
async function table(rig: Rig, asked: World['asked']): Promise<Table> {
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
function writtenSubtraction(cell: string): 'rule' | 'unowned' | null {
  const [, person, , kind] = cell.split(' | ');
  if (kind!.endsWith(RULE_ADMITS) && person !== 'modify_all') return 'rule';
  return person === 'modify_all' && kind!.startsWith('nobody\'s') ? 'unowned' : null;
}

describe.each(WORLDS)('$name', (world) => {
  let rig: Rig;
  let cells: Table['cells'];
  let told: Table['told'];
  beforeAll(async () => {
    rig = await boot(world);
    ({ cells, told } = await table(rig, world.asked));
  }, 300_000);
  afterAll(async () => { await rig?.kernel.shutdown(); }, 60_000);

  const between = (differs: (subtraction: ReturnType<typeof writtenSubtraction>) => boolean) => [...cells]
    .filter(([cell, [person, assistant]]) => person !== assistant && differs(writtenSubtraction(cell)))
    .map(([cell, [person, assistant]]) => `${cell}: ${person} -> ${assistant}`);

  it('the assistant is answered as the person, in every cell no written subtraction covers', () => {
    expect(between((subtraction) => subtraction === null)).toEqual([]);
    expect([...cells.values()].filter(([person]) => person === 'yes').length).toBeGreaterThan(0);
    expect([...cells.values()].filter(([person]) => person !== 'yes').length).toBeGreaterThan(0);
  });

  it('a written subtraction only ever takes away, and still does', () => {
    const taken = between((subtraction) => subtraction !== null);
    for (const cell of taken) expect(cell).toMatch(/: yes -> (skipped|FORBIDDEN\/403|PERMISSION_DENIED\/403)$/);
    const people = world.asked.flatMap(([who]) => who);
    const rules = world.asked.some(([, objects]) => objects.includes(RULED_NOTICE));
    expect(taken.some((cell) => cell.includes(RULE_ADMITS))).toBe(rules);
    expect(taken.some((cell) => cell.includes('| modify_all |'))).toBe(people.includes('modify_all'));
  });

  it('the access explanation says before a by-id write what the write then answers, to the person and to the assistant', () => {
    const wrong = [...told].flatMap(([cell, said]) => (['the person', 'the assistant'] as const)
      .map((who, i) => ({ who, said: said[i]!, did: cells.get(cell)![i]! }))
      .filter(({ said: words, did }) => (words === 'yes') !== (did === 'yes'))
      .map(({ who, said: words, did }) => `${cell}, ${who}: told ${words}, answered ${did}`));
    expect(wrong).toEqual([]);
    expect([...told.values()].filter(([, assistant]) => assistant === 'yes').length).toBeGreaterThan(0);
    expect([...told.values()].filter(([, assistant]) => assistant === 'no').length).toBeGreaterThan(0);
  });
});

describe('one assistant, one record at a time', () => {
  let rig: Rig;
  let kinds: typeof KINDS;
  beforeAll(async () => { rig = await boot({ posture: 'isolated', companies: 2 }); kinds = KINDS; }, 120_000);
  afterAll(async () => { await rig?.kernel.shutdown(); }, 60_000);

  const REFUSED = 'PERMISSION_DENIED/403';
  const NOT_THERE = 'RECORD_NOT_FOUND/404';
  /** A by-id write of a new record of `kind`, by the person's assistant unless `assistant` is false. */
  const ask = async (object: string, person: string, verb: 'update' | 'delete', kind: Kind, over: { assistant?: boolean; context?: Row; organization?: string } = {}) => {
    const batch = rig.nextBatch();
    const id = await rig.seed(object, person, kind, batch, over.organization);
    const context = over.context ?? await rig.contextOf(person, over.assistant ?? true);
    return (await rig.write(object, verb, [id], batch, context))[0];
  };
  const sent = async (object: string, person: string, kind: Kind, data: Row, assistant = true) => {
    const id = await rig.seed(object, person, kind, rig.nextBatch());
    return rig.answerOf(() => rig.contextOf(person, assistant).then((context) => rig.ql.update(object, { id, ...data }, { context } as never)));
  };

  it('the write scope `company` reaches a colleague\'s record of the company, and none of another company', async () => {
    for (const verb of ['update', 'delete'] as const) {
      expect(await ask(DEAL, 'company', verb, kinds['my company\'s']!), verb).toBe('yes');
      expect(await ask(NOTICE, 'company', verb, kinds['another company\'s']!), verb).toBe(REFUSED);
    }
  });

  it('a share for editing opens the change and never the delete (ADR-0111 D3)', async () => {
    const shared = kinds['another company\'s, edit share']!;
    expect(await ask(DEAL, 'own', 'update', shared)).toBe('yes');
    expect(await ask(DEAL, 'own', 'delete', shared)).toBe(REFUSED);
    expect(await ask(DEAL, 'own', 'delete', shared, { assistant: false })).toBe(REFUSED);
  });

  it('a record the person may not change is refused with the code and status the person gets', async () => {
    for (const verb of ['update', 'delete'] as const) {
      for (const [object, kind, answer] of [[NOTICE, 'my company\'s', REFUSED], [DEAL, 'another company\'s, read share', REFUSED], [DEAL, 'another company\'s', NOT_THERE]] as const) {
        expect(await ask(object, 'own', verb, kinds[kind]!, { assistant: false }), `${verb} ${kind}, the person`).toBe(answer);
        expect(await ask(object, 'own', verb, kinds[kind]!), `${verb} ${kind}, the assistant`).toBe(answer);
      }
    }
  });

  it('managing shares stays refused, on the person\'s own record too', async () => {
    const id = await rig.seed(DEAL, 'modify_all', KINDS['mine']!, rig.nextBatch());
    const [person, assistant] = [await rig.contextOf('modify_all', false), await rig.contextOf('modify_all', true)];
    const bypass = rig.security as unknown as { hasWriteBypass: (o: string, c: unknown) => Promise<boolean> };
    expect(await rig.sharing.canManageShares!(DEAL, id, person as never)).toBe(true);
    expect(await bypass.hasWriteBypass(DEAL, person)).toBe(true);
    expect(await bypass.hasWriteBypass(DEAL, assistant)).toBe(false);
    const manager = await rig.contextOf('company', true);
    expect(await rig.security.resolveWriteScope!(DEAL, manager as never)).toBe('own');
    expect(await rig.security.resolveWriteDepth!(DEAL, manager as never)).toEqual({ scope: 'own' });
    const colleagues = await rig.seed(DEAL, 'unit', KINDS['my colleague\'s']!, rig.nextBatch());
    expect(await rig.sharing.canManageShares!(DEAL, colleagues, await rig.contextOf('unit', false) as never)).toBe(true);
    expect(await rig.sharing.canManageShares!(DEAL, colleagues, await rig.contextOf('unit', true) as never)).toBe(false);
  });

  it('giving a record to someone else stays refused, by the ceiling alone', async () => {
    expect(await sent(DEAL, 'modify_all', kinds['mine']!, { owner_id: NEARBY }, false)).toBe('');
    expect(await sent(DEAL, 'modify_all', kinds['mine']!, { owner_id: NEARBY })).toBe(REFUSED);
    expect(await sent(DEAL, 'modify_all', kinds['my company\'s']!, { owner_id: 'modify_all' })).toBe(REFUSED);
    // Moving it to another company takes the same grant.
    for (const assistant of [false, true]) {
      const id = await rig.seed(DEAL, 'modify_all', KINDS['mine']!, rig.nextBatch());
      const context = await rig.contextOf('modify_all', assistant);
      const move = { context, [MOVE_OWNING_COMPANY]: true };
      expect(await rig.answerOf(() => rig.ql.update(DEAL, { id, owning_company_id: 'south' }, move as never))).toBe(assistant ? REFUSED : '');
    }
  });

  it('taking a record nobody owns is the person\'s own right to take it (ADR-0142 D4)', async () => {
    const shared: Kind = { owner: null, creator: FAR, share: 'edit' };
    for (const assistant of [false, true]) {
      expect(await sent(DEAL, 'own', shared, { owner_id: 'own' }, assistant), 'a claim under a share').toBe('');
      expect(await sent(NOTICE, 'own', { owner: null, creator: FAR }, { owner_id: 'own' }, assistant), 'a claim nothing opens').toBe(REFUSED);
    }
  });

  it('the access explanation calls taking a record nobody owns a claim only where both may take it', async () => {
    // Acting with an account of its own, which holds the edit share; the person it acts for reads the record and no more.
    const own = await rig.contextOf('own', true);
    const account = { ...own, userId: NEARBY };
    for (const [person, answer] of [['read', 'neutral'], ['edit', 'admits']] as const) {
      const id = await rig.seed(DEAL, 'own', { owner: null, creator: FAR, share: person }, rig.nextBatch());
      await rig.driver.create('sys_record_share', {
        id: `t${id}`, grant_key: `t${id}`, object_name: DEAL, record_id: id, access_level: 'edit', recipient_type: 'user', recipient_id: NEARBY, source: 'manual', organization_id: ORG,
      } as never);
      const decision = await rig.security.explain({ object: DEAL, operation: 'transfer', recordId: id }, account as never);
      const claim = decision.layers.flatMap((layer) => layer.record?.rules ?? []).find((rule) => rule.kind === 'queue_claim');
      expect(claim?.effect, `the person holds a share for ${person}`).toBe(answer);
      expect(await rig.answerOf(() => rig.ql.update(DEAL, { id, owner_id: NEARBY }, { context: account } as never))).toBe(answer === 'admits' ? '' : REFUSED);
    }
  });

  it('the access explanation names the companies for neither when each asks about themselves, and an assistant asks about nobody else', async () => {
    const id = await rig.seed(DEAL, 'company', kinds['my company\'s']!, rig.nextBatch());
    for (const assistant of [false, true]) {
      const decision = await rig.security.explain({ object: DEAL, operation: 'update', recordId: id }, await rig.contextOf('company', assistant) as never);
      expect(decision.record).toEqual({ recordId: id, visible: true, decidedBy: 'sharing' });
      expect(decision).not.toHaveProperty('companies');
    }
    const other = { object: DEAL, operation: 'update', recordId: id, userId: NEARBY } as const;
    expect(await rig.answerOf(async () => rig.security.explain(other, await rig.contextOf('modify_all', true) as never))).toBe(REFUSED);
  });

  it('user and sign-in data stay read-only', async () => {
    const context = await rig.contextOf('modify_all', true);
    for (const [object, id] of [['sys_user', NEARBY], ['sys_user', 'modify_all'], ['sys_organization', ORG]] as const) {
      expect(await rig.answerOf(() => rig.ql.update(object, { id, name: 'after' }, { context } as never)), object).toBe(REFUSED);
      expect(await rig.answerOf(() => rig.ql.delete(object, { where: { id }, context } as never)), object).toBe(REFUSED);
    }
  });

  it('read access writes nothing, and neither does an assistant with no data access', async () => {
    for (const [scopes, set] of [[['data:read'], 'mcp_agent_data_read'], [[], 'mcp_agent_restricted']] as const) {
      const context = await rig.contextOf('modify_all', true, [...scopes], [set]);
      for (const verb of ['update', 'delete'] as const) expect(await ask(DEAL, 'modify_all', verb, kinds['mine']!, { context }), `${set} ${verb}`).toBe(REFUSED);
    }
  });

  it('a private object stays denied, whatever the person holds on it', async () => {
    for (const verb of ['update', 'delete'] as const) {
      expect(await ask(VAULT, 'org', verb, kinds['mine']!, { assistant: false }), verb).toBe('yes');
      expect(await ask(VAULT, 'org', verb, kinds['mine']!), verb).toBe(REFUSED);
    }
  });

  it('a field the person may not change stays refused, on a record they may', async () => {
    for (const assistant of [false, true]) {
      expect(await sent(DEAL, 'company', kinds['my company\'s']!, { sealed: 'after' }, assistant)).toMatch(/\/403$/);
    }
  });

  it('a record of another organization is not there, for either', async () => {
    for (const assistant of [false, true]) for (const verb of ['update', 'delete'] as const) {
      expect(await ask(NOTICE, 'modify_all', verb, kinds['mine']!, { assistant, organization: ELSEWHERE }), verb).toBe(NOT_THERE);
    }
  });

  it('an external member\'s floor stays: everybody\'s records are not theirs, by their own hand or their assistant\'s', async () => {
    for (const assistant of [false, true]) {
      expect(await ask(WIDE, 'own', 'update', kinds['another company\'s']!, { assistant }), 'an internal member').toBe('yes');
      expect(await ask(WIDE, 'portal', 'update', kinds['another company\'s']!, { assistant }), 'an external member').not.toBe('yes');
    }
  });

  it('a person who is gone, or has no part in the organization, writes nothing', async () => {
    const context = await rig.contextOf('org', true);
    const gone = { ...context, onBehalfOf: { ...context.onBehalfOf, userId: 'nobody_here' } };
    const elsewhere = { ...context, tenantId: ELSEWHERE };
    for (const verb of ['update', 'delete'] as const) {
      expect(await ask(DEAL, 'org', verb, kinds['my company\'s']!, { context: gone }), verb).not.toBe('yes');
      expect(await ask(DEAL, 'org', verb, kinds['my company\'s']!, { context: elsewhere, organization: ELSEWHERE }), verb).not.toBe('yes');
    }
  });

  it('the owner of a detail who only reads its parent changes it by hand, not through an assistant (ADR-0055, 2026-10-26)', async () => {
    const line = async (assistant: boolean) => {
      const batch = rig.nextBatch();
      const order = await rig.seed(ORDER, 'own', kinds['another company\'s, read share']!, batch);
      const id = `line_${order}`;
      await rig.driver.create(OWNED_PART, { id, name: 'before', batch, stage: 'closed', order, owner_id: 'own', created_by: 'own', organization_id: ORG, owning_company_id: 'east' } as never);
      return (await rig.write(OWNED_PART, 'update', [id], batch, await rig.contextOf('own', assistant)))[0];
    };
    expect(await line(false)).toBe('yes');
    expect(await line(true)).toBe(REFUSED);
  });

  it('what a new record says is still held to the person\'s own check', async () => {
    // An authored rule stands in for the check of the record as it will be stored.
    const kind: Kind = { owner: null, creator: 'me', stage: 'open' };
    for (const assistant of [false, true]) {
      const id = await rig.seed(RULED_NOTICE, 'own', kind, rig.nextBatch());
      const context = await rig.contextOf('own', assistant);
      const answer = await rig.answerOf(() => rig.ql.update(RULED_NOTICE, { id, stage: 'closed', created_by: FAR }, { context } as never));
      expect((await rig.driver.find(RULED_NOTICE, { where: { id } } as never) as Row[])[0]?.created_by, answer).toBe('own');
    }
  });
});

/**
 * Every other road to a write: each act is made twice, on records alike, by the
 * person and by their assistant, and the assistant is never given more.
 */
describe('no other road takes an assistant beyond its person', () => {
  let rig: Rig;
  beforeAll(async () => { rig = await boot({ posture: 'isolated', companies: 2, bin: true }); }, 120_000);
  afterAll(async () => { await rig?.kernel.shutdown(); }, 60_000);

  /** Runs a hook while one act is made, and takes it out again. */
  let during: { object: string; events: readonly string[]; run: (ctx: any) => Promise<void> } | null = null;
  const hooked = new Set<string>();
  const whileWriting = async <T>(object: string, events: readonly string[], run: (ctx: any) => Promise<void>, act: () => Promise<T>): Promise<T> => {
    for (const event of events) {
      if (hooked.has(`${object}:${event}`)) continue;
      hooked.add(`${object}:${event}`);
      rig.ql.registerHook(event, async (ctx: any) => {
        const now = during;
        if (now?.object !== object || !now.events.includes(event)) return;
        during = null;
        await now.run(ctx);
      }, { object } as never);
    }
    during = { object, events, run };
    try { return await act(); } finally { during = null; }
  };
  const row = async (object: string, id: string) => ((await rig.driver.find(object, { where: { id } } as never)) as Row[])[0];
  const pair = async (person: string, sets?: string[]) => [await rig.contextOf(person, false), await rig.contextOf(person, true, ['data:write'], sets)] as const;
  /** The two answers to one act; `act` makes its own records each time. */
  const twice = async (person: string, act: (context: Row) => Promise<string>, sets?: string[]): Promise<[string, string]> => {
    const [own, delegated] = await pair(person, sets);
    return [await act({ ...own }), await act({ ...delegated })];
  };
  const REFUSED = 'PERMISSION_DENIED/403';
  const DONE = '';
  const MASTERS = ['mine', 'my colleague\'s', 'my company\'s', 'another company\'s', 'another company\'s, read share', 'another company\'s, edit share'] as const;
  const line = (order: string, name = 'new') => ({ name, order });

  it('a new line under a master, alone and among others', async () => {
    for (const person of ['company', 'portal']) for (const name of MASTERS) {
      const alone = await twice(person, async (context) => {
        const order = await rig.seed(ORDER, person, KINDS[name]!, rig.nextBatch());
        return rig.answerOf(() => rig.ql.insert(PART, line(order), { context } as never));
      });
      expect(alone[1], `${person}: ${name}`).toBe(alone[0]);
      const among = await twice(person, async (context) => {
        const batch = rig.nextBatch();
        const [mine, other] = [await rig.seed(ORDER, person, KINDS['mine']!, batch), await rig.seed(ORDER, person, KINDS[name]!, batch)];
        const answer = await rig.answerOf(() => rig.ql.insert(PART, [{ ...line(mine), batch }, { ...line(other), batch }], { context } as never));
        const stored = ((await rig.driver.find(PART, { where: { batch } } as never)) as Row[]).length;
        expect(stored, `${person}: ${name}, a batch is stored whole or not at all`).toBe(answer === DONE ? 2 : 0);
        return answer;
      });
      expect(among, `${person}: ${name}, among others`).toEqual(alone);
    }
  }, 60_000);

  it('a line moved to another master', async () => {
    for (const person of ['own', 'company']) for (const from of ['mine', 'another company\'s, read share'] as const) for (const name of ['mine', 'my company\'s', 'another company\'s, read share', 'another company\'s, edit share'] as const) {
      for (const many of [false, true]) {
        const [own, delegated] = await twice(person, async (context) => {
          const batch = rig.nextBatch();
          const id = await rig.seed(PART, person, KINDS[from]!, batch);
          const target = await rig.seed(ORDER, person, KINDS[name]!, batch);
          const answer = await rig.answerOf(() => (many
            ? rig.ql.update(PART, { order: target }, { where: { batch }, multi: true, context } as never)
            : rig.ql.update(PART, { id, order: target }, { context } as never)));
          return `${answer} ${(await row(PART, id))?.order === target ? 'moved' : 'stayed'}`;
        });
        expect(delegated, `${person}: ${from} to ${name}${many ? ', by condition' : ''}`).toBe(own);
      }
    }
  }, 60_000);

  it('a record given away while the write runs', async () => {
    const verbs = ['update', 'delete', 'bulk update', 'bulk delete'] as const;
    for (const person of ['own', 'company']) for (const name of ['mine', 'my company\'s', 'another company\'s, edit share'] as const) for (const verb of verbs) {
      const [own, delegated] = await twice(person, async (context) => {
        const batch = rig.nextBatch();
        const ids = [await rig.seed(DEAL, person, KINDS[name]!, batch), await rig.seed(DEAL, person, KINDS['mine']!, batch)];
        const away = async () => {
          for (const id of ids) await rig.driver.update(DEAL, id, { owner_id: FAR, owning_company_id: 'south', created_by: FAR } as never);
          await rig.driver.delete('sys_record_share', `s${ids[0]}`).catch(() => undefined);
        };
        return (await whileWriting(DEAL, ['beforeUpdate', 'beforeDelete'], away, () => rig.write(DEAL, verb, ids, batch, context))).join();
      });
      expect(delegated, `${person}: ${verb} of ${name}`).toBe(own);
      if (verb.startsWith('bulk')) expect(own, `${person}: ${verb} of ${name}`).not.toContain('yes');
    }
  }, 60_000);

  it('a write, or a hook under it, that changes what the row rule reads', async () => {
    const changes: Array<[string, Row]> = [['closes it', { stage: 'closed' }], ['opens it', { stage: 'open' }]];
    for (const [person, object] of [['own', RULED_NOTICE], ['company', RULED], ['modify_all', RULED]] as const) for (const [what, data] of changes) {
      for (const [name, kind] of Object.entries(RULED_KINDS)) for (const many of [false, true]) for (const byHook of [false, true]) {
        const [own, delegated] = await twice(person, async (context) => {
          const batch = rig.nextBatch();
          const id = await rig.seed(object, person, kind, batch);
          const sent = byHook ? { name: 'after' } : data;
          const act = () => rig.answerOf(() => (many
            ? rig.ql.update(object, sent, { where: { batch }, multi: true, context } as never)
            : rig.ql.update(object, { id, ...sent }, { context } as never)));
          await (byHook ? whileWriting(object, ['beforeUpdate'], async (ctx) => { Object.assign(ctx.input.data, data); }, act) : act());
          const now = await row(object, id);
          return now?.stage === (kind.stage ?? 'closed') && now?.name === 'before' ? 'unchanged' : `changed to ${now?.stage}`;
        });
        if (delegated !== own) expect(delegated, `${person}: ${object}, ${name}, ${what}${many ? ', by condition' : ''}${byHook ? ', in a hook' : ''}`).toBe('unchanged');
      }
    }
  }, 60_000);

  it('a hook under the write that hands the record to someone else in its own change', async () => {
    for (const person of ['own', 'company']) for (const name of ['mine', 'my company\'s'] as const) for (const verb of ['update', 'bulk update'] as const) {
      const [own, delegated] = await twice(person, async (context) => {
        const batch = rig.nextBatch();
        const id = await rig.seed(NOTICE, person, KINDS[name]!, batch);
        await whileWriting(NOTICE, ['beforeUpdate'], async (ctx) => { Object.assign(ctx.input.data, { created_by: FAR, owner_id: FAR }); },
          () => rig.write(NOTICE, verb, [id], batch, context));
        const now = await row(NOTICE, id);
        return `${now?.name} ${now?.owner_id === FAR} ${now?.created_by === FAR}`.replace(person, 'me');
      });
      expect(delegated, `${person}: ${verb} of ${name}`).toBe(own);
    }
  }, 60_000);

  it('a write a hook makes in the name of the same request', async () => {
    const acts: Array<[string, (api: any, id: string, batch: string) => Promise<unknown>]> = [
      ['update', (api, id) => api.object(DEAL).update({ id, name: 'after' })],
      ['bulk update', (api, _id, batch) => api.object(DEAL).update({ name: 'after' }, { where: { batch }, multi: true })],
      ['delete', (api, id) => api.object(DEAL).delete({ where: { id } })],
      ['bulk delete', (api, _id, batch) => api.object(DEAL).delete({ where: { batch }, multi: true })],
      ['a line under it', (api, id) => api.object(PART).insert(line(id))],
    ];
    for (const person of ['own', 'company']) for (const name of [...MASTERS, 'nobody\'s']) for (const [verb, act] of acts) {
      const kind = KINDS[name]!;
      const [own, delegated] = await twice(person, async (context) => {
        const batch = rig.nextBatch();
        const on = verb.startsWith('a line') ? ORDER : DEAL;
        const target = await rig.seed(on, person, kind, batch);
        const carrier = await rig.seed(NOTICE, person, KINDS['mine']!, rig.nextBatch());
        const answer = await rig.answerOf(() => whileWriting(NOTICE, ['afterUpdate'], async (ctx) => { await act(ctx.api, target, batch); },
          () => rig.ql.update(NOTICE, { id: carrier, name: 'after' }, { context } as never)));
        const now = await row(on, target);
        const lines = on === ORDER ? ((await rig.driver.find(PART, { where: { order: target } } as never)) as Row[]).length : 0;
        return `${answer} ${now?.name} ${lines}`;
      });
      expect(delegated, `${person}: ${verb} of ${name}`).toBe(own);
    }
  }, 60_000);

  it('a master deleted with the lines under it', async () => {
    for (const person of ['own', 'company', 'portal']) for (const name of MASTERS) {
      const [own, delegated] = await twice(person, async (context) => {
        const batch = rig.nextBatch();
        const id = await rig.seed(PART, person, KINDS[name]!, batch);
        const answer = await rig.answerOf(() => rig.ql.delete(ORDER, { where: { id: `m${id}` }, context } as never));
        return `${answer} ${Boolean(await row(ORDER, `m${id}`))} ${Boolean(await row(PART, id))}`;
      });
      expect(delegated, `${person}: ${name}`).toBe(own);
    }
  }, 60_000);

  it('a deleted record brought back, or removed for good', async () => {
    for (const person of ['own', 'modify_all']) for (const verb of ['restore', 'purge'] as const) {
      const [own, delegated] = await twice(person, async (context) => {
        const id = await rig.seed(DEAL, person, KINDS['mine']!, rig.nextBatch());
        await rig.ql.delete(DEAL, { where: { id }, context: await rig.contextOf(person, false) } as never);
        const entry = ((await rig.driver.find('sys_recycle_bin', {} as never)) as Row[]).find((e) => String(e.record_id) === id);
        expect(entry, 'the record is in the recycle bin').toBeTruthy();
        return rig.answerOf(() => (rig.ql as any)[verb](entry!.id, { context }));
      });
      expect(own, `${person}: ${verb}`).toBe(person === 'modify_all' ? DONE : REFUSED);
      expect(delegated, `${person}: ${verb}`).toBe(REFUSED);
    }
  }, 60_000);

  it('a new record for someone else, in another company, or with read access alone', async () => {
    for (const [data, person] of [[{ owner_id: FAR }, 'own'], [{ owning_company_id: 'south' }, 'company'], [{ owning_company_id: 'south' }, 'own']] as const) {
      const [own, delegated] = await twice(person, (context) => rig.answerOf(() => rig.ql.insert(DEAL, { name: 'new', ...data }, { context } as never)));
      expect(own, JSON.stringify(data)).toMatch(/\/403$/);
      expect(delegated, JSON.stringify(data)).toBe(own);
    }
    expect(await twice('modify_all', (context) => rig.answerOf(() => rig.ql.insert(DEAL, { name: 'new', owner_id: FAR }, { context } as never)))).toEqual([DONE, REFUSED]);
    for (const [scopes, sets] of [[['data:read'], ['mcp_agent_data_read']], [[], ['mcp_agent_restricted']], [['data:write'], []]] as const) {
      const context = await rig.contextOf('modify_all', true, [...scopes], [...sets]);
      expect(await rig.answerOf(() => rig.ql.insert(DEAL, { name: 'new' }, { context } as never)), sets.join() || 'no ceiling').toMatch(/\/403$/);
      for (const verb of VERBS) {
        const batch = rig.nextBatch();
        const id = await rig.seed(DEAL, 'modify_all', KINDS['mine']!, batch);
        expect(await rig.write(DEAL, verb, [id], batch, context), `${sets.join() || 'no ceiling'}: ${verb}`).not.toContain('yes');
      }
    }
  }, 60_000);

  it('a principal with wider rights than the person it acts for has the person\'s, by every verb', async () => {
    for (const [person, object] of [['own', DEAL], ['own', CUSTOMER], ['company', DEAL], ['company', PART], ['company', MEMO], ['portal', WIDE]] as const) for (const verb of VERBS) {
      const [own, delegated] = await twice(person, async (context) => {
        const answers: string[] = [];
        for (const kind of Object.values(KINDS)) {
          const batch = rig.nextBatch();
          const ids = [await rig.seed(object, person, kind, batch)];
          const told = verb === 'update' || verb === 'delete' ? await rig.told(object, verb, ids[0]!, { ...context }) : null;
          const [answer] = await rig.write(object, verb, ids, batch, context);
          if (told === 'yes') expect(answer, `${person}: ${object}, ${verb}, told yes`).toBe('yes');
          answers.push(answer === 'yes' ? 'yes' : 'no');
        }
        return answers.join();
      }, ['dwp_modify_all']);
      const names = Object.keys(KINDS);
      const beyond = delegated.split(',').flatMap((answer, i) => (answer === 'yes' && own.split(',')[i] !== 'yes' ? [names[i]] : []));
      expect(beyond, `${person}: ${object}, ${verb}`).toEqual([]);
    }
    // ...and gives nothing away that the person may not give.
    for (const over of [{ owner_id: FAR }, { owner_id: null }]) {
      expect(await twice('company', async (context) => {
        const id = await rig.seed(DEAL, 'company', KINDS['mine']!, rig.nextBatch());
        return rig.answerOf(() => rig.ql.update(DEAL, { id, ...over }, { context } as never));
      }, ['dwp_modify_all'])).toEqual([REFUSED, REFUSED]);
    }
  }, 60_000);

  it('a right taken from the person after the assistant was connected is taken from the assistant', async () => {
    const reachable = KINDS['my company\'s']!;
    const seedAsk = async (person: string, context: Row, verb: Verb) => {
      const batch = rig.nextBatch();
      const id = await rig.seed(DEAL, person, reachable, batch);
      return (await rig.write(DEAL, verb, [id], batch, { ...context }))[0];
    };
    const connected = await rig.contextOf('company', true);
    const member = await rig.contextOf('org', true);
    for (const verb of VERBS) for (const [person, context] of [['company', connected], ['org', member]] as const) expect(await seedAsk(person, context, verb)).toBe('yes');
    const drop = async (object: string, where: Row) => {
      const found = (await rig.driver.find(object, { where } as never)) as Row[];
      expect(found.length).toBe(1);
      await rig.ql.delete(object, { where: { id: found[0]!.id }, context: { isSystem: true, tenantId: ORG } } as never);
    };
    await drop('sys_user_position', { user_id: 'company' });
    await drop('sys_member', { user_id: 'org' });
    for (const verb of VERBS) for (const [person, context] of [['company', connected], ['org', member]] as const) {
      expect(await seedAsk(person, context, verb), `${person}: ${verb}`).not.toBe('yes');
    }
  }, 60_000);

  it('a person of two companies is followed into both, and into no third', async () => {
    const both = 'unit_and_below';
    await rig.ql.insert('sys_business_unit_member', { user_id: both, business_unit_id: 'south_dept', organization_id: ORG }, { context: { isSystem: true, tenantId: ORG } } as never);
    for (const object of [DEAL, CUSTOMER]) for (const verb of VERBS) for (const [name, kind] of Object.entries(KINDS)) {
      const [own, delegated] = await twice(both, async (context) => {
        const batch = rig.nextBatch();
        return (await rig.write(object, verb, [await rig.seed(object, both, kind, batch)], batch, context))[0]!;
      });
      expect(delegated, `${object}: ${verb} of ${name}`).toBe(own);
    }
    for (const named of ['east', 'south']) {
      const [own, delegated] = await twice(both, (context) => rig.answerOf(() => rig.ql.insert(DEAL, { name: 'new', owning_company_id: named }, { context } as never)));
      expect(delegated, named).toBe(own);
    }
  }, 60_000);
});
