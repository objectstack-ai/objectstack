// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D3] An AI service account is never assigned a permission set above
 * the agent ceiling: a non-system `sys_user_permission_set` or
 * `sys_user_position` write that would give an account a set carrying View
 * All, Modify All, the destructive class, a system permission or an admin
 * scope is refused by the set's name — `400 VALIDATION_FAILED`,
 * `invalid_value` at `permission_set` or `position` — and nothing is stored.
 * A set within the ceiling stays assignable to an account, a person may still
 * be assigned the breaching set (CONTROL: nothing that exists narrows), and a
 * system write stands down.
 *
 * Measured on a REAL `ObjectQL` engine over a real SQL driver with the REAL
 * `SecurityPlugin` registered on it, so the hooks under test are the ones the
 * plugin's own `start()` binds, on the engine's own insert and update paths.
 * Each refusal is identified by its ADR-0112 envelope, never a bare
 * `toThrow()`.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveThrownHttpError } from '@objectstack/types';
import type { PermissionSet } from '@objectstack/spec/security';
import { SysUser } from '@objectstack/platform-objects/identity';
import { bindSecurityCatalogReader, createSecurityCatalogReader } from '@objectstack/core';

import { SecurityPlugin } from './security-plugin.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import {
  AGENT_ACCOUNT_GRANT_HOOK_PACKAGE,
  agentAccountSetGrantMessage,
  registerAgentAccountGrantRefusal,
} from './agent-account-grant-refusal.js';
import { GRANT_TERMS } from './__tests__/grant-terms.testkit.js';

const MEMBER_DEFAULT = { name: 'member_default', label: 'Member', objects: {} } as unknown as PermissionSet;
const QA_ADMIN = {
  name: 'qa_admin',
  label: 'QA Admin',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true } },
} as unknown as PermissionSet;

const ORG = 'org_a';
const SYS = { isSystem: true } as const;
const PLATFORM_ADMIN = { userId: 'u_platform', positions: [], permissions: ['qa_admin'], posture: 'PLATFORM_ADMIN', tenantId: ORG };

/** Within the ceiling: ordinary CRUD on one object. */
const SAFE_SET = 'qa_lead_editor';
/** Above it: View All and transfer on one object, and a system permission. */
const BREACHING_SET = 'qa_lead_super';
/** A position binding only the safe set, and one binding the breaching set beside it. */
const SAFE_POSITION = 'qa_lead_clerk';
const BREACHING_POSITION = 'qa_lead_chief';

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

/** `kept`: items the kernel's metadata service keeps besides the two sets, never registered on the engine registry. */
/**
 * `loader`: the kept items' loader, which the stand-in can lose. While it is
 * lost, `get` and `list` answer without the kept items and say nothing, and
 * `getDiagnosed` / `listDiagnosed` answer the same and that the read is
 * degraded, as `MetadataManager`'s reads do. `throws`: every list throws.
 */
async function boot(kept: Array<Record<string, any>> = [], loader?: { lost: boolean; throws?: boolean }) {
  const engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.agent-account-grant-refusal',
    name: 'Agent account grant refusal',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [SysUserPermissionSet, SysUserPosition],
  } as any);
  await engine.syncSchemas();
  if (!engine.registry.getObject(SysUser.name)) engine.registry.registerObject(SysUser as never, 'qa.agent-account');
  await engine.syncObjectSchema('sys_user');
  // The account and two people, written as the system (no sign-in plugin is
  // composed here, so no registration door judges the account row).
  await engine.insert('sys_user', { id: 'u_bot', name: 'Bot', email: 'bot@agents.invalid', principal_kind: 'agent', accountable_user_id: 'u_person' }, { context: SYS });
  for (const id of ['u_person', 'u_platform']) {
    await engine.insert('sys_user', { id, name: id, email: `${id}@example.test` }, { context: SYS });
  }
  engines.push(engine);

  const listed = (type: string): any[] => [
    ...(type === 'permission' ? [MEMBER_DEFAULT, QA_ADMIN] : []),
    ...(loader?.lost ? [] : kept.filter((k) => k.__type === type).map(({ __type, ...rest }) => rest)),
  ];
  const metadata: Record<string, unknown> = {
    // The catalog reads a set by name (ADR-0150 D3): served from the same list.
    get: async (type: string, name: string) =>
      (type === 'position' || type === 'permission'
        ? listed(type).find((s: any) => s.name === name)
        : engine.getSchema(name)) ?? null,
    list: async (type: string) => listed(type),
  };
  if (loader) {
    const errors = () => (loader.lost ? ['qa loader unavailable'] : []);
    metadata.listDiagnosed = async (type: string) => {
      if (loader.throws) throw new Error('qa list unreadable');
      return { items: listed(type), degraded: loader.lost, errors: errors() };
    };
    metadata.getDiagnosed = async (type: string, name: string) =>
      ({ data: await (metadata.get as (t: string, n: string) => Promise<unknown>)(type, name), degraded: loader.lost, errors: errors() });
  }
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata,
  };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    hook: vi.fn(),
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx);
  await plugin.start(ctx);
  vi.spyOn((engine as any).logger, 'warn').mockImplementation(() => undefined);

  // The security catalog (the registry): the two sets and the two positions.
  engine.registry.registerItem('permission', { name: SAFE_SET, label: SAFE_SET, objects: { crm_lead: { allowRead: true, allowEdit: true } } } as any, 'name' as any, 'qa.agent-account');
  engine.registry.registerItem('permission', {
    name: BREACHING_SET,
    label: BREACHING_SET,
    objects: { crm_lead: { allowRead: true, viewAllRecords: true, allowTransfer: true } },
    systemPermissions: ['manage_users'],
  } as any, 'name' as any, 'qa.agent-account');
  engine.registry.registerItem('position', { name: SAFE_POSITION, label: SAFE_POSITION, permissionSets: [SAFE_SET] } as any, 'name' as any, 'qa.agent-account');
  engine.registry.registerItem('position', { name: BREACHING_POSITION, label: BREACHING_POSITION, permissionSets: [SAFE_SET, BREACHING_SET] } as any, 'name' as any, 'qa.agent-account');
  return { engine, plugin, ctx };
}

type Harness = Awaited<ReturnType<typeof boot>>;

async function refusalOf(run: () => Promise<unknown>): Promise<any> {
  try {
    await run();
  } catch (e) {
    return e;
  }
  throw new Error('expected the write to be refused, but it succeeded');
}

function envelopeOf(e: unknown) {
  const r = resolveThrownHttpError(e);
  return { status: r.status, code: r.code, message: r.message, fields: (r.details?.fields ?? []) as any[] };
}

function expectAccountRefusal(err: unknown, field: 'permission_set' | 'position', value: string) {
  const env = envelopeOf(err);
  expect(env.status).toBe(400);
  expect(env.code).toBe('VALIDATION_FAILED');
  expect(env.fields).toHaveLength(1);
  expect(env.fields[0]).toMatchObject({ field, code: 'invalid_value', value, constraint: { principalKind: 'agent' } });
  return env;
}

const rows = async (h: Harness, object: string, where: Record<string, unknown>) =>
  ((await h.engine.find(object, { where, context: SYS })) as any[]) ?? [];

const grant = (h: Harness, userId: string, setName: string) =>
  h.engine.insert('sys_user_permission_set', { user_id: userId, permission_set: setName, ...GRANT_TERMS }, { context: PLATFORM_ADMIN } as any);

const assign = (h: Harness, userId: string, position: string) =>
  h.engine.insert('sys_user_position', { user_id: userId, position }, { context: PLATFORM_ADMIN } as any);

describe('[ADR-0151 D3] a set above the agent ceiling is refused for an AI service account, by name', () => {
  it('a direct grant of the breaching set to the account is refused, naming the set and what in it breaches, and nothing is stored', async () => {
    const h = await boot();
    const err = await refusalOf(() => grant(h, 'u_bot', BREACHING_SET));
    const env = expectAccountRefusal(err, 'permission_set', BREACHING_SET);
    expect(env.fields[0].message).toBe(agentAccountSetGrantMessage(BREACHING_SET, 'u_bot', [
      'objects.crm_lead.viewAllRecords', 'objects.crm_lead.allowTransfer', 'systemPermissions',
    ]));
    expect(env.fields[0].message).toContain(`'${BREACHING_SET}'`);
    expect(await rows(h, 'sys_user_permission_set', { user_id: 'u_bot' })).toHaveLength(0);
  });

  it('a position binding the breaching set is refused for the account at `position`, naming the set, and nothing is stored', async () => {
    const h = await boot();
    const err = await refusalOf(() => assign(h, 'u_bot', BREACHING_POSITION));
    const env = expectAccountRefusal(err, 'position', BREACHING_POSITION);
    expect(env.fields[0].message).toContain(`'${BREACHING_SET}'`);
    expect(env.fields[0].message).not.toContain(`'${SAFE_SET}'`);
    expect(await rows(h, 'sys_user_position', { user_id: 'u_bot' })).toHaveLength(0);
  });

  it('an update that would leave the account holding the breaching set is refused, and the stored grant is unchanged', async () => {
    const h = await boot();
    const created: any = await grant(h, 'u_bot', SAFE_SET);
    const err = await refusalOf(() => h.engine.update(
      'sys_user_permission_set', { id: created.id, permission_set: BREACHING_SET }, { context: PLATFORM_ADMIN } as any,
    ));
    expectAccountRefusal(err, 'permission_set', BREACHING_SET);
    const [stored] = await rows(h, 'sys_user_permission_set', { user_id: 'u_bot' });
    expect(stored?.permission_set).toBe(SAFE_SET);
  });

  it('moving a person\'s breaching grant onto the account is refused too', async () => {
    const h = await boot();
    const created: any = await grant(h, 'u_person', BREACHING_SET);
    const err = await refusalOf(() => h.engine.update(
      'sys_user_permission_set', { id: created.id, user_id: 'u_bot' }, { context: PLATFORM_ADMIN } as any,
    ));
    expectAccountRefusal(err, 'permission_set', BREACHING_SET);
    expect(await rows(h, 'sys_user_permission_set', { user_id: 'u_bot' })).toHaveLength(0);
  });

  it('positive: a set and a position within the ceiling are assigned to the account and stored', async () => {
    const h = await boot();
    await grant(h, 'u_bot', SAFE_SET);
    await assign(h, 'u_bot', SAFE_POSITION);
    expect((await rows(h, 'sys_user_permission_set', { user_id: 'u_bot' })).map((r) => r.permission_set)).toEqual([SAFE_SET]);
    expect((await rows(h, 'sys_user_position', { user_id: 'u_bot' })).map((r) => r.position)).toEqual([SAFE_POSITION]);
  });

  // [#32164, contract review 6817263634 should-fix A] The one-grant check runs after this refusal.
  // BASE (ec39bd8e5): it answered first, 409 DUPLICATE_RECORD. CONTROL: within the ceiling it is the check's 409.
  it('[#32164] the account already holds the breaching set: a second grant of it is refused for the ceiling (400), not as a second grant', async () => {
    const h = await boot();
    await h.engine.insert('sys_user_permission_set', { id: 'held', user_id: 'u_bot', permission_set: BREACHING_SET, organization_id: ORG }, { context: SYS });
    expectAccountRefusal(await refusalOf(() => grant(h, 'u_bot', BREACHING_SET)), 'permission_set', BREACHING_SET);
    const person: any = await grant(h, 'u_person', BREACHING_SET);
    expectAccountRefusal(await refusalOf(() => h.engine.update(
      'sys_user_permission_set', { id: person.id, user_id: 'u_bot' }, { context: PLATFORM_ADMIN } as any,
    )), 'permission_set', BREACHING_SET);
    expect((await rows(h, 'sys_user_permission_set', { user_id: 'u_bot' })).map((r) => r.id)).toEqual(['held']);

    // CONTROL: within the ceiling, the second grant is the one-grant check's refusal.
    await h.engine.insert('sys_user_permission_set', { id: 'held_safe', user_id: 'u_bot', permission_set: SAFE_SET, organization_id: ORG }, { context: SYS });
    expect(envelopeOf(await refusalOf(() => grant(h, 'u_bot', SAFE_SET)))).toMatchObject({ status: 409, code: 'DUPLICATE_RECORD' });
  });

  it('CONTROL: a person is assigned the breaching set and the breaching position, as before', async () => {
    const h = await boot();
    await grant(h, 'u_person', BREACHING_SET);
    await assign(h, 'u_person', BREACHING_POSITION);
    expect((await rows(h, 'sys_user_permission_set', { user_id: 'u_person' })).map((r) => r.permission_set)).toEqual([BREACHING_SET]);
    expect((await rows(h, 'sys_user_position', { user_id: 'u_person' })).map((r) => r.position)).toEqual([BREACHING_POSITION]);
  });

  it('a system write stands down, as on the sibling refusals', async () => {
    const h = await boot();
    await h.engine.insert('sys_user_permission_set', { user_id: 'u_bot', permission_set: BREACHING_SET, organization_id: ORG }, { context: { ...SYS, tenantId: ORG } });
    expect(await rows(h, 'sys_user_permission_set', { user_id: 'u_bot' })).toHaveLength(1);
  });

  /** The bound `beforeInsert` handler over a double engine whose user row is an account. */
  function boundInsertHandler(opts: { hasUserObject: boolean }) {
    const handlers: Record<string, (ctx: any) => Promise<void>> = {};
    const find = vi.fn(async () => [{ id: 'u_bot', principal_kind: 'agent' }]);
    const engine = {
      registerHook: (event: string, handler: any) => { handlers[event] = handler; },
      find,
      getSchema: (name: string) => (name === 'sys_user' && !opts.hasUserObject ? undefined : { name }),
    };
    bindSecurityCatalogReader(engine, {
      resolve: async (kind: string, name: string) => (kind === 'permission' && name === BREACHING_SET
        ? { definition: { name, objects: { crm_lead: { allowRead: true, viewAllRecords: true } } } }
        : undefined),
    } as any);
    expect(registerAgentAccountGrantRefusal(engine)).toBe(true);
    return { handler: handlers.beforeInsert!, find };
  }

  const insertCtx = (callerReads: boolean) => ({
    object: 'sys_user_permission_set',
    session: { userId: 'u_caller' },
    input: { data: { user_id: 'u_bot', permission_set: BREACHING_SET } },
    api: { object: () => ({ find: async () => (callerReads ? [{ id: 'u_bot' }] : []) }) },
  });

  it('a holder the caller\'s own door does not read is never read as the system, and is not judged here', async () => {
    const { handler, find } = boundInsertHandler({ hasUserObject: true });
    await expect(handler(insertCtx(false))).resolves.toBeUndefined();
    expect(find).not.toHaveBeenCalled();
    // CONTROL: the same row, with a holder the caller reads, is read and refused.
    expectAccountRefusal(await refusalOf(() => handler(insertCtx(true))), 'permission_set', BREACHING_SET);
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('a composition with no sys_user object has no account to judge, and reads none', async () => {
    const { handler, find } = boundInsertHandler({ hasUserObject: false });
    await expect(handler(insertCtx(true))).resolves.toBeUndefined();
    expect(find).not.toHaveBeenCalled();
  });

  it('binds once, and says so when the engine has no hook registry', () => {
    const registerHook = vi.fn();
    const unregisterHooksByPackage = vi.fn();
    expect(registerAgentAccountGrantRefusal({ registerHook, unregisterHooksByPackage })).toBe(true);
    expect(unregisterHooksByPackage).toHaveBeenCalledWith(AGENT_ACCOUNT_GRANT_HOOK_PACKAGE);
    expect(registerHook.mock.calls.map((c) => c[0])).toEqual(['beforeInsert', 'beforeUpdate']);
    const warn = vi.fn();
    expect(registerAgentAccountGrantRefusal({}, { warn })).toBe(false);
    expect(warn.mock.calls[0]?.[0]).toContain('is NOT refused');
  });
});

/**
 * [#32164, red-line review E3] The set an account would hold is read the way
 * the authorization resolver reads the row: a grant at the package it stores
 * (ADR-0150 D8 R1), a position's sets from the package that declared the
 * position (ADR-0150 D3/D7). A read the rule refuses (two holders, none
 * placed) fails closed. BASE: the bare name was read, two holders refused it,
 * and a refused read answered no breach, so either holder's set was admitted.
 */
describe('[E3] two packages hold one name: the account is judged on the set it would hold', () => {
  const CRM = 'com.acme.crm';
  const HR = 'com.acme.hr';
  /** CRM's set of this name is within the ceiling, HR's is above it. */
  const TWO = 'qa_shared_lead';
  const def = (name: string, packageId: string, breaching: boolean) => ({
    name,
    label: name,
    objects: { crm_lead: breaching ? { allowRead: true, viewAllRecords: true } : { allowRead: true, allowEdit: true } },
    _packageId: packageId,
  });
  /** Each package's position binding `TWO` by name, read from its own package. */
  const CRM_POSITION = 'crm_lead_clerk';
  const HR_POSITION = 'hr_lead_chief';

  function standIn(opts: { hrBreaches: boolean }) {
    const sets: Record<string, Record<string, unknown>> = {
      [CRM]: def(TWO, CRM, false),
      [HR]: def(TWO, HR, opts.hrBreaches),
    };
    const positions: Record<string, Record<string, unknown>> = {
      [CRM_POSITION]: { name: CRM_POSITION, label: CRM_POSITION, permissionSets: [TWO], _packageId: CRM },
      [HR_POSITION]: { name: HR_POSITION, label: HR_POSITION, permissionSets: [TWO], _packageId: HR },
    };
    const manifests = [CRM, HR].map((id) => ({ manifest: { id, namespace: id.split('.').pop() } }));
    return {
      getItem: (type: string, name: string) =>
        type === 'permission' ? (name === TWO ? sets[CRM] : undefined) : type === 'position' ? positions[name] : undefined,
      listItems: (type: string) => (type === 'permission' ? [sets[CRM], sets[HR]] : type === 'position' ? Object.values(positions) : []),
      isPackageDisabled: () => false,
      packageScopedHoldersOf: (type: string, name: string) => (type === 'permission' && name === TWO ? [CRM, HR] : []),
      getPackageScopedItem: (type: string, name: string, packageId: string) =>
        type === 'permission' && name === TWO ? sets[packageId] : undefined,
      getEnvironmentScopedItem: () => undefined,
      getArtifactItem: (type: string, name: string, packageId: string) =>
        type === 'position' && positions[name]?._packageId === packageId ? positions[name] : undefined,
      getPackage: (id: string) => manifests.find((m) => m.manifest.id === id),
      getAllPackages: () => manifests,
      bareNameHoldersAreSealed: true,
    };
  }

  function handlers(opts: { hrBreaches: boolean }) {
    const bound: Record<string, (ctx: any) => Promise<void>> = {};
    const engine = {
      registerHook: (event: string, handler: any) => { bound[event] = handler; },
      find: vi.fn(async () => [{ id: 'u_bot', principal_kind: 'agent' }]),
      getSchema: (name: string) => ({ name }),
    };
    bindSecurityCatalogReader(engine, createSecurityCatalogReader({
      registry: standIn(opts) as never,
      metadata: { get: async () => undefined, list: async () => [] },
    }));
    expect(registerAgentAccountGrantRefusal(engine)).toBe(true);
    return bound;
  }

  const ctxOf = (object: string, data: Record<string, unknown>, previous?: Record<string, unknown>) => ({
    object,
    session: { userId: 'u_caller' },
    input: { data, ...(previous ? { id: previous.id } : {}) },
    ...(previous ? { previous } : {}),
    api: { object: () => ({ find: async () => [{ id: 'u_bot' }] }) },
  });

  it('a grant naming the package whose set breaches is refused; naming the one within the ceiling is admitted', async () => {
    const h = handlers({ hrBreaches: true });
    const refused = await refusalOf(() =>
      h.beforeInsert!(ctxOf('sys_user_permission_set', { user_id: 'u_bot', permission_set: TWO, permission_set_package: HR })));
    const env = expectAccountRefusal(refused, 'permission_set', TWO);
    expect(env.fields[0].message).toContain('objects.crm_lead.viewAllRecords');
    await expect(h.beforeInsert!(ctxOf('sys_user_permission_set', { user_id: 'u_bot', permission_set: TWO, permission_set_package: CRM })))
      .resolves.toBeUndefined();
  });

  it('an update keeps the stored package: moving an HR grant onto the account is refused, a CRM grant is admitted', async () => {
    const h = handlers({ hrBreaches: true });
    const hrRow = { id: 'g1', user_id: 'u_person', permission_set: TWO, permission_set_package: HR };
    expectAccountRefusal(
      await refusalOf(() => h.beforeUpdate!(ctxOf('sys_user_permission_set', { user_id: 'u_bot' }, hrRow))),
      'permission_set', TWO,
    );
    const crmRow = { ...hrRow, id: 'g2', permission_set_package: CRM };
    await expect(h.beforeUpdate!(ctxOf('sys_user_permission_set', { user_id: 'u_bot' }, crmRow))).resolves.toBeUndefined();
  });

  it('a grant whose read the rule refuses (no package placed) fails closed: refused when either holder\'s set breaches; CONTROL: admitted when neither does', async () => {
    const refused = await refusalOf(() =>
      handlers({ hrBreaches: true }).beforeInsert!(ctxOf('sys_user_permission_set', { user_id: 'u_bot', permission_set: TWO })));
    expectAccountRefusal(refused, 'permission_set', TWO);
    await expect(handlers({ hrBreaches: false }).beforeInsert!(ctxOf('sys_user_permission_set', { user_id: 'u_bot', permission_set: TWO })))
      .resolves.toBeUndefined();
  });

  it('a position binding the name is judged on its own package\'s set: HR\'s position refused, CRM\'s admitted', async () => {
    const h = handlers({ hrBreaches: true });
    const env = expectAccountRefusal(
      await refusalOf(() => h.beforeInsert!(ctxOf('sys_user_position', { user_id: 'u_bot', position: HR_POSITION }))),
      'position', HR_POSITION,
    );
    expect(env.fields[0].message).toContain(`'${TWO}'`);
    await expect(h.beforeInsert!(ctxOf('sys_user_position', { user_id: 'u_bot', position: CRM_POSITION }))).resolves.toBeUndefined();
  });
});

describe('[#32600] a disabled package\'s set or position is judged on its definition, not read as absent', () => {
  const HR = 'com.acme.hr';
  /** HR's set above the ceiling, and one within it. */
  const HR_SUPER = 'hr_super';
  const HR_CLERK = 'hr_clerk';
  /** HR's position binding the set above the ceiling. */
  const HR_CHIEF = 'hr_chief';

  /** The real engine with package HR installed on its registry, holding both sets and the position. */
  async function withHr() {
    const h = await boot();
    const registry = (h.engine as any).registry;
    registry.installPackage({ id: HR, name: HR, version: '1.0.0', type: 'app', namespace: 'hr' } as never, 'code');
    registry.registerItem('permission', {
      name: HR_SUPER, label: HR_SUPER, objects: { crm_lead: { allowRead: true, viewAllRecords: true } }, _packageId: HR,
    } as any, 'name' as any, HR);
    registry.registerItem('permission', {
      name: HR_CLERK, label: HR_CLERK, objects: { crm_lead: { allowRead: true, allowEdit: true } }, _packageId: HR,
    } as any, 'name' as any, HR);
    registry.registerItem('position', { name: HR_CHIEF, label: HR_CHIEF, permissionSets: [HR_SUPER], _packageId: HR } as any, 'name' as any, HR);
    return { h, registry };
  }

  const move = (h: Harness, object: string, id: string, userId: string) =>
    h.engine.update(object, { id, user_id: userId }, { context: PLATFORM_ADMIN } as any);

  it('moving a person\'s grant of the disabled package\'s breaching set onto the account is refused, naming what breaches; the grant stays the person\'s', async () => {
    const { h, registry } = await withHr();
    const created: any = await grant(h, 'u_person', HR_SUPER);
    registry.disablePackage(HR);
    const env = expectAccountRefusal(await refusalOf(() => move(h, 'sys_user_permission_set', created.id, 'u_bot')), 'permission_set', HR_SUPER);
    expect(env.fields[0].message).toBe(agentAccountSetGrantMessage(HR_SUPER, 'u_bot', ['objects.crm_lead.viewAllRecords']));
    const [stored] = await rows(h, 'sys_user_permission_set', { id: created.id });
    expect(stored?.user_id).toBe('u_person');
  });

  it('a grant whose package column names the disabled package is judged on that package\'s set, and refused', async () => {
    const { h, registry } = await withHr();
    const created: any = await h.engine.insert(
      'sys_user_permission_set', { user_id: 'u_person', permission_set: HR_SUPER, permission_set_package: HR, organization_id: ORG, ...GRANT_TERMS }, { context: SYS } as any,
    );
    registry.disablePackage(HR);
    expectAccountRefusal(await refusalOf(() => move(h, 'sys_user_permission_set', created.id, 'u_bot')), 'permission_set', HR_SUPER);
    const [stored] = await rows(h, 'sys_user_permission_set', { id: created.id });
    expect(stored).toMatchObject({ user_id: 'u_person', permission_set_package: HR });
  });

  it('moving a person\'s assignment of the disabled package\'s position onto the account is refused at `position`, naming the set it binds', async () => {
    const { h, registry } = await withHr();
    const created: any = await assign(h, 'u_person', HR_CHIEF);
    registry.disablePackage(HR);
    const env = expectAccountRefusal(await refusalOf(() => move(h, 'sys_user_position', created.id, 'u_bot')), 'position', HR_CHIEF);
    expect(env.fields[0].message).toContain(`'${HR_SUPER}' (objects.crm_lead.viewAllRecords)`);
    const [stored] = await rows(h, 'sys_user_position', { id: created.id });
    expect(stored?.user_id).toBe('u_person');
  });

  it('CONTROL: the disabled package\'s set within the ceiling moves onto the account, as the enabled one does', async () => {
    const enabled = await withHr();
    const whileOn: any = await grant(enabled.h, 'u_person', HR_CLERK);
    await move(enabled.h, 'sys_user_permission_set', whileOn.id, 'u_bot');
    expect((await rows(enabled.h, 'sys_user_permission_set', { id: whileOn.id }))[0]?.user_id).toBe('u_bot');
    const disabled = await withHr();
    const whileOff: any = await grant(disabled.h, 'u_person', HR_CLERK);
    disabled.registry.disablePackage(HR);
    await move(disabled.h, 'sys_user_permission_set', whileOff.id, 'u_bot');
    expect((await rows(disabled.h, 'sys_user_permission_set', { id: whileOff.id }))[0]?.user_id).toBe('u_bot');
  });

  it('a SERVED position binding the disabled package\'s breaching set is refused for the account on insert, naming the set; CONTROL: a person is assigned it', async () => {
    const { h, registry } = await withHr();
    // A position of another (enabled) holder, binding HR's set by name.
    registry.registerItem('position', { name: 'qa_hr_bridge', label: 'qa_hr_bridge', permissionSets: [HR_SUPER] } as any, 'name' as any, 'qa.agent-account');
    registry.disablePackage(HR);
    const env = expectAccountRefusal(await refusalOf(() => assign(h, 'u_bot', 'qa_hr_bridge')), 'position', 'qa_hr_bridge');
    expect(env.fields[0].message).toContain(`'${HR_SUPER}' (objects.crm_lead.viewAllRecords)`);
    expect(await rows(h, 'sys_user_position', { user_id: 'u_bot' })).toHaveLength(0);
    await assign(h, 'u_person', 'qa_hr_bridge');
    expect(await rows(h, 'sys_user_position', { user_id: 'u_person', position: 'qa_hr_bridge' })).toHaveLength(1);
  });

  it('CONTROL: a person still receives the disabled package\'s breaching set and position (nothing that exists narrows)', async () => {
    const { h, registry } = await withHr();
    const set: any = await grant(h, 'u_platform', HR_SUPER);
    const position: any = await assign(h, 'u_platform', HR_CHIEF);
    registry.disablePackage(HR);
    await move(h, 'sys_user_permission_set', set.id, 'u_person');
    await move(h, 'sys_user_position', position.id, 'u_person');
    expect((await rows(h, 'sys_user_permission_set', { id: set.id }))[0]?.user_id).toBe('u_person');
    expect((await rows(h, 'sys_user_position', { id: position.id }))[0]?.user_id).toBe('u_person');
  });

  it('a disabled package\'s set and position are judged on a move onto the account wherever the catalog keeps them; CONTROL: judged the same while enabled', async () => {
    const KEPT_SET = 'hr_kept_super';
    const KEPT_POSITION = 'hr_kept_chief';
    const kept = [
      { __type: 'permission', name: KEPT_SET, label: KEPT_SET, objects: { crm_lead: { allowRead: true, viewAllRecords: true } }, _packageId: HR },
      { __type: 'position', name: KEPT_POSITION, label: KEPT_POSITION, permissionSets: [KEPT_SET], _packageId: HR },
    ];
    for (const disable of [false, true]) {
      const h = await boot(kept);
      const registry = (h.engine as any).registry;
      registry.installPackage({ id: HR, name: HR, version: '1.0.0', type: 'app', namespace: 'hr' } as never, 'code');
      const set: any = await grant(h, 'u_person', KEPT_SET);
      const position: any = await assign(h, 'u_person', KEPT_POSITION);
      if (disable) registry.disablePackage(HR);
      const onSet = expectAccountRefusal(await refusalOf(() => move(h, 'sys_user_permission_set', set.id, 'u_bot')), 'permission_set', KEPT_SET);
      expect(onSet.fields[0].message).toContain('objects.crm_lead.viewAllRecords');
      const onPosition = expectAccountRefusal(await refusalOf(() => move(h, 'sys_user_position', position.id, 'u_bot')), 'position', KEPT_POSITION);
      expect(onPosition.fields[0].message).toContain(`'${KEPT_SET}' (objects.crm_lead.viewAllRecords)`);
      expect((await rows(h, 'sys_user_permission_set', { id: set.id }))[0]?.user_id).toBe('u_person');
      expect((await rows(h, 'sys_user_position', { id: position.id }))[0]?.user_id).toBe('u_person');
    }
  });

  it('every definition a disabled holder keeps under the name is judged, whichever a reader lists first: a breach in either refuses', async () => {
    const SHIPPED_WITHIN = { objects: { crm_lead: { allowRead: true, allowEdit: true } } };
    const BREACHING = { objects: { crm_lead: { allowRead: true, viewAllRecords: true } } };
    for (const [first, second] of [[SHIPPED_WITHIN, BREACHING], [BREACHING, SHIPPED_WITHIN]]) {
      const h = await boot();
      const registry = (h.engine as any).registry;
      registry.installPackage({ id: HR, name: HR, version: '1.0.0', type: 'app', namespace: 'hr' } as never, 'code');
      // The package's shipped set, and a stored row of the same name wearing the package's envelope.
      registry.registerItem('permission', { name: 'hr_twin', label: 'hr_twin', ...first, _packageId: HR } as any, 'name' as any, HR);
      registry.registerItem('permission', { name: 'hr_twin', label: 'hr_twin', ...second, _packageId: HR } as any, 'name' as any);
      const created: any = await h.engine.insert(
        'sys_user_permission_set', { user_id: 'u_person', permission_set: 'hr_twin', permission_set_package: HR, organization_id: ORG, ...GRANT_TERMS }, { context: SYS } as any,
      );
      registry.disablePackage(HR);
      const twins = registry.listItems('permission', undefined, { includeDisabledPackages: true }).filter((i: any) => i.name === 'hr_twin');
      expect(twins).toHaveLength(2);
      const env = expectAccountRefusal(await refusalOf(() => move(h, 'sys_user_permission_set', created.id, 'u_bot')), 'permission_set', 'hr_twin');
      expect(env.fields[0].message).toContain('objects.crm_lead.viewAllRecords');
      expect((await rows(h, 'sys_user_permission_set', { id: created.id }))[0]?.user_id).toBe('u_person');
    }
  });

  it('a breach in what was read refuses the move even while a metadata-service list could not read every loader', async () => {
    const loader = { lost: false };
    const h = await boot([], loader);
    const registry = (h.engine as any).registry;
    registry.installPackage({ id: HR, name: HR, version: '1.0.0', type: 'app', namespace: 'hr' } as never, 'code');
    registry.registerItem('permission', {
      name: HR_SUPER, label: HR_SUPER, objects: { crm_lead: { allowRead: true, viewAllRecords: true } }, _packageId: HR,
    } as any, 'name' as any, HR);
    const created: any = await grant(h, 'u_person', HR_SUPER);
    registry.disablePackage(HR);
    // The loader is lost for every list from here on.
    loader.lost = true;
    const env = expectAccountRefusal(await refusalOf(() => move(h, 'sys_user_permission_set', created.id, 'u_bot')), 'permission_set', HR_SUPER);
    expect(env.fields[0].message).toContain('objects.crm_lead.viewAllRecords');
    expect((await rows(h, 'sys_user_permission_set', { id: created.id }))[0]?.user_id).toBe('u_person');
  });

  it('a breach in what was read refuses on every read of a disabled holder, whichever catalog read could not be read whole', async () => {
    const OPS = 'com.acme.ops';
    const TWIN = 'hr_shared';
    async function arrange(loader: { lost: boolean; throws?: boolean }) {
      const h = await boot([], loader);
      const registry = (h.engine as any).registry;
      registry.installPackage({ id: HR, name: HR, version: '1.0.0', type: 'app', namespace: 'hr' } as never, 'code');
      registry.installPackage({ id: OPS, name: OPS, version: '1.0.0', type: 'app', namespace: 'ops' } as never, 'code');
      registry.registerItem('permission', {
        name: HR_SUPER, label: HR_SUPER, objects: { crm_lead: { allowRead: true, viewAllRecords: true } }, _packageId: HR,
      } as any, 'name' as any, HR);
      registry.registerItem('position', { name: HR_CHIEF, label: HR_CHIEF, permissionSets: [HR_SUPER], _packageId: HR } as any, 'name' as any, HR);
      // A name two packages hold: the disabled holder's set breaches, the served one does not.
      registry.registerItem('permission', {
        name: TWIN, label: TWIN, objects: { crm_lead: { allowRead: true, viewAllRecords: true } }, _packageId: HR,
      } as any, 'name' as any, HR);
      registry.registerItem('permission', { name: TWIN, label: TWIN, objects: { crm_lead: { allowRead: true } }, _packageId: OPS } as any, 'name' as any, OPS);
      const byColumn: any = await h.engine.insert(
        'sys_user_permission_set', { user_id: 'u_person', permission_set: HR_SUPER, permission_set_package: HR, organization_id: ORG, ...GRANT_TERMS }, { context: SYS } as any,
      );
      const twoHolders: any = await h.engine.insert(
        'sys_user_permission_set', { user_id: 'u_person', permission_set: TWIN, organization_id: ORG, ...GRANT_TERMS }, { context: SYS } as any,
      );
      const position: any = await assign(h, 'u_person', HR_CHIEF);
      registry.disablePackage(HR);
      return { h, byColumn, twoHolders, position };
    }
    // A list that reports a lost loader (a get as well), and a list that throws.
    for (const fault of [{ lost: true }, { lost: false, throws: true }]) {
      const loader = { lost: false };
      const { h, byColumn, twoHolders, position } = await arrange(loader);
      Object.assign(loader, fault);
      expectAccountRefusal(await refusalOf(() => move(h, 'sys_user_permission_set', byColumn.id, 'u_bot')), 'permission_set', HR_SUPER);
      expectAccountRefusal(await refusalOf(() => move(h, 'sys_user_permission_set', twoHolders.id, 'u_bot')), 'permission_set', TWIN);
      const onPosition = await refusalOf(() => move(h, 'sys_user_position', position.id, 'u_bot'));
      // Where a get also reports the lost loader, the ceiling door ahead of this one fails closed on its own
      // read of the position (503); the move is refused either way.
      if (fault.throws) expectAccountRefusal(onPosition, 'position', HR_CHIEF);
      else expect(envelopeOf(onPosition).status).toBe(503);
      expect((await rows(h, 'sys_user_permission_set', { user_id: 'u_bot' }))).toHaveLength(0);
      expect((await rows(h, 'sys_user_position', { user_id: 'u_bot' }))).toHaveLength(0);
    }
  });

  it('where a name two packages hold cannot be listed whole, a served holder\'s breach refuses as a disabled one\'s does', async () => {
    const OPS = 'com.acme.ops';
    const TWIN = 'hr_shared';
    for (const fault of [{ lost: true }, { lost: false, throws: true }]) {
      const loader = { lost: false };
      const h = await boot([], loader);
      const registry = (h.engine as any).registry;
      registry.installPackage({ id: HR, name: HR, version: '1.0.0', type: 'app', namespace: 'hr' } as never, 'code');
      registry.installPackage({ id: OPS, name: OPS, version: '1.0.0', type: 'app', namespace: 'ops' } as never, 'code');
      // The disabled holder's set is within the ceiling; the served one breaches.
      registry.registerItem('permission', { name: TWIN, label: TWIN, objects: { crm_lead: { allowRead: true } }, _packageId: HR } as any, 'name' as any, HR);
      registry.registerItem('permission', {
        name: TWIN, label: TWIN, objects: { crm_lead: { allowRead: true, viewAllRecords: true } }, _packageId: OPS,
      } as any, 'name' as any, OPS);
      const created: any = await h.engine.insert(
        'sys_user_permission_set', { user_id: 'u_person', permission_set: TWIN, organization_id: ORG, ...GRANT_TERMS }, { context: SYS } as any,
      );
      registry.disablePackage(HR);
      Object.assign(loader, fault);
      const env = expectAccountRefusal(await refusalOf(() => move(h, 'sys_user_permission_set', created.id, 'u_bot')), 'permission_set', TWIN);
      expect(env.fields[0].message).toContain('objects.crm_lead.viewAllRecords');
      expect((await rows(h, 'sys_user_permission_set', { id: created.id }))[0]?.user_id).toBe('u_person');
    }
  });

  describe('a by-name catalog read that throws leaves every holder in hand judged (the refusal bound alone)', () => {
    const OPS = 'com.acme.ops';
    const BREACH = { objects: { crm_lead: { allowRead: true, viewAllRecords: true } } };
    const WITHIN = { objects: { crm_lead: { allowRead: true } } };

    /**
     * The bound handlers over a double engine whose registry lists `items` and whose catalog's by-name reads throw.
     * `fail.refused`: names whose reference the rule refuses (two holders, none placed); `fail.list`: the
     * catalog's list cannot be read whole. `kept`: what the metadata service keeps, the registry never listing it.
     */
    function alone(
      items: Array<Record<string, unknown> & { __type: string }>,
      fail: { sets?: boolean; positions?: boolean; refused?: readonly string[]; list?: boolean },
      kept?: { list?: (type: string) => Promise<unknown>; listDiagnosed?: (type: string) => Promise<unknown> },
      onReference?: (type: string, name: string, scope: any) => void,
    ) {
      const bound: Record<string, (ctx: any) => Promise<void>> = {};
      const listed = (type: string) => items.filter((i) => i.__type === type);
      const served = (type: string, name: string) => listed(type).find((i) => i.name === name && i._packageId !== HR);
      const registry = {
        listItems: (type: string, _p?: string, options?: { includeDisabledPackages?: boolean }) =>
          listed(type).filter((i) => options?.includeDisabledPackages || i._packageId !== HR),
        isPackageDisabled: (packageId?: string) => packageId === HR,
      };
      const warn = vi.fn();
      const engine = {
        registerHook: (event: string, handler: any) => { bound[event] = handler; },
        find: vi.fn(async () => [{ id: 'u_bot', principal_kind: 'agent' }]),
        getSchema: (name: string) => ({ name }),
        registry,
      };
      const unreadable = () => new Error('qa catalog unreadable');
      bindSecurityCatalogReader(engine, {
        resolve: async (type: string, name: string) => {
          if (type === 'position' && fail.positions) throw unreadable();
          const item = served(type, name);
          return item ? { type, name, definition: item, source: 'registry', packageId: item._packageId } : undefined;
        },
        resolveReference: async (type: string, name: string, scope?: unknown) => {
          onReference?.(type, name, scope);
          if (type === 'permission' && fail.sets) throw unreadable();
          if (fail.refused?.includes(name)) return { status: 'refused', reason: 'ambiguous', message: `qa: two holders of '${name}'` };
          const item = served(type, name);
          return item
            ? { status: 'resolved', entry: { type, name, definition: item, source: 'registry', packageId: item._packageId } }
            : { status: 'not-found' };
        },
        list: async (type: string) => {
          if (fail.list) throw unreadable();
          return listed(type).filter((i) => i._packageId !== HR)
            .map((i) => ({ type, name: i.name, definition: i, source: 'registry', packageId: i._packageId }));
        },
      } as any);
      expect(registerAgentAccountGrantRefusal(engine as any, { warn }, kept ? () => kept as any : undefined)).toBe(true);
      return { insert: bound.beforeInsert!, warn };
    }

    const ctxOf = (object: string, data: Record<string, unknown>) => ({
      object,
      session: { userId: 'u_caller' },
      input: { data },
      api: { object: () => ({ find: async () => [{ id: 'u_bot' }] }) },
    });
    const set = (name: string, packageId: string, body: object) => ({ __type: 'permission', name, label: name, ...body, _packageId: packageId });
    const position = (name: string, packageId: string, sets: string[]) =>
      ({ __type: 'position', name, label: name, permissionSets: sets, _packageId: packageId });

    it('a set whose reference cannot be read: a served holder\'s breach refuses, as a disabled holder\'s does', async () => {
      const served = alone([set('ops_super', OPS, BREACH)], { sets: true });
      expectAccountRefusal(await refusalOf(() => served.insert(ctxOf('sys_user_permission_set', {
        user_id: 'u_bot', permission_set: 'ops_super', permission_set_package: 'com.acme.gone',
      }))), 'permission_set', 'ops_super');
      const disabled = alone([set(HR_SUPER, HR, BREACH)], { sets: true });
      expectAccountRefusal(await refusalOf(() => disabled.insert(ctxOf('sys_user_permission_set', {
        user_id: 'u_bot', permission_set: HR_SUPER, permission_set_package: HR,
      }))), 'permission_set', HR_SUPER);
    });

    it('a position that cannot be read: a served holder\'s breach refuses, as a disabled holder\'s does', async () => {
      const served = alone([position('ops_chief', OPS, ['ops_super']), set('ops_super', OPS, BREACH)], { positions: true });
      expectAccountRefusal(await refusalOf(() => served.insert(ctxOf('sys_user_position', { user_id: 'u_bot', position: 'ops_chief' }))), 'position', 'ops_chief');
      const disabled = alone([position(HR_CHIEF, HR, [HR_SUPER]), set(HR_SUPER, HR, BREACH)], { positions: true });
      expectAccountRefusal(await refusalOf(() => disabled.insert(ctxOf('sys_user_position', { user_id: 'u_bot', position: HR_CHIEF }))), 'position', HR_CHIEF);
    });

    it('CONTROL: where nothing in hand breaches, the unread catalog is said at `warn` and the write proceeds', async () => {
      const h = alone([set('ops_clerk', OPS, WITHIN), position('ops_desk', OPS, ['ops_clerk'])], { sets: true, positions: true });
      await expect(h.insert(ctxOf('sys_user_permission_set', { user_id: 'u_bot', permission_set: 'ops_clerk' }))).resolves.toBeUndefined();
      await expect(h.insert(ctxOf('sys_user_position', { user_id: 'u_bot', position: 'ops_desk' }))).resolves.toBeUndefined();
      expect(h.warn).toHaveBeenCalledTimes(2);
    });

    describe('[#41026] a served holder only the metadata service keeps is judged in every fault arm', () => {
      const CRM = 'com.acme.crm';
      const TWIN = 'ops_shared';
      /** The metadata service keeping `items`: a whole list, and one that says it lost a loader but gives what it read. */
      const keeping = (items: Array<Record<string, unknown> & { __type: string }>) => {
        const of = (type: string) => items.filter((i) => i.__type === type).map(({ __type, ...rest }) => rest);
        return [
          { list: async (type: string) => of(type) },
          { listDiagnosed: async (type: string) => ({ items: of(type), degraded: true, errors: ['qa loader unavailable'] }) },
        ];
      };

      it('a set whose reference cannot be read: the metadata service\'s served holder breaching the ceiling refuses', async () => {
        for (const kept of keeping([set('ops_meta_super', OPS, BREACH)])) {
          const h = alone([], { sets: true }, kept);
          const env = expectAccountRefusal(await refusalOf(() => h.insert(ctxOf('sys_user_permission_set', {
            user_id: 'u_bot', permission_set: 'ops_meta_super',
          }))), 'permission_set', 'ops_meta_super');
          expect(env.fields[0].message).toContain('objects.crm_lead.viewAllRecords');
          expect(h.warn).not.toHaveBeenCalled();
        }
      });

      it('a name two holders keep whose list cannot be read whole: the metadata service\'s served holder breaching the ceiling refuses', async () => {
        for (const kept of keeping([set(TWIN, CRM, BREACH)])) {
          const h = alone([set(TWIN, OPS, WITHIN)], { refused: [TWIN], list: true }, kept);
          const env = expectAccountRefusal(await refusalOf(() => h.insert(ctxOf('sys_user_permission_set', {
            user_id: 'u_bot', permission_set: TWIN,
          }))), 'permission_set', TWIN);
          expect(env.fields[0].message).toContain('objects.crm_lead.viewAllRecords');
        }
      });

      it('a position that cannot be read: the metadata service\'s served position binding a breaching set refuses', async () => {
        for (const kept of keeping([position('ops_meta_chief', OPS, ['ops_super'])])) {
          const h = alone([set('ops_super', OPS, BREACH)], { positions: true }, kept);
          const env = expectAccountRefusal(await refusalOf(() => h.insert(ctxOf('sys_user_position', {
            user_id: 'u_bot', position: 'ops_meta_chief',
          }))), 'position', 'ops_meta_chief');
          expect(env.fields[0].message).toContain(`'ops_super' (objects.crm_lead.viewAllRecords)`);
        }
      });

      it('a position that was read, binding a set whose reference cannot be read: the metadata service\'s served holder of that set breaching the ceiling refuses at `position`', async () => {
        for (const kept of keeping([set('ops_meta_super', OPS, BREACH)])) {
          const h = alone([position('ops_desk', OPS, ['ops_meta_super'])], { sets: true }, kept);
          const env = expectAccountRefusal(await refusalOf(() => h.insert(ctxOf('sys_user_position', {
            user_id: 'u_bot', position: 'ops_desk',
          }))), 'position', 'ops_desk');
          expect(env.fields[0].message).toContain(`'ops_meta_super' (objects.crm_lead.viewAllRecords)`);
        }
      });

      it('a position only the metadata service keeps reads its sets as that reader\'s entry: `source` metadata, its own package', async () => {
        const scopes: any[] = [];
        const h = alone(
          [set('ops_clerk', OPS, WITHIN)],
          { positions: true },
          { list: async (type: string) => (type === 'position' ? [position('ops_meta_desk', OPS, ['ops_clerk'])] : [])
            .map(({ __type, ...rest }) => rest) },
          (type, name, scope) => { if (type === 'permission' && name === 'ops_clerk') scopes.push(scope); },
        );
        await expect(h.insert(ctxOf('sys_user_position', { user_id: 'u_bot', position: 'ops_meta_desk' }))).resolves.toBeUndefined();
        expect(scopes).toHaveLength(1);
        expect(scopes[0]?.position).toMatchObject({ type: 'position', name: 'ops_meta_desk', source: 'metadata', packageId: OPS });
      });

      it('CONTROL: where the catalog reads whole, the metadata service\'s served holder changes nothing the catalog serves', async () => {
        const h = alone(
          [set('ops_clerk', OPS, WITHIN), set(TWIN, OPS, WITHIN), position('ops_desk', OPS, ['ops_clerk'])],
          { refused: [TWIN] },
          { list: async (type: string) => [
            set('ops_clerk', CRM, BREACH), set(TWIN, CRM, BREACH), set('crm_super', CRM, BREACH), position('ops_desk', CRM, ['crm_super']),
          ].filter((i) => i.__type === type).map(({ __type, ...rest }) => rest) },
        );
        await expect(h.insert(ctxOf('sys_user_permission_set', { user_id: 'u_bot', permission_set: 'ops_clerk' }))).resolves.toBeUndefined();
        await expect(h.insert(ctxOf('sys_user_permission_set', { user_id: 'u_bot', permission_set: TWIN }))).resolves.toBeUndefined();
        await expect(h.insert(ctxOf('sys_user_position', { user_id: 'u_bot', position: 'ops_desk' }))).resolves.toBeUndefined();
        expect(h.warn).not.toHaveBeenCalled();
      });
    });
  });

  it('a disabled position kept in the metadata service reads its sets from its own package, as it will once enabled: a within-ceiling set moves onto the account', async () => {
    const PICK_SET = 'hr_pick';
    const PICK_POSITION = 'hr_kept_picker';
    const OPS = 'com.acme.ops';
    const kept = [{ __type: 'position', name: PICK_POSITION, label: PICK_POSITION, permissionSets: [PICK_SET], _packageId: HR }];
    for (const disable of [false, true]) {
      const h = await boot(kept);
      const registry = (h.engine as any).registry;
      registry.installPackage({ id: HR, name: HR, version: '1.0.0', type: 'app', namespace: 'hr' } as never, 'code');
      // The package's own set within the ceiling, and another package's set of the same name above it.
      registry.registerItem('permission', { name: PICK_SET, label: PICK_SET, objects: { crm_lead: { allowRead: true } }, _packageId: HR } as any, 'name' as any, HR);
      registry.installPackage({ id: OPS, name: OPS, version: '1.0.0', type: 'app', namespace: 'ops' } as never, 'code');
      registry.registerItem('permission', {
        name: PICK_SET, label: PICK_SET, objects: { crm_lead: { allowRead: true, viewAllRecords: true } }, _packageId: OPS,
      } as any, 'name' as any, OPS);
      const position: any = await assign(h, 'u_person', PICK_POSITION);
      if (disable) registry.disablePackage(HR);
      await move(h, 'sys_user_position', position.id, 'u_bot');
      expect((await rows(h, 'sys_user_position', { id: position.id }))[0]?.user_id).toBe('u_bot');
    }
  });

  it('a metadata-service list that could not read every loader is said at `warn`, not read as no holder', async () => {
    const KEPT_SET = 'hr_kept_super';
    const loader = { lost: false };
    const h = await boot(
      [{ __type: 'permission', name: KEPT_SET, label: KEPT_SET, objects: { crm_lead: { allowRead: true, viewAllRecords: true } }, _packageId: HR }],
      loader,
    );
    const registry = (h.engine as any).registry;
    registry.installPackage({ id: HR, name: HR, version: '1.0.0', type: 'app', namespace: 'hr' } as never, 'code');
    const set: any = await grant(h, 'u_person', KEPT_SET);
    registry.disablePackage(HR);
    loader.lost = true;
    const warned = () => (h.ctx.logger.warn as any).mock.calls.filter(([msg]: [string]) => String(msg).includes('agent ceiling'));
    expect(warned()).toHaveLength(0);
    await move(h, 'sys_user_permission_set', set.id, 'u_bot');
    expect(warned()).toHaveLength(1);
  });
});
