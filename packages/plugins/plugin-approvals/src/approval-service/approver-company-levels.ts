// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6, the note of 2026-12-27] Which holders of a position an approval
 * goes to, in an organization with several companies.
 *
 * ## The rule
 *
 * From the second counted company of an organization on, the holders are looked
 * for level by level, and the first level with a holder is the answer:
 *
 *  1. the posts inside the record's company: at its unit, or at a department
 *     whose nearest company it is;
 *  2. the same for the nearest company above it, one company at a time;
 *  3. last, the top of the group, with the head-office departments of that tree
 *     that have no company above them.
 *
 * A record with no company, or marked with the group itself, goes to the last
 * level at once. A record that names a unit which is no company of the
 * organization reads as one with no company. With no holder at any level the
 * position is one nobody holds.
 *
 * A level ends the climb with a holder whose assignment is current
 * (`isGrantActive`, `@objectstack/core`). Holders there whose assignment has
 * ended, or has not begun, are asked beside them. Where no level has a current
 * holder, the first level with any answers.
 *
 * With fewer than two counted companies there are no levels, and every holder in
 * the organization is asked: {@link ApproverCompanyLevels.of} answers nothing.
 *
 * ## The level of a post is not what the post covers
 *
 * A post at the top of the group covers every company (`resolvePostCompanies`,
 * `@objectstack/core`) and is the LAST level here. The level of a post is the
 * nearest company at or above its unit: `resolveOwningCompanies`, the walk every
 * record's company is found by. This module asks that walk and has none of its
 * own.
 *
 * A post without a unit, and a membership tier, stand wherever the person
 * belongs: at the level of each unit they are a member of now. Someone who
 * belongs to no unit stands at no level.
 *
 * ## What is not read
 *
 * Whether a unit is switched off. A lapsed assignment is not dropped, only
 * ranked: this is an addressing read, which keeps its lapsed holders
 * (`ApproverHolders.expandPositionUsers`). A membership counts within its dates.
 *
 * ## The count
 *
 * The companies are counted here with what `@objectstack/core` exports: the
 * units of kind `company` that are their own company, so the top of a group is
 * none and a company that is switched off is one.
 *
 * Every read is the system's, inside the one organization asked about, and a
 * read that fails throws: it is never "nobody holds it".
 */

import {
  isUnitMembershipActive, judgeOwningCompanies, OWNING_COMPANY_UNIT_FIELDS, resolveCoveredCompanies,
  resolveOwningCompanies, UNIT_MEMBERSHIP_DATE_COLUMNS, type OwningCompanyReader, type OwningCompanyUnit,
} from '@objectstack/core';
import { SystemFieldName } from '@objectstack/spec/system';

const UNIT = 'sys_business_unit';
const MEMBER = 'sys_business_unit_member';
const COMPANY_COLUMN = SystemFieldName.OWNING_COMPANY_ID;
const PAGE_ROWS = 1000;
/** The most ids one read names. */
const IN_CHUNK = 500;

type Row = Record<string, unknown>;

/** Every row of `object` matching `where`; `null` when the stack has no such object. Throws when it cannot be read. */
export type ReadRows = (
  object: string, where: Row, fields: readonly string[], scope: string, pageSize: number,
) => Promise<Row[] | null>;

/** The record an approval is about, whose company the holders of a position are looked for by. */
export interface ApprovalSubject {
  readonly object: string;
  readonly recordId: string;
  /** The record as the caller has it, read only where it is not stored. */
  readonly record?: Readonly<Row> | null;
  /** The levels of the one organization its positions are looked up in, read once for all of them. */
  levels?: Promise<ApproverCompanyLevels | undefined>;
  /** Set to `true` when a position was looked up level by level for this record. */
  byCompany?: boolean;
}

/**
 * The node-config snapshot key a request carries once its positions were looked
 * up by company: as the step opened, or since (`approver-reresolution.ts`).
 */
export const BY_COMPANY_SNAPSHOT_KEY = '__approversByCompany';

/** The subject of a stored request. */
export function subjectOfRequest(raw: { object_name?: unknown; record_id?: unknown }): ApprovalSubject {
  return { object: String(raw.object_name ?? ''), recordId: String(raw.record_id ?? '') };
}

/** One place a person holds the position at: a unit. */
export interface HeldPlace {
  readonly user: string;
  readonly unit: string;
  /** The assignment is inside its dates; a membership tier, which has none, always is. */
  readonly current: boolean;
}

/** `items` in reads of at most {@link IN_CHUNK} ids. */
export function chunksOf<T>(items: readonly T[]): T[][] {
  const chunks: T[][] = [];
  for (let at = 0; at < items.length; at += IN_CHUNK) chunks.push(items.slice(at, at + IN_CHUNK));
  return chunks;
}

/** `items` by the key each has, in first-appearance order. */
export function groupedBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item); else groups.set(key, [item]);
  }
  return groups;
}

/** The units of one organization, each read once. */
class OrganizationUnits implements OwningCompanyReader {
  private readonly known = new Map<string, OwningCompanyUnit | null>();
  private companyRows: Promise<OwningCompanyUnit[]> | undefined;

  constructor(private readonly readRows: ReadRows, private readonly organizationId: string) {}

  companies(): Promise<OwningCompanyUnit[]> {
    return (this.companyRows ??= this.read({ kind: 'company' }));
  }

  async units(ids: ReadonlyArray<string>): Promise<OwningCompanyUnit[]> {
    for (const chunk of chunksOf([...new Set(ids)].filter((id) => !this.known.has(id)))) {
      await this.read({ id: { $in: chunk } });
      for (const id of chunk) if (!this.known.has(id)) this.known.set(id, null);
    }
    return ids.flatMap((id) => this.known.get(id) ?? []);
  }

  /** The units with nothing above them. */
  tops(): Promise<OwningCompanyUnit[]> {
    return this.read({ parent_business_unit_id: null });
  }

  /** The same units, read as if `top` were the only company: the walk then answers `top` for every unit under it. */
  under(top: string): OwningCompanyReader {
    const as = (unit: OwningCompanyUnit): OwningCompanyUnit => ({ ...unit, kind: unit.id === top ? 'company' : undefined });
    return {
      companies: async () => (await this.units([top])).map(as),
      units: async (ids) => (await this.units(ids)).map(as),
    };
  }

  private async read(where: Row): Promise<OwningCompanyUnit[]> {
    const rows = await this.readRows(
      UNIT, { ...where, organization_id: this.organizationId }, OWNING_COMPANY_UNIT_FIELDS,
      `the business units of organization '${this.organizationId}'`, PAGE_ROWS,
    );
    return (rows ?? []).map((row) => {
      const unit = { ...row, id: String(row.id) };
      this.known.set(unit.id, unit);
      return unit;
    });
  }
}

/** The company levels of one organization, as they stand while one question is answered. */
export class ApproverCompanyLevels {
  private groups: Promise<ReadonlyMap<string, ReadonlySet<string>>> | undefined;

  private constructor(
    private readonly readRows: ReadRows,
    private readonly organizationId: string,
    private readonly units: OrganizationUnits,
    private readonly companies: ReadonlySet<string>,
  ) {}

  /** The levels of `organizationId`, or `undefined` while it has fewer than two counted companies. */
  static async of(readRows: ReadRows, organizationId: string): Promise<ApproverCompanyLevels | undefined> {
    const units = new OrganizationUnits(readRows, organizationId);
    const candidates = await units.companies();
    if (candidates.length < 2) return undefined;
    const judged = await judgeOwningCompanies(candidates.map(({ id }) => id), units);
    const counted = new Set([...judged].filter(([, counts]) => counts).map(([id]) => id));
    return counted.size < 2 ? undefined : new ApproverCompanyLevels(readRows, organizationId, units, counted);
  }

  /**
   * The people of `places` who stand at the nearest level of a record of
   * `company` that a current holder stands at, or else that any of them stands
   * at. Empty when none stands at a level.
   */
  async nearest(places: readonly HeldPlace[], company: string | null): Promise<ReadonlySet<string>> {
    const above = await this.companiesFrom(company);
    const owning = await resolveOwningCompanies(places.map(({ unit }) => unit), this.units);
    let lapsed: readonly HeldPlace[] = [];
    for (const level of above) {
      const holders = places.filter(({ unit }) => owning.get(unit) === level);
      if (holders.some(({ current }) => current)) return new Set(holders.map(({ user }) => user));
      if (!lapsed.length) lapsed = holders;
    }
    // The last level: the units with no company above them, under the group's top.
    const outside = [...new Set(places.map(({ unit }) => unit))].filter((unit) => owning.get(unit) === null);
    const head = new Set<string>();
    for (const top of outside.length ? await this.groupTopsOf(company) : []) {
      const under = await resolveOwningCompanies(outside, this.units.under(top));
      for (const [unit, answer] of under) if (answer === top) head.add(unit);
    }
    const last = places.filter(({ unit }) => head.has(unit));
    return new Set((lapsed.length && !last.some(({ current }) => current) ? lapsed : last).map(({ user }) => user));
  }

  /** The units each of `users` is a member of now, as places; the value of each is whether their post is current. */
  async memberPlaces(users: ReadonlyMap<string, boolean>): Promise<HeldPlace[]> {
    const nowMs = Date.now();
    const places: HeldPlace[] = [];
    for (const chunk of chunksOf([...users.keys()])) {
      const rows = await this.readRows(
        MEMBER, { user_id: { $in: chunk }, organization_id: this.organizationId },
        ['user_id', 'business_unit_id', ...UNIT_MEMBERSHIP_DATE_COLUMNS],
        `the business-unit memberships of a position's holders in organization '${this.organizationId}'`, PAGE_ROWS,
      );
      for (const row of rows ?? []) {
        if (!row.user_id || !row.business_unit_id || !isUnitMembershipActive(row, nowMs)) continue;
        const user = String(row.user_id);
        places.push({ user, unit: String(row.business_unit_id), current: users.get(user) === true });
      }
    }
    return places;
  }

  /** `company` and every company above it, nearest first; none for a value that is no counted company. */
  private async companiesFrom(company: string | null): Promise<string[]> {
    const levels: string[] = [];
    let at = company !== null && this.companies.has(company) ? company : null;
    while (at !== null && !levels.includes(at)) {
      levels.push(at);
      const [unit] = await this.units.units([at]);
      const parent = unit?.parent_business_unit_id ? String(unit.parent_business_unit_id) : '';
      at = parent ? (await resolveOwningCompanies([parent], this.units)).get(parent) ?? null : null;
    }
    return levels;
  }

  /** The top of the tree `company` is in; of every tree with companies when it names neither one of them nor a top. */
  private async groupTopsOf(company: string | null): Promise<string[]> {
    // A read that failed is not kept: the next record asks again.
    this.groups ??= this.readGroups().catch((err) => { this.groups = undefined; throw err; });
    const groups = await this.groups;
    const all = [...groups.keys()];
    if (company === null) return all;
    if (groups.has(company)) return [company];
    return this.companies.has(company) ? all.filter((top) => groups.get(top)!.has(company)) : all;
  }

  /** Every top unit that has a company below it and is none itself, with those companies. */
  private async readGroups(): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
    const tops = (await this.units.tops()).map(({ id }) => id).filter((id) => !this.companies.has(id));
    const covered = await resolveCoveredCompanies(tops, this.units);
    return new Map([...covered].filter(([, { companies }]) => companies.size > 0).map(([top, { companies }]) => [top, companies]));
  }
}

/**
 * The company each record in `recordIds` is marked with now, `null` where it has
 * none. A record that is not stored answers `undefined`. An object without the
 * company column has no company to read.
 */
export async function recordCompanies(
  readRows: ReadRows,
  getSchema: ((object: string) => unknown) | undefined,
  object: string,
  recordIds: readonly string[],
): Promise<ReadonlyMap<string, string | null | undefined>> {
  const ids = [...new Set(recordIds)];
  const schema = getSchema?.(object) as { fields?: Record<string, unknown> } | undefined;
  if (schema?.fields && !(COMPANY_COLUMN in schema.fields)) return new Map(ids.map((id) => [id, null]));
  const answers = new Map<string, string | null | undefined>();
  for (const chunk of chunksOf(ids)) {
    const rows = await readRows(
      object, { id: chunk.length === 1 ? chunk[0] : { $in: chunk } }, [COMPANY_COLUMN], `the company of ${object} records`, PAGE_ROWS,
    );
    for (const row of rows ?? []) answers.set(String(row.id), companyOf(row));
  }
  return answers;
}

/** The company a record in hand is marked with. */
export function companyOf(record: Readonly<Row> | null | undefined): string | null {
  const value = record?.[COMPANY_COLUMN];
  return value === undefined || value === null || value === '' ? null : String(value);
}
