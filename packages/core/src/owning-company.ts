// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117] Which company a business unit belongs to: the one answer every
 * writer of a record's owning company (`owning_business_unit_id`) asks for.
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
 * walks up one level at a time, one read per level for the whole set of units
 * asked about. A chain that loops, or that is longer than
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
  const companies: string[] = [];
  for (const row of await reader.companies()) {
    if (row.kind !== COMPANY) continue;
    known.set(row.id, row);
    companies.push(row.id);
  }
  if (companies.length === 0) return answers;

  /**
   * Walk every chain that starts at `starts` upward together, one read per
   * level, until `visit` answers `true` for a unit (that chain is done) or the
   * chain ends.
   */
  const climb = async (starts: ReadonlyArray<string>, visit: (start: string, unit: OwningCompanyUnit) => boolean): Promise<void> => {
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
  };

  await climb([...answers.keys()], (start, unit) => {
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
    await climb(companies, (start, unit) => {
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
