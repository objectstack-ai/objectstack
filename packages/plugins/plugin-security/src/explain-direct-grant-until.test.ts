// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41642] A `direct` source carries when the user's own grant ends
 * (`source.until`, ruling 「允许加只读字段」), so Setup's "check a person's
 * access" dialog can draw 「个人例外（至 日期）」.
 *
 * Pinned through the security service's explain of ANOTHER user (the path
 * the dialog asks), over stored grant rows: the latest end of the rows in
 * the organization explained, `null` for an open-ended row, rows of another
 * organization never read; and on the row reader alone
 * ({@link directGrantEnds}) for the cases a stored table cannot reach.
 */

import { describe, it, expect, vi } from 'vitest';
import { ExplainDecisionSchema, type ExplainDecision } from '@objectstack/spec/security';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { SecurityPlugin } from './security-plugin.js';
import { conferringGrantRows, directGrantEnds } from './explain-direct-grant-ends.js';
import { permissionSetAddressKey } from '@objectstack/core';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const ORG = 'org_until';
const OTHER = 'org_other';
const OBJECT = 'deal';
const SCHEMA = { name: OBJECT, label: 'Deal', systemFields: false, fields: { id: { name: 'id' } } };
const set = (name: string, grant: Record<string, boolean> = {}) =>
  ({ name, label: name, objects: { [OBJECT]: { allowRead: true, ...grant } }, systemPermissions: [] });

const LATER = '2027-01-16T00:00:00.000Z';
const EARLIER = '2027-01-01T00:00:00.000Z';
const ELSEWHERE = '2030-01-01T00:00:00.000Z';

const TABLES: Record<string, Array<Record<string, unknown>>> = {
  sys_user: [{ id: 'u1', email: 'u1@example.com' }],
  sys_member: [{ user_id: 'u1', organization_id: ORG, role: 'member' }],
  sys_user_position: [{ user_id: 'u1', position: 'sales_rep', organization_id: ORG }],
  sys_user_permission_set: [
    // Two rows of one set in the organization explained: the later end wins.
    { user_id: 'u1', permission_set: 'deal_desk', organization_id: ORG, valid_until: EARLIER },
    { user_id: 'u1', permission_set: 'deal_desk', organization_id: ORG, valid_until: LATER },
    // Another organization's row is not this organization's grant.
    { user_id: 'u1', permission_set: 'deal_desk', organization_id: OTHER, valid_until: ELSEWHERE },
    // Open-ended.
    { user_id: 'u1', permission_set: 'standing_set', organization_id: ORG },
    // Held directly AND through the held position's definition.
    { user_id: 'u1', permission_set: 'crm_sales_user', organization_id: ORG, valid_until: LATER },
  ],
};

function matches(row: Record<string, unknown>, where: any): boolean {
  return Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`fake engine: unsupported operator ${k}`);
    if (v && typeof v === 'object' && '$in' in (v as any)) return (v as any).$in.includes(row[k]);
    if (v === null) return (row[k] ?? null) === null;
    return row[k] === v;
  });
}

async function plugin() {
  const ql: any = bindTestSecurityCatalog({
    registerMiddleware: () => {},
    getSchema: (name: string) => (name === OBJECT ? SCHEMA : null),
    findOne: async (object: string, query?: EngineFindOneQueryInput) => {
      assertEngineFindOnePredicate(object, query);
      return (TABLES[object] ?? []).find((row) => matches(row, (query as any)?.where)) ?? null;
    },
    async find(object: string, query: any) {
      const rows = (TABLES[object] ?? []).filter((row) => matches(row, query?.where));
      return typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows;
    },
  }, {
    positions: [{ name: 'sales_rep', permissionSets: ['crm_sales_user'] }],
    permissions: [set('crm_sales_user'), set('deal_desk', { allowExport: true }), set('standing_set'), set('member_default')],
  });
  const metadata: any = {
    get: async (_type: string, name: string) => (name === OBJECT ? SCHEMA : null),
    list: async () => [set('member_default')],
  };
  const services: Record<string, any> = { manifest: { register: vi.fn() }, objectql: ql, metadata };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    hook: () => undefined,
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const p = new SecurityPlugin({ fallbackPermissionSet: 'member_default' } as any);
  await p.init(ctx);
  await p.start(ctx);
  return p;
}

const SYSTEM_CALLER = { isSystem: true, tenantId: ORG };

const sourceOf = (d: ExplainDecision, name: string) =>
  d.layers.find((l) => l.layer === 'object_crud')?.contributors?.find((c) => c.kind === 'permission_set' && c.name === name)?.source;

describe('[#41642] a direct source says when the user\'s own grant ends', () => {
  it('explaining another user: the latest end in the organization explained, null for an open-ended row', async () => {
    const d = await (await plugin()).explainAccessForCaller({ object: OBJECT, operation: 'read', userId: 'u1' }, SYSTEM_CALLER);
    expect(d.allowed).toBe(true);
    expect(sourceOf(d, 'deal_desk')).toEqual({ kind: 'direct', until: LATER });
    expect(sourceOf(d, 'standing_set')).toEqual({ kind: 'direct', until: null });
    expect(sourceOf(d, 'crm_sales_user')).toEqual({ kind: 'direct', position: 'sales_rep', until: LATER });
    expect(ExplainDecisionSchema.safeParse(d).success).toBe(true);
  });

  it('the export operation carries it too: the set granting export is the one listed', async () => {
    const d = await (await plugin()).explainAccessForCaller({ object: OBJECT, operation: 'export', userId: 'u1' }, SYSTEM_CALLER);
    expect(d.operation).toBe('export');
    expect(d.allowed).toBe(true);
    expect(sourceOf(d, 'deal_desk')).toEqual({ kind: 'direct', until: LATER });
  });

  it('a principal explaining itself carries no rows, so no until is said', async () => {
    const d = await (await plugin()).explainAccessForCaller(
      { object: OBJECT, operation: 'read' },
      { userId: 'u1', tenantId: ORG, principalKind: 'human', positions: ['sales_rep', 'everyone'], permissions: ['deal_desk', 'standing_set', 'crm_sales_user'], systemPermissions: [], posture: 'MEMBER' },
    );
    const source = sourceOf(d, 'deal_desk');
    expect(source?.kind).toBe('direct');
    expect(source).not.toHaveProperty('until');
  });
});

describe('[#41642] directGrantEnds reads only what it can establish', () => {
  const row = (permission_set: string, organization_id: string | null, valid_until?: unknown) => ({ permission_set, organization_id, valid_until });

  it('no active organization: no stored grant applies, so nothing is said', () => {
    expect(directGrantEnds([row('a', ORG, LATER)], undefined)).toEqual({});
  });

  it('an open-ended row wins over a dated one, in either order', () => {
    expect(directGrantEnds([row('a', ORG, LATER), row('a', ORG)], ORG)).toEqual({ a: null });
    expect(directGrantEnds([row('a', ORG), row('a', ORG, LATER)], ORG)).toEqual({ a: null });
  });

  it('a bound that does not parse leaves the name out, unless another row is open-ended', () => {
    expect(directGrantEnds([row('a', ORG, 'not a date'), row('a', ORG, LATER)], ORG)).toEqual({});
    expect(directGrantEnds([row('a', ORG, 'not a date'), row('a', ORG, '')], ORG)).toEqual({ a: null });
  });

  it('a Date or an epoch number goes out as the same ISO instant a string does', () => {
    expect(directGrantEnds([row('a', ORG, new Date(LATER))], ORG)).toEqual({ a: LATER });
    expect(directGrantEnds([row('a', ORG, Date.parse(LATER))], ORG)).toEqual({ a: LATER });
    expect(directGrantEnds([row('a', ORG, Date.parse(LATER) / 1000)], ORG)).toEqual({ a: LATER });
  });

  it('a row of another organization, or of none, is not read', () => {
    expect(directGrantEnds([row('a', OTHER, LATER), row('b', null, LATER)], ORG)).toEqual({});
  });
});

describe('[#41642] only rows that confer their set say when it ends', () => {
  const NONE = { permissionSets: new Set<string>() };
  const bound = { user_id: 'u1', permission_set: 'x', permission_set_package: 'pkg.a', organization_id: ORG, valid_until: EARLIER };

  it('a stale column beside a grant bound to the holder confers nothing, so its open end is not read', () => {
    const stale = { user_id: 'u1', permission_set: 'x', permission_set_package: 'pkg.b', organization_id: ORG };
    const holderOf = new Map<unknown, string | null>([[bound, 'pkg.a'], [stale, 'pkg.a']]);
    const rows = conferringGrantRows([bound, stale], holderOf, [bound, stale], NONE);
    expect(rows).toEqual([bound]);
    expect(directGrantEnds(rows, ORG)).toEqual({ x: EARLIER });
    // Without the filter the same rows would say 长期: the case it closes.
    expect(directGrantEnds([bound, stale], ORG)).toEqual({ x: null });
  });

  it('a row the catalog did not resolve, or whose holder is switched off, confers nothing', () => {
    const unresolved = { user_id: 'u1', permission_set: 'x', organization_id: ORG };
    const off = { user_id: 'u1', permission_set: 'x', permission_set_package: 'pkg.c', organization_id: ORG, valid_until: ELSEWHERE };
    const holderOf = new Map<unknown, string | null>([[bound, 'pkg.a'], [off, 'pkg.c']]);
    const disabled = { permissionSets: new Set([permissionSetAddressKey('pkg.c', 'x')]) };
    expect(conferringGrantRows([bound, unresolved, off], holderOf, [bound, unresolved, off], disabled)).toEqual([bound]);
  });
});
