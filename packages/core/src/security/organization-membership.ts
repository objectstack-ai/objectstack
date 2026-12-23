// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { vetOrganizationClaim } from './resolve-authz-context.js';

/**
 * ── Who may act on, continue or read what an organization holds ─────────────
 *
 * [ADR-0093 D8.1, as amended] Under every tenancy posture a person's access to
 * an organization's data requires a current membership in that organization,
 * judged on each request. The data engine's wall applies the rule to the rows
 * it reads and writes ({@link computeTenantLayer0Verdict}). A SERVICE door,
 * which reads its own store as the system and then decides for a person, asks
 * the rule here: an approval request's doors (who decides on a request is a
 * member of its organization), a paused run's (who continues it), the run
 * reads (who reads a flow's runs) and the in-app inbox's (whose notices it
 * serves).
 *
 * One rule in four shapes, because a door asks it of a row, of a list, or
 * hands it to a service that takes no context: {@link admitsOrganizationRecord},
 * {@link memberOrganizationsOf}, {@link memberOrganizationsWhere} and
 * {@link organizationsAdmit}. None of them reads anything: the membership set
 * is the resolver's (`accessible_org_ids`), read once per request and carried
 * on the execution context.
 */

/** The fields of an execution context this module reads. */
interface MembershipFacts {
  isSystem?: unknown;
  userId?: unknown;
  accessible_org_ids?: unknown;
  posture?: unknown;
}

/**
 * The organizations whose records the caller of `context` may be served, or
 * `undefined` for a caller the rule does not bound:
 *
 *  - a system context, which acts for no reader;
 *  - a caller at the `PLATFORM_ADMIN` rung: platform standing is the
 *    deployment's, not a membership (ADR-0131 D5, ADR-0095 D3);
 *  - a context that names no user, or carries no membership set
 *    (`accessible_org_ids`): it is not judged here, the reading
 *    `isOutsideEveryOrganization` (`tenant-layer0-verdict.ts`) documents.
 *    Every person context the platform builds carries the set.
 *
 * An EMPTY array is an answer, not an absence: a person who is a member of no
 * organization is served no organization's records.
 */
export function memberOrganizationsOf(context: unknown): readonly string[] | undefined {
  if (!context || typeof context !== 'object') return undefined;
  const { isSystem, userId, accessible_org_ids: set, posture } = context as MembershipFacts;
  if (isSystem === true || posture === 'PLATFORM_ADMIN') return undefined;
  if (typeof userId !== 'string' || userId === '') return undefined;
  if (!Array.isArray(set)) return undefined;
  return [...new Set(set.filter((id): id is string => typeof id === 'string' && id !== ''))];
}

/**
 * May the caller of `context` act on, or be served, a record that belongs to
 * `organizationId`?
 *
 *  - A caller {@link memberOrganizationsOf} does not bound: yes.
 *  - A record that names an organization: only while the caller holds a current
 *    membership in it ({@link vetOrganizationClaim}).
 *  - A record that names none (`null`, `undefined`, or blank): it is no
 *    organization's, so it is refused only to a person who is a member of no
 *    organization at all.
 *
 * This is the membership half of a door's rule and never the whole of it: a
 * door still asks what the person is to the record (approver, submitter, the
 * run's starter, the notice's recipient).
 */
export function admitsOrganizationRecord(context: unknown, organizationId: unknown): boolean {
  const organizations = memberOrganizationsOf(context);
  return organizations === undefined || organizationsAdmit(organizations, organizationId);
}

/**
 * {@link admitsOrganizationRecord} for a service a door handed
 * {@link memberOrganizationsOf}'s answer to: whether a caller who is a member
 * of exactly `organizations` may be served a record of `organizationId`. An
 * EMPTY list admits nothing, a record that names no organization included.
 */
export function organizationsAdmit(organizations: readonly string[], organizationId: unknown): boolean {
  const named = organizationId == null ? '' : String(organizationId);
  if (named === '') return organizations.length > 0;
  return vetOrganizationClaim(named, organizations) !== undefined;
}

/**
 * {@link memberOrganizationsOf}'s answer as a filter, for a door that reads a
 * list: the rows of `organizations`, and the rows of no organization.
 * `undefined` when the caller is not bounded, so there is nothing to add.
 *
 * With an EMPTY set only the rows of no organization are left. A door that
 * refuses those too to a person who is a member of no organization
 * ({@link admitsOrganizationRecord}) answers before it reads.
 *
 * Written as one `$and` member so it composes with a filter's own `$or`.
 */
export function memberOrganizationsWhere(
  organizations: readonly string[] | undefined,
  column = 'organization_id',
): { $and: Array<Record<string, unknown>> } | undefined {
  if (organizations === undefined) return undefined;
  const unowned = { [column]: null };
  if (organizations.length === 0) return { $and: [unowned] };
  const named = organizations.length === 1 ? organizations[0] : { $in: [...organizations] };
  return { $and: [{ $or: [{ [column]: named }, unowned] }] };
}
