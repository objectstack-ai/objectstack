// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6, the note of 2026-12-27] Whom a `position` sharing rule reaches
 * when it shares only within the record's company
 * (`sharedWith.withinRecordCompany`).
 *
 * ## The rule
 *
 *  - A record marked with a company goes to the holders of the position one of
 *    whose posts COVERS that company: a post at it, inside it or above it, so
 *    the top of the group is included (`resolveCoveredCompanies`,
 *    `@objectstack/core`).
 *  - A record marked with the top of a group goes to the holders at that unit
 *    alone: another top answers for another group. The top of a group is a unit
 *    with nothing above it and a company below it, whatever kind it is now.
 *  - A record marked with nothing goes to the holders at the top of any group.
 *    So does one whose mark is neither a company (any more) nor the top of a
 *    group, or names no unit of the organization: it names nobody's company,
 *    and the top answers for the whole group. Where no unit stands above the
 *    companies there is no top of a group, and nobody gets such a record.
 *  - In an organization with fewer than two companies the option changes
 *    nothing: every holder, as a rule without it answers.
 *
 * A post without a unit, a membership tier included, counts once per unit the
 * person belongs to now. A post at a unit that is switched off, or a membership
 * of one, covers nothing. A person whose posts cover no company is reached on no
 * record, even an owner or an administrator of the organization.
 *
 * A company is a unit of kind `company` that a record may be marked with
 * (`judgeOwningCompanies`), so the top unit of a group is not counted. A
 * company that was switched off still counts, and its records are still its
 * records.
 *
 * ## One reading for every road
 *
 * The whole-rule pass, the pass over one record, the pass for one person, the
 * withdrawal after a unit moved and the boot's check all ask
 * {@link readPositionCompanyHolders}, so they give one answer. It reads the
 * companies first and, where there are fewer than two, nothing else. Otherwise
 * it reads the position's posts, the memberships of the people who have one
 * without a unit, and then walks every unit up together. That walk climbs from
 * every company too, so it has met the top of every group before a record is
 * looked at, and no mark costs a read of its own. The number of reads
 * grows with the depth of the tree and with pages of people, never with the
 * number of holders or of records: a pass asks it once and then answers per
 * record from memory.
 *
 * A failed read refuses. Nobody loses a grant on it, and nobody is given one.
 *
 * A flow's `notify` step that keeps a position within the company of its record
 * asks the same reading, through {@link positionCompanyHoldersService}.
 *
 * ## In which organization
 *
 * The rule's own. A declared rule that sweeps the whole deployment (the `single`
 * posture) names none, and its reads name none either: the deployment is one
 * organization there, as it is for the rule's recipients.
 */

import {
  isUnitMembershipActive,
  judgeOwningCompanies,
  OWNING_COMPANY_UNIT_FIELDS,
  resolveCoveredCompanies,
  UNIT_MEMBERSHIP_DATE_COLUMNS,
  type OwningCompanyReader,
  type OwningCompanyUnit,
} from '@objectstack/core';
import type { IPositionCompanyHoldersService, PositionCompanyHolders, SharingRuleRow } from '@objectstack/spec/contracts';
import { SystemFieldName } from '@objectstack/spec/system';
import { readPositionPosts } from './position-graph.js';
import type { SharingEngine } from './sharing-service.js';
import { readMembershipToCompletion } from './team-graph.js';

/** The column a record's company is stored in. */
export const RECORD_COMPANY_FIELD = SystemFieldName.OWNING_COMPANY_ID;

const UNIT_OBJECT = 'sys_business_unit';
const MEMBER_OBJECT = 'sys_business_unit_member';
/** The most ids one read names. */
const IN_CHUNK = 500;
const NOBODY: ReadonlySet<string> = new Set();

/** Why the option is refused beside any recipient but a position: every save door's sentence. */
export const WITHIN_RECORD_COMPANY_POSITION_ONLY =
  'sharing only within the record\'s company works only when the recipient is a position. It picks the holders of a ' +
  'position by the business unit their post is held at, and no other recipient has such a post. Turn it off, or share ' +
  'with a position.';

/**
 * Does `rule` share each record only with the holders whose post covers its company?
 *
 * The option counts beside a position alone, as the width of a rule that takes its
 * business unit from the record counts beside a field alone (`record-unit-rule.ts`).
 * No door stores a row with both. One that is stored all the same is served by its
 * recipient type and never by both: a `position` row shares with nobody, since a
 * width beside another recipient says that the rule means something this server does
 * not know, and a `field` row is the rule for the record's unit that it was.
 */
export function sharesWithinRecordCompany(rule: Pick<SharingRuleRow, 'recipient_type' | 'within_record_company'>): boolean {
  return rule.recipient_type === 'position' && rule.within_record_company === true;
}

/** The units of one organization, each read once. */
class CountedUnits implements OwningCompanyReader {
  readonly rows = new Map<string, OwningCompanyUnit & { active?: unknown }>();
  private readonly asked = new Set<string>();
  private companyRows: Promise<OwningCompanyUnit[]> | undefined;

  constructor(
    private readonly engine: SharingEngine,
    private readonly organizationId: string | null,
  ) {}

  companies(): Promise<OwningCompanyUnit[]> {
    this.companyRows ??= this.read({ kind: 'company' });
    return this.companyRows;
  }

  async units(ids: ReadonlyArray<string>): Promise<OwningCompanyUnit[]> {
    const missing = ids.filter((id) => !this.rows.has(id) && !this.asked.has(id));
    for (let i = 0; i < missing.length; i += IN_CHUNK) await this.read({ id: { $in: missing.slice(i, i + IN_CHUNK) } });
    for (const id of missing) this.asked.add(id);
    return ids.map((id) => this.rows.get(id)).filter((row) => row !== undefined);
  }

  isSwitchedOff(id: string): boolean {
    const active = this.rows.get(id)?.active;
    return active === false || active === 0;
  }

  /** The units read so far that have nothing above them. */
  tops(): string[] {
    return [...this.rows.values()].filter((unit) => !unit.parent_business_unit_id).map((unit) => unit.id);
  }

  private async read(where: Record<string, unknown>): Promise<OwningCompanyUnit[]> {
    const rows = await readMembershipToCompletion(this.engine, {
      object: UNIT_OBJECT,
      where: { ...where, ...inOrganization(this.organizationId) },
      fields: [...OWNING_COMPANY_UNIT_FIELDS.filter((field) => field !== 'id'), 'active'],
      subject: `the business units that say which company a post covers${named(this.organizationId)}`,
    });
    return (rows ?? []).map((row) => {
      const unit = { ...row, id: String(row.id) };
      this.rows.set(unit.id, unit);
      return unit;
    });
  }
}

const inOrganization = (organizationId: string | null): Record<string, unknown> =>
  (organizationId ? { organization_id: organizationId } : {});

const named = (organizationId: string | null): string => (organizationId ? ` in organization '${organizationId}'` : '');

/** The units each of `people` is a member of now. */
async function unitsOfPeople(
  engine: SharingEngine,
  organizationId: string | null,
  people: readonly string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const nowMs = Date.now();
  for (let i = 0; i < people.length; i += IN_CHUNK) {
    const rows = await readMembershipToCompletion(engine, {
      object: MEMBER_OBJECT,
      where: { user_id: { $in: people.slice(i, i + IN_CHUNK) }, ...inOrganization(organizationId) },
      fields: ['user_id', 'business_unit_id', ...UNIT_MEMBERSHIP_DATE_COLUMNS],
      subject: `the business units of the holders of a position${named(organizationId)}`,
    });
    for (const row of rows ?? []) {
      if (!row.business_unit_id || !isUnitMembershipActive(row, nowMs)) continue;
      const person = String(row.user_id);
      const units = out.get(person);
      if (units) units.push(String(row.business_unit_id));
      else out.set(person, [String(row.business_unit_id)]);
    }
  }
  return out;
}

/** Add `person` under `key`. */
function put(groups: Map<string, Set<string>>, key: string, person: string): void {
  const people = groups.get(key);
  if (people) people.add(person);
  else groups.set(key, new Set([person]));
}

/**
 * Who holds the position `rule` names, by company; `userId` asks about that
 * person alone. `null` where the organization counts fewer than two companies:
 * the option changes nothing there, and the caller answers as for a rule without
 * it. The module header is the rule.
 *
 * ⛔ The caller has asked first whether the position is switched on.
 */
export async function readPositionCompanyHolders(
  engine: SharingEngine,
  rule: Pick<SharingRuleRow, 'recipient_id' | 'organization_id'>,
  userId?: string,
): Promise<PositionCompanyHolders | null> {
  const organizationId = rule.organization_id || null;
  const units = new CountedUnits(engine, organizationId);
  // ⛔ The rule is `judgeOwningCompanies`; only the counting is repeated here, until core counts them for everybody.
  const marked = await units.companies();
  if (marked.length < 2) return null;
  const counted = new Set<string>();
  for (const [id, isCompany] of await judgeOwningCompanies(marked.map((unit) => unit.id), units)) if (isCompany) counted.add(id);
  if (counted.size < 2) return null;

  const posts = await readPositionPosts(engine, rule.recipient_id, organizationId, userId);
  const without = [...new Set(posts.filter((post) => post.unit === null).map((post) => post.userId))];
  const own = without.length > 0 ? await unitsOfPeople(engine, organizationId, without) : new Map<string, string[]>();
  const places = posts.flatMap((post) => (post.unit === null
    ? (own.get(post.userId) ?? []).map((unit) => ({ userId: post.userId, unit }))
    : [{ userId: post.userId, unit: post.unit }]));
  if (places.length === 0) return { anybody: NOBODY, of: () => NOBODY };
  const coverage = await resolveCoveredCompanies(places.map((place) => place.unit), units);
  // The walk above went up from every company, so this one meets only units that are read.
  const above = await resolveCoveredCompanies(units.tops().filter((id) => !counted.has(id)), units);
  const groups = new Set([...above].filter(([, { companies }]) => companies.size > 0).map(([top]) => top));

  const covering = new Map<string, Set<string>>();
  const atTop = new Map<string, Set<string>>();
  const anybody = new Set<string>();
  const anyTop = new Set<string>();
  for (const { userId: person, unit } of places) {
    const covered = coverage.get(unit)?.companies;
    if (!covered?.size || units.isSwitchedOff(unit)) continue;
    anybody.add(person);
    for (const company of covered) put(covering, company, person);
    if (groups.has(unit)) {
      put(atTop, unit, person);
      anyTop.add(person);
    }
  }
  return {
    anybody,
    of: (company) => {
      const mark = company == null ? '' : String(company);
      if (counted.has(mark)) return covering.get(mark) ?? NOBODY;
      return groups.has(mark) ? atTop.get(mark) ?? NOBODY : anyTop;
    },
  };
}

/**
 * The reading as the kernel service other packages ask (`POSITION_COMPANY_HOLDERS_SERVICE`).
 * `engine` is resolved at use; with none there is nothing to read, and the answer refuses.
 */
export function positionCompanyHoldersService(engine: () => SharingEngine | null | undefined): IPositionCompanyHoldersService {
  return {
    readHolders: async (position, organizationId) => {
      const reader = engine();
      if (!reader) throw new Error('no data engine is registered, so who holds a position in which company cannot be read');
      return readPositionCompanyHolders(reader, { recipient_id: position, organization_id: organizationId });
    },
  };
}
