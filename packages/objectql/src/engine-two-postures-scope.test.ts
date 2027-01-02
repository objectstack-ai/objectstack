// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The organization scope the engine hands its driver under the two tenancy
 * postures that exist: for a read or a by-id write where no wall was recorded,
 * and for the row of an insert or upsert. The caller's membership set is varied
 * beside the active organization, and neither posture's scope reads it.
 */

import { describe, expect, it } from 'vitest';
import type { TenancyPosture } from '@objectstack/spec/security';
import { driverReadScope, driverWriteTarget, engineLayer0Verdict, wallExemptedOperation } from './engine-driver-options.js';

const SETS = [undefined, [], ['org_a'], ['org_b', 'org_a']] as const;

const engineUnder = (posture: TenancyPosture) => {
  const host = {
    resolveEnginePosture: () => posture,
    engineLayer0Verdict: (...a: [any, any]): any => engineLayer0Verdict.call(host as any, ...a),
  };
  return host as any;
};

const contexts = () => SETS.flatMap((set) => [false, true].flatMap((isSystem) => ['org_a', '', undefined].map((tenantId) => ({
  isSystem, userId: 'u1',
  ...(tenantId === undefined ? {} : { tenantId }),
  ...(set === undefined ? {} : { accessible_org_ids: [...set] }),
}) as any)));

describe('the driver scope under the two tenancy postures', () => {
  it('single: no read scope, and no operation counts as exempted from a wall', () => {
    for (const ctx of contexts()) {
      // A person outside every organization is denied; that projects a scope only where an organization is active.
      const outside = !ctx.isSystem && Array.isArray(ctx.accessible_org_ids) && ctx.accessible_org_ids.length === 0;
      expect(driverReadScope.call(engineUnder('single'), ctx, undefined), JSON.stringify(ctx))
        .toEqual(outside && ctx.tenantId ? { tenantId: 'org_a' } : undefined);
      expect(wallExemptedOperation.call(engineUnder('single'), ctx, { kind: 'none' })).toBe(outside);
    }
  });

  it('isolated: the active organization and nothing else', () => {
    for (const ctx of contexts()) {
      expect(driverReadScope.call(engineUnder('isolated'), ctx, undefined), JSON.stringify(ctx))
        .toEqual(ctx.tenantId ? { tenantId: 'org_a' } : undefined);
      expect(wallExemptedOperation.call(engineUnder('isolated'), ctx, { kind: 'none' })).toBe(true);
    }
  });

  it.each(['single', 'isolated'] as const)('%s: a new row lands in the active organization, and no set rides beside it', (posture) => {
    for (const ctx of contexts()) {
      expect(driverWriteTarget.call(engineUnder(posture), ctx), JSON.stringify(ctx))
        .toEqual(ctx.tenantId === undefined ? undefined : { tenantId: ctx.tenantId });
    }
  });
});
