// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6, the note of 2026-12-27] A person's own companies.
 *
 * ## The rule
 *
 * The companies of the units the person is a MEMBER of, and nothing else: no
 * position, no permission set and no depth brings one. Each such unit counts as
 * a post held there does (`post-companies.ts`): the nearest company at or above
 * it, and every company below it. So a person of a department of a company has
 * that company, and one who belongs to the top unit of a group has every company
 * below it. A person or an account that belongs to no unit has none.
 *
 * Which units and memberships count, how it reads, and what a read that fails
 * does, are the header's of `post-companies.ts`: this is its answer for a right
 * held without a unit.
 */

import type { CompanyReach } from '@objectstack/spec/contracts';
import { resolvePostCompanies, type PostCompaniesEngine } from './post-companies.js';

/** Whose companies are asked about, and in which organization. */
export interface MemberCompaniesRequest {
  readonly userId: string;
  /** Without one the person has no company: a membership is one organization's. */
  readonly organizationId: string | null | undefined;
  /** The moment the memberships are judged at. Default: now. */
  readonly nowMs?: number;
}

/** A person's own companies. */
export interface MemberCompanies {
  /** The ids of the companies. The top unit of a group is no company and is not listed. */
  readonly companies: ReadonlySet<string>;
  /** Which records are of the person's own companies, by their company mark ({@link CompanyReach}). */
  readonly reach: CompanyReach;
  /** Does the organization keep fewer than two companies, so that there is nothing to tell apart? */
  readonly fewerThanTwoCompanies: boolean;
}

/** The person's own companies. The module header is the rule. */
export async function resolveMemberCompanies(ql: PostCompaniesEngine, request: MemberCompaniesRequest): Promise<MemberCompanies> {
  const membership = { unit: null };
  const posts = await resolvePostCompanies(ql, { ...request, posts: [membership] });
  return {
    companies: posts.of(membership).companies,
    reach: posts.reach(membership),
    fewerThanTwoCompanies: posts.fewerThanTwoCompanies,
  };
}
