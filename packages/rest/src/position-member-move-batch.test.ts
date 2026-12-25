// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D12; ADR-0034] The writes Setup's position Members tab makes when
 * it edits a member row in place and when it moves a person to another
 * position (objectstack#41805), measured through the real `RestServer` routes
 * over the real protocol, `ObjectQL`, `SqlDriver` and `SecurityPlugin` — the
 * delegated-administration gate in its production seat — with every outcome
 * read back from the `sys_user_position` table.
 *
 * - An edit in place is ONE by-id update of the row. The gate judges it: a
 *   delegate may change the end date and note of a row inside their subtree,
 *   and may not move the row's business unit out of it.
 * - A move is ONE cross-object batch: remove the row of the old position,
 *   write the row of the new one. The gate judges each op on its own, and a
 *   refusal of either — or any other failure of the second op — rolls back
 *   both, so the person still holds the old position. The refusal names the
 *   op (`failedOperation`), which the tab turns into "the removal" or "the new
 *   assignment".
 * - Re-adding a person whose row has ended is the same batch: remove the
 *   ended row, write a fresh one.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysUser, SysMember, SysBusinessUnit, SysBusinessUnitMember } from '@objectstack/platform-objects/identity';
import { RestServer } from './rest-server';

const ORG = 'org_a';
const SYS = { context: { isSystem: true, tenantId: ORG } } as any;
const ROW_CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const READ = { allowRead: true };

const PERMISSIONS = [
  { name: 'rep_user', label: 'Rep', objects: { sys_user: READ } },
  { name: 'mgr_user', label: 'Manager', objects: { sys_user: READ } },
  { name: 'vp_user', label: 'VP', objects: { sys_user: READ } },
  {
    name: 'qa_tenant_admin', label: 'Tenant admin',
    objects: { '*': { ...ROW_CRUD, viewAllRecords: true, modifyAllRecords: true } },
  },
  {
    // The east delegate: may place people in the east subtree, and hand out
    // the sets the rep and manager positions list — not the VP's.
    name: 'east_admin', label: 'East delegate',
    objects: { sys_user_position: ROW_CRUD, sys_user: READ, sys_business_unit: READ, sys_business_unit_member: READ },
    adminScope: {
      businessUnit: 'east', includeSubtree: true, manageAssignments: true,
      assignablePermissionSets: ['rep_user', 'mgr_user'],
    },
  },
];
const POSITIONS = [
  { name: 'sales_rep', label: 'Sales rep', permissionSets: ['rep_user'] },
  { name: 'sales_manager', label: 'Sales manager', permissionSets: ['mgr_user'] },
  { name: 'sales_vp', label: 'Sales VP', permissionSets: ['vp_user'] },
];

const USERS = ['u_admin', 'u_delegate', 'u_target'];
const contextOf = (userId: string, set: string) =>
  ({ userId, positions: [], permissions: [set], tenantId: ORG, accessible_org_ids: [ORG], org_user_ids: USERS });
const ADMIN = contextOf('u_admin', 'qa_tenant_admin');
const DELEGATE = contextOf('u_delegate', 'east_admin');

function makeRes() {
  const res: any = {
    write: () => true, end: () => {},
    header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

async function boot() {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any),
    true,
  );
  await engine.init();
  engines.push(engine);
  const manifestObjects: Array<{ name?: string }> = [];
  const services: Record<string, unknown> = {
    // The plugin's own objects ride on its manifest; the assignment table is taken from there.
    manifest: { register: (m: { objects?: Array<{ name?: string }> }) => { manifestObjects.push(...(m.objects ?? [])); } },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'position' ? POSITIONS.find((p) => p.name === name)
          : type === 'permission' ? PERMISSIONS.find((p) => p.name === name)
          : type === 'capability' ? undefined
          : engine.getSchema(name)) ?? null,
      list: async (type: string) => (type === 'position' ? POSITIONS : type === 'permission' ? PERMISSIONS : []),
    },
  };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    hook: vi.fn(),
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: null });
  await plugin.init(ctx);
  engine.registerApp({
    id: 'com.objectstack.qa.position-member-move-batch',
    name: 'Position member edit and move',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      SysUser, SysMember, SysBusinessUnit, SysBusinessUnitMember,
      ...manifestObjects.filter((o) => o.name === 'sys_user_position'),
    ],
  } as any);
  await engine.syncSchemas();
  await plugin.start(ctx);
  vi.spyOn((engine as any).logger, 'warn').mockImplementation(() => undefined);

  await engine.insert('sys_business_unit', [
    { id: 'bu_hq', name: 'hq', parent_business_unit_id: null, organization_id: ORG },
    { id: 'bu_east', name: 'east', parent_business_unit_id: 'bu_hq', organization_id: ORG },
    { id: 'bu_east_field', name: 'east_field', parent_business_unit_id: 'bu_east', organization_id: ORG },
    { id: 'bu_west', name: 'west', parent_business_unit_id: 'bu_hq', organization_id: ORG },
  ], SYS);
  for (const userId of USERS) {
    await engine.insert('sys_user', { id: userId, email: `${userId}@example.test`, name: userId }, SYS);
    await engine.insert('sys_member', { id: `m_${userId}`, user_id: userId, organization_id: ORG, role: 'member' }, SYS);
  }
  await engine.insert('sys_business_unit_member',
    { id: 'bum_target', user_id: 'u_target', business_unit_id: 'bu_east_field', organization_id: ORG }, SYS);
  await engine.insert('sys_user_position', {
    id: 'pos_rep', user_id: 'u_target', position: 'sales_rep', business_unit_id: 'bu_east_field',
    organization_id: ORG, reason: 'new hire',
  }, SYS);

  const protocol = new ObjectStackProtocolImplementation(engine as any);
  const noop = () => {};
  const rest = new RestServer(
    { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} } as any,
    protocol as any, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined,
    (async () => engine) as any,
  );
  let caller: Record<string, unknown> = ADMIN;
  (rest as any).resolveExecCtx = async () => caller;
  rest.registerRoutes();
  const call = async (as: Record<string, unknown>, method: string, path: string, req: Record<string, unknown>) => {
    caller = as;
    const route = rest.getRoutes().find((r: any) => r.method === method && r.path === path);
    expect(route, `${method} ${path}`).toBeDefined();
    const res = makeRes();
    await route!.handler({ method, params: {}, query: {}, headers: {}, ...req } as any, res);
    return { status: (res._status ?? 200) as number, body: res._json };
  };
  const batch = (as: Record<string, unknown>, operations: unknown[]) =>
    call(as, 'POST', '/api/v1/batch', { body: { operations } });
  const update = (as: Record<string, unknown>, id: string, body: Record<string, unknown>) =>
    call(as, 'PATCH', '/api/v1/data/:object/:id', { params: { object: 'sys_user_position', id }, body });
  /** The target's rows, as stored. */
  const rows = async () =>
    ((await engine.find('sys_user_position', { where: { user_id: 'u_target' }, context: SYS.context })) as any[])
      .map((r) => ({ id: r.id, position: r.position, business_unit_id: r.business_unit_id ?? null, valid_until: r.valid_until ?? null, reason: r.reason ?? null, created_at: r.created_at }))
      .sort((a, b) => String(a.position).localeCompare(String(b.position)));
  return { engine, batch, update, rows };
}

/** The ops of a move of `u_target` off row `from` onto `position`, as the tab plans them. */
const moveOps = (from: string, position: string, extra: Record<string, unknown> = {}) => [
  { object: 'sys_user_position', action: 'delete', id: from },
  {
    object: 'sys_user_position', action: 'create',
    data: { user_id: 'u_target', position, business_unit_id: 'bu_east_field', reason: 'promoted', ...extra },
  },
];

let h: Awaited<ReturnType<typeof boot>>;
beforeEach(async () => { h = await boot(); });

describe('[ADR-0090 D12] an edit of a member row in place is one update, judged by the delegated-administration gate', () => {
  it('a tenant-level administrator changes only the end date: the same row, its id and created_at kept', async () => {
    const [before] = await h.rows();
    const answer = await h.update(ADMIN, 'pos_rep', { valid_until: '2027-04-01T00:00:00.000Z' });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    const after = await h.rows();
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe('pos_rep');
    expect(after[0].created_at).toEqual(before.created_at);
    expect(String(after[0].valid_until)).toMatch(/^2027-04-01/);
    expect(after[0].reason).toBe('new hire');
  });

  it('a delegate changes the end date and note of a row inside their subtree', async () => {
    const answer = await h.update(DELEGATE, 'pos_rep', { valid_until: '2027-04-01T00:00:00.000Z', reason: 'acting' });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect((await h.rows()).map((r) => [r.id, r.reason])).toEqual([['pos_rep', 'acting']]);
  });

  it('a delegate may not move the row to a business unit outside their subtree: refused, the row unchanged', async () => {
    const answer = await h.update(DELEGATE, 'pos_rep', { business_unit_id: 'bu_west' });
    expect([answer.status, answer.body?.code ?? answer.body?.error?.code], JSON.stringify(answer.body))
      .toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
    expect((await h.rows()).map((r) => [r.id, r.business_unit_id])).toEqual([['pos_rep', 'bu_east_field']]);
  });
});

describe('[ADR-0034; ADR-0090 D12] a move is one atomic batch, each op judged by the gate on its own', () => {
  it('a delegate moves a person inside their scope: the person holds exactly the new position', async () => {
    const answer = await h.batch(DELEGATE, moveOps('pos_rep', 'sales_manager'));
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect((await h.rows()).map((r) => r.position)).toEqual(['sales_manager']);
  });

  it('a delegate moves a person to a position outside their scope: the whole request is refused, naming the new assignment, and nothing changes', async () => {
    const answer = await h.batch(DELEGATE, moveOps('pos_rep', 'sales_vp'));
    expect(answer.status, JSON.stringify(answer.body)).toBe(403);
    expect(answer.body.code).toBe('DELEGATION_SCOPE_VIOLATION');
    expect(answer.body.failedOperation).toEqual({ index: 1, object: 'sys_user_position' });
    // The removal ran first and was admitted; the rollback put the row back.
    expect((await h.rows()).map((r) => [r.id, r.position])).toEqual([['pos_rep', 'sales_rep']]);
  });

  it('a delegate moves a row whose business unit is outside their subtree: the removal is refused, and nothing changes', async () => {
    await h.engine.update('sys_user_position', { id: 'pos_rep', business_unit_id: 'bu_west' }, SYS);
    const answer = await h.batch(DELEGATE, moveOps('pos_rep', 'sales_manager'));
    expect(answer.status, JSON.stringify(answer.body)).toBe(403);
    expect(answer.body.failedOperation).toEqual({ index: 0, object: 'sys_user_position' });
    expect((await h.rows()).map((r) => [r.id, r.position])).toEqual([['pos_rep', 'sales_rep']]);
  });

  it('a move whose second op fails for any reason leaves the person in the original position', async () => {
    // The person already holds the target position in the same unit, so the new
    // row collides with the unique (user_id, position, business_unit_id,
    // organization_id) index.
    await h.engine.insert('sys_user_position', {
      id: 'pos_mgr', user_id: 'u_target', position: 'sales_manager', business_unit_id: 'bu_east_field', organization_id: ORG,
    }, SYS);
    const answer = await h.batch(ADMIN, moveOps('pos_rep', 'sales_manager'));
    expect(answer.status, JSON.stringify(answer.body)).toBeGreaterThanOrEqual(400);
    expect(answer.body.failedOperation).toEqual({ index: 1, object: 'sys_user_position' });
    expect((await h.rows()).map((r) => [r.id, r.position])).toEqual([['pos_mgr', 'sales_manager'], ['pos_rep', 'sales_rep']]);
  });
});

describe('[ADR-0034] re-adding a person whose row has ended is one request', () => {
  it('the ended row is removed and the fresh row written in one batch', async () => {
    await h.engine.update('sys_user_position', { id: 'pos_rep', valid_until: '2020-01-01T00:00:00.000Z' }, SYS);
    const answer = await h.batch(DELEGATE, [
      { object: 'sys_user_position', action: 'delete', id: 'pos_rep' },
      { object: 'sys_user_position', action: 'create', data: { user_id: 'u_target', position: 'sales_rep', business_unit_id: 'bu_east_field' } },
    ]);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    const after = await h.rows();
    expect(after).toHaveLength(1);
    expect(after[0].id).not.toBe('pos_rep');
    expect(after[0].valid_until).toBeNull();
  });
});
