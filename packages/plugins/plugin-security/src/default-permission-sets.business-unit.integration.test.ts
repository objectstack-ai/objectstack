// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38515 — maintainer ruling 7252551540, letter D 「D 全员可读，应用不用授权」]
 * Who reads an organization's business units (`sys_business_unit`, its org
 * chart), on a real stack:
 *
 *  - the REAL `SecurityPlugin` with the shipped permission sets and nothing
 *    else, so a member's read can only come from `member_default`'s
 *    `sys_business_unit` line: no application set grants the table here;
 *  - the REAL `sys_business_unit` object, as the REAL `SharingServicePlugin`
 *    registers it (`@objectstack/platform-objects`);
 *  - the REAL caller resolution (`resolveAuthzContext`, then
 *    `assembleExecutionContext`) over the identity rows seeded below;
 *  - the `isolated` tenancy posture, so Layer 0, the tenant wall (ADR-0095
 *    D1), stands. The line declares no row policy, so the wall is the only
 *    bound, and this suite measures that it holds for this table.
 *
 * What it holds (the ruling's items 1–3): every internal member reads their
 * own organization's units, every field of them, retired units included, and
 * writes none; another organization's units are never read, by list or by
 * id; an external member of the organization reads none; an organization
 * administrator keeps managing units as before; and the `viewer_readonly`
 * wildcard, read alone, does or does not reach the table (stated in the PR).
 *
 * Refusals assert the wire `code` AND `status` the data door maps the engine's
 * error to (ADR-0112), and that nothing was stored or changed.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, resolveAuthzContext, assembleExecutionContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysBusinessUnit, SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { mapDataError } from '@objectstack/types';
import { SecurityPlugin } from './security-plugin.js';
import { PermissionEvaluator } from './permission-evaluator.js';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

const OBJ = 'sys_business_unit';
const ORG = 'org_bu_read';
const OTHER = 'org_bu_read_other';
const ALICE = 'usr_bu_read_alice'; // member of ORG
const BOB = 'usr_bu_read_bob'; // member of OTHER
const CAROL = 'usr_bu_read_carol'; // administrator of ORG
const DAVE = 'usr_bu_read_dave'; // external member of ORG

const inOrg = (organizationId: string) => ({ isSystem: true, tenantId: organizationId }) as const;

/** Every field the object declares: what a member is served, by the security read. */
const DECLARED_FIELDS = Object.keys(SysBusinessUnit.fields ?? {}).sort();

type Row = Record<string, any>;
type Ctx = Record<string, unknown>;

function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

function objectsPlugin(): Plugin {
  return {
    name: 'test.objects',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.business-unit-member-read',
        namespace: 'buread',
        version: '1.0.0',
        type: 'plugin',
        name: 'Business unit member read fixture',
        // `sys_business_unit` itself is registered by the REAL sharing plugin below.
        objects: [SysUser, SysMember, SysOrganization],
      });
    },
  };
}

/** The wire answer a refused engine call maps to, as the data door sends it. */
async function refusal(run: () => Promise<unknown>): Promise<{ status: number; code: string }> {
  let thrown: unknown;
  try {
    await run();
  } catch (e) {
    thrown = e;
  }
  expect(thrown, `the ${OBJ} call was refused`).toBeDefined();
  const wire = mapDataError(thrown, OBJ);
  return { status: wire.status, code: String(wire.body.code) };
}

const DENIED = { status: 403, code: 'PERMISSION_DENIED' };

describe('sys_business_unit on a real stack: every internal member reads their organization\'s units (#38515, ruling D)', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let security: SecurityPlugin;
  const as: Record<string, Ctx> = {};
  const unit: Record<string, string> = {};

  const contextOf = async (userId: string, organizationId: string): Promise<Ctx> => {
    const authz = await resolveAuthzContext({
      ql,
      headers: {},
      getSession: async () => ({
        user: { id: userId },
        session: { id: `ses_${userId}`, userId, activeOrganizationId: organizationId },
      }),
    } as never);
    return assembleExecutionContext({
      authz,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
    } as never) as unknown as Ctx;
  };

  const list = async (ctx: Ctx) => (await ql.find(OBJ, { context: ctx } as never)) as Row[];
  const byId = async (ctx: Ctx, id: string) => (await ql.find(OBJ, { where: { id }, context: ctx } as never)) as Row[];
  const stored = async (where: Row, organizationId = ORG) =>
    (await ql.find(OBJ, { where, context: inOrg(organizationId) } as never)) as Row[];
  const seedUnit = async (organizationId: string, data: Row) =>
    String(((await ql.insert(OBJ, data, { context: inOrg(organizationId) } as never)) as Row).id);
  const effective = async (ctx: Ctx) =>
    (await kernel
      .getService<{ getEffectiveObjectPermissions(ctx: Ctx): Promise<Record<string, Record<string, unknown>>> }>('security')
      .getEffectiveObjectPermissions(ctx))[OBJ];

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    // The multi-organization posture a deployment with organizations runs in:
    // with it the security plugin raises Layer 0, the tenant wall (ADR-0095
    // D1). Without it the posture is `single` and no wall stands.
    kernel.registerService('tenancy', { posture: 'isolated' });
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(objectsPlugin());
    security = new SecurityPlugin({ defaultPermissionSets });
    await kernel.use(security);
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');

    for (const [id, slug] of [[ORG, 'bu-read'], [OTHER, 'bu-read-other']]) {
      await ql.insert('sys_organization', { id, name: slug, slug }, { context: { isSystem: true } } as never);
    }
    const members: Array<[string, string, string]> = [
      [ALICE, ORG, 'member'],
      [BOB, OTHER, 'member'],
      [CAROL, ORG, 'admin'],
      [DAVE, ORG, 'external'],
    ];
    for (const [userId, organizationId, role] of members) {
      await ql.insert(
        'sys_user',
        { id: userId, name: userId, email: `${userId}@bu-read.test`, email_verified: true },
        { context: { isSystem: true } } as never,
      );
      await ql.insert('sys_member', { user_id: userId, organization_id: organizationId, role }, { context: inOrg(organizationId) } as never);
    }

    // ORG's chart: a company, a department under it with every field filled,
    // and a retired office. OTHER has its own company.
    unit.company = await seedUnit(ORG, { name: 'Acme', code: 'ACME', kind: 'company' });
    unit.finance = await seedUnit(ORG, {
      name: 'Finance',
      code: 'ACME-FIN',
      kind: 'department',
      parent_business_unit_id: unit.company,
      manager_user_id: CAROL,
      timezone: 'Asia/Shanghai',
      effective_from: '2026-01-01T00:00:00.000Z',
      external_ref: 'HR-ORG-0042',
    });
    unit.retired = await seedUnit(ORG, {
      name: 'Old office',
      code: 'ACME-OLD',
      kind: 'office',
      parent_business_unit_id: unit.company,
      active: false,
      effective_to: '2026-06-30T00:00:00.000Z',
    });
    unit.other = await seedUnit(OTHER, { name: 'Globex', code: 'GLOBEX', kind: 'company' });

    for (const [key, userId, organizationId] of [
      ['alice', ALICE, ORG],
      ['bob', BOB, OTHER],
      ['carol', CAROL, ORG],
      ['dave', DAVE, ORG],
    ] as const) {
      as[key] = await contextOf(userId, organizationId);
    }
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('the fixture is armed: each persona holds the position this suite is about, and no set but the shipped ones exists', () => {
    expect(as.alice.positions).toEqual(expect.arrayContaining(['org_member', 'everyone']));
    expect(as.bob.positions).toEqual(expect.arrayContaining(['org_member', 'everyone']));
    expect(as.carol.positions).toEqual(expect.arrayContaining(['org_admin', 'everyone']));
    expect(as.dave.positions).toContain('org_external');
    expect(as.dave.positions).not.toContain('everyone');
    expect(as.dave.positions).not.toContain('org_member');
  });

  describe('an internal member', () => {
    it("reads their organization's units by list, the retired one included, and no other organization's", async () => {
      expect((await list(as.alice)).map((r) => r.code).sort()).toEqual(['ACME', 'ACME-FIN', 'ACME-OLD']);
      expect((await list(as.bob)).map((r) => r.code)).toEqual(['GLOBEX']);
    });

    it('reads a unit by id, and walks its parent link up the chain', async () => {
      const [finance] = await byId(as.alice, unit.finance);
      expect(finance).toMatchObject({ code: 'ACME-FIN', parent_business_unit_id: unit.company });
      const [parent] = await byId(as.alice, String(finance!.parent_business_unit_id));
      expect(parent).toMatchObject({ code: 'ACME', kind: 'company' });
    });

    it('is served every declared field of a unit: none is withheld (the security read in the PR)', async () => {
      const [served] = await byId(as.alice, unit.finance);
      for (const field of DECLARED_FIELDS) expect(served, field).toHaveProperty(field);
      expect(served).toMatchObject({
        name: 'Finance',
        kind: 'department',
        manager_user_id: CAROL,
        timezone: 'Asia/Shanghai',
        external_ref: 'HR-ORG-0042',
        organization_id: ORG,
        active: true,
      });
    });

    it("never reads another organization's unit by id", async () => {
      expect(await byId(as.alice, unit.other)).toEqual([]);
      expect(await byId(as.bob, unit.finance)).toEqual([]);
    });

    it('creates, edits and deletes none: 403 PERMISSION_DENIED, nothing stored or changed', async () => {
      expect(await refusal(() => ql.insert(OBJ, { name: 'Mine', kind: 'department' }, { context: as.alice } as never))).toEqual(DENIED);
      expect(await stored({ name: 'Mine' })).toEqual([]);
      expect(await refusal(() => ql.update(OBJ, { name: 'Renamed' }, { where: { id: unit.finance }, context: as.alice } as never))).toEqual(DENIED);
      expect(await refusal(() => ql.delete(OBJ, { where: { id: unit.retired }, context: as.alice } as never))).toEqual(DENIED);
      expect((await stored({ id: unit.finance }))[0]).toMatchObject({ name: 'Finance' });
      expect(await stored({ id: unit.retired })).toHaveLength(1);
    });

    it('holds read and nothing else on the table in their effective permissions', async () => {
      expect(await effective(as.alice)).toMatchObject({ allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false });
    });
  });

  describe('an external member of the organization', () => {
    it('reads no unit: 403 PERMISSION_DENIED by list and by id', async () => {
      expect(await refusal(() => list(as.dave))).toEqual(DENIED);
      expect(await refusal(() => byId(as.dave, unit.company))).toEqual(DENIED);
    });
  });

  describe('an organization administrator', () => {
    it('keeps managing units as before: creates, edits and deletes one of their organization', async () => {
      const id = String(
        ((await ql.insert(OBJ, { name: 'Legal', code: 'ACME-LEG', kind: 'department', parent_business_unit_id: unit.company }, { context: as.carol } as never)) as Row).id,
      );
      await ql.update(OBJ, { name: 'Legal & Compliance' }, { where: { id }, context: as.carol } as never);
      expect((await stored({ id }))[0]).toMatchObject({ name: 'Legal & Compliance', organization_id: ORG });
      await ql.delete(OBJ, { where: { id }, context: as.carol } as never);
      expect(await stored({ id })).toEqual([]);
      expect(await effective(as.carol)).toMatchObject({ allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true });
    });

    it("does not reach another organization's unit", async () => {
      expect(await byId(as.carol, unit.other)).toEqual([]);
      await ql.update(OBJ, { name: 'Taken' }, { where: { id: unit.other }, context: as.carol } as never).catch(() => undefined);
      expect((await stored({ id: unit.other }, OTHER))[0]).toMatchObject({ name: 'Globex' });
    });
  });

  // The ruling leaves one reading to this card: whether `viewer_readonly`'s
  // plain `'*'` read already reached the table before this line. The wildcard
  // covers an object unless its posture is `private` (ADR-0066 D2), so the
  // reading is the plugin's own posture for the table, then the evaluator
  // over each shipped set ALONE (no baseline added, as a deployment that
  // composes none resolves it).
  it("`viewer_readonly`'s plain wildcard already reads the table: its posture is not private", async () => {
    const { isPrivate } = await (security as any).getObjectSecurityMeta(OBJ);
    expect(isPrivate).toBe(false);
    const evaluator = new PermissionEvaluator();
    const alone = (name: string) => [defaultPermissionSets.find((ps) => ps.name === name)!];
    expect(evaluator.checkObjectPermission('find', OBJ, alone('viewer_readonly'), { isPrivate })).toBe(true);
    expect(evaluator.checkObjectPermission('update', OBJ, alone('viewer_readonly'), { isPrivate })).toBe(false);
    expect(evaluator.checkObjectPermission('find', OBJ, alone('member_default'), { isPrivate })).toBe(true);
    // The control: the external baseline names no line and carries no wildcard.
    expect(evaluator.checkObjectPermission('find', OBJ, alone('external_default'), { isPrivate })).toBe(false);
  });
});

/**
 * [#38515 L2 review, S1] What the `group` posture bounds. Under `group`
 * Layer 0 walls a read to EVERY organization the caller holds a current
 * `sys_member` row in, whatever its role (`accessible_org_ids`), while the
 * caller's positions, and so whether `member_default` resolves at all, come
 * from the ACTIVE organization's membership. The line declares no row policy
 * (ruling 7252551540, binding 1 forbids one), so a person who is an internal
 * member of one organization and an EXTERNAL member of another, working in the
 * first, reads both organizations' units. Measured here so the record of what
 * shipped is true; the `sys_unit` line has the same bound. Under `isolated`
 * (the suite above) the wall is the active organization alone.
 */
describe('sys_business_unit under the `group` posture: the wall is every organization the caller is a member of, an external membership included', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  const as: Record<string, Ctx> = {};
  const EVE = 'usr_bu_group_eve'; // internal in ORG, external in OTHER
  const FRANK = 'usr_bu_group_frank'; // internal in ORG and in OTHER
  const GINA = 'usr_bu_group_gina'; // internal in ORG only

  const contextOf = async (userId: string, organizationId: string): Promise<Ctx> => {
    const authz = await resolveAuthzContext({
      ql,
      headers: {},
      getSession: async () => ({
        user: { id: userId },
        session: { id: `ses_${userId}`, userId, activeOrganizationId: organizationId },
      }),
    } as never);
    return assembleExecutionContext({ authz, oauth: undefined, localization: undefined, requestLocale: undefined, accessToken: undefined } as never) as unknown as Ctx;
  };
  const codes = async (ctx: Ctx) => ((await ql.find(OBJ, { context: ctx } as never)) as Row[]).map((r) => r.code).sort();

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    kernel.registerService('tenancy', { posture: 'group' });
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(objectsPlugin());
    await kernel.use(new SecurityPlugin({ defaultPermissionSets }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');

    for (const [id, slug] of [[ORG, 'bu-group'], [OTHER, 'bu-group-other']]) {
      await ql.insert('sys_organization', { id, name: slug, slug }, { context: { isSystem: true } } as never);
    }
    for (const userId of [EVE, FRANK, GINA]) {
      await ql.insert('sys_user', { id: userId, name: userId, email: `${userId}@bu-group.test`, email_verified: true }, { context: { isSystem: true } } as never);
    }
    const memberships: Array<[string, string, string]> = [
      [EVE, ORG, 'member'],
      [EVE, OTHER, 'external'],
      [FRANK, ORG, 'member'],
      [FRANK, OTHER, 'member'],
      [GINA, ORG, 'member'],
    ];
    for (const [userId, organizationId, role] of memberships) {
      await ql.insert('sys_member', { user_id: userId, organization_id: organizationId, role }, { context: inOrg(organizationId) } as never);
    }
    await ql.insert(OBJ, { name: 'Acme', code: 'ACME', kind: 'company' }, { context: inOrg(ORG) } as never);
    await ql.insert(OBJ, { name: 'Globex', code: 'GLOBEX', kind: 'company' }, { context: inOrg(OTHER) } as never);

    as.eve = await contextOf(EVE, ORG);
    as.eveInOther = await contextOf(EVE, OTHER);
    as.frank = await contextOf(FRANK, ORG);
    as.gina = await contextOf(GINA, ORG);
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('a member of one organization reads that organization\'s units only', async () => {
    expect(as.gina.positions).toContain('org_member');
    expect(await codes(as.gina)).toEqual(['ACME']);
  });

  it('a member of two organizations reads both organizations\' units (the posture\'s design)', async () => {
    expect(await codes(as.frank)).toEqual(['ACME', 'GLOBEX']);
  });

  it('an internal member of A who is an EXTERNAL member of B, working in A, reads B\'s units too', async () => {
    expect(as.eve.positions).toContain('org_member');
    expect(as.eve.positions).not.toContain('org_external');
    expect(await codes(as.eve)).toEqual(['ACME', 'GLOBEX']);
  });

  it('the same person working in B, as an external member, reads no unit: 403 PERMISSION_DENIED', async () => {
    expect(as.eveInOther.positions).toContain('org_external');
    expect(await refusal(() => codes(as.eveInOther))).toEqual(DENIED);
  });
});
