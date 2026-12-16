// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41282 ruling ①] `ISecurityService.describeAccessOverview` — per object,
 * which positions read it and how many others read it through their own
 * grants.
 *
 * The pins are AGREEMENTS, never a second reading of a rule:
 *
 *  - each position's chips are exactly the `allowRead` rows of
 *    `describePositionObjectAccess` for that position (the 能做什么 tab the
 *    chip opens);
 *  - each holder count is `describePositionGrants`' count for the position;
 *  - the exception count is the people whose personal exceptions — the
 *    grants `describePermissionSetUsage`'s `directHolderCount` counts, by the
 *    one predicate `isSystemPermissionSetGrant` — read the object while they
 *    hold none of its chip positions, members of the organization only, no
 *    AI service account;
 *  - every count is `null`, never `0`, for a caller who may not read the rows
 *    it counts.
 */

import { describe, it, expect, vi } from 'vitest';
import { SecurityPlugin } from './security-plugin.js';
import type { PermissionSet } from '@objectstack/spec/security';
import type { ISecurityService } from '@objectstack/spec/contracts';
import { ACCESS_OVERVIEW_GRANT_ROW_LIMIT } from './security-plugin-position-access.js';

const ORG = 'org_a';

function set(name: string, objects: Record<string, unknown> = {}): PermissionSet {
  return { name, label: name, objects, fields: {}, systemPermissions: [], tabPermissions: {} } as any;
}

const SETS: PermissionSet[] = [
  set('member_default', { note: { allowRead: true } }),
  set('everyone_reader', { account: { allowRead: true } }),
  set('crm_sales_user', { account: { allowRead: true, allowEdit: true }, opportunity: { allowRead: true } }),
  set('forecasting', { forecast: { allowRead: true, allowEdit: true } }),
  set('opportunity_creator', { opportunity: { allowCreate: true } }),
];

const POSITIONS = [
  { name: 'everyone', permissionSets: ['everyone_reader'] },
  { name: 'guest', permissionSets: ['everyone_reader'] },
  { name: 'platform_admin', permissionSets: [] },
  { name: 'sales_rep', permissionSets: ['crm_sales_user'] },
  { name: 'sales_manager', permissionSets: ['crm_sales_user', 'forecasting'] },
  { name: 'switched_off', permissionSets: ['forecasting'] },
];

/** `forecast` is private; `invoice` is read by nobody. */
const OBJECTS = [
  { name: 'account', fields: {} },
  { name: 'opportunity', fields: {} },
  { name: 'note', fields: {} },
  { name: 'forecast', fields: {}, access: { default: 'private' } },
  { name: 'invoice', fields: {} },
];

function tables(): Record<string, Array<Record<string, unknown>>> {
  return {
    sys_member: ['u1', 'u2', 'u3', 'u5', 'u6', 'u7'].map((user_id) => ({ user_id, organization_id: ORG, role: 'member' })),
    sys_user_position: [
      { user_id: 'u1', organization_id: ORG, position: 'sales_rep' },
      { user_id: 'u3', organization_id: ORG, position: 'sales_manager' },
      { user_id: 'u5', organization_id: ORG, position: 'sales_rep' },
    ],
    sys_user: [
      { id: 'u7', principal_kind: 'agent' },
    ],
    sys_user_permission_set: [
      // u2 holds no position but everyone: forecasting is an exception on forecast.
      { user_id: 'u2', organization_id: ORG, permission_set: 'forecasting', granted_by: 'u9' },
      // u3 already reads forecast as a sales manager: not an exception.
      { user_id: 'u3', organization_id: ORG, permission_set: 'forecasting', granted_by: 'u9' },
      // u4 is not a member of the organization: the grant does not apply.
      { user_id: 'u4', organization_id: ORG, permission_set: 'forecasting', granted_by: 'u9' },
      // u5 is a sales rep with a create-only grant: no READ, so no exception.
      { user_id: 'u5', organization_id: ORG, permission_set: 'opportunity_creator', granted_by: 'u9' },
      // u6 is reached only by a grant the platform maintains (no granter): no exception.
      { user_id: 'u6', organization_id: ORG, permission_set: 'forecasting', granted_by: null },
      // u7 is an AI service account: not a person, never counted.
      { user_id: 'u7', organization_id: ORG, permission_set: 'forecasting', granted_by: 'u9' },
    ],
    sys_metadata_activation: [
      { metadata_type: 'position', name: 'switched_off', package_id: null, active: false },
    ],
  };
}

function matches(row: Record<string, unknown>, where: Record<string, any> | undefined): boolean {
  for (const [key, cond] of Object.entries(where ?? {})) {
    if (key.startsWith('$')) throw new Error(`describe-access-overview double: unsupported combinator ${key}`);
    if (cond && typeof cond === 'object' && Array.isArray(cond.$in)) {
      if (!cond.$in.includes(row[key])) return false;
    } else if (row[key] !== cond) return false;
  }
  return true;
}

async function boot(data = tables(), opts: { failOn?: string } = {}) {
  const definitions = (type: string) =>
    type === 'position' ? POSITIONS : type === 'permission' ? SETS.map((s) => ({ ...s })) : [];
  const ql: any = {
    registerMiddleware: () => {},
    getSchema: (name: string) => OBJECTS.find((o) => o.name === name) ?? null,
    registry: {
      getItem: (type: string, name: string) => definitions(type).find((d: any) => d.name === name),
      listItems: (type: string) => definitions(type),
      isPackageDisabled: () => false,
      getObject: (name: string) => (name in data ? { name } : OBJECTS.find((o) => o.name === name)),
      getAllObjects: () => OBJECTS,
    },
    find: async (object: string, query: any) => {
      if (object === opts.failOn) throw Object.assign(new Error('store down'), { code: 'ECONNREFUSED' });
      return (data[object] ?? []).filter((r) => matches(r, query?.where)).slice(0, query?.limit ?? Infinity);
    },
  };
  const metadata: any = { get: async () => null, list: async (type: string) => (type === 'position' ? POSITIONS : SETS) };
  const services: Record<string, any> = { manifest: { register: vi.fn() }, objectql: ql, metadata };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' } as any);
  await plugin.init(ctx);
  await plugin.start(ctx);
  const svc = ctx.registerService.mock.calls.find((c: any[]) => c[0] === 'security')?.[1] as ISecurityService;
  return { svc, plugin, ql };
}

const ADMIN = { isSystem: true, tenantId: ORG } as any;

describe('[#41282] describeAccessOverview — per object, who reads it', () => {
  it('lists the positions but guest and platform_admin, and every registered object', async () => {
    const { svc } = await boot();
    const out = await svc.describeAccessOverview!(ADMIN);
    expect(out.organizationId).toBe(ORG);
    expect(out.positions.map((p) => p.position)).toEqual(['everyone', 'sales_manager', 'sales_rep', 'switched_off']);
    expect(out.objects.map((o) => o.object)).toEqual(['account', 'forecast', 'invoice', 'note', 'opportunity']);
    // Read by nobody: listed, with no chip.
    expect(out.objects.find((o) => o.object === 'invoice')).toEqual({ object: 'invoice', positions: [], exceptionHolderCount: 0 });
  });

  it('each chip is an allowRead row of that position\'s describePositionObjectAccess answer', async () => {
    const { svc } = await boot();
    const out = await svc.describeAccessOverview!(ADMIN);
    for (const { position } of out.positions) {
      const tab = await svc.describePositionObjectAccess!(position, {}, ADMIN);
      const readable = tab.objects.filter((o) => o.allowRead).map((o) => o.object).sort();
      const chipped = out.objects.filter((o) => o.positions.includes(position)).map((o) => o.object).sort();
      expect(chipped, position).toEqual(readable);
    }
    // `everyone` carries the member baseline (note) beside its own binding.
    expect(out.objects.find((o) => o.object === 'note')?.positions).toEqual(['everyone']);
    // A switched-off position reads nothing.
    expect(out.objects.some((o) => o.positions.includes('switched_off'))).toBe(false);
  });

  it('each holder count is describePositionGrants\' count', async () => {
    const { svc } = await boot();
    const out = await svc.describeAccessOverview!(ADMIN);
    const grants = await svc.describePositionGrants!(out.positions.map((p) => p.position), ADMIN);
    expect(out.positions.map((p) => p.holderCount)).toEqual(grants.map((g) => g.holderCount));
    expect(out.positions.find((p) => p.position === 'sales_rep')?.holderCount).toBe(2);
  });

  it('counts a direct-grant reader who holds none of the object\'s chip positions, members only', async () => {
    const { svc } = await boot();
    const out = await svc.describeAccessOverview!(ADMIN);
    const exceptions = Object.fromEntries(out.objects.map((o) => [o.object, o.exceptionHolderCount]));
    // u2 only: u3 holds sales_manager, u4 is no member, u5's grant reads
    // nothing, u6's is the platform's, u7 is an AI service account.
    expect(exceptions).toEqual({ account: 0, forecast: 1, invoice: 0, note: 0, opportunity: 0 });
  });

  it('a hand-given exception holder who is not a platform administrator is still counted', async () => {
    const data = tables();
    // u2 also holds admin_full_access in another organization: no platform standing.
    data.sys_user_permission_set.push({ user_id: 'u2', organization_id: 'org_b', permission_set: 'admin_full_access', granted_by: 'u9' });
    const { svc } = await boot(data);
    const out = await svc.describeAccessOverview!(ADMIN);
    expect(out.objects.find((o) => o.object === 'forecast')?.exceptionHolderCount).toBe(1);
  });

  it('M1: one predicate — a platform-maintained grant is in neither count, a hand-given one in both', async () => {
    const data = tables();
    // Only two people: u2 (hand-given) and u6 (platform-maintained), both members, no position.
    data.sys_member = ['u2', 'u6'].map((user_id) => ({ user_id, organization_id: ORG, role: 'member' }));
    data.sys_user_position = [];
    data.sys_user = [];
    data.sys_user_permission_set = data.sys_user_permission_set.filter((r) => r.user_id === 'u2' || r.user_id === 'u6');
    const { svc } = await boot(data);
    const [usage] = await svc.describePermissionSetUsage!(['forecasting'], ADMIN);
    const overview = await svc.describeAccessOverview!(ADMIN);
    const forecast = overview.objects.find((o) => o.object === 'forecast');
    expect(usage.holderCount).toBe(2);
    expect(usage.directHolderCount).toBe(1);
    expect(forecast?.exceptionHolderCount).toBe(1);

    // The platform's grant handed over by hand: both counts move together.
    data.sys_user_permission_set = data.sys_user_permission_set.map((r) => ({ ...r, granted_by: 'u9' }));
    const { svc: handed } = await boot(data);
    const [usage2] = await handed.describePermissionSetUsage!(['forecasting'], ADMIN);
    const overview2 = await handed.describeAccessOverview!(ADMIN);
    expect(usage2.directHolderCount).toBe(2);
    expect(overview2.objects.find((o) => o.object === 'forecast')?.exceptionHolderCount).toBe(2);
  });

  it('S1: no per-person resolution — the reads do not grow with the people counted', async () => {
    const reads = async (people: number) => {
      const data = tables();
      const ids = Array.from({ length: people }, (_, i) => `p${i}`);
      data.sys_member = ids.map((user_id) => ({ user_id, organization_id: ORG, role: 'member' }));
      data.sys_user_position = [];
      data.sys_user = [];
      data.sys_user_permission_set = ids.map((user_id) => ({ user_id, organization_id: ORG, permission_set: 'forecasting', granted_by: 'u9' }));
      const { svc, ql } = await boot(data);
      const find = vi.spyOn(ql, 'find');
      const out = await svc.describeAccessOverview!(ADMIN);
      expect(out.objects.find((o) => o.object === 'forecast')?.exceptionHolderCount).toBe(people);
      return find.mock.calls.length;
    };
    expect(await reads(300)).toBe(await reads(3));
  });

  it('a caller who may not read the rows is told null, never 0; a truncated read is null', async () => {
    const { svc } = await boot();
    const out = await svc.describeAccessOverview!({
      userId: 'u1', tenantId: ORG, positions: ['sales_rep'], permissions: ['crm_sales_user'], systemPermissions: ['studio.access'],
    } as any);
    expect(out.positions.every((p) => p.holderCount === null)).toBe(true);
    expect(out.objects.every((o) => o.exceptionHolderCount === null)).toBe(true);
    // The chips are metadata and stay.
    expect(out.objects.find((o) => o.object === 'account')?.positions).toEqual(['everyone', 'sales_manager', 'sales_rep']);

    const none = await svc.describeAccessOverview!({ isSystem: true } as any);
    expect(none.organizationId).toBeNull();
    expect(none.objects.every((o) => o.exceptionHolderCount === null)).toBe(true);

    const data = tables();
    data.sys_member = [];
    data.sys_user_permission_set = Array.from({ length: ACCESS_OVERVIEW_GRANT_ROW_LIMIT }, (_, i) => ({
      user_id: `x${i}`, organization_id: ORG, permission_set: 'forecasting', granted_by: 'u9',
    }));
    const { svc: crowded } = await boot(data);
    const many = await crowded.describeAccessOverview!(ADMIN);
    expect(many.objects.every((o) => o.exceptionHolderCount === null)).toBe(true);
  });

  it('throws when a grant read fails — never an overview with no exceptions', async () => {
    const { svc } = await boot(tables(), { failOn: 'sys_user_permission_set' });
    await expect(svc.describeAccessOverview!(ADMIN)).rejects.toThrow();
  });

  it('admits only a system caller or a studio.access holder; setup.access alone is refused 403 before anything is read', async () => {
    const { svc, plugin } = await boot();
    // Every read the member could make ahead of the gate: the store, the
    // object registry, the metadata service and the per-context catalog loader.
    const reads = vi.fn();
    const watch = (target: any, label: string) => {
      // Own and inherited methods alike: a double with prototype methods is watched too.
      const keys = new Set<string>();
      for (let o = target; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
        for (const key of Object.getOwnPropertyNames(o)) if (key !== 'constructor') keys.add(key);
      }
      for (const key of keys) {
        const fn = target[key];
        if (typeof fn !== 'function') continue;
        target[key] = (...a: any[]) => { reads(label, key); return fn.apply(target, a); };
      }
    };
    watch((plugin as any).ql, 'ql');
    watch((plugin as any).ql.registry, 'registry');
    watch((plugin as any).metadata, 'metadata');
    const loader = (plugin as any).dbLoaderForContext;
    (plugin as any).dbLoaderForContext = (...a: any[]) => { reads('loader'); return loader.apply(plugin, a); };
    const refused = [
      undefined,
      { tenantId: ORG },
      { userId: 'u_member', tenantId: ORG, systemPermissions: [] },
      { userId: 'u_org_admin', tenantId: ORG, systemPermissions: ['setup.access', 'manage_users'] },
    ];
    for (const caller of refused) {
      await expect(svc.describeAccessOverview!(caller as any))
        .rejects.toMatchObject({ code: 'PERMISSION_DENIED', statusCode: 403 });
    }
    expect(reads).not.toHaveBeenCalled();

    const admitted = await svc.describeAccessOverview!({ userId: 'u_access_admin', tenantId: ORG, systemPermissions: ['studio.access'] } as any);
    const system = await svc.describeAccessOverview!(ADMIN);
    expect(admitted.objects.map((o) => [o.object, o.positions])).toEqual(system.objects.map((o) => [o.object, o.positions]));
  });
});
