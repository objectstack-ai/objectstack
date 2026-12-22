// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [objectstack#41280] `ISecurityService.describePermissionSetUsage` — each
 * permission set by whom it reaches, which Setup's permission-set list serves:
 * the positions whose definition grants it in force (the same reading
 * `describePositionGrants` serves position by position), and the distinct
 * people it reaches, served only to a caller who may read both kinds of
 * assignment row.
 */

import { describe, it, expect, vi } from 'vitest';
import { PerfTiming, runWithPerfTiming } from '@objectstack/observability';
import { SecurityPlugin } from './security-plugin.js';
import type { PermissionSet } from '@objectstack/spec/security';
import type { ISecurityService, PermissionSetUsageSummary } from '@objectstack/spec/contracts';

const ORG = 'org_a';

function set(name: string, objects: Record<string, unknown> = {}): PermissionSet {
  return { name, label: name, objects, fields: {}, systemPermissions: [], tabPermissions: {} } as any;
}

/** The permission sets the evaluator resolves names against. */
const SETS: PermissionSet[] = [
  set('member_default'),
  set('crm_sales_user'),
  set('forecasting'),
  // Same name as the position, declared by no definition: granted by nothing.
  set('sales_manager'),
  // Same name as a position that DECLARES it: a declared binding.
  set('service_agent'),
  // Same name as a position, switched off in the ledger, declared by none.
  set('marketing_user'),
  // Same name as the guest anchor, declared by none.
  set('guest'),
];

/** The position definitions the catalog holds. */
const POSITIONS = [
  { name: 'sales_rep', permissionSets: ['crm_sales_user'] },
  { name: 'sales_manager', permissionSets: ['crm_sales_user', 'forecasting'] },
  { name: 'service_agent', permissionSets: ['service_agent'] },
  { name: 'marketing_user', permissionSets: [] },
  { name: 'switched_off', permissionSets: ['forecasting'] },
  { name: 'guest', permissionSets: [] },
];

const TABLES: Record<string, Array<Record<string, unknown>>> = {
  sys_member: [
    { user_id: 'u1', organization_id: ORG, role: 'member' },
    { user_id: 'u2', organization_id: ORG, role: 'member' },
    { user_id: 'u3', organization_id: ORG, role: 'member' },
  ],
  sys_user_position: [
    { user_id: 'u1', organization_id: ORG, position: 'sales_manager' },
    { user_id: 'u2', organization_id: ORG, position: 'sales_rep' },
    { user_id: 'u3', organization_id: ORG, position: 'sales_rep' },
    { user_id: 'u3', organization_id: ORG, position: 'switched_off' },
  ],
  sys_user_permission_set: [
    // u2 holds crm_sales_user through sales_rep AND directly: one person.
    // `granted_by` names an admin: a row with none is a platform grant and
    // is no personal exception (#41281).
    { user_id: 'u2', organization_id: ORG, permission_set: 'crm_sales_user', granted_by: 'admin' },
    { user_id: 'u3', organization_id: ORG, permission_set: 'service_agent', granted_by: 'admin' },
  ],
  sys_metadata_activation: [
    { metadata_type: 'permission', name: 'marketing_user', package_id: null, active: false },
    { metadata_type: 'position', name: 'switched_off', package_id: null, active: false },
  ],
};

function matches(row: Record<string, unknown>, where: Record<string, any> | undefined): boolean {
  for (const [key, cond] of Object.entries(where ?? {})) {
    // The reads under test filter by equality and `$in` only; a combinator is refused, never read as a field.
    if (key.startsWith('$')) throw new Error(`describe-permission-set-usage double: unsupported combinator ${key}`);
    if (cond && typeof cond === 'object' && Array.isArray(cond.$in)) {
      if (!cond.$in.includes(row[key])) return false;
    } else if (row[key] !== cond) return false;
  }
  return true;
}

async function boot() {
  const definitions = (type: string) =>
    type === 'position' ? POSITIONS : type === 'permission' ? SETS.map((s) => ({ ...s })) : [];
  const ql: any = {
    registerMiddleware: () => {},
    getSchema: () => null,
    registry: {
      getItem: (type: string, name: string) => definitions(type).find((d: any) => d.name === name),
      listItems: (type: string) => definitions(type),
      isPackageDisabled: () => false,
      getObject: (name: string) => (name in TABLES ? { name } : undefined),
    },
    find: async (object: string, query: any) =>
      (TABLES[object] ?? []).filter((r) => matches(r, query?.where)).slice(0, query?.limit ?? Infinity),
  };
  const metadata: any = { get: async () => null, list: async () => SETS };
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
  return { svc };
}

const bySet = (summaries: PermissionSetUsageSummary[]) =>
  Object.fromEntries(summaries.map((s) => [s.permissionSet, s]));

const NAMES = ['crm_sales_user', 'forecasting', 'service_agent', 'marketing_user', 'nobody'];

describe('[objectstack#41280] describePermissionSetUsage — whom a permission set reaches, as enforced', () => {
  it('lists the positions that grant each set in force, and agrees with describePositionGrants', async () => {
    const { svc } = await boot();
    const caller = { isSystem: true, tenantId: ORG } as any;
    const out = bySet(await svc.describePermissionSetUsage!(NAMES, caller));
    expect(out.crm_sales_user.positions).toEqual(['sales_rep', 'sales_manager']);
    // `switched_off` names forecasting but grants nothing: not listed.
    expect(out.forecasting.positions).toEqual(['sales_manager']);
    expect(out.service_agent.positions).toEqual(['service_agent']);
    expect(out.marketing_user.positions).toEqual([]);
    expect(out.nobody.positions).toEqual([]);
    const grants = await svc.describePositionGrants!(POSITIONS.map((p) => p.name), caller);
    for (const name of NAMES) {
      const granting = grants.filter((g) => g.permissionSets.some((p) => p.name === name)).map((g) => g.position).sort();
      expect([...out[name].positions].sort(), name).toEqual(granting);
    }
  });

  it('counts each person once, through positions and direct grants', async () => {
    const { svc } = await boot();
    const out = bySet(await svc.describePermissionSetUsage!(NAMES, { isSystem: true, tenantId: ORG } as any));
    expect(out.crm_sales_user.holderCount).toBe(3); // u1 (manager), u2 (rep + direct), u3 (rep)
    expect(out.crm_sales_user.directHolderCount).toBe(1);
    expect(out.forecasting.holderCount).toBe(1); // u1; u3's switched_off grants nothing
    expect(out.service_agent.holderCount).toBe(1); // u3, directly
    expect(out.nobody.holderCount).toBe(0);
  });

  it('serves no count — null, never 0 — with no organization or to a caller who may not read the assignments', async () => {
    const { svc } = await boot();
    const orgless = await svc.describePermissionSetUsage!(['crm_sales_user'], { isSystem: true } as any);
    expect(orgless[0].holderCount).toBeNull();
    expect(orgless[0].directHolderCount).toBeNull();
    const member = await svc.describePermissionSetUsage!(['crm_sales_user'], { userId: 'u2', tenantId: ORG, positions: [], permissions: [] } as any);
    expect(member[0].holderCount).toBeNull();
    expect(member[0].positions).toEqual(['sales_rep', 'sales_manager']);
  });

  it('[#42697] each step is one Server-Timing member; the answer is the same with none collected', async () => {
    const { svc } = await boot();
    const caller = { isSystem: true, tenantId: ORG } as any;
    const timing = new PerfTiming();
    const timed = await runWithPerfTiming(timing, () => svc.describePermissionSetUsage!(NAMES, caller));
    expect(timing.marks().map((m) => m.name)).toEqual(['usage-reach', 'usage-adjustments']);
    expect(timed).toEqual(await svc.describePermissionSetUsage!(NAMES, caller));
  });
});
