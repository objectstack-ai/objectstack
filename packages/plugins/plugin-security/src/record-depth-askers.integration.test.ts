// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 D1 · ADR-0090 Addendum] A record depth is read post by post: a unit
 * depth applies in the unit the post is anchored to, or in the person's own
 * units for a post without one; `own_and_reports` stands beside another post's
 * unit depth; a write depth counts where its own post, a direct grant or the
 * `everyone` baseline grants a write. Every door
 * that turns a depth into rows answers by that one rule: the engine's reads and
 * by-id writes, the read filter other services compose, the parent check of a
 * detail write, a record's writability answer, share management, the
 * explainer, and each of them on behalf of the person.
 *
 * A real engine, the real security and sharing services, and this suite's own
 * hierarchy-scope resolver, which answers each leg from a fixed unit tree and
 * manager chain. A door that loses the legs reaches other people's rows and
 * misses the ones it should reach.
 *
 * Pat leads the east subtree and views the west unit; Pat's own unit is home.
 * Lee leads without a unit and views the west unit; Lee's own unit is home too.
 * Gil leads the east subtree and heads the people below him, Rita. Kim leads
 * the east subtree and holds, in the west unit, a post that states an
 * organization-wide write depth and grants no write. Dot holds, in the west
 * unit, a post that states a unit write depth and grants no write, and the
 * edit grant directly. Una holds, in the west unit, a post that states a unit
 * read depth and grants no read, and the read grant directly; Uma holds that
 * post alone.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { contextOfUserGrants, resolveUserAuthzGrants } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingService, buildSharingMiddleware, SysRecordShare } from '@objectstack/plugin-sharing';
import type { HierarchyDepthLeg, HierarchyScopeContext, IHierarchyScopeResolver } from '@objectstack/spec/contracts';
import { PermissionSetSchema, type ExplainDecision } from '@objectstack/spec/security';
import { SysBusinessUnit, SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { SecurityPlugin } from './security-plugin.js';
import { wireEngineSecuritySource } from './engine-security-source.testkit.js';

const SYS = { context: { isSystem: true } } as never;
const ORG = 'org_rd';
const ACCOUNT = 'qa_rd_account';
const CONTACT = 'qa_rd_contact';

const PEOPLE: Record<string, string[]> = { bu_east: ['eve'], bu_east_1: ['ed'], bu_west: ['wes'], bu_home: ['hana'] };
const SUBTREE: Record<string, string[]> = {
  bu_top: ['bu_top', 'bu_east', 'bu_east_1', 'bu_west'], bu_east: ['bu_east', 'bu_east_1'], bu_east_1: ['bu_east_1'], bu_west: ['bu_west'], bu_home: ['bu_home'],
};
const OWN_UNITS: Record<string, string[]> = { pat: ['bu_home'], lee: ['bu_home'], dot: ['bu_home'] };
/** Everyone below each person on the manager chain. */
const REPORTS: Record<string, string[]> = { gil: ['rita'] };
const HOLDERS = ['pat', 'lee', 'gil', 'kim', 'dot', 'max', 'ros', 'cam', 'una', 'uma'];
const OWNERS = ['dot', 'ed', 'eve', 'gil', 'hana', 'kim', 'lee', 'nora', 'pat', 'rita', 'wes'];

/** The person, and everyone each leg answers. */
function ownersOver(userId: string, legs: readonly HierarchyDepthLeg[]): string[] {
  const owners = new Set([userId]);
  for (const leg of legs) {
    if (!('units' in leg)) {
      for (const p of REPORTS[userId] ?? []) owners.add(p);
      continue;
    }
    for (const unit of leg.units ?? OWN_UNITS[userId] ?? []) {
      for (const u of leg.scope === 'unit_and_below' ? SUBTREE[unit] ?? [] : [unit]) for (const p of PEOPLE[u] ?? []) owners.add(p);
    }
  }
  return [...owners];
}
const legOver = (scope: string, units: string[] | null): HierarchyDepthLeg =>
  (scope === 'own_and_reports' ? { scope } : { scope: scope as 'unit' | 'unit_and_below', units });

let calls: Array<{ ctx: HierarchyScopeContext; scope: string }> = [];
const legResolver: IHierarchyScopeResolver = {
  appliesDepthLegs: true,
  async resolveOwnerIds(ctx, scope) {
    calls.push({ ctx, scope });
    return ownersOver(ctx.userId, ctx.depthLegs ?? [legOver(scope, null)]);
  },
};
/** A resolver that does not apply `depthLegs`: every call is answered as the contract states for one without them. */
const scopeResolver: IHierarchyScopeResolver = {
  async resolveOwnerIds(ctx, scope) {
    const rows = await engine.find('sys_user_position', { where: { user_id: ctx.userId }, ...(SYS as object) } as never) as Array<{ business_unit_id?: string | null }>;
    const anchors = rows.flatMap((row) => row.business_unit_id ?? []);
    return ownersOver(ctx.userId, [legOver(scope, anchors.length > 0 ? anchors : null)]);
  },
};
let resolver: IHierarchyScopeResolver | null = legResolver;

const crud = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const SETS = [
  { name: 'qa_rd_lead', objects: { [ACCOUNT]: { ...crud, readScope: 'unit_and_below', writeScope: 'unit_and_below' }, [CONTACT]: crud } },
  { name: 'qa_rd_view', objects: { [ACCOUNT]: { ...crud, readScope: 'unit', writeScope: 'own' }, [CONTACT]: crud } },
  { name: 'qa_rd_head', objects: { [ACCOUNT]: { ...crud, readScope: 'own_and_reports', writeScope: 'own_and_reports' }, [CONTACT]: crud } },
  { name: 'qa_rd_claim', objects: { [ACCOUNT]: { allowRead: true, readScope: 'unit', writeScope: 'org' }, [CONTACT]: crud } },
  { name: 'qa_rd_review', objects: { [ACCOUNT]: { allowRead: true, readScope: 'unit_and_below', writeScope: 'unit_and_below' }, [CONTACT]: crud } },
  { name: 'qa_rd_manage', objects: { [ACCOUNT]: { ...crud, readScope: 'unit', writeScope: 'unit' } } },
  { name: 'qa_rd_edit', objects: { [ACCOUNT]: { ...crud, allowDelete: false, readScope: 'unit', writeScope: 'unit' } } },
  { name: 'qa_rd_scope', objects: { [ACCOUNT]: { readScope: 'unit' } } },
  { name: 'qa_rd_agent', objects: { [ACCOUNT]: crud, [CONTACT]: crud } },
].map((set) => PermissionSetSchema.parse(set));
const POSITIONS = [
  { name: 'qa_rd_lead', label: 'Lead', permissionSets: ['qa_rd_lead'] },
  { name: 'qa_rd_viewer', label: 'Viewer', permissionSets: ['qa_rd_view'] },
  { name: 'qa_rd_head', label: 'Head', permissionSets: ['qa_rd_head'] },
  { name: 'qa_rd_claimant', label: 'Claimant', permissionSets: ['qa_rd_claim'] },
  { name: 'qa_rd_reviewer', label: 'Reviewer', permissionSets: ['qa_rd_review'] },
  { name: 'qa_rd_manager', label: 'Manager', permissionSets: ['qa_rd_manage'] },
  { name: 'qa_rd_editor', label: 'Editor', permissionSets: ['qa_rd_edit'] },
  { name: 'qa_rd_scoped', label: 'Scoped', permissionSets: ['qa_rd_scope'] },
  { name: 'qa_rd_lead_two', label: 'Lead, second unit', permissionSets: ['qa_rd_lead'] },
];

let engine: ObjectQL;
let sharing: SharingService;
let security: {
  getReadFilter: (object: string, ctx: unknown) => Promise<Record<string, unknown> | null | undefined>;
  getRecordFieldAccess: (object: string, id: string, ctx: unknown) => Promise<{ writable: boolean } | null>;
  resolveWriteDepth: (object: string, ctx: unknown) => Promise<unknown>;
  resolveWriteScope: (object: string, ctx: unknown) => Promise<unknown>;
  explain: (request: Record<string, unknown>, ctx: unknown) => Promise<ExplainDecision>;
};

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.record-depth', name: 'Record depth by unit', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [
      SysUserPosition, SysUserPermissionSet, SysOrganization, SysUser, SysMember, SysBusinessUnit, SysRecordShare,
      {
        name: ACCOUNT, label: 'Account', sharingModel: 'private', tenancy: { enabled: false },
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true }, name: { name: 'name', type: 'text' }, owner_id: { name: 'owner_id', type: 'text' },
        },
      },
      {
        name: CONTACT, label: 'Contact', sharingModel: 'controlled_by_parent', tenancy: { enabled: false },
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true }, name: { name: 'name', type: 'text' },
          account: { name: 'account', type: 'master_detail', reference: ACCOUNT, required: true },
        },
      },
    ],
  } as never);
  await engine.syncSchemas();

  const insert = (object: string, rows: unknown) =>
    (engine as unknown as { insert: (o: string, r: unknown, x: never) => Promise<unknown> }).insert(object, rows, SYS);
  await insert('sys_organization', [{ id: ORG, name: 'Org', slug: 'org-rd' }]);
  await insert('sys_user', [...new Set([...OWNERS, ...HOLDERS, 'bot'])].map((id) => ({ id, name: id, email: `${id}@example.test` })));
  await insert('sys_member', HOLDERS.map((id) => ({ id: `m_${id}`, user_id: id, organization_id: ORG, role: 'member' })));
  await insert('sys_business_unit', Object.keys(SUBTREE).map((id) => ({ id, name: `Unit ${id}`, organization_id: ORG })));
  const post = (user_id: string, position: string, business_unit_id: string | null) =>
    ({ id: `p_${user_id}_${position}`, user_id, position, business_unit_id, organization_id: ORG });
  await insert('sys_user_position', [
    post('pat', 'qa_rd_lead', 'bu_east'), post('pat', 'qa_rd_viewer', 'bu_west'),
    post('lee', 'qa_rd_lead', null), post('lee', 'qa_rd_viewer', 'bu_west'),
    post('gil', 'qa_rd_lead', 'bu_east'), post('gil', 'qa_rd_head', 'bu_west'),
    post('kim', 'qa_rd_lead', 'bu_east'), post('kim', 'qa_rd_claimant', 'bu_west'),
    post('dot', 'qa_rd_reviewer', 'bu_west'),
    post('max', 'qa_rd_manager', 'bu_east'), post('max', 'qa_rd_editor', 'bu_west'),
    post('ros', 'qa_rd_lead', null), post('ros', 'qa_rd_viewer', 'bu_west'),
    post('cam', 'qa_rd_lead', 'bu_east_1'), post('cam', 'qa_rd_viewer', 'bu_west'),
    post('una', 'qa_rd_scoped', 'bu_west'), post('uma', 'qa_rd_scoped', 'bu_west'),
  ]);
  await insert('sys_user_permission_set', ['dot', 'una'].map((user_id) => ({ id: `g_${user_id}`, user_id, permission_set: 'qa_rd_agent', organization_id: ORG })));
  await insert(ACCOUNT, OWNERS.map((owner) => ({ id: `a_${owner}`, name: owner, owner_id: owner })));

  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? SETS.find((s) => s.name === name) : type === 'position' ? POSITIONS.find((p) => p.name === name) : engine.getSchema(name)) ?? null,
      list: async (type: string) => (type === 'permission' ? SETS : type === 'position' ? POSITIONS : []),
    },
    get sharing() { return sharing; },
  };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    hook: () => undefined,
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: null, defaultPermissionSets: SETS } as never);
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  wireEngineSecuritySource(engine, () => plugin);
  security = services.security as typeof security;
  sharing = new SharingService({
    engine: engine as never, securityService: () => security as never, hierarchyResolver: () => resolver, tenancy: () => ({ posture: 'single' }),
  });
  engine.registerMiddleware(buildSharingMiddleware(sharing, ctx.logger) as never, { object: '*' });
  sharing.byIdWriteGateInstalled = true;
});
afterAll(async () => { try { await engine?.destroy(); } catch { /* noop */ } });
beforeEach(() => { calls = []; resolver = legResolver; });

/** The context the person's own request carries. */
async function requestOf(userId: string): Promise<Record<string, unknown>> {
  const grants = await resolveUserAuthzGrants(engine, userId, { tenantId: ORG });
  return { ...contextOfUserGrants(userId, grants), tenantId: ORG };
}
/** An agent acting for the person, under a ceiling that states no depth. */
const agentFor = (userId: string) =>
  ({ userId: 'bot', principalKind: 'agent', onBehalfOf: { userId, principalKind: 'human' }, tenantId: ORG, positions: [], permissions: ['qa_rd_agent'] });

const owners = (rows: unknown) => (rows as Array<{ owner_id: string }>).map((r) => r.owner_id).sort();
const reads = async (context: unknown) => owners(await engine.find(ACCOUNT, { fields: ['owner_id'], context } as never));
const allowed = async (ask: (id: string, owner: string) => Promise<unknown>) => {
  const out: string[] = [];
  for (const owner of OWNERS) if (await ask(`a_${owner}`, owner)) out.push(owner);
  return out;
};
const succeeds = async (run: () => Promise<unknown>) => { try { await run(); return true; } catch { return false; } };
const edits = (context: unknown) =>
  allowed((id, owner) => succeeds(() => engine.update(ACCOUNT, { id, name: owner }, { context } as never)));

const EAST_SUBTREE = "'unit_and_below' in Unit bu_east";
const WEST = "'unit' in Unit bu_west";
const EXPECTED: Record<string, { reads: string[]; writes: string[]; readLegs: string[]; writeLegs: HierarchyDepthLeg[] }> = {
  pat: { reads: ['ed', 'eve', 'pat', 'wes'], writes: ['ed', 'eve', 'pat'], readLegs: [WEST, EAST_SUBTREE], writeLegs: [{ scope: 'unit_and_below', units: ['bu_east'] }] },
  lee: { reads: ['hana', 'lee', 'wes'], writes: ['hana', 'lee'], readLegs: [WEST, "'unit_and_below' in the person's own units"], writeLegs: [{ scope: 'unit_and_below', units: null }] },
  gil: {
    reads: ['ed', 'eve', 'gil', 'rita'], writes: ['ed', 'eve', 'gil', 'rita'], readLegs: ["'own_and_reports' down the manager chain", EAST_SUBTREE],
    writeLegs: [{ scope: 'own_and_reports' }, { scope: 'unit_and_below', units: ['bu_east'] }],
  },
  dot: { reads: ['dot', 'wes'], writes: ['dot', 'wes'], readLegs: ["'unit_and_below' in Unit bu_west"], writeLegs: [{ scope: 'unit_and_below', units: ['bu_west'] }] },
  kim: { reads: ['ed', 'eve', 'kim', 'wes'], writes: ['ed', 'eve', 'kim'], readLegs: [WEST, EAST_SUBTREE], writeLegs: [{ scope: 'unit_and_below', units: ['bu_east'] }] },
};

describe.each(Object.keys(EXPECTED))('%s: a depth is read post by post', (who) => {
  const expected = EXPECTED[who]!;

  it('a read', async () => {
    expect(await reads(await requestOf(who))).toEqual(expected.reads);
    expect(calls).toHaveLength(1);
  });

  it('a by-id write', async () => {
    expect(await edits(await requestOf(who))).toEqual(expected.writes);
  });

  it('the read filter other services compose', async () => {
    const filter = await security.getReadFilter(ACCOUNT, await requestOf(who));
    expect(owners(await engine.find(ACCOUNT, { where: filter, ...(SYS as object) } as never))).toEqual(expected.reads);
  });

  it('a detail written under a parent', async () => {
    const context = await requestOf(who);
    expect(await allowed((id, owner) => succeeds(() =>
      engine.insert(CONTACT, { id: `c_${who}_${owner}`, name: owner, account: id }, { context } as never)))).toEqual(expected.writes);
  });

  it('a record\'s writability answer', async () => {
    const context = await requestOf(who);
    expect(await allowed(async (id) => (await security.getRecordFieldAccess(ACCOUNT, id, context))?.writable)).toEqual(expected.writes);
  });

  it('share management', async () => {
    const context = await requestOf(who);
    expect(await security.resolveWriteDepth(ACCOUNT, context)).toEqual({ scope: 'unit_and_below', legs: expected.writeLegs });
    expect(await security.resolveWriteScope(ACCOUNT, context)).toBe('unit_and_below');
    expect(await allowed((id) => sharing.canManageShares(ACCOUNT, id, context as never))).toEqual(expected.writes);
  });

  it('the explainer: each leg, its units by name, and the row verdicts', async () => {
    const context = await requestOf(who);
    const decision = await security.explain({ object: ACCOUNT, operation: 'read' }, context);
    const detail = decision.layers.find((l) => l.layer === 'depth')!.detail;
    for (const words of expected.readLegs) expect(detail).toContain(words);
    const visible = (operation: string) => allowed(async (recordId) =>
      (await security.explain({ object: ACCOUNT, operation, recordId }, context)).record?.visible);
    expect(await visible('read')).toEqual(expected.reads);
    expect(await visible('update')).toEqual(expected.writes);
  });

  it('a context that does not state the posts of its sets is answered the same', async () => {
    const { permissionSetAddresses: _omitted, ...context } = await requestOf(who);
    expect(await reads(context)).toEqual(expected.reads);
    expect(await edits(context)).toEqual(expected.writes);
  });

  describe('on behalf of the person', () => {
    it('a read and a by-id write', async () => {
      expect(await reads(agentFor(who))).toEqual(expected.reads);
      expect(calls.every((c) => c.ctx.userId === who)).toBe(true);
      expect(await edits(agentFor(who))).toEqual(expected.writes);
    });

    it('the read filter other services compose', async () => {
      const filter = await security.getReadFilter(ACCOUNT, agentFor(who));
      expect(owners(await engine.find(ACCOUNT, { where: filter, ...(SYS as object) } as never))).toEqual(expected.reads);
    });

    it('the explainer', async () => {
      const decision = await security.explain({ object: ACCOUNT, operation: 'read' }, agentFor(who));
      const detail = decision.layers.find((l) => l.layer === 'depth')!.detail;
      for (const words of expected.readLegs) expect(detail).toContain(words);
      expect(await allowed(async (recordId) =>
        (await security.explain({ object: ACCOUNT, operation: 'update', recordId }, agentFor(who))).record?.visible)).toEqual(expected.writes);
    });
  });
});

describe('the explainer says of the units what enforcement does with them', () => {
  // `gil` leads the east unit, and heads people (`own_and_reports`) from a post in the west one.
  const depthOf = async (operation: string) => {
    const context = await requestOf('gil');
    const decision = await security.explain({ object: ACCOUNT, operation }, context);
    return { detail: decision.layers.find((l) => l.layer === 'depth')!.detail, reads: await reads(context) };
  };
  const NAMED = /Unit bu_/;

  it('a resolver that applies the legs: each leg and its units', async () => {
    const { detail, reads: reached } = await depthOf('read');
    expect(detail).toContain("'own_and_reports' down the manager chain; 'unit_and_below' in Unit bu_east.");
    expect(reached).toEqual(['ed', 'eve', 'gil', 'rita']);
  });

  it('a resolver that applies the scope alone: the whole depth over the assignments together, and no leg', async () => {
    resolver = scopeResolver;
    const { detail, reads: reached } = await depthOf('read');
    expect(detail).toContain("'unit_and_below' applies as a whole");
    expect(detail).not.toMatch(NAMED);
    expect(reached).toEqual(['ed', 'eve', 'gil', 'wes']);
  });

  it('no resolver: the depth is applied as own', async () => {
    resolver = null;
    for (const operation of ['read', 'update']) {
      const { detail, reads: reached } = await depthOf(operation);
      expect(detail).toContain("is applied as 'own'");
      expect(detail).not.toContain('assignment BU anchors');
      expect(detail).not.toMatch(NAMED);
      expect(reached).toEqual(['gil']);
    }
  });
});

describe('a read depth on a set that grants no read', () => {
  it('counts in its post\'s unit when another post grants the read, and grants no read by itself', async () => {
    expect(await reads(await requestOf('una'))).toEqual(['wes']);
    expect(await succeeds(async () => reads(await requestOf('uma')))).toBe(false);
  });
});

describe('the write depth is one value for every write', () => {
  it('a manager of the east unit (edit and delete) who edits without delete in the west unit edits and deletes in both', async () => {
    const context = await requestOf('max');
    expect(await security.resolveWriteDepth(ACCOUNT, context)).toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: ['bu_east', 'bu_west'] }] });
    expect(await edits(context)).toEqual(['eve', 'wes']);
    await (engine as any).insert(ACCOUNT, OWNERS.map((owner) => ({ id: `d_${owner}`, name: owner, owner_id: owner })), SYS);
    expect(await allowed((id) => succeeds(() => engine.delete(ACCOUNT, { where: { id: id.replace('a_', 'd_') }, context } as never)))).toEqual(['eve', 'wes']);
  });
});

/**
 * The three ways to give a position's depth where it is needed, taken while the
 * registered resolver does not apply `depthLegs`.
 */
describe('a repair made before the upgrade', () => {
  const ASSIGNMENT = 'sys_user_position';
  const row = (user: string, position: string) => `p_${user}_${position}`;
  const reachUnder = async (which: IHierarchyScopeResolver, who: string) => {
    resolver = which;
    const context = await requestOf(who);
    return { reads: await reads(context), writes: await edits(context) };
  };
  const anchorAt = async (id: string, business_unit_id: string | null) => {
    await engine.update(ASSIGNMENT, { id, business_unit_id }, SYS);
    return () => engine.update(ASSIGNMENT, { id, business_unit_id: id === row('ros', 'qa_rd_lead') ? null : 'bu_east_1' }, SYS);
  };

  it.each([
    ['the unit set on the assignment', 'ros', () => anchorAt(row('ros', 'qa_rd_lead'), 'bu_west')],
    ['the assignment anchored at a common parent', 'cam', () => anchorAt(row('cam', 'qa_rd_lead'), 'bu_top')],
    ['the same position in the other unit', 'cam', async () => {
      const id = row('cam', 'qa_rd_lead_west');
      await (engine as any).insert(ASSIGNMENT, { id, user_id: 'cam', position: 'qa_rd_lead', business_unit_id: 'bu_west', organization_id: ORG }, SYS);
      return () => engine.delete(ASSIGNMENT, { where: { id }, ...(SYS as object) } as never);
    }],
    ['a second position in the other unit', 'cam', async () => {
      const id = row('cam', 'qa_rd_lead_two');
      await (engine as any).insert(ASSIGNMENT, { id, user_id: 'cam', position: 'qa_rd_lead_two', business_unit_id: 'bu_west', organization_id: ORG }, SYS);
      return () => engine.delete(ASSIGNMENT, { where: { id }, ...(SYS as object) } as never);
    }],
  ] as const)('%s takes nothing away, before or after the upgrade', async (_, who, repair) => {
    const before = await reachUnder(scopeResolver, who);
    expect(before.writes).toContain('wes');
    // CONTROL: without the repair, the post read on its own does not write there.
    expect((await reachUnder(legResolver, who)).writes).not.toContain('wes');
    const undo = await repair();
    try {
      for (const which of [scopeResolver, legResolver]) {
        const repaired = await reachUnder(which, who);
        expect(repaired.reads).toEqual(expect.arrayContaining(before.reads));
        expect(repaired.writes).toEqual(expect.arrayContaining(before.writes));
      }
    } finally {
      await undo();
    }
  });

  it('[#44073] one person holds a position once in each unit: a second unit is admitted, the same unit again is refused', async () => {
    const again = { id: 'p_cam_again', user_id: 'cam', position: 'qa_rd_lead', organization_id: ORG };
    expect(await succeeds(() => (engine as any).insert(ASSIGNMENT, { ...again, business_unit_id: 'bu_east_1' }, SYS))).toBe(false);
    expect(await succeeds(async () => {
      await (engine as any).insert(ASSIGNMENT, { ...again, business_unit_id: 'bu_west' }, SYS);
      await engine.delete(ASSIGNMENT, { where: { id: again.id }, ...(SYS as object) } as never);
    })).toBe(true);
  });
});
