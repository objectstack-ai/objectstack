// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A principal's memberships, position assignments and permission-set grants are
 * read to completion, however many it holds.
 *
 * Each first read is bounded (200 / 200 / 100). A read that comes back AT its
 * bound is a first page: the rest is read in id order. A list cut short there
 * could answer with MORE than the principal holds, because a held row narrows
 * as well as grants — the membership of the external population, which withholds
 * the `everyone` baseline, is the one pinned here.
 *
 * The rows that matter are inserted last, so an unordered bounded read never
 * returns them.
 */

import { describe, expect, it } from 'vitest';
import { resolveUserAuthzGrants } from './resolve-authz-context.js';
import { isAuthzStoreUnavailableError } from './authz-store-unavailable.js';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit.js';

const ME = 'usr_1';
const ORG = 'org_active';
const BOUNDS = { sys_member: 200, sys_user_position: 200, sys_user_permission_set: 100 } as const;
type Held = keyof typeof BOUNDS;

function makeQl(tables: Record<string, any[]>, opts: { failOrderedReadOf?: Held } = {}) {
  const reads: Array<{ object: string; ordered: boolean }> = [];
  const holds = (row: any, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      if (v && typeof v === 'object') {
        if ('$gt' in v) return String(row[k]) > String((v as any).$gt);
        if ('$in' in v) return (v as any).$in.includes(row[k]);
        throw new Error(`fake driver: unsupported operator ${Object.keys(v).join()}`);
      }
      return (row[k] ?? null) === (v ?? null);
    });
  return Object.assign(bindCatalogFromTables({
    async find(object: string, q: any) {
      const ordered = Array.isArray(q?.orderBy) && q.orderBy.length > 0;
      if (q?.where?.user_id === ME) reads.push({ object, ordered });
      if (ordered && opts.failOrderedReadOf === object) throw new Error('connection reset');
      let rows = (tables[object] ?? []).filter((r) => holds(r, q?.where ?? {}));
      if (ordered) rows = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
      if (typeof q?.limit === 'number') rows = rows.slice(0, q.limit);
      return q?.fields ? rows.map((r) => Object.fromEntries(q.fields.map((f: string) => [f, r[f]]))) : rows;
    },
  }, tables), { reads });
}

const pad = (i: number) => String(i).padStart(5, '0');
const set = (name: string) => ({ id: `ps_${name}`, name, active: true });

/** `n` rows of each held kind in other organizations, then the rows given for the active one. */
function tablesOf(n: number, active: { role: string; position?: string; set?: string }) {
  const others = Array.from({ length: n }, (_, i) => `org_${pad(i)}`);
  return {
    sys_user: [{ id: ME, email: 'me@example.test' }],
    sys_member: [
      ...others.map((o, i) => ({ id: `m${pad(i)}`, user_id: ME, organization_id: o, role: 'member' })),
      { id: 'm_last', user_id: ME, organization_id: ORG, role: active.role },
    ],
    sys_user_position: [
      ...others.map((o, i) => ({ id: `p${pad(i)}`, user_id: ME, organization_id: o, position: 'elsewhere' })),
      ...(active.position ? [{ id: 'p_last', user_id: ME, organization_id: ORG, position: active.position }] : []),
    ],
    sys_user_permission_set: [
      ...others.map((o, i) => ({ id: `g${pad(i)}`, user_id: ME, organization_id: o, permission_set: 'elsewhere_set' })),
      ...(active.set ? [{ id: 'g_last', user_id: ME, organization_id: ORG, permission_set: active.set }] : []),
    ],
    sys_position: [{ id: 'pos_1', name: 'seller', active: true }, { id: 'pos_2', name: 'elsewhere', active: true }],
    sys_permission_set: [set('seller_set'), set('elsewhere_set')],
    sys_position_permission_set: [],
  };
}

describe('a principal holding more rows than the first read returns', () => {
  it('an external membership past the first page still withholds the baseline', async () => {
    const grants = await resolveUserAuthzGrants(makeQl(tablesOf(1100, { role: 'external' })), ME, { tenantId: ORG });
    expect(grants.positions).toContain('org_external');
    expect(grants.positions).not.toContain('everyone');
    expect(grants.audience).toBe('external');
  });

  it('every membership, position and permission set is held, each named once', async () => {
    const grants = await resolveUserAuthzGrants(
      makeQl(tablesOf(1100, { role: 'member', position: 'seller', set: 'seller_set' })), ME, { tenantId: ORG },
    );
    expect(grants.accessible_org_ids).toHaveLength(1101);
    expect(grants.positions.filter((p) => p === 'seller')).toEqual(['seller']);
    expect(grants.permissions.filter((p) => p === 'seller_set')).toEqual(['seller_set']);
    expect(grants.permissions).not.toContain('elsewhere_set');
  });

  it('a read under its bound is the whole holding, and nothing else is read', async () => {
    const ql = makeQl(tablesOf(98, { role: 'member', position: 'seller', set: 'seller_set' }));
    await resolveUserAuthzGrants(ql, ME, { tenantId: ORG });
    expect(ql.reads.filter((r) => r.object in BOUNDS)).toEqual(Object.keys(BOUNDS).map((object) => ({ object, ordered: false })));
  });

  it.each(Object.keys(BOUNDS) as Held[])('a completion of %s that fails to read fails the resolution, never a shorter list', async (object) => {
    const ql = makeQl(tablesOf(BOUNDS[object], { role: 'member' }), { failOrderedReadOf: object });
    await expect(resolveUserAuthzGrants(ql, ME, { tenantId: ORG })).rejects.toSatisfy(isAuthzStoreUnavailableError);
  });
});
