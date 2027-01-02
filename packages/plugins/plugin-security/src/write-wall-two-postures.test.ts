// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whom the write wall refuses under the two tenancy postures that exist, for
 * every shape of caller: with and without an active organization, and with any
 * membership set beside it. The object's own Layer 0 is the wall's
 * (`computeTenantLayer0Filter`), so the two halves are judged together.
 */

import { describe, expect, it } from 'vitest';
import type { TenancyPosture } from '@objectstack/spec/security';
import { isOutsideEveryOrganization } from '@objectstack/core';
import { composeWriteTenantWall, organizationWallRefusal } from './security-plugin-write-tenant-wall.js';
import { computeTenantLayer0Filter } from './tenant-layer.js';

const SETS = [undefined, [], ['org_a'], ['org_b', 'org_a']] as const;
const REFUSED = { positions: undefined, permissionSets: undefined };

function wallUnder(tenancyPosture: TenancyPosture, crossing = false) {
  const layer0 = (ctx: any) => computeTenantLayer0Filter({
    tenancyPosture,
    organizationId: ctx?.tenantId,
    objectHasOrgIdField: true,
    tenancyDisabled: false,
    posturePermitsCrossTenant: crossing,
    isPlatformAdmin: crossing,
    outsideEveryOrganization: isOutsideEveryOrganization(ctx),
    ...{ accessibleOrgIds: ctx?.accessible_org_ids },
  });
  const host: any = {
    tenancyPosture,
    orgScopingEnabled: tenancyPosture !== 'single',
    computeWriteTenantCheckFilter: async (_sets: unknown, _object: string, _operation: string, ctx: any) => layer0(ctx),
    computeWriteTenantWall: async (_sets: unknown, _object: string, _operation: string, ctx: any) =>
      ({ layer0: layer0(ctx), crossedByPlatformAdmin: crossing && tenancyPosture !== 'single' }),
    getObjectSecurityMeta: async () => ({ externalOrganizationScopeUndeclared: false }),
    organizationWallRefusal: (...a: any[]) => (organizationWallRefusal as any).call(host, ...a),
  };
  return async (operation: 'insert' | 'update', context: any, row: Record<string, unknown>) => {
    const wall = await composeWriteTenantWall.call(
      host, 'account', operation, context, [row], true,
      { permissionSets: [], delegatorSets: null, delegatorContext: undefined }, REFUSED,
    );
    if (wall.preTest) return 'no active organization';
    const refusal = wall.judgePayload([row]) ?? wall.storedImage?.judgeLanding([row]) ?? wall.storedImage?.judgeRow(row);
    if (!refusal) return 'admitted';
    return refusal.field === '_record' ? 'no active organization' : 'another organization';
  };
}

const callers = () => SETS.flatMap((set) => ['org_a', undefined].map((tenantId) => ({
  userId: 'u1',
  ...(tenantId ? { tenantId } : {}),
  ...(set === undefined ? {} : { accessible_org_ids: [...set] }),
})));

describe('the write wall under the two tenancy postures', () => {
  it.each(['insert', 'update'] as const)('single: %s is admitted, save for a person outside every organization', async (operation) => {
    const judge = wallUnder('single');
    for (const ctx of callers()) {
      const outside = ctx.accessible_org_ids?.length === 0;
      for (const row of [{ name: 'x' }, { organization_id: 'org_a' }, { organization_id: 'org_b' }]) {
        expect(await judge(operation, ctx, row), JSON.stringify([ctx, row])).toBe(outside ? 'no active organization' : 'admitted');
      }
    }
  });

  it.each(['insert', 'update'] as const)('isolated: %s needs the active organization and stays in it, whatever the memberships', async (operation) => {
    const judge = wallUnder('isolated');
    for (const ctx of callers()) {
      const active = ctx.tenantId !== undefined;
      expect(await judge(operation, ctx, { name: 'x' }), JSON.stringify(ctx)).toBe(active ? 'admitted' : 'no active organization');
      expect(await judge(operation, ctx, { organization_id: 'org_a' })).toBe(active ? 'admitted' : 'no active organization');
      expect(await judge(operation, ctx, { organization_id: 'org_b' })).toBe(active ? 'another organization' : 'no active organization');
    }
  });

  it('isolated: a platform operator crossing the wall updates any row, and needs an active organization only for a new one', async () => {
    const judge = wallUnder('isolated', true);
    for (const ctx of callers()) {
      expect(await judge('update', ctx, { name: 'x' })).toBe('admitted');
      expect(await judge('insert', ctx, { name: 'x' }), JSON.stringify(ctx)).toBe(ctx.tenantId ? 'admitted' : 'no active organization');
      expect(await judge('insert', ctx, { organization_id: 'org_b' })).toBe('admitted');
    }
  });
});
