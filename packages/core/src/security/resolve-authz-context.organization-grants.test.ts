// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0105 D4] `organization_grants` — what a principal holds in each of its
 * organizations other than the active one, resolved under `group` alone.
 *
 * The control for every row is the resolver itself: an entry must equal what
 * the same principal resolves to with that organization active.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveUserAuthzGrants } from './resolve-authz-context.js';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit.js';

const ME = 'usr_1';
const NOW = Date.parse('2026-06-01T00:00:00.000Z');
const BEFORE = '2026-05-01T00:00:00.000Z';
const AFTER = '2026-07-01T00:00:00.000Z';

const member = (organization_id: string, role = 'member') => ({ id: `m_${organization_id}`, user_id: ME, organization_id, role });
const granted = (organization_id: string, permission_set: string, over: object = {}) =>
  ({ id: `g_${organization_id}_${permission_set}`, user_id: ME, organization_id, permission_set, ...over });
const placed = (organization_id: string, position: string) => ({ id: `p_${organization_id}_${position}`, user_id: ME, organization_id, position });

function ql(over: { members: any[]; grants?: any[]; positions?: any[] }) {
  const tables: Record<string, any[]> = {
    sys_user: [{ id: ME, email: 'me@example.test' }],
    sys_member: over.members,
    sys_user_permission_set: over.grants ?? [],
    sys_user_position: over.positions ?? [],
    sys_position: [{ id: 'pos_seller', name: 'seller', active: true }],
    sys_permission_set: ['set_a', 'set_b'].map((name) => ({ id: name, name, active: true, system_permissions: `["cap_of_${name}"]` })),
    sys_position_permission_set: [],
  };
  return bindCatalogFromTables({
    async find(object: string, q: any) {
      const rows = (tables[object] ?? []).filter((r) => Object.entries(q?.where ?? {}).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
        if (v && typeof v === 'object') {
          if ('$in' in v) return (v as any).$in.includes(r[k]);
          throw new Error(`fake driver: unsupported operator ${Object.keys(v).join()}`);
        }
        return (r[k] ?? null) === (v ?? null);
      }));
      return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
    },
  }, tables);
}
const resolve = (engine: any, tenantId: string | undefined, over: object = {}) =>
  resolveUserAuthzGrants(engine, ME, { tenantId, nowMs: NOW, ...over });
/** The entry `organizationIds` would have if the resolver were asked with the first of them active. */
const asActive = async (engine: any, ...organizationIds: string[]) => {
  const { positions, permissions, permissionSetAddresses, systemPermissions, posture, audience } = await resolve(engine, organizationIds[0]);
  return { organization_ids: organizationIds, positions, permissions, permissionSetAddresses, systemPermissions, posture, ...(audience ? { audience } : {}) };
};

describe('[ADR-0105 D4] organization_grants', () => {
  beforeEach(() => vi.stubEnv('OS_TENANCY_POSTURE', 'group'));
  afterEach(() => vi.unstubAllEnvs());

  it('holds each other organization\'s grants, as resolved with that organization active', async () => {
    const engine = ql({
      members: [member('org_a'), member('org_b', 'owner'), member('org_c', 'external')],
      grants: [granted('org_a', 'set_a'), granted('org_b', 'set_b')],
      positions: [placed('org_b', 'seller')],
    });
    const grants = await resolve(engine, 'org_a');
    expect(grants.permissions).toContain('set_a');
    expect(grants.permissions).not.toContain('set_b');
    expect(grants.organization_grants).toEqual([await asActive(engine, 'org_b'), await asActive(engine, 'org_c')]);
    const [b, c] = grants.organization_grants!;
    expect(b.permissions).toContain('set_b');
    expect(b.positions).toEqual(expect.arrayContaining(['org_owner', 'seller']));
    expect(b.systemPermissions).toContain('cap_of_set_b');
    expect(c).toMatchObject({ audience: 'external', posture: 'EXTERNAL' });
    expect(c.positions).not.toContain('everyone');
  });

  it('leaves out a grant that ended or has not begun, though another organization\'s is active', async () => {
    const engine = ql({
      members: [member('org_a'), member('org_b'), member('org_c')],
      grants: [granted('org_a', 'set_a'), granted('org_b', 'set_a', { valid_until: BEFORE }), granted('org_c', 'set_a', { valid_from: AFTER })],
    });
    const grants = await resolve(engine, 'org_a');
    expect(grants.permissions).toContain('set_a');
    expect(grants.organization_grants!.map((g) => [g.organization_ids, g.permissions.includes('set_a')])).toEqual([[['org_b', 'org_c'], false]]);
  });

  it('names organizations with the same holdings in one entry', async () => {
    const engine = ql({ members: ['org_a', 'org_b', 'org_c'].map((o) => member(o)), grants: [granted('org_b', 'set_b'), granted('org_c', 'set_b')] });
    expect((await resolve(engine, 'org_a')).organization_grants).toEqual([await asActive(engine, 'org_b', 'org_c')]);
  });

  it('holds the member baseline alone for a credential bound to one organization, an external member staying external', async () => {
    const engine = ql({
      members: [member('org_a'), member('org_b', 'owner'), member('org_c', 'external')],
      grants: [granted('org_b', 'set_b'), granted('org_c', 'set_b')],
    });
    const [b, c] = (await resolve(engine, 'org_a', { otherOrganizations: 'baseline' })).organization_grants!;
    expect([b.positions.includes('org_owner'), b.permissions.includes('set_b'), b.systemPermissions]).toEqual([false, false, []]);
    expect([c.audience, c.permissions.includes('set_b')]).toEqual(['external', false]);
  });

  it('is absent for a member of one organization, and under every other posture', async () => {
    expect(await resolve(ql({ members: [member('org_a')] }), 'org_a')).not.toHaveProperty('organization_grants');
    const engine = ql({ members: [member('org_a'), member('org_b')], grants: [granted('org_b', 'set_b')] });
    for (const posture of ['single', 'isolated']) {
      vi.stubEnv('OS_TENANCY_POSTURE', posture);
      expect(await resolve(engine, 'org_a'), posture).not.toHaveProperty('organization_grants');
    }
  });
});
