// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Layer 0 — the organization wall — across the tenancy postures
 * (ADR-0095 D1, ADR-0105 D1).
 *
 * The invariants under test are the ones the whole authorization kernel rests
 * on: the wall is computed independently of business RLS, composed FIRST, and
 * crossable only by a true `PLATFORM_ADMIN` on a posture-permitting object.
 * Every composition rule holds in every posture.
 */

import { describe, it, expect } from 'vitest';

import { SysApiKey } from '@objectstack/platform-objects';

import {
  computeTenantLayer0Filter,
  computeTenantLayer0Verdict,
  tenantLayer0FilterOf,
  intersectTenantLayer0Verdicts,
  andComposeLayers,
} from './tenant-layer.js';
import { RLS_DENY_FILTER } from './rls-compiler.js';

/** A plain tenant business object with a member caller — the common case. */
const base = {
  organizationId: 'org-a',
  objectHasOrgIdField: true,
  tenancyDisabled: false,
  posturePermitsCrossTenant: false,
  isPlatformAdmin: false,
} as const;

describe('computeTenantLayer0Filter — posture spectrum (ADR-0105 D1/D2)', () => {
  describe('single', () => {
    it('is inert — no wall, whatever the context carries', () => {
      expect(computeTenantLayer0Filter({ ...base, tenancyPosture: 'single' })).toBeNull();
    });

    it('stays inert even with no active org and no memberships', () => {
      expect(
        computeTenantLayer0Filter({
          ...base,
          tenancyPosture: 'single',
          organizationId: undefined,
        }),
      ).toBeNull();
    });
  });

  describe('isolated (the hard wall — behavior unchanged)', () => {
    it('scopes to the ACTIVE organization, ignoring the wider membership set', () => {
      expect(computeTenantLayer0Filter({ ...base, tenancyPosture: 'isolated' })).toEqual({
        organization_id: 'org-a',
      });
    });

    it('fails closed with no active organization', () => {
      expect(
        computeTenantLayer0Filter({ ...base, tenancyPosture: 'isolated', organizationId: undefined }),
      ).toEqual(RLS_DENY_FILTER);
    });
  });

  // W1/W2 (ADR-0095): the wall is not weakenable by business RLS, and the
  // superuser bit alone never crosses it — only a true PLATFORM_ADMIN on a posture-permitting object exits.
  describe('only a true platform admin crosses, on a posture-permitting object', () => {
    for (const tenancyPosture of ['isolated'] as const) {
      it(`${tenancyPosture}: a platform admin crosses on a posture-permitting object`, () => {
        expect(
          computeTenantLayer0Filter({
            ...base,
            tenancyPosture,
            isPlatformAdmin: true,
            posturePermitsCrossTenant: true,
          }),
        ).toBeNull();
      });

      it(`${tenancyPosture}: a TENANT admin (superuser bit, no platform rung) stays walled`, () => {
        // `isPlatformAdmin` already folds in the platform-exclusive capability
        // probe, so a tenant org_admin arrives here as false — finding F2 / #2937.
        const filter = computeTenantLayer0Filter({
          ...base,
          tenancyPosture,
          isPlatformAdmin: false,
          posturePermitsCrossTenant: true,
        });
        expect(filter).not.toBeNull();
      });

      it(`${tenancyPosture}: a platform admin stays walled on a PUBLIC business object`, () => {
        const filter = computeTenantLayer0Filter({
          ...base,
          tenancyPosture,
          isPlatformAdmin: true,
          posturePermitsCrossTenant: false,
        });
        expect(filter).not.toBeNull();
      });

      it(`${tenancyPosture}: contributes nothing on a tenancy-disabled object`, () => {
        expect(
          computeTenantLayer0Filter({ ...base, tenancyPosture, tenancyDisabled: true }),
        ).toBeNull();
      });

      it(`${tenancyPosture}: contributes nothing when the object has no organization_id`, () => {
        expect(
          computeTenantLayer0Filter({ ...base, tenancyPosture, objectHasOrgIdField: false }),
        ).toBeNull();
      });

      it(`${tenancyPosture}: assumes a tenant object when the field set is unresolved`, () => {
        const filter = computeTenantLayer0Filter({
          ...base,
          tenancyPosture,
          objectHasOrgIdField: undefined,
        });
        expect(filter).not.toBeNull();
      });
    }
  });
});

describe('andComposeLayers — Layer 0 is always outermost', () => {
  it('places the wall FIRST so a Layer 1 disjunction cannot widen it', () => {
    const layer0 = computeTenantLayer0Filter({ ...base, tenancyPosture: 'isolated' })!;
    const layer1 = { $or: [{ owner_id: 'u1' }, { public: true }] };
    expect(andComposeLayers(layer0, layer1)).toEqual({ $and: [layer0, layer1] });
  });

  it('passes either side through when the other contributes nothing', () => {
    expect(andComposeLayers(null, { owner_id: 'u1' })).toEqual({ owner_id: 'u1' });
    expect(andComposeLayers({ organization_id: 'org-a' }, null)).toEqual({ organization_id: 'org-a' });
    expect(andComposeLayers(null, null)).toBeNull();
  });
});

// ── [#8287] sys_api_key must stay OUT of the wall ──────────────────────────

/**
 * The console list-behaviour pin for #8287, taken against the REAL field set
 * rather than a hand-written `objectHasOrgIdField` boolean — the two can drift,
 * and this is precisely the pair that must not.
 *
 * #8287 gave `sys_api_key` a column recording the organization a key
 * authenticates into. The column is deliberately named
 * `active_organization_id` (the `sys_session` spelling), NOT `organization_id`,
 * and THIS is the behaviour that naming choice protects:
 *
 * `security-plugin.ts` answers `objectHasOrgIdField` by testing the registered
 * field set for the literal `organization_id`, and `computeTenantLayer0Filter`
 * exempts an object without it. Had the column been called `organization_id`,
 * `sys_api_key` would itself have become org-walled — and a walled posture
 * excludes NULL. Every pre-existing org-less key row would then have vanished
 * from the console's "My Keys" list FOR ITS OWN OWNER: a live credential its owner can neither see nor
 * revoke. That is a NEW instance of the silent-empty class #8287 exists to
 * remove, so it is pinned here rather than left to a comment.
 */
describe('sys_api_key is not org-walled (#8287)', () => {
  const apiKeyFields = new Set(Object.keys(SysApiKey.fields ?? {}));

  it('declares the organization stamp under the non-walling name', () => {
    expect(apiKeyFields.has('active_organization_id')).toBe(true);
    expect(apiKeyFields.has('organization_id')).toBe(false);
  });

  /**
   * [commit 7901b2dd2] The stamp-only divergence must not move this object's Layer 0
   * inputs. `security-plugin.ts` derives them from exactly two reads — the
   * registered field set (`objectHasOrgIdField`) and
   * `tenancy.enabled === false || systemFields.tenant === false`
   * (`tenancyDisabled`) — and the stamp column feeds neither.
   * Derived here against the REAL shipped object, same doctrine as the rest
   * of this suite: a hand-written boolean and the object can drift, and this
   * is the pair that must not.
   */
  const apiKeyTenancyDisabled =
    (SysApiKey as { tenancy?: { enabled?: boolean } }).tenancy?.enabled === false ||
    (SysApiKey as { systemFields?: { tenant?: boolean } }).systemFields?.tenant === false;

  it('carries the stamp column as a FIELD and declares no wall around it (#8778, #19054)', () => {
    // [#19054] This case used to read the authorable `tenancy.organizationField`
    // declaration off the shipped object. Protocol 18 retires that key
    // (ADR-0049) and the divergence moves into
    // `PLATFORM_STAMP_ORGANIZATION_COLUMNS` in `@objectstack/metadata-core`,
    // which is not an object declaration and is pinned in that package. What
    // this suite owns is the half that was always about THIS object: the stamp
    // column exists as a real field, and nothing about it smuggled a wall in.
    expect(apiKeyFields.has('active_organization_id')).toBe(true);
    // ⛔ The retirement must not have been "simplified" by renaming the column:
    // in this platform an `organization_id` column IS the wall (#8287).
    expect(apiKeyFields.has('organization_id')).toBe(false);
    // And the block still states the opt-out explicitly, with no residue of the
    // removed key.
    expect((SysApiKey as any).tenancy).toEqual({ enabled: false });
  });

  for (const tenancyPosture of ['single', 'isolated'] as const) {
    it(`${tenancyPosture}: Layer 0 contributes nothing, so a key row stays visible to its owner`, () => {
      const filter = computeTenantLayer0Filter({
        ...base,
        tenancyPosture,
        // Exactly what security-plugin.ts computes from the registered fields
        // and the tenancy block — the REAL shipped declaration, so this case is
        // also the wall-neutrality pin for the stamp column: if the
        // `active_organization_id` column (or the `enabled: false` that must
        // accompany it) ever started feeding the wall, this filter would stop
        // being null.
        objectHasOrgIdField: apiKeyFields.has('organization_id'),
        tenancyDisabled: apiKeyTenancyDisabled,
      });
      expect(filter).toBeNull();
    });
  }

  /**
   * The counterfactual, so this suite fails if the exemption is ever the thing
   * that breaks rather than the name: under the walled posture an object that
   * DOES carry `organization_id` is walled, and the wall excludes NULL rows.
   */
  it('counterfactual: the walled posture DOES wall an object that carries organization_id', () => {
    expect(computeTenantLayer0Filter({ ...base, tenancyPosture: 'isolated', objectHasOrgIdField: true }))
      .toEqual({ organization_id: 'org-a' });
  });
});

/**
 * [#15813] The verdict is the wall's ONE computation; the filter is its
 * projection. Pinned as values per exit (not as "filter equals projection",
 * which the implementation makes true by construction), so a later edit that
 * moves an exit — say, teaching `deny` to fall through to `none` — is caught
 * on the verdict a downstream reader consumes.
 */
describe('computeTenantLayer0Verdict — what the wall decided, per exit (#15813)', () => {
  it('single → none', () => {
    expect(computeTenantLayer0Verdict({ ...base, tenancyPosture: 'single' })).toEqual({ kind: 'none' });
  });

  it('isolated → organization (the active organization, never the membership set)', () => {
    expect(computeTenantLayer0Verdict({ ...base, tenancyPosture: 'isolated' })).toEqual({
      kind: 'organization',
      organizationId: 'org-a',
    });
  });

  it('isolated with no active organization → deny', () => {
    expect(computeTenantLayer0Verdict({ ...base, tenancyPosture: 'isolated', organizationId: undefined })).toEqual({ kind: 'deny' });
  });

  it.each(['isolated'] as const)('%s: a tenancy-disabled object → none', (tenancyPosture) => {
    expect(computeTenantLayer0Verdict({ ...base, tenancyPosture, tenancyDisabled: true })).toEqual({ kind: 'none' });
  });

  it.each(['isolated'] as const)('%s: an object with no organization_id → none', (tenancyPosture) => {
    expect(computeTenantLayer0Verdict({ ...base, tenancyPosture, objectHasOrgIdField: false })).toEqual({ kind: 'none' });
  });

  it.each(['isolated'] as const)('%s: a platform admin on a posture-permitting object → none; on a public object the wall stands', (tenancyPosture) => {
    expect(
      computeTenantLayer0Verdict({ ...base, tenancyPosture, isPlatformAdmin: true, posturePermitsCrossTenant: true }),
    ).toEqual({ kind: 'none' });
    expect(
      computeTenantLayer0Verdict({ ...base, tenancyPosture, isPlatformAdmin: true, posturePermitsCrossTenant: false }).kind,
    ).not.toBe('none');
  });

  it('the filter IS the projection of the verdict, on every exit', () => {
    const inputs = [
      { ...base, tenancyPosture: 'single' as const },
      { ...base, tenancyPosture: 'isolated' as const },
      { ...base, tenancyPosture: 'isolated' as const, organizationId: undefined },
      { ...base, tenancyPosture: 'isolated' as const, tenancyDisabled: true },
      { ...base, tenancyPosture: 'isolated' as const, isPlatformAdmin: true, posturePermitsCrossTenant: true },
    ];
    for (const input of inputs) {
      expect(computeTenantLayer0Filter(input)).toEqual(tenantLayer0FilterOf(computeTenantLayer0Verdict(input)));
    }
  });

  it('[ADR-0139 D2 step 2] projecting `deny` returns the frozen sentinel itself, by reference — never a spread copy', () => {
    const projected = tenantLayer0FilterOf({ kind: 'deny' });
    expect(projected).toBe(RLS_DENY_FILTER);
    expect(Object.isFrozen(projected)).toBe(true);
  });

  it('projecting `organizations` copies the set (a later mutation cannot reach the compiled filter)', () => {
    const ids = ['org-a'];
    const projected = tenantLayer0FilterOf({ kind: 'organizations', organizationIds: ids }) as { organization_id: { $in: string[] } };
    ids.push('org-victim');
    expect(projected.organization_id.$in).toEqual(['org-a']);
  });
});

/**
 * [#15813 / ADR-0090 D10] Two walls on one operation: the recorded verdict is
 * their intersection — what the composed predicate decided.
 */
describe('intersectTenantLayer0Verdicts — the on-behalf-of composition (#15813)', () => {
  const org = (organizationId: string) => ({ kind: 'organization' as const, organizationId });
  const orgs = (...organizationIds: string[]) => ({ kind: 'organizations' as const, organizationIds });
  const NONE = { kind: 'none' as const };
  const DENY = { kind: 'deny' as const };

  it('`none` on one side yields the other — it contributed no predicate', () => {
    expect(intersectTenantLayer0Verdicts(NONE, org('a'))).toEqual(org('a'));
    expect(intersectTenantLayer0Verdicts(orgs('a', 'b'), NONE)).toEqual(orgs('a', 'b'));
    expect(intersectTenantLayer0Verdicts(NONE, NONE)).toEqual(NONE);
  });

  it('`deny` on either side denies — no row clears an empty scope', () => {
    expect(intersectTenantLayer0Verdicts(DENY, org('a'))).toEqual(DENY);
    expect(intersectTenantLayer0Verdicts(NONE, DENY)).toEqual(DENY);
  });

  it('two equalities: the same organization stays; different organizations deny', () => {
    expect(intersectTenantLayer0Verdicts(org('a'), org('a'))).toEqual(org('a'));
    expect(intersectTenantLayer0Verdicts(org('a'), org('b'))).toEqual(DENY);
  });

  it('an equality against a set containing it IS the equality; outside the set it denies', () => {
    expect(intersectTenantLayer0Verdicts(org('a'), orgs('a', 'b'))).toEqual(org('a'));
    expect(intersectTenantLayer0Verdicts(orgs('a', 'b'), org('b'))).toEqual(org('b'));
    expect(intersectTenantLayer0Verdicts(org('c'), orgs('a', 'b'))).toEqual(DENY);
  });

  it('two sets intersect; a one-member intersection stays a set (both walls were unions); empty denies', () => {
    expect(intersectTenantLayer0Verdicts(orgs('a', 'b'), orgs('b', 'c'))).toEqual(orgs('b'));
    expect(intersectTenantLayer0Verdicts(orgs('a', 'b', 'c'), orgs('c', 'a'))).toEqual(orgs('a', 'c'));
    expect(intersectTenantLayer0Verdicts(orgs('a', 'b'), orgs('c'))).toEqual(DENY);
  });
});
