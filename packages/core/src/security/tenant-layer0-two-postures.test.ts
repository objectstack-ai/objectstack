// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the organization wall decides under the two tenancy postures that exist,
 * over every combination of the facts it reads. The expectation is written out
 * as a ladder of its own, not read back from the code, so a rung that moves
 * reds here.
 */

import { describe, expect, it } from 'vitest';
import type { TenantLayer0Verdict } from '@objectstack/spec/security';
import { computeTenantLayer0Verdict, type TenantLayer0Input } from './tenant-layer0-verdict.js';

const BOTH = [true, false] as const;
const ORG = 'org_active';

/** Carried by a caller's context beside the facts; neither posture's wall reads it. */
const MEMBERSHIPS: readonly Record<string, unknown>[] = [
  {}, { accessibleOrgIds: [] }, { accessibleOrgIds: [ORG] }, { accessibleOrgIds: ['org_other', ORG] },
];

function* everyInput(tenancyPosture: 'single' | 'isolated'): Generator<TenantLayer0Input> {
  for (const organizationId of [undefined, '', ORG]) {
    for (const objectHasOrgIdField of [undefined, true, false]) {
      for (const tenancyDisabled of BOTH) for (const externalOrganizationScopeUndeclared of BOTH) {
        for (const posturePermitsCrossTenant of BOTH) for (const isPlatformAdmin of BOTH) {
          for (const outsideEveryOrganization of BOTH) for (const memberships of MEMBERSHIPS) {
            yield {
              ...memberships,
              tenancyPosture, organizationId, objectHasOrgIdField, tenancyDisabled,
              externalOrganizationScopeUndeclared, posturePermitsCrossTenant, isPlatformAdmin, outsideEveryOrganization,
            };
          }
        }
      }
    }
  }
}

function expected(input: TenantLayer0Input): TenantLayer0Verdict {
  const isolated = input.tenancyPosture === 'isolated';
  if (!isolated && !input.outsideEveryOrganization) return { kind: 'none' };
  if (input.tenancyDisabled) return { kind: 'none' };
  if (input.externalOrganizationScopeUndeclared) return { kind: 'deny' };
  if (input.objectHasOrgIdField === false) return { kind: 'none' };
  if (!isolated) return { kind: 'deny' };
  if (input.isPlatformAdmin && input.posturePermitsCrossTenant) return { kind: 'none' };
  return input.organizationId ? { kind: 'organization', organizationId: input.organizationId } : { kind: 'deny' };
}

describe('the organization wall under the two tenancy postures', () => {
  it.each(['single', 'isolated'] as const)('%s answers the same over every combination of facts', (posture) => {
    let asked = 0;
    for (const input of everyInput(posture)) {
      asked++;
      expect(computeTenantLayer0Verdict(input), JSON.stringify(input)).toEqual(expected(input));
    }
    expect(asked).toBe(1152);
  });
});
