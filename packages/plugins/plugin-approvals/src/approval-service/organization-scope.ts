// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The organizations one caller's approval reads are narrowed to. Whoever reads
// or decides on a request is a member of its organization, so every read this
// service makes for a caller (it reads its own store as the system) carries the
// one narrowing written here: the list, the count, the free-text scope, the
// participant probes, the schema question and the generic data door's gates.
// A leaf module: it imports nothing from `../approval-service.ts`.

import { admitsOrganizationRecord, memberOrganizationsOf, memberOrganizationsWhere } from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';

/** What a caller's reads of requests, approver rows and action rows are narrowed to. */
export interface ApprovalOrgScope {
  /** The caller's active organization, or `null` for a caller with none. */
  readonly tenantOrg: string | null;
  /**
   * The caller is a member of none of the organizations the read could serve:
   * every door answers as if nothing were stored, and reads nothing.
   */
  readonly empty: boolean;
  /**
   * The conjunct on `organization_id`: the active organization where there is
   * one; else the organizations the caller is a member of, and the rows of
   * none; `{}` for a caller the rule does not bound. Spread into a filter: a
   * list of organizations is one `$and` member, so it composes with `$or`.
   */
  readonly where: Readonly<Record<string, unknown>>;
  /**
   * The membership half alone, whatever organization is active; `{}` for a
   * caller the rule does not bound. For a read that spans organizations by
   * construction: the trail of what a person did, and a gate on a door whose
   * own wall answers the active organization.
   */
  readonly memberships: Readonly<Record<string, unknown>>;
}

/** The caller context's active organization. `organizationId` is not on the envelope (see `isOverrideActor`). */
export function activeOrganizationOf(context: ExecutionContext): string | null {
  return (context as any)?.organizationId ?? context?.tenantId ?? null;
}

/**
 * {@link ApprovalOrgScope} of `context`. `unbounded` is the caller's standing
 * beyond the context's own: a platform administrator, whose standing is the
 * deployment's and not a membership. A system context, the `PLATFORM_ADMIN`
 * rung and a context that carries no membership set are not bounded either
 * (`memberOrganizationsOf`).
 */
export function approvalOrgScope(context: ExecutionContext, unbounded = false): ApprovalOrgScope {
  const tenantOrg = activeOrganizationOf(context);
  const organizations = unbounded ? undefined : memberOrganizationsOf(context);
  const memberships = memberOrganizationsWhere(organizations) ?? {};
  return {
    tenantOrg,
    empty: organizations !== undefined && !admitsOrganizationRecord(context, tenantOrg),
    where: tenantOrg ? { organization_id: tenantOrg } : memberships,
    memberships,
  };
}
