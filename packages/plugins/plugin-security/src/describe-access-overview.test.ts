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
import { PerfTiming, runWithPerfTiming } from '@objectstack/observability';
import { FileI18nAdapter } from '@objectstack/service-i18n';
import { SecurityPlugin } from './security-plugin.js';
import { SecurityTranslations } from './translations/index.js';
import type { PermissionSet } from '@objectstack/spec/security';
import type { ISecurityService } from '@objectstack/spec/contracts';
import { ACCESS_OVERVIEW_GRANT_ROW_LIMIT, ACCESS_OVERVIEW_TIMING } from './security-plugin-position-access.js';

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

async function boot(data = tables(), opts: { failOn?: string; extraSets?: PermissionSet[]; extraObjects?: string[]; extraPositions?: Array<{ name: string; label?: string; permissionSets: string[] }>; i18n?: unknown; approvals?: unknown } = {}) {
  const sets = [...SETS, ...(opts.extraSets ?? [])];
  const objects = [...OBJECTS, ...(opts.extraObjects ?? []).map((name) => ({ name, fields: {} }))];
  const positions = [...POSITIONS, ...(opts.extraPositions ?? [])];
  const definitions = (type: string) =>
    type === 'position' ? positions : type === 'permission' ? sets.map((s) => ({ ...s })) : [];
  const ql: any = {
    registerMiddleware: () => {},
    getSchema: (name: string) => objects.find((o) => o.name === name) ?? null,
    registry: {
      getItem: (type: string, name: string) => definitions(type).find((d: any) => d.name === name),
      listItems: (type: string) => definitions(type),
      isPackageDisabled: () => false,
      getObject: (name: string) => (name in data ? { name } : objects.find((o) => o.name === name)),
      getAllObjects: () => objects,
    },
    find: async (object: string, query: any) => {
      if (object === opts.failOn) throw Object.assign(new Error('store down'), { code: 'ECONNREFUSED' });
      return (data[object] ?? []).filter((r) => matches(r, query?.where)).slice(0, query?.limit ?? Infinity);
    },
  };
  const metadata: any = { get: async () => null, list: async (type: string) => (type === 'position' ? positions : sets) };
  const services: Record<string, any> = { manifest: { register: vi.fn() }, objectql: ql, metadata, ...(opts.i18n ? { i18n: opts.i18n } : {}), ...(opts.approvals ? { approvals: opts.approvals } : {}) };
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

/**
 * [#42697] Positions that share sets, one switched off among them, and a set
 * (`region_lead`) named like a switched-off position: a ledger row of one type
 * must not reach the other's item when all are read together.
 */
const SHARING_POSITIONS = [
  { name: 'account_exec', permissionSets: ['crm_sales_user', 'opportunity_creator'] },
  { name: 'analyst', permissionSets: ['forecasting', 'everyone_reader'] },
  { name: 'deal_desk', permissionSets: ['opportunity_creator', 'crm_sales_user', 'forecasting'] },
  { name: 'region_lead', permissionSets: ['crm_sales_user'] },
  { name: 'biller', permissionSets: ['region_lead', 'retired_reader'] },
];
const SHARING = {
  extraPositions: SHARING_POSITIONS,
  extraSets: [set('region_lead', { invoice: { allowRead: true } }), set('retired_reader', { note: { allowRead: true } })],
};
function sharingTables() {
  const data = tables();
  data.sys_metadata_activation.push(
    { metadata_type: 'position', name: 'region_lead', package_id: null, active: false },
    { metadata_type: 'permission', name: 'retired_reader', package_id: null, active: false },
    // A permission row named like a position switches off no position.
    { metadata_type: 'permission', name: 'analyst', package_id: null, active: false },
  );
  return data;
}
const ledgerReads = (find: { mock: { calls: any[][] } }) => find.mock.calls.filter(([object]) => object === 'sys_metadata_activation').length;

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

  it('[#42697] positions that share sets are each answered as they are alone', async () => {
    const { svc } = await boot(sharingTables(), SHARING);
    const out = await svc.describeAccessOverview!(ADMIN);
    const chips = Object.fromEntries(out.objects.map((o) => [o.object, o.positions]));
    expect(chips).toEqual({
      account: ['account_exec', 'analyst', 'deal_desk', 'everyone', 'sales_manager', 'sales_rep'],
      forecast: ['analyst', 'deal_desk', 'sales_manager'],
      // The set `region_lead` grants; the switched-off position of that name does not.
      invoice: ['biller'],
      // Never `biller`: its other set is switched off.
      note: ['everyone'],
      opportunity: ['account_exec', 'deal_desk', 'sales_manager', 'sales_rep'],
    });
    for (const { position } of out.positions) {
      const tab = await svc.describePositionObjectAccess!(position, {}, ADMIN);
      expect(out.objects.filter((o) => o.positions.includes(position)).map((o) => o.object), position)
        .toEqual(tab.objects.filter((o) => o.allowRead).map((o) => o.object).sort());
    }
  });

  it('[#42697] the store reads do not grow with the positions', async () => {
    const reads = async (extraPositions: Array<{ name: string; permissionSets: string[] }>) => {
      const { svc, ql } = await boot(tables(), { extraPositions });
      const find = vi.spyOn(ql, 'find');
      const out = await svc.describeAccessOverview!(ADMIN);
      expect(out.positions).toHaveLength(4 + extraPositions.length);
      return { all: find.mock.calls.length, ledger: ledgerReads(find) };
    };
    const few = await reads([]);
    const many = await reads(Array.from({ length: 40 }, (_, i) => ({ name: `extra_${i}`, permissionSets: ['crm_sales_user'] })));
    expect(many).toEqual(few);
    // The positions' sets once, the exceptions' reach twice (its positions, then its grants).
    expect(few.ledger).toBe(3);
  });

  it('[#42697] a ledger read that fails refuses the whole overview — never one with a position missing', async () => {
    const { svc } = await boot(tables(), { failOn: 'sys_metadata_activation' });
    await expect(svc.describeAccessOverview!(ADMIN)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    // Not the exception read's failure: with no organization only the positions' sets are read.
    await expect(svc.describeAccessOverview!({ isSystem: true } as any)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
  });

  it('[#42697] each step is one Server-Timing member; the answer is the same with none collected', async () => {
    const { svc } = await boot();
    const timing = new PerfTiming();
    const timed = await runWithPerfTiming(timing, () => svc.describeAccessOverview!(ADMIN));
    expect(timing.marks().map((m) => m.name)).toEqual(Object.values(ACCESS_OVERVIEW_TIMING).map((m) => m.name));
    expect(timed).toEqual(await svc.describeAccessOverview!(ADMIN));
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

/**
 * `ISecurityService.describeObjectAccess` (objectstack-ai/cloud#5439) — who
 * may do what on ONE object, per set and per position, on the same harness.
 * Agreements again: a position row is that position's `describePositionObjectAccess`
 * row for the object; a set row is the same computation over the set alone,
 * with `describePermissionSetUsage`'s positions and counts.
 */
describe('describeObjectAccess — who may do what on one object', () => {
  const VERBS = ['allowRead', 'allowCreate', 'allowEdit', 'allowDelete', 'allowExport', 'allowTransfer', 'readScope', 'writeScope'] as const;
  const pick = (row: Record<string, unknown> | undefined) => Object.fromEntries(VERBS.map((k) => [k, row?.[k]]));

  it('each position row is that position\'s describePositionObjectAccess row for the object', async () => {
    const { svc } = await boot();
    for (const object of ['account', 'opportunity', 'forecast', 'note']) {
      const out = await svc.describeObjectAccess!(object, ADMIN);
      const expected: Array<[string, Record<string, unknown>]> = [];
      for (const position of ['everyone', 'sales_manager', 'sales_rep', 'switched_off']) {
        const tab = await svc.describePositionObjectAccess!(position, {}, ADMIN);
        const row = tab.objects.find((o) => o.object === object);
        if (row) expected.push([position, { ...pick(row as any), grantedBy: row.grantedBy }]);
      }
      expect(out.positions.map((p) => [p.position, { ...pick(p as any), grantedBy: p.grantedBy }]), object).toEqual(expected);
    }
  });

  it('[#42697] positions that share sets answer as each does alone, in one ledger read for all of them', async () => {
    const { svc, ql } = await boot(sharingTables(), SHARING);
    const find = vi.spyOn(ql, 'find');
    const out = await svc.describeObjectAccess!('opportunity', ADMIN);
    // The sets once, their reach twice, the positions' sets once.
    expect(ledgerReads(find)).toBe(4);
    expect(out.positions.map((p) => [p.position, p.allowRead, p.allowCreate, p.grantedBy])).toEqual([
      ['account_exec', true, true, ['crm_sales_user', 'opportunity_creator']],
      ['deal_desk', true, true, ['crm_sales_user', 'opportunity_creator']],
      ['sales_manager', true, false, ['crm_sales_user']],
      ['sales_rep', true, false, ['crm_sales_user']],
    ]);
  });

  it('lists every set that grants a verb on its own, with the positions and people describePermissionSetUsage reads', async () => {
    const { svc } = await boot();
    const out = await svc.describeObjectAccess!('opportunity', ADMIN);
    expect(out).toMatchObject({ object: 'opportunity', registered: true, organizationId: ORG });
    // A create-only set is listed: the question is any verb, not read.
    expect(out.permissionSets.map((s) => s.permissionSet)).toEqual(['crm_sales_user', 'opportunity_creator']);
    const creator = out.permissionSets.find((s) => s.permissionSet === 'opportunity_creator')!;
    expect(pick(creator as any)).toMatchObject({ allowRead: false, allowCreate: true, allowEdit: false, allowDelete: false });
    const usage = await svc.describePermissionSetUsage!(['crm_sales_user', 'opportunity_creator'], ADMIN);
    expect(out.permissionSets.map((s) => [s.positions, s.holderCount, s.directHolderCount]))
      .toEqual(usage.map((u) => [u.positions, u.holderCount, u.directHolderCount]));
    // Reached only by a direct grant: no position, still listed.
    expect(creator.positions).toEqual([]);
    // A position row is the merge of its own sets: sales_rep reads, and creates nothing.
    expect(out.positions.find((p) => p.position === 'sales_rep')).toMatchObject({ allowRead: true, allowCreate: false, grantedBy: ['crm_sales_user'] });
  });

  it('a switched-off set grants nothing and is not listed; a name no object carries reads registered: false', async () => {
    const data = tables();
    data.sys_metadata_activation.push({ metadata_type: 'permission', name: 'forecasting', package_id: null, active: false });
    const { svc } = await boot(data);
    const out = await svc.describeObjectAccess!('forecast', ADMIN);
    expect(out.permissionSets.map((s) => s.permissionSet)).toEqual([]);
    const ghost = await svc.describeObjectAccess!('no_such_object', ADMIN);
    expect(ghost).toEqual({ object: 'no_such_object', registered: false, organizationId: ORG, permissionSets: [], positions: [] });
  });

  it('counts are null for a caller who may not read the rows they count, and with no organization', async () => {
    const { svc } = await boot();
    const out = await svc.describeObjectAccess!('account', {
      userId: 'u1', tenantId: ORG, positions: ['sales_rep'], permissions: ['crm_sales_user'], systemPermissions: ['studio.access'],
    } as any);
    expect(out.permissionSets.length).toBeGreaterThan(0);
    expect(out.permissionSets.every((s) => s.holderCount === null && s.directHolderCount === null)).toBe(true);
    expect(out.positions.every((p) => p.holderCount === null)).toBe(true);
    const none = await svc.describeObjectAccess!('account', { isSystem: true } as any);
    expect(none.organizationId).toBeNull();
    expect(none.positions.every((p) => p.holderCount === null)).toBe(true);
  });

  it('a person with studio.access who may read both assignment tables is told the counts, as the system is', async () => {
    const auditor = set('access_auditor', { sys_user_position: { allowRead: true }, sys_user_permission_set: { allowRead: true } });
    // The grant tables are registered here, so the person's own read admission decides.
    const { svc } = await boot(tables(), { extraSets: [auditor], extraObjects: ['sys_user_position', 'sys_user_permission_set'] });
    const asSystem = await svc.describeObjectAccess!('account', ADMIN);
    const asPerson = await svc.describeObjectAccess!('account', {
      userId: 'u1', tenantId: ORG, positions: ['sales_rep'], permissions: ['crm_sales_user', 'access_auditor'], systemPermissions: ['studio.access'],
    } as any);
    expect(asPerson.permissionSets.some((s) => s.holderCount !== null)).toBe(true);
    expect(asPerson.positions.some((p) => p.holderCount !== null)).toBe(true);
    expect(asPerson).toEqual(asSystem);
  });

  it('a baseline set says so: its positions and counts do not include the baseline every member holds', async () => {
    const { svc } = await boot();
    const out = await svc.describeObjectAccess!('note', ADMIN);
    const baseline = out.permissionSets.find((s) => s.permissionSet === 'member_default');
    expect(baseline).toMatchObject({ baseline: 'member', allowRead: true, positions: [], holderCount: 0 });
    const account = await svc.describeObjectAccess!('account', ADMIN);
    expect(account.permissionSets.every((s) => s.baseline === null)).toBe(true);
  });

  describe('[#43451] each row carries the name Setup shows for it', () => {
    const LABELLED = {
      extraSets: [{ ...set('crm_auditor', { account: { allowRead: true } }), label: 'Auditor' }, { ...set('nameless', { account: { allowRead: true } }), label: undefined } as any],
      extraPositions: [{ name: 'crm_lead', label: 'Sales lead', permissionSets: ['crm_auditor'] }],
    };
    /** The deployment's service: this package's own packs, beside an app's zh-CN labels. */
    const i18n = () => {
      const service = new FileI18nAdapter({ defaultLocale: 'en', fallbackLocale: 'en' });
      for (const [locale, data] of Object.entries(SecurityTranslations)) service.loadTranslations(locale, data as Record<string, unknown>);
      service.loadTranslations('zh-CN', { permissions: { crm_auditor: { label: '审计员' } }, positions: { crm_lead: { label: '销售主管' } } });
      return service;
    };
    const labels = async (locale: string | undefined, service?: unknown) => {
      const { svc } = await boot(tables(), { ...LABELLED, ...(service ? { i18n: service } : {}) });
      const out = await svc.describeObjectAccess!('account', { ...ADMIN, ...(locale ? { locale } : {}) });
      return Object.fromEntries([...out.permissionSets.map((s) => [s.permissionSet, s.label]), ...out.positions.map((p) => [p.position, p.label])]);
    };

    it('translated into the caller\'s locale, a built-in position\'s label included', async () => {
      const zh = await labels('zh-CN', i18n());
      expect(zh).toMatchObject({ crm_auditor: '审计员', crm_lead: '销售主管', everyone: SecurityTranslations['zh-CN'].positions!.everyone!.label });
      // A regional or bare tag reads the pack it matches, as the metadata route negotiates it.
      expect(await labels('zh', i18n())).toMatchObject({ crm_auditor: '审计员', crm_lead: '销售主管' });
    });

    it('as authored where nothing translates it, and by machine name where it has no label', async () => {
      const authored = { crm_auditor: 'Auditor', crm_lead: 'Sales lead', nameless: 'nameless', sales_rep: 'sales_rep' };
      expect(await labels('fr-FR', i18n())).toMatchObject(authored);
      expect(await labels(undefined, i18n())).toMatchObject(authored);
      expect(await labels('zh-CN')).toMatchObject(authored);
    });

    it('a translation service that throws costs the language, never the answer', async () => {
      expect(await labels('zh-CN', { getLocales: () => { throw new Error('packs unreadable'); }, getTranslations: () => ({}) }))
        .toMatchObject({ crm_auditor: 'Auditor', crm_lead: 'Sales lead' });
    });
  });

  it('throws when a read fails — never an answer that nobody may act', async () => {
    const { svc } = await boot(tables(), { failOn: 'sys_user_permission_set' });
    await expect(svc.describeObjectAccess!('account', ADMIN)).rejects.toThrow();
  });

  it('admits only a system caller or a studio.access holder; setup.access alone is refused 403', async () => {
    const { svc } = await boot();
    for (const caller of [undefined, { userId: 'u_org_admin', tenantId: ORG, systemPermissions: ['setup.access', 'manage_users'] }]) {
      await expect(svc.describeObjectAccess!('account', caller as any))
        .rejects.toMatchObject({ code: 'PERMISSION_DENIED', statusCode: 403 });
    }
  });
});

/**
 * [#44501] A count covers every assignment row of the organization, so a read
 * the platform admits for particular rows only (here a pending approver's, of
 * the one row under review) is no read to count by. A grant on the table is.
 */
describe('holder counts are served by a grant on the assignment tables, at every door that counts', () => {
  const TABLES = ['sys_user_position', 'sys_user_permission_set'] as const;
  const counts = async (granted: readonly string[]) => {
    const reader = set('assignment_reader', Object.fromEntries(granted.map((table) => [table, { allowRead: true }])));
    const approvals = { pendingApproverReadGrants: async () => new Map([['under_review', ['req_1']]]) };
    const { svc } = await boot(tables(), { extraSets: [reader], extraObjects: [...TABLES], approvals });
    const caller = {
      userId: 'u1', tenantId: ORG, positions: ['sales_rep'], permissions: ['crm_sales_user', 'assignment_reader'], systemPermissions: ['studio.access'],
    } as any;
    for (const table of TABLES) {
      expect(await svc.canReadObject!(table, caller), `${table}: the row under review is readable`).toBe(true);
    }
    const [grants, usage, overview, access] = [
      await svc.describePositionGrants!(['sales_rep'], caller),
      await svc.describePermissionSetUsage!(['crm_sales_user'], caller),
      await svc.describeAccessOverview!(caller),
      await svc.describeObjectAccess!('account', caller),
    ];
    const served = (values: Array<number | null>) => values.some((value) => value !== null);
    return {
      'position list': served(grants.map((g) => g.holderCount)),
      'permission-set list': served(usage.flatMap((u) => [u.holderCount, u.directHolderCount])),
      'overview, holders': served(overview.positions.map((p) => p.holderCount)),
      'overview, exceptions': served(overview.objects.map((o) => o.exceptionHolderCount)),
      'object access, sets': served(access.permissionSets.flatMap((s) => [s.holderCount, s.directHolderCount])),
      'object access, positions': served(access.positions.map((p) => p.holderCount)),
    };
  };
  const [BY_POSITION, BY_SET, BY_BOTH] = [
    ['position list', 'overview, holders', 'object access, positions'], ['overview, exceptions'], ['permission-set list', 'object access, sets'],
  ];

  it.each([
    ['no table', [], []],
    ['the position assignments alone', [TABLES[0]], BY_POSITION],
    ['the direct grants alone', [TABLES[1]], BY_SET],
    ['both tables', TABLES, [...BY_POSITION, ...BY_SET, ...BY_BOTH]],
  ] as const)('a grant on %s', async (_what, granted, expected) => {
    const answer = await counts(granted);
    expect(Object.entries(answer).filter(([, isServed]) => isServed).map(([door]) => door).sort()).toEqual([...expected].sort());
  });
});
