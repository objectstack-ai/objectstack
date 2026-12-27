// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44086, ADR-0117] What saving another kind or another parent of a business
 * unit would do to the company of people and of records, asked before the save.
 *
 * A record keeps the company it was given, so the change itself writes no
 * record. What it does change is the answer of `resolveOwningCompanies`, the one
 * rule of who belongs to which company. This module asks that rule twice, on the
 * tree as it is and as it would be, and reports two kinds of difference:
 *
 *  - `unit`: a unit that is a company now and would be none. Its kind changed,
 *    or a first company was put below it and it stands for the group from then
 *    on. Every record that carries it is meant, whoever owns it, because its
 *    company is no longer one;
 *  - `people`: people whose company would be another one. The records they own in
 *    the old company are meant; records of theirs in other companies were put
 *    there by somebody. What is under those records goes along with them
 *    (`moveRecordsToCompany`), so it is named and not counted.
 *
 * Moving them is a separate step the caller takes after the save, through the
 * door every move takes. Nothing here writes, and nothing here allows anything.
 *
 * Every read is the CALLER's: the units, the people and each count are what they
 * can read.
 *
 * The people of a department are read by id before their records are counted. A
 * condition on the owner's department (`{ owner_id: { primary_business_unit_id } }`)
 * would leave that to the database, but the engine compiles none for `sys_user`
 * while the session cache (on by default) holds a middleware on it, which a
 * subquery would skip. It reads the ids itself then, again for every object, and
 * refuses more than 1000.
 * So the ids stay in here, once per group, and the answer names departments.
 *
 * An organization that has fewer than two companies gets no groups, also where
 * this change gives it the second: nothing about companies was shown there, and
 * what its records become is a script's work, not a dialog's.
 */

import { canServeApiOperation, resolveInjectedSystemColumns, type EnableLike } from '@objectstack/spec/data';
import { SystemFieldName } from '@objectstack/spec/system';
import {
  OWNING_COMPANY_UNIT_FIELDS,
  resolveOwningCompanies,
  type OwningCompanyReader,
  type OwningCompanyUnit,
} from '../owning-company.js';
import {
  carriesCompanyColumn,
  companyDetailsOf,
  isReadRefusal,
  type MoveCompanyEngine,
  type OwningCompanyTarget,
} from './move-record-company.js';
import { UserWorkTransferRefusal } from './user-assigned-work.js';

/** The engine as this module reads through it. It never writes. */
export type UnitCompanyEngine = Pick<MoveCompanyEngine, 'getConfigs' | 'registry' | 'count' | 'find'>;

/** One unit as the save would leave it. A member that is left out does not change. */
export interface UnitCompanyChange {
  unitId: string;
  kind?: string;
  /** The unit above, `null` for none. */
  parentId?: string | null;
}

/** The records of one object that are meant. */
export interface UnitCompanyRecords {
  object: string;
  label: string;
  count: number;
  /** The details whose records of the same company go along, with what is under them, not counted here: a move takes these names. */
  along: Array<{ object: string; label: string }>;
}

/** One difference the change makes. See the module header for the two reasons. */
export interface UnitCompanyGroup {
  reason: 'unit' | 'people';
  /** The company before, `null` for none. */
  from: OwningCompanyTarget | null;
  /** The company after. `null`: none; for `unit`, the caller has to choose one. */
  to: OwningCompanyTarget | null;
  /** How many people go from the one to the other. */
  people: number;
  /** The departments those people are in, for `people` alone: whose records are meant. */
  unitIds?: string[];
  /** Per object with at least one such record. Empty for `people` without a company after, and where a `unit` group has the records. */
  objects: UnitCompanyRecords[];
}

/** What {@link previewUnitCompanyChange} answers. */
export interface UnitCompanyPreview {
  /** The companies after the change, by name. */
  companies: OwningCompanyTarget[];
  groups: UnitCompanyGroup[];
}

type AnyRec = Record<string, any>;

const COMPANY_FIELD = SystemFieldName.OWNING_COMPANY_ID;
const OWNER_FIELD = SystemFieldName.OWNER_ID;
const UNIT_OBJECT = 'sys_business_unit';
const USER_OBJECT = 'sys_user';
const PRIMARY_UNIT_FIELD = 'primary_business_unit_id';
const COMPANY = 'company';

/** How many changes one call takes: a list edit saves at most this many rows. */
export const UNIT_COMPANY_CHANGE_CAP = 500;
const PAGE = 1000;
/** How many ids one filter names. */
const IDS = 500;

interface Unit extends OwningCompanyUnit {
  name: string;
}

function textOf(value: unknown): string | null {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value !== '' ? value : null;
}

function invalid(message: string): UserWorkTransferRefusal {
  return new UserWorkTransferRefusal(400, 'VALIDATION_ERROR', message);
}

/** Every row `where` matches, a page at a time, in the order of their ids. */
async function readAll(engine: UnitCompanyEngine, object: string, where: AnyRec, fields: string[], context: unknown): Promise<AnyRec[]> {
  const rows: AnyRec[] = [];
  for (;;) {
    const last = rows[rows.length - 1]?.id;
    const page = await engine.find(object, {
      where: last === undefined ? where : { ...where, id: { $gt: last } },
      fields, orderBy: [{ field: 'id', order: 'asc' }], limit: PAGE, context,
    });
    rows.push(...(Array.isArray(page) ? page : []));
    if (!Array.isArray(page) || page.length < PAGE) return rows;
  }
}

/** The units of the organization the changed ones are in, by id. */
async function readUnits(engine: UnitCompanyEngine, changes: readonly UnitCompanyChange[], context: unknown): Promise<Map<string, Unit>> {
  const named = changes.map(({ unitId }) => unitId);
  let organizationId = textOf((context as { tenantId?: unknown } | null | undefined)?.tenantId);
  if (organizationId === null) {
    const [first] = await engine.find(UNIT_OBJECT, { where: { id: named[0] }, fields: ['id', SystemFieldName.ORGANIZATION_ID], limit: 1, context });
    organizationId = textOf(first?.[SystemFieldName.ORGANIZATION_ID]);
  }
  const rows = await readAll(
    engine, UNIT_OBJECT, { [SystemFieldName.ORGANIZATION_ID]: organizationId }, [...OWNING_COMPANY_UNIT_FIELDS, 'name'], context,
  );
  const units = new Map(rows.map((row) => [String(row.id), { ...row, id: String(row.id), name: textOf(row.name) ?? String(row.id) } as Unit]));
  const unknown = named.find((id) => !units.has(id));
  if (unknown !== undefined) throw invalid(`changes names "${unknown}", which is no business unit of the organization that you can see`);
  return units;
}

/** The tree as the save would leave it. */
function changedTree(units: ReadonlyMap<string, Unit>, changes: readonly UnitCompanyChange[]): Map<string, Unit> {
  const after = new Map(units);
  for (const { unitId, kind, parentId } of changes) {
    after.set(unitId, {
      ...after.get(unitId)!,
      ...(kind !== undefined ? { kind } : {}),
      ...(parentId !== undefined ? { parent_business_unit_id: parentId } : {}),
    });
  }
  return after;
}

/** The company of every unit of a tree that is already read. */
async function companiesOf(tree: ReadonlyMap<string, Unit>): Promise<ReadonlyMap<string, string | null>> {
  const reader: OwningCompanyReader = {
    companies: async () => [...tree.values()].filter((unit) => unit.kind === COMPANY),
    units: async (ids) => ids.flatMap((id) => tree.get(id) ?? []),
  };
  return resolveOwningCompanies(tree.keys(), reader);
}

/** So many of `ids` at a time. */
function* chunks(ids: readonly string[]): Generator<string[]> {
  for (let at = 0; at < ids.length; at += IDS) yield ids.slice(at, at + IDS);
}

/** Counts the records that are meant, per object. */
class RecordCount {
  /** The objects whose records have a company that the data API lets somebody change. */
  private readonly objects: AnyRec[];
  /** The ones that follow a master, and go along with it. */
  private readonly details = new Set<string>();

  constructor(private readonly engine: UnitCompanyEngine, private readonly context: unknown) {
    this.objects = (Object.values(engine.getConfigs() ?? {}) as AnyRec[]).filter((def) =>
      typeof def?.name === 'string'
      && engine.registry?.isObjectPackageDisabled?.(def.name) !== true
      && carriesCompanyColumn(def)
      && canServeApiOperation(def.enable as EnableLike | undefined, 'update'));
    for (const { name } of this.objects) for (const detail of companyDetailsOf(engine, name)) this.details.add(detail.object);
  }

  /** Every record of `company`, whoever owns it; each object on its own. */
  ofCompany(company: string): Promise<UnitCompanyRecords[]> {
    return this.count(this.objects, [{ [COMPANY_FIELD]: company }], () => []);
  }

  /** What `owners` own in `company` (`null`: in none), with what is under it. */
  ofOwners(company: string | null, owners: readonly string[]): Promise<UnitCompanyRecords[]> {
    return this.count(
      this.objects.filter((def) => !this.details.has(def.name) && resolveInjectedSystemColumns(def).owner),
      [...chunks(owners)].map((ids) => ({ [OWNER_FIELD]: { $in: ids }, [COMPANY_FIELD]: company })),
      (object) => companyDetailsOf(this.engine, object).map((detail) => ({ object: detail.object, label: detail.label })),
    );
  }

  private async count(objects: readonly AnyRec[], filters: readonly AnyRec[], along: (object: string) => UnitCompanyRecords['along']): Promise<UnitCompanyRecords[]> {
    const out: UnitCompanyRecords[] = [];
    for (const def of objects) {
      try {
        let count = 0;
        for (const where of filters) count += await this.engine.count(def.name, { where, context: this.context });
        if (count > 0) out.push({ object: def.name, label: textOf(def.label) ?? def.name, count, along: along(def.name) });
      } catch (err) {
        // An object the caller may not read is not theirs to move either.
        if (!isReadRefusal(err)) throw err;
      }
    }
    return out;
  }
}

/**
 * What `changes`, saved together, would do to the company of people and of
 * records. Changes nothing. See the module header.
 *
 * Refuses an empty or too long list, and a unit the caller cannot see
 * (`400 VALIDATION_ERROR`).
 */
export async function previewUnitCompanyChange(
  engine: UnitCompanyEngine, changes: readonly UnitCompanyChange[], context: unknown,
): Promise<UnitCompanyPreview> {
  if (changes.length === 0 || changes.length > UNIT_COMPANY_CHANGE_CAP) {
    throw invalid(`changes must list 1 to ${UNIT_COMPANY_CHANGE_CAP} business units`);
  }
  const units = await readUnits(engine, changes, context);
  const changed = changedTree(units, changes);
  if ([...units.values()].filter((unit) => unit.kind === COMPANY).length < 2) return { companies: [], groups: [] };
  const [before, after] = await Promise.all([companiesOf(units), companiesOf(changed)]);

  const targetOf = (id: string | null): OwningCompanyTarget | null => (id === null ? null : { id, name: units.get(id)!.name });
  const isCompanyAfter = (id: string): boolean => after.get(id) === id;
  const companies = [...units.values()].filter((unit) => isCompanyAfter(unit.id))
    .map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));

  /** The units whose company changes: by the one that is none any more, for those that go where it goes, and by the company before and after. */
  const lost = new Map<string, string[]>();
  const moved = new Map<string, { from: string | null; to: string | null; unitIds: string[] }>();
  for (const { id } of units.values()) {
    const from = before.get(id) ?? null;
    const to = after.get(id) ?? null;
    const follows = from !== null && !isCompanyAfter(from) && to === (after.get(from) ?? null);
    if (follows) {
      lost.set(from, [...(lost.get(from) ?? []), id]);
    } else if (from !== to) {
      const key = JSON.stringify([from, to]);
      const known = moved.get(key);
      if (known) known.unitIds.push(id); else moved.set(key, { from, to, unitIds: [id] });
    }
  }
  if (lost.size === 0 && moved.size === 0) return { companies, groups: [] };

  const peopleIn = async (unitIds: readonly string[]): Promise<number> => {
    let count = 0;
    for (const ids of chunks(unitIds)) count += await engine.count(USER_OBJECT, { where: { [PRIMARY_UNIT_FIELD]: { $in: ids } }, context });
    return count;
  };
  const records = new RecordCount(engine, context);
  const groups: UnitCompanyGroup[] = [];
  for (const [from, unitIds] of lost) {
    const [people, objects] = [await peopleIn(unitIds), await records.ofCompany(from)];
    if (people === 0 && objects.length === 0) continue;
    groups.push({ reason: 'unit', from: targetOf(from), to: targetOf(after.get(from) ?? null), people, objects });
  }
  for (const { from, to, unitIds } of moved.values()) {
    const owners: string[] = [];
    for (const ids of chunks(unitIds)) {
      owners.push(...(await readAll(engine, USER_OBJECT, { [PRIMARY_UNIT_FIELD]: { $in: ids } }, ['id'], context)).map((row) => String(row.id)));
    }
    if (owners.length === 0) continue;
    groups.push({
      reason: 'people',
      from: targetOf(from),
      to: targetOf(to),
      people: owners.length,
      unitIds,
      objects: to === null || (from !== null && lost.has(from)) ? [] : await records.ofOwners(from, owners),
    });
  }
  return { companies, groups };
}
