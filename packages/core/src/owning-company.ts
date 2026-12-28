// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117] Which company a business unit belongs to: the one answer every
 * writer of a record's owning company (`owning_company_id`) asks for. And, from
 * the same walk, which companies a unit covers ({@link resolveCoveredCompanies}).
 *
 * ## The rule
 *
 * The company of a unit is the nearest unit of kind `company` at or above it.
 * A TOP unit that has another company below it is never the answer, whatever
 * its own kind: it stands for the whole group, and a record is marked with a
 * company or with nothing. A top unit that is the only company in its tree is
 * an ordinary company and is the answer.
 *
 * So the answer is a company's id, or `null`. A company below another company
 * is an ordinary answer too: only the top unit is set aside.
 *
 * `active` is not read: a unit that was switched off still says which company
 * its records belong to.
 *
 * ## How it reads
 *
 * Through {@link OwningCompanyReader}, which the caller builds, so this module
 * decides neither the identity nor the organization of the reads. It asks for
 * the companies once (a deployment that has none pays that one read), then
 * walks up one level at a time ({@link climb}), one read per level for the whole
 * set of units asked about. A chain that loops, or that is longer than
 * {@link OWNING_COMPANY_CHAIN_MAX_DEPTH}, ends with no answer. A chain also
 * ends where the unit above belongs to another organization.
 */

/** The most units one chain is followed over: the cap `resolveCallerIdentity` puts on the same walk. */
export const OWNING_COMPANY_CHAIN_MAX_DEPTH = 32;

/** The columns of a `sys_business_unit` row the walk reads. */
export const OWNING_COMPANY_UNIT_FIELDS = ['id', 'kind', 'parent_business_unit_id', 'organization_id'] as const;

/** One `sys_business_unit` row, as far as the walk reads it. */
export interface OwningCompanyUnit {
  id: string;
  kind?: unknown;
  parent_business_unit_id?: unknown;
  organization_id?: unknown;
}

/** The two reads the walk makes. Each answers rows carrying {@link OWNING_COMPANY_UNIT_FIELDS}. */
export interface OwningCompanyReader {
  /** Every unit of kind `company` the caller's organization holds. */
  companies(): Promise<ReadonlyArray<OwningCompanyUnit>>;
  /** The units with these ids. An id with no row is left out. */
  units(ids: ReadonlyArray<string>): Promise<ReadonlyArray<OwningCompanyUnit>>;
}

const COMPANY = 'company';

/** The id a reference column holds, or `undefined` for an empty one. */
function idOf(value: unknown): string | undefined {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** Two units of two named organizations. A unit with no organization is nobody else's. */
function otherOrganization(a: OwningCompanyUnit, b: OwningCompanyUnit): boolean {
  const left = idOf(a.organization_id);
  const right = idOf(b.organization_id);
  return left !== undefined && right !== undefined && left !== right;
}

/**
 * The one walk: every chain that starts at `starts` upward together, one read
 * per level, until `visit` answers `true` for a unit (that chain is done) or the
 * chain ends. `known` holds the units already read; what the walk reads joins it.
 */
async function climb(
  starts: ReadonlyArray<string>,
  known: Map<string, OwningCompanyUnit>,
  reader: OwningCompanyReader,
  visit: (start: string, unit: OwningCompanyUnit) => boolean,
): Promise<void> {
  let chains = starts.map((start) => ({ start, at: start, below: undefined as OwningCompanyUnit | undefined, seen: new Set<string>() }));
  for (let depth = 0; depth < OWNING_COMPANY_CHAIN_MAX_DEPTH && chains.length > 0; depth++) {
    const missing = [...new Set(chains.map((chain) => chain.at))].filter((id) => !known.has(id));
    if (missing.length > 0) for (const row of await reader.units(missing)) known.set(row.id, row);
    chains = chains.flatMap((chain) => {
      const unit = known.get(chain.at);
      if (!unit || chain.seen.has(unit.id)) return [];
      if (chain.below && otherOrganization(chain.below, unit)) return [];
      chain.seen.add(unit.id);
      if (visit(chain.start, unit)) return [];
      const parent = idOf(unit.parent_business_unit_id);
      return parent === undefined ? [] : [{ ...chain, at: parent, below: unit }];
    });
  }
}

/** Read the companies once, into `known`, and answer their ids. */
async function readCompanies(known: Map<string, OwningCompanyUnit>, reader: OwningCompanyReader): Promise<string[]> {
  const companies: string[] = [];
  for (const row of await reader.companies()) {
    if (row.kind !== COMPANY) continue;
    known.set(row.id, row);
    companies.push(row.id);
  }
  return companies;
}

/**
 * The company of each unit in `unitIds`, keyed by the id as asked. Every id
 * gets an entry: `null` where the unit has no company, does not exist, or its
 * chain ends without one. See the module header for the rule.
 */
export async function resolveOwningCompanies(
  unitIds: Iterable<string>,
  reader: OwningCompanyReader,
): Promise<ReadonlyMap<string, string | null>> {
  const answers = new Map<string, string | null>();
  for (const id of unitIds) answers.set(id, null);
  if (answers.size === 0) return answers;

  const known = new Map<string, OwningCompanyUnit>();
  const companies = await readCompanies(known, reader);
  if (companies.length === 0) return answers;

  await climb([...answers.keys()], known, reader, (start, unit) => {
    if (unit.kind !== COMPANY) return false;
    answers.set(start, unit.id);
    return true;
  });

  // The top units that were answered: each stands only if no other company's
  // chain leads up to it.
  const tops = new Set<string>();
  for (const answer of answers.values()) {
    if (answer !== null && idOf(known.get(answer)?.parent_business_unit_id) === undefined) tops.add(answer);
  }
  if (tops.size > 0) {
    const groups = new Set<string>();
    await climb(companies, known, reader, (start, unit) => {
      if (unit.id !== start && tops.has(unit.id)) groups.add(unit.id);
      return false;
    });
    for (const [start, answer] of answers) if (answer !== null && groups.has(answer)) answers.set(start, null);
  }
  return answers;
}

/**
 * Whether each unit in `unitIds` may be a record's owning company: it must be
 * its own answer. So a department, the top unit of a group and an id with no
 * row are all `false`.
 */
export async function judgeOwningCompanies(
  unitIds: Iterable<string>,
  reader: OwningCompanyReader,
): Promise<ReadonlyMap<string, boolean>> {
  const answers = await resolveOwningCompanies(unitIds, reader);
  return new Map([...answers].map(([id, company]) => [id, company === id]));
}

/** Which companies a post held at a unit covers. */
export interface CompanyCoverage {
  /** The ids of the covered companies. Empty where the post covers none. */
  readonly companies: ReadonlySet<string>;
}

/** Covers nothing: a unit with no company above or below it, or one that does not exist. */
export const NO_COMPANY_COVERED: CompanyCoverage = Object.freeze({ companies: new Set<string>() });

/**
 * [ADR-0117 D6, the note of 2026-12-27] The companies each unit in `unitIds`
 * covers, keyed by the id as asked: its own company ({@link resolveOwningCompanies})
 * and every company below the unit, nested ones included. Every id gets an entry.
 *
 * The top unit of a group is no company, so it is never listed: a post held there
 * covers every company below, and one in a department beside the companies covers
 * none. A post in a department of a company covers that company, and not the
 * companies beside or below it, unless they are below the department.
 *
 * Downward is the same walk. A company is below a unit when its own way up
 * passes the unit, so nothing is read level by level from the top, and a branch
 * without a company costs nothing.
 *
 * A unit whose way up meets no company and does not end at the top of a group
 * covers nothing: a tree without any company, a loop, a chain past the cap, a
 * parent that is gone or another organization's. `active` is not read here
 * either: who may hold a post at a unit that was switched off is the caller's
 * question.
 */
export async function resolveCoveredCompanies(
  unitIds: Iterable<string>,
  reader: OwningCompanyReader,
): Promise<ReadonlyMap<string, CompanyCoverage>> {
  return (await resolveGroupCoverage(unitIds, reader)).covered;
}

/** What one walk says of several units, and which group each stands in. */
export interface GroupCoverage {
  /** The answer of {@link resolveCoveredCompanies}. */
  readonly covered: ReadonlyMap<string, CompanyCoverage>;
  /**
   * The group of each unit asked about: the top unit of its own tree, where a
   * company is below that top. No entry where the tree is no group. A record
   * that names a group belongs to every company of that tree, and to no other
   * tree: no write may put that mark on a record, but a top company becomes a
   * group when it gets its first company below, and its records keep the mark
   * they have.
   */
  readonly groupOf: ReadonlyMap<string, string>;
}

/** {@link resolveCoveredCompanies}, with the group the same walk finds above each unit. Nothing is read when no unit is asked about. */
export async function resolveGroupCoverage(unitIds: Iterable<string>, reader: OwningCompanyReader): Promise<GroupCoverage> {
  const asked = [...new Set(unitIds)];
  if (asked.length === 0) return { covered: new Map(), groupOf: new Map() };
  const known = new Map<string, OwningCompanyUnit>();
  const companies = await readCompanies(known, reader);

  // Every way up, whole. A top unit another company's way passes is a group.
  const ways = new Map<string, OwningCompanyUnit[]>();
  const groups = new Set<string>();
  const below = new Map<string, string[]>(asked.map((id) => [id, []]));
  const isCompany = new Set(companies);
  await climb([...new Set([...asked, ...companies])], known, reader, (start, unit) => {
    const way = ways.get(start);
    if (way) way.push(unit);
    else ways.set(start, [unit]);
    if (isCompany.has(start)) {
      below.get(unit.id)?.push(start);
      if (unit.id !== start && idOf(unit.parent_business_unit_id) === undefined) groups.add(unit.id);
    }
    return false;
  });

  const covered = new Map(asked.map((id): [string, CompanyCoverage] => {
    const way = ways.get(id);
    if (!way) return [id, NO_COMPANY_COVERED];
    const nearest = way.find((unit) => unit.kind === COMPANY && !groups.has(unit.id));
    if (!nearest && !groups.has(way[way.length - 1]!.id)) return [id, NO_COMPANY_COVERED];
    const own = new Set(below.get(id)!.filter((company) => !groups.has(company)));
    if (nearest) own.add(nearest.id);
    return [id, { companies: own }];
  }));
  const groupOf = new Map(asked.flatMap((id): Array<[string, string]> => {
    const way = ways.get(id);
    const top = way?.[way.length - 1]?.id;
    return top !== undefined && groups.has(top) ? [[id, top]] : [];
  }));
  return { covered, groupOf };
}
