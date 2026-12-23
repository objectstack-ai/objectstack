// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 D1 · ADR-0090 Addendum] A post's record depth applies in the unit
 * the post is anchored to; a post without a unit applies in the person's own
 * units. Every door that turns a depth into rows answers by that one rule: the
 * engine's reads and by-id writes, the read filter other services compose, the
 * parent check of a detail write, a record's writability answer, share
 * management, the explainer, and each of them on behalf of the person.
 *
 * A real engine, the real security and sharing services, and this suite's own
 * hierarchy-scope resolver, which answers each leg from a fixed unit tree. It
 * reads a request that hands it no legs as the widest scope over the person's
 * own units, so a door that loses the units reaches other people's rows and
 * misses the ones it should reach.
 *
 * Pat leads the east subtree and views the west unit; Pat's own unit is home.
 * Lee leads without a unit and views the west unit; Lee's own unit is home too.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { contextOfUserGrants, resolveUserAuthzGrants } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingService, buildSharingMiddleware, SysRecordShare } from '@objectstack/plugin-sharing';
import type { HierarchyScopeContext, IHierarchyScopeResolver } from '@objectstack/spec/contracts';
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
const SUBTREE: Record<string, string[]> = { bu_east: ['bu_east', 'bu_east_1'], bu_west: ['bu_west'], bu_home: ['bu_home'] };
const OWN_UNITS: Record<string, string[]> = { pat: ['bu_home'], lee: ['bu_home'] };
const OWNERS = ['ed', 'eve', 'hana', 'lee', 'nora', 'pat', 'wes'];

let calls: Array<{ ctx: HierarchyScopeContext; scope: string }> = [];
const resolver: IHierarchyScopeResolver = {
  appliesDepthLegs: true,
  async resolveOwnerIds(ctx, scope) {
    calls.push({ ctx, scope });
    const owners = new Set([ctx.userId]);
    for (const leg of ctx.depthLegs ?? [{ scope, units: null }]) {
      for (const unit of leg.units ?? OWN_UNITS[ctx.userId] ?? []) {
        for (const u of leg.scope === 'unit_and_below' ? SUBTREE[unit] ?? [] : [unit]) for (const p of PEOPLE[u] ?? []) owners.add(p);
      }
    }
    return [...owners];
  },
};

const crud = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const SETS = [
  { name: 'qa_rd_lead', objects: { [ACCOUNT]: { ...crud, readScope: 'unit_and_below', writeScope: 'unit_and_below' }, [CONTACT]: crud } },
  { name: 'qa_rd_view', objects: { [ACCOUNT]: { ...crud, readScope: 'unit', writeScope: 'own' }, [CONTACT]: crud } },
  { name: 'qa_rd_agent', objects: { [ACCOUNT]: crud, [CONTACT]: crud } },
].map((set) => PermissionSetSchema.parse(set));
const POSITIONS = [
  { name: 'qa_rd_lead', label: 'Lead', permissionSets: ['qa_rd_lead'] },
  { name: 'qa_rd_viewer', label: 'Viewer', permissionSets: ['qa_rd_view'] },
];

let engine: ObjectQL;
let sharing: SharingService;
let security: {
  getReadFilter: (object: string, ctx: unknown) => Promise<Record<string, unknown> | null | undefined>;
  getRecordFieldAccess: (object: string, id: string, ctx: unknown) => Promise<{ writable: boolean } | null>;
  resolveWriteDepth: (object: string, ctx: unknown) => Promise<unknown>;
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
  await insert('sys_user', [...OWNERS, 'bot'].map((id) => ({ id, name: id, email: `${id}@example.test` })));
  await insert('sys_member', ['pat', 'lee'].map((id) => ({ id: `m_${id}`, user_id: id, organization_id: ORG, role: 'member' })));
  await insert('sys_business_unit', Object.keys(PEOPLE).map((id) => ({ id, name: `Unit ${id}`, organization_id: ORG })));
  const post = (user_id: string, position: string, business_unit_id: string | null) =>
    ({ id: `p_${user_id}_${position}`, user_id, position, business_unit_id, organization_id: ORG });
  await insert('sys_user_position', [
    post('pat', 'qa_rd_lead', 'bu_east'), post('pat', 'qa_rd_viewer', 'bu_west'),
    post('lee', 'qa_rd_lead', null), post('lee', 'qa_rd_viewer', 'bu_west'),
  ]);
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
beforeEach(() => { calls = []; });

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

const EXPECTED = {
  pat: { reads: ['ed', 'eve', 'pat', 'wes'], writes: ['ed', 'eve', 'pat'], readUnits: ["'unit' in Unit bu_west", "'unit_and_below' in Unit bu_east"], writeLegs: [{ scope: 'unit_and_below', units: ['bu_east'] }] },
  lee: { reads: ['hana', 'lee', 'wes'], writes: ['hana', 'lee'], readUnits: ["'unit' in Unit bu_west", "'unit_and_below' in the person's own units"], writeLegs: [{ scope: 'unit_and_below', units: null }] },
} as const;

describe.each(['pat', 'lee'] as const)('%s: each post\'s depth applies in its own unit', (who) => {
  const expected = EXPECTED[who];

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
    expect(await allowed((id) => sharing.canManageShares(ACCOUNT, id, context as never))).toEqual(expected.writes);
  });

  it('the explainer: the units of each depth by name, and the row verdicts', async () => {
    const context = await requestOf(who);
    const decision = await security.explain({ object: ACCOUNT, operation: 'read' }, context);
    const detail = decision.layers.find((l) => l.layer === 'depth')!.detail;
    for (const words of expected.readUnits) expect(detail).toContain(words);
    const visible = (operation: string) => allowed(async (recordId) =>
      (await security.explain({ object: ACCOUNT, operation, recordId }, context)).record?.visible);
    expect(await visible('read')).toEqual(expected.reads);
    expect(await visible('update')).toEqual(expected.writes);
  });

  it('a context that does not state where its sets are held is answered the same', async () => {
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
      for (const words of expected.readUnits) expect(detail).toContain(words);
      expect(await allowed(async (recordId) =>
        (await security.explain({ object: ACCOUNT, operation: 'update', recordId }, agentFor(who))).record?.visible)).toEqual(expected.writes);
    });
  });
});
