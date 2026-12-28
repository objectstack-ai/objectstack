// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Test fixtures that build a {@link HierarchyScopeContext} the way the RUNTIME
 * builds it — not the way it is convenient to type by hand.
 *
 * A hand-written `{ userId }` or `{ userId, organizationId }` is a shape the
 * runtime never produces, and a suite fed with it stays green over a defect that
 * lives in the branch where the organization is absent (#5852).
 *
 * The producer is `SharingService.resolveOwnerScopeIds`: it hands the resolver
 * the caller's active organization as `organizationId` (#5859), the deployment's
 * tenancy posture (#6139), which says what a `null` organization MEANS, and the
 * `@deprecated` alias `tenantId`. Under `single` a `null` organization is the one
 * implicit tenant and DEPTH must resolve; under `isolated` it is a missing
 * constraint and the fail-closed obligation applies in full force.
 *
 * The three exports below are the three shapes the runtime can deliver.
 *
 * NOTE on defence in depth. The producer ALSO refuses on its own side when a
 * wall is in force and the org is missing — it
 * returns owner-only without consulting a resolver at all. That does not make
 * {@link walledMissingOrgContext} unreachable or the resolver's refusal
 * decorative: the resolver is a published kernel service
 * (`hierarchy-scope-resolver`) whose contract puts the obligation on the
 * IMPLEMENTATION ("an implementation MUST NOT build the owner set as though no
 * tenancy constraint applied"), it is consulted by whatever producer a
 * deployment ships, and the two locks were measured to disagree once already
 * (#5852). One lock in front of another is the point.
 */

import type { HierarchyScopeContext } from '@objectstack/spec/contracts';
import type { TenancyPosture } from '@objectstack/spec/security';

/** The ADR-0105 D1 posture under which an organization wall is in force. */
export type WalledPosture = Extract<TenancyPosture, 'isolated'>;

/**
 * An ORG-LESS deployment: ADR-0105 D1 `single`. There is no organization
 * dimension at all, so `organizationId: null` names the ONE implicit tenant —
 * it is NOT a missing constraint, and a resolver MUST widen normally
 * (#6139; the maintainer ruling of 2026-08-07 that DEPTH
 * has to keep working on single-posture deployments).
 *
 * This is the shape the showcase / dogfood benches produce: no `sys_organization`
 * wall, no active org on the execution context, tenancy probe resolving `single`.
 */
export function singlePostureContext(
  userId: string,
  tenantId: string | null = null,
): HierarchyScopeContext {
  return { userId, organizationId: null, posture: 'single', tenantId };
}

/**
 * A WALLED deployment (`isolated`) with the authoritative organization
 * supplied — the contract-conforming shape a fixed producer emits for a caller
 * with an active org. `tenantId` carries the same value because that is
 * literally where the producer reads the org from (`activeOrganizationId`), so a
 * fixture that set them to different values would be testing a shape the runtime
 * cannot produce.
 *
 * Every WIDENING assertion in this directory is fed either this or
 * {@link singlePostureContext} — those are exactly the two verdicts under which
 * the contract permits widening.
 */
export function walledProducerContext(
  userId: string,
  activeOrg: string,
  posture: WalledPosture = 'isolated',
): HierarchyScopeContext {
  return { userId, organizationId: activeOrg, posture, tenantId: activeOrg };
}

/**
 * A WALLED deployment whose caller carries NO authoritative organization — the
 * shape that must fail closed, and the one that produced #5852's
 * measured cross-organization escalation (a `POST /data/:obj/:idB/shares`
 * against a SIBLING organization's record answering 201).
 *
 * Still reachable after #5859: the contract requires a producer that
 * cannot resolve the posture to report the strictest WALLED posture rather than
 * `single`, so "wall in force, org unknown" is a shape the seam is specified to
 * deliver — and `undefined`/blank spellings of the org reach a resolver from any
 * third-party or older producer. `activeOrg` is delivered under the
 * `@deprecated tenantId` alias only, which a conformant resolver MUST NOT accept
 * as a substitute ("falling back to `tenantId` instead is not fail-closed
 * either").
 */
export function walledMissingOrgContext(
  userId: string,
  activeOrg: string | null = null,
  posture: WalledPosture = 'isolated',
): HierarchyScopeContext {
  return { userId, organizationId: null, posture, tenantId: activeOrg };
}
