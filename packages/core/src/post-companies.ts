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
 * A person or an account that belongs to no unit covers nothing by such a right.
 * An owner or an administrator of the organization is no exception.
 *
 * The answer is per post, never one set for the person: a right counts for the
 * companies of the post that brings it, so a manager's post in one company says
 * nothing about the companies of the same person's other posts. A right finds
 * its posts on the address of its permission set
 * (`ExecutionContext.permissionSetAddresses[].posts`), as a record depth does.
 *
 * It says which companies a post covers, and nothing about what a permission
 * reaches with them. That a record depth of an organization with fewer than two
 * companies takes in the whole organization is the depth's rule, not told here.
 *
 * ## Which units count
 *
 * As access by unit has it: a membership counts within its dates
 * (`isUnitMembershipActive`), and a unit that was switched off gives nothing to
 * a post held there or to its members. A company that was switched off stays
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

function chunksOf(ids: readonly string[]): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) chunks.push(ids.slice(i, i + IN_CHUNK));
  return chunks;
}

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
    return (await Promise.all(chunksOf(ids).map((chunk) => this.read({ id: { $in: chunk } })))).flat();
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

/** Per user, the units they are a member of now, whether or not such a unit exists or is switched on. */
async function unitsOf(ql: PostCompaniesEngine, organizationId: string, userIds: readonly string[], nowMs: number): Promise<Map<string, Set<string>>> {
  const own = new Map<string, Set<string>>(userIds.map((id) => [id, new Set()]));
  await Promise.all(chunksOf(userIds).map(async (chunk) => {
    const who = chunk.length === 1 ? chunk[0] : { $in: chunk };
    const rows = await findIn(ql, organizationId, MEMBER_OBJECT, { user_id: who }, ['user_id', 'business_unit_id', ...UNIT_MEMBERSHIP_DATE_COLUMNS]);
    for (const row of rows) {
      if (row.business_unit_id && isUnitMembershipActive(row, nowMs)) own.get(String(row.user_id))?.add(String(row.business_unit_id));
    }
  }));
  return own;
}

/** What several units cover together. */
function together(coverages: readonly CompanyCoverage[]): CompanyCoverage {
  return { companies: new Set(coverages.flatMap(({ companies }) => [...companies])) };
}

/** What was asked about: units, and people for the rights they hold without a post's unit. */
interface Asked {
  readonly units: readonly string[];
  readonly userIds: readonly string[];
  readonly nowMs: number;
}

/** The one computation behind both answers. The module header is the rule. */
async function coverageIn(ql: PostCompaniesEngine, organizationId: string | null | undefined, asked: Asked): Promise<CompanyCoverages> {
  const nothing: CompanyCoverages = { ofUnit: () => NO_COMPANY_COVERED, ofUser: () => NO_COMPANY_COVERED };
  const composed = typeof ql.getSchema !== 'function' || Boolean(ql.getSchema(UNIT_OBJECT));
  if (!organizationId || !composed || (asked.units.length === 0 && asked.userIds.length === 0)) return nothing;

  const units = new OrganizationUnits(ql, organizationId);
  // Both first reads at once: one unit is enough for the walk to start with the companies.
  const [own] = await Promise.all([unitsOf(ql, organizationId, asked.userIds, asked.nowMs), units.companies()]);
  const covered = await resolveCoveredCompanies([...asked.units, ...[...own.values()].flatMap((ids) => [...ids])], units);
  const heldAt = (unit: string): CompanyCoverage =>
    units.isSwitchedOff(unit) ? NO_COMPANY_COVERED : covered.get(unit) ?? NO_COMPANY_COVERED;
  const askedUnits = new Set(asked.units);
  return {
    ofUnit: (id) => (askedUnits.has(id) ? heldAt(id) : NO_COMPANY_COVERED),
    ofUser: (id) => together([...own.get(id) ?? []].map(heldAt)),
  };
}

/** The companies each of a person's posts covers. The module header is the rule. */
export async function resolvePostCompanies(ql: PostCompaniesEngine, request: PostCompaniesRequest): Promise<PostCompanies> {
  const { userId } = request;
  const places = new Set([...request.posts].map(({ unit }) => unit || null));
  const coverage = await coverageIn(ql, request.organizationId, {
    units: [...places].filter((unit): unit is string => unit !== null),
    userIds: places.has(null) && userId ? [userId] : [],
    nowMs: request.nowMs ?? Date.now(),
  });
  return { of: ({ unit }) => (unit ? coverage.ofUnit(unit) : coverage.ofUser(userId)) };
}

/** Several units and several people of one organization, for a screen that shows many posts. */
export interface CompanyCoveragesRequest {
  /** Without one nothing is covered. */
  readonly organizationId: string | null | undefined;
  readonly unitIds: Iterable<string>;
  readonly userIds: Iterable<string>;
  /** The moment the memberships are judged at. Default: now. */
  readonly nowMs?: number;
}

/** What was asked about, by id. An id that was not asked about covers nothing. */
export interface CompanyCoverages {
  /** What a post held at this unit covers. */
  ofUnit(unitId: string): CompanyCoverage;
  /** What a right covers that this person holds without a post's unit. */
  ofUser(userId: string): CompanyCoverage;
}

/** {@link resolvePostCompanies} for many posts of many people, in as many reads as for one. */
export async function resolveCompanyCoverages(ql: PostCompaniesEngine, request: CompanyCoveragesRequest): Promise<CompanyCoverages> {
  return coverageIn(ql, request.organizationId, {
    units: [...new Set(request.unitIds)],
    userIds: [...new Set(request.userIds)],
    nowMs: request.nowMs ?? Date.now(),
  });
}
