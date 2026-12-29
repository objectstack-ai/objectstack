// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D2 and D4, the notes of 2026-12-27] Which companies a person may
 * name on an object: for a record they create, and as the target of a move.
 *
 * ## The rule
 *
 *  - their own companies ({@link resolveMemberCompanies});
 *  - the companies of each post whose WRITE depth on the object is `company`;
 *  - every company, with the write depth `org` or Modify All on the object, and
 *    in an organization with fewer than two companies, where there is nothing to
 *    tell apart.
 *
 * On a detail that follows its master (`controlled_by_parent`) a record scope has
 * no effect (D6), so the write depth that counts is the one on its master, at the
 * top of the chain where that is such a detail itself
 * ({@link writeScopeObjectOf}). Modify All on the detail is no scope and counts.
 *
 * A move also takes a record OUT of a company, so the one it is in has to be
 * among them too ({@link NameableCompanies.mayLeave}):
 *
 *  - a record without a company, or marked with a unit that is no company any
 *    more, is in none, and nothing is asked;
 *  - one marked with the top unit of a group belongs to every company of that
 *    tree: it takes `org`, Modify All, or a membership or a `company` post at the
 *    top of that group. A person who only belongs to one of the companies does
 *    not take it from the others.
 *
 * ## What is not judged here
 *
 * Whether the id is a company at all: that is the engine's, for every writer
 * (`owning-company-stamp.ts`, `@objectstack/objectql`). The top unit of a group
 * may pass here for somebody of that tree, and is refused there. Nor the transfer
 * right, nor whether the person may change the record. A company the platform derives is nobody's
 * choice and is not asked about.
 *
 * ## Who asks
 *
 * The write path (`company-naming-gate.ts`, `@objectstack/plugin-security`), for
 * every door at once, and the list a form and the move dialog offer
 * (`owningCompanyTargets`, `@objectstack/objectql`). ⛔ One rule: neither says it
 * again.
 */

import type { CompanyReach, RecordDepth } from '@objectstack/spec/contracts';
import { resolveMemberCompanies } from './member-companies.js';
import { resolveGroupCoverage } from './owning-company.js';
import { OrganizationUnits, holdsUnits, type PostCompaniesEngine } from './post-companies.js';
import { derivedScopeChainOf, type RegisteredSchema } from './security/primary-record-read-parents.js';

/** The person's own depth on the object, as a record depth states it. */
export type NamingDepth = Pick<RecordDepth, 'scope' | 'companies'>;

export interface NameableCompaniesRequest {
  /** The person; without one only the depth counts. */
  readonly userId: string | null | undefined;
  /** The organization of the record. */
  readonly organizationId: string | null | undefined;
  /** The person's write depth on the object ({@link writeScopeObjectOf}). */
  readonly depth: NamingDepth;
}

/** The companies one person may name on one object. */
export interface NameableCompanies {
  /** Is nothing limited for this person? */
  readonly every: boolean;
  /** May the person name this unit as a record's company? */
  names(companyId: string): boolean;
  /** May the person move a record out of the company it is marked with (`null`: none)? */
  mayLeave(mark: string | null): Promise<boolean>;
}

/** Nothing is limited. */
export const EVERY_COMPANY_NAMEABLE: NameableCompanies = Object.freeze({
  every: true, names: () => true, mayLeave: async () => true,
});

/** The object whose record scopes count for a record of `object`: itself, or, for a detail that follows its master, the master at the top of its chain. */
export function writeScopeObjectOf(ql: Pick<PostCompaniesEngine, 'getSchema'>, object: string): string {
  const get = (name: string) => (ql.getSchema?.(name) ?? undefined) as RegisteredSchema | undefined;
  const { chain } = derivedScopeChainOf({ get, has: (name) => get(name) !== undefined }, object);
  return chain[chain.length - 1]!;
}

/** What {@link namingDepthOf} asks about one principal's rights on an object. */
export interface NamingDepthSource {
  /** Do they hold Modify All on it? */
  modifiesAll(object: string): Promise<boolean>;
  /** Their write depth on it, `undefined` where none of their sets states one. */
  depthOn(object: string): Promise<NamingDepth | undefined>;
}

/**
 * The write depth that counts for a company on a record of `object`: Modify All
 * on the object itself, else the depth on {@link writeScopeObjectOf}, and `own`
 * where none is stated there. The write path answers `source` from the sets it
 * resolved, the offered list from the `security` service.
 */
export async function namingDepthOf(ql: Pick<PostCompaniesEngine, 'getSchema'>, object: string, source: NamingDepthSource): Promise<NamingDepth> {
  const master = writeScopeObjectOf(ql, object);
  if (master !== object && await source.modifiesAll(object)) return { scope: 'org' };
  return await source.depthOn(master) ?? { scope: 'own' };
}

/**
 * The companies a person may name. The module header is the rule.
 *
 * `org` answers without a read, and an organization with fewer than two companies
 * after one. A read that fails throws, so a gate refuses.
 */
export async function resolveNameableCompanies(ql: PostCompaniesEngine, request: NameableCompaniesRequest): Promise<NameableCompanies> {
  const { depth } = request;
  if (depth.scope === 'org' || depth.companies === 'every' || !holdsUnits(ql)) return EVERY_COMPANY_NAMEABLE;
  const organizationId = request.organizationId || null;
  const units = new OrganizationUnits(ql, organizationId);
  const companies = await units.companies();
  // The top unit of a group is none of them. One with a department between it and its companies is found below.
  const parents = new Set(companies.map((unit) => unit.parent_business_unit_id));
  if (companies.filter((unit) => unit.parent_business_unit_id || !parents.has(unit.id)).length < 2) return EVERY_COMPANY_NAMEABLE;

  const own = await resolveMemberCompanies(ql, { userId: request.userId ?? '', organizationId });
  if (own.fewerThanTwoCompanies) return EVERY_COMPANY_NAMEABLE;
  const reaches: CompanyReach[] = [own.reach, ...(depth.companies ? [depth.companies] : [])];
  const names = (id: string): boolean => reaches.some(({ companies }) => companies.includes(id));
  return {
    every: false,
    names,
    mayLeave: async (mark) => {
      if (mark === null || own.companies.has(mark)) return true;
      const { covered, groupOf } = await resolveGroupCoverage([mark], units);
      if (groupOf.get(mark) === mark) return reaches.some(({ topOf }) => topOf?.includes(mark));
      return !covered.get(mark)?.companies.has(mark) || names(mark);
    },
  };
}
