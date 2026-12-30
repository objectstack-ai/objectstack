// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The refusal of the organization-ownership plan, in a module that imports
 * nothing: `organization-ownership-plan.ts` exports it to its callers, and
 * `organization-ownership-database.ts` throws it without the plan's own reach.
 */

export type PlanRefusalReason =
  | 'driver-unsupported'
  | 'catalog-unreadable'
  | 'not-an-objectstack-database'
  | 'uninventoried-platform-table'
  | 'unreadable-table'
  | 'missing-column'
  | 'unsafe-identifier';

/** The plan could not enumerate a table. Nothing is written when this is thrown. */
export class OrganizationOwnershipPlanRefusal extends Error {
  constructor(
    readonly reason: PlanRefusalReason,
    message: string,
    readonly table?: string,
  ) {
    super(message);
    this.name = 'OrganizationOwnershipPlanRefusal';
  }
}
