// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6, the note of 2026-12-27] Which companies each post of a person
 * covers.
 *
 * ## The rule
 *
 * A post covers the nearest company at or above the unit it is held at, and
 * every company below that unit ({@link resolveCoveredCompanies}, on the one
 * walk of `owning-company.ts`). A right that comes without a post's unit (a post
 * without one, a permission set given to the person directly, the `everyone`
 * baseline, a membership role) counts once per unit the person belongs to, and
 * covers what those units cover together.
 *
 * A person who belongs to no unit covers nothing by such a right, and is not at
 * group level. One exception: an owner or an administrator of the organization
 * who belongs to no unit stands at the top of the group. They cover every company
 * of the organization and are at group level, so a record without a company always
 * has somebody who reaches it. ⛔ Who is one is read off the
 * person's resolved positions, which EVERY caller passes
 * ({@link PostCompaniesRequest.positions}), never off the raw membership role.
 *
 * The answer is per post, never one set for the person: a right counts for the
 * companies of the post that brings it, so a manager's post in one company says
 * nothing about the companies of the same person's other posts. A right finds
 * its posts on the address of its permission set
 * (`ExecutionContext.permissionSetAddresses[].posts`), as a record depth does.
 *
 * ## Which units count
 *
 * As access by unit has it: a membership counts within its dates
 * (`isUnitMembershipActive`), and a unit that was switched off gives nothing to
 * a post held there or to its members. Whoever is a member of such units alone
 * still belongs to a unit, so the exception above is not theirs. A company that was switched off stays
 * covered by a post above or inside it: its records are still its records, and
 * somebody has to be able to read them.
 *
 * ## How it reads
 *
 * As the system, in the one organization named: every read carries the
 * organization in its filter, so a unit or a membership of another organization,
 * or of none, is never read and gives nothing. Without an organization no post
 * covers anything. Nothing is kept between two calls, so a change to a unit, a
 * post or a membership counts from the next one.
 *
 * A kernel without business units answers that nothing is covered. A read that
 * FAILS throws `AuthzStoreUnavailableError`: "could not be read" is not "covers
 * none", and a screen must not show it as that. ⛔ A gate that catches it lets the
 * right reach nothing, never everything.
 */

import { BUILTIN_IDENTITY_ORG_ADMIN, BUILTIN_IDENTITY_ORG_OWNER } from '@objectstack/spec';
import { isMissingTableError } from '@objectstack/types';
import {
  NO_COMPANY_COVERED,
  OWNING_COMPANY_UNIT_FIELDS,
  resolveCoveredCompanies,
  type CompanyCoverage,
  type OwningCompanyReader,
  type OwningCompanyUnit,
} from './owning-company.js';
import { AuthzStoreUnavailableError } from './security/authz-store-unavailable.js';
import { isUnitMembershipActive, UNIT_MEMBERSHIP_DATE_COLUMNS } from './security/grant-validity.js';

const UNIT_OBJECT = 'sys_business_unit';
const MEMBER_OBJECT = 'sys_business_unit_member';
/** The most ids one read names. */
const IN_CHUNK = 500;

type Row = Record<string, unknown>;

/** The engine, as far as the reads use it. */
export interface PostCompaniesEngine {
  find(object: string, query: Record<string, unknown>): Promise<unknown>;
  getSchema?(object: string): unknown;
}

/** Where one post is held: the unit of the assignment, or `null` for a post, or a direct right, without one. */
export interface PostPlace {
  readonly unit: string | null;
}

/** Whose posts are asked about, and in which organization. */
export interface PostCompaniesRequest {
  readonly userId: string;
  /** The organization the posts apply in. Without one no post covers a company. */
  readonly organizationId: string | null | undefined;
  /** The person's posts. Two posts at one unit have one answer. */
  readonly posts: Iterable<PostPlace>;
  /**
   * The names of the positions the person holds in this organization, as
   * `resolveUserAuthzGrants` and `ExecutionContext.positions` carry them. A
   * membership role is among them under its reserved name (`org_owner`,
   * `org_admin`), which no assignment can spell. Without it an owner in no unit
   * covers nothing.
   */
  readonly positions: readonly string[];
  /** The moment the memberships are judged at. Default: now. */
  readonly nowMs?: number;
}

/** The companies of the posts asked about. */
export interface PostCompanies {
  /** What a post held there covers. A post that was not asked about covers nothing. */
  of(post: PostPlace): CompanyCoverage;
}

/** The units of one organization, and which of them are switched off. */
class OrganizationUnits implements OwningCompanyReader {
  private readonly off = new Set<string>();
  private companyRows: Promise<OwningCompanyUnit[]> | undefined;

  constructor(
    private readonly ql: PostCompaniesEngine,
    private readonly organizationId: string,
  ) {}

  /** Read once, whoever asks first. */
  companies(): Promise<OwningCompanyUnit[]> {
    this.companyRows ??= this.read({ kind: 'company' });
    return this.companyRows;
  }

  async units(ids: ReadonlyArray<string>): Promise<OwningCompanyUnit[]> {
    const chunks: Array<Promise<OwningCompanyUnit[]>> = [];
    for (let i = 0; i < ids.length; i += IN_CHUNK) chunks.push(this.read({ id: { $in: ids.slice(i, i + IN_CHUNK) } }));
    return (await Promise.all(chunks)).flat();
  }

  /** Was this unit read, and is it switched off? */
  isSwitchedOff(id: string): boolean {
    return this.off.has(id);
  }

  private async read(where: Row): Promise<OwningCompanyUnit[]> {
    const rows = await findIn(this.ql, this.organizationId, UNIT_OBJECT, where, [...OWNING_COMPANY_UNIT_FIELDS, 'active']);
    return rows.map((row) => {
      const id = String(row.id);
      if (row.active === false || row.active === 0) this.off.add(id);
      return { ...row, id };
    });
  }
}

/** The rows of `object` in one organization. A table that was never created holds none; any other fault throws. */
async function findIn(ql: PostCompaniesEngine, organizationId: string, object: string, where: Row, fields: readonly string[]): Promise<Row[]> {
  try {
    const rows = await ql.find(object, {
      where: { ...where, organization_id: organizationId },
      fields: [...fields],
      context: { isSystem: true, positions: [], permissions: [], tenantId: organizationId },
    });
    return Array.isArray(rows) ? rows as Row[] : [];
  } catch (error) {
    if (isMissingTableError(error, object)) return [];
    throw new AuthzStoreUnavailableError(object, error);
  }
}

/** The units `userId` is a member of now, whether or not such a unit exists or is switched on. */
async function unitsOf(ql: PostCompaniesEngine, organizationId: string, userId: string, nowMs: number): Promise<string[]> {
  const rows = await findIn(ql, organizationId, MEMBER_OBJECT, { user_id: userId }, ['business_unit_id', ...UNIT_MEMBERSHIP_DATE_COLUMNS]);
  return [...new Set(rows
    .filter((row) => isUnitMembershipActive(row, nowMs))
    .map((row) => String(row.business_unit_id ?? ''))
    .filter(Boolean))];
}

/** Is one of `positions` a membership role that administers the organization? */
function administersOrganization(positions: readonly string[]): boolean {
  return positions.includes(BUILTIN_IDENTITY_ORG_OWNER) || positions.includes(BUILTIN_IDENTITY_ORG_ADMIN);
}

/** What several units cover together. */
function together(coverages: readonly CompanyCoverage[]): CompanyCoverage {
  return {
    companies: new Set(coverages.flatMap(({ companies }) => [...companies])),
    groupLevel: coverages.some(({ groupLevel }) => groupLevel),
  };
}

/** The companies each of a person's posts covers. The module header is the rule. */
export async function resolvePostCompanies(ql: PostCompaniesEngine, request: PostCompaniesRequest): Promise<PostCompanies> {
  const { userId, organizationId } = request;
  const places = new Set([...request.posts].map(({ unit }) => unit || null));
  const composed = typeof ql.getSchema !== 'function' || Boolean(ql.getSchema(UNIT_OBJECT));
  if (!organizationId || places.size === 0 || !composed) return { of: () => NO_COMPANY_COVERED };

  const units = new OrganizationUnits(ql, organizationId);
  // Both first reads at once: the walk starts with the companies whatever the memberships say.
  const [own, companies] = await Promise.all([
    places.has(null) && userId ? unitsOf(ql, organizationId, userId, request.nowMs ?? Date.now()) : [],
    units.companies(),
  ]);
  const named = [...places].filter((unit): unit is string => unit !== null);
  const atGroupTop = places.has(null) && own.length === 0 && administersOrganization(request.positions);
  const everyCompany = atGroupTop ? companies.map(({ id }) => id) : [];
  const covered = await resolveCoveredCompanies([...named, ...own, ...everyCompany], units);
  const heldAt = (unit: string): CompanyCoverage =>
    units.isSwitchedOff(unit) ? NO_COMPANY_COVERED : covered.get(unit) ?? NO_COMPANY_COVERED;
  const answers = new Map<string | null, CompanyCoverage>(named.map((unit) => [unit, heldAt(unit)]));
  if (atGroupTop) answers.set(null, { ...together(everyCompany.map((id) => covered.get(id)!)), groupLevel: true });
  else if (places.has(null)) answers.set(null, together(own.map(heldAt)));
  return { of: ({ unit }) => answers.get(unit || null) ?? NO_COMPANY_COVERED };
}
