// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117] The owning company of a new record (`owning_business_unit_id`):
 * which company it is marked with when it is created, and which values a write
 * may put there.
 *
 * ## Which company a new record gets
 *
 * The first line that answers wins, and the mark is read once, at insert:
 *
 *  1. the company the write names;
 *  2. where the object declares its source documents
 *     (`owningBusinessUnit.inheritFrom`), the mark of the first listed lookup
 *     that is filled and whose record has one. Such an object never asks its
 *     master: a customer the whole group shares keeps the mark of the company
 *     that created it, and its quotes belong to whoever sells;
 *  3. where the object declares none and is the detail of exactly one master,
 *     the master's mark;
 *  4. the company of the record's owner, or of the acting person where the
 *     record has no owner, from their primary business unit;
 *  5. nothing. The column stays empty.
 *
 * "Which company" is `resolveOwningCompanies` (`@objectstack/core`) for every
 * line. A stored mark of a source or a master is asked again: one that names no
 * company any more, or a company of another organization, answers nothing and
 * the next line is asked.
 *
 * ## Which writes derive it
 *
 * A person's or an API caller's insert, and an action body's (the one system
 * write that stands for a person's own create, `isActionBodyElevation`), which
 * are the inserts the record's owner is stamped on. Any other system write
 * keeps what it sent, empty included. An update never derives a mark: changing
 * the owner, the master or the source document leaves it as it is.
 *
 * ## Which values a write may name
 *
 * A company of the write's organization, or nothing. The top unit of a group and
 * a unit of another kind are refused (`VALIDATION_FAILED` on the field), in
 * every context, on insert and on update. A value the caller supplied on an
 * insert is also judged as the lookup it is, by the engine's reference check,
 * which runs first: a unit the caller cannot read answers there as one that does
 * not exist, so this refusal tells nobody about a unit they cannot see. On an
 * update a non-system caller's value is taken by the read-only strip, so only a
 * system write is judged here.
 *
 * ⛔ A unit is looked up inside the write's organization only, by a system write
 * too ({@link organizationOf}): the organization the context names, and where it
 * names none, the record's. A unit of another organization is never read, so it
 * answers exactly as a unit that does not exist.
 *
 * ## On which objects
 *
 * An object with an owning person whose column is the platform's own and has
 * storage behind it ({@link carriesOwningCompany}). ⛔ Not an object of the
 * `ownership: 'business_unit'` tier: which level its column holds is not
 * decided, so nothing is stamped or judged there and the column stays read-only
 * to every caller. A kernel with no `sys_business_unit` derives nothing.
 *
 * ## As which identity
 *
 * The system's, pinned to the write's organization and inside the write's
 * transaction. The mark is a fact about the record, not something handed to the
 * caller: a source or a master the caller cannot read refuses the insert in the
 * reference check, before anything is stored. No permission reads the mark.
 */

import {
  OWNING_COMPANY_UNIT_FIELDS,
  isActionBodyElevation,
  judgeOwningCompanies,
  resolveOwningCompanies,
  type OwningCompanyReader,
  type OwningCompanyUnit,
} from '@objectstack/core';
import { isMissingTableError } from '@objectstack/metadata/errors';
import {
  referenceTargetOf,
  resolveInjectedColumnProvenance,
  resolveInjectedSystemColumns,
} from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SystemFieldName } from '@objectstack/spec/system';
import { resolveMasterDetailRelation } from './master-detail.js';
import { ValidationError, buildFieldError, type ValidationMessageContext } from './validation/record-validator.js';

const COMPANY_FIELD = SystemFieldName.OWNING_BUSINESS_UNIT_ID;
const UNIT_OBJECT = 'sys_business_unit';
const USER_OBJECT = 'sys_user';
const PRIMARY_UNIT_FIELD = 'primary_business_unit_id';
/** The most ids one read names. */
const IN_CHUNK = 500;

type Row = Record<string, unknown>;

/** What the engine lends the stamp. */
export interface OwningCompanyHost {
  getObject(name: string): unknown;
  find(object: string, query: Record<string, unknown>): Promise<unknown>;
}

/** One new row, with the organization it lands in, as far as the insert knows it. */
export interface OwningCompanyRow {
  readonly row: Row;
  readonly organizationId: string | undefined;
}

/** Does this object carry a company mark the platform writes? See "On which objects" above. */
export function carriesOwningCompany(schema: unknown): boolean {
  return resolveInjectedSystemColumns(schema).owner
    && resolveInjectedColumnProvenance(schema, COMPANY_FIELD) === 'injected-provisioned';
}

/**
 * May this caller name the company of a record it creates? Anyone who may create
 * it, but the guest (ADR-0138 D1): an anonymous caller assigns nobody, a company
 * no more than an owner, so the create-side read-only strip keeps the column.
 */
export function callerMayNameOwningCompany(schema: unknown, context: ExecutionContext | undefined): boolean {
  const guest = context?.principalKind === 'guest' && !context.userId;
  return !guest && carriesOwningCompany(schema);
}

/** Does this kernel register the business units, with the column that says which are companies? */
function holdsUnits(host: OwningCompanyHost): boolean {
  return Boolean((host.getObject(UNIT_OBJECT) as { fields?: Record<string, unknown> } | undefined)?.fields?.kind);
}

/** The id a reference column holds, or `undefined` for an empty one. */
function idOf(value: unknown): string | undefined {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * The one organization whose units a write may ask about: the organization its
 * context names, else the record's; `null` where neither names one. `undefined`
 * where the two differ: a write in one organization's name, on another one's
 * record, has no unit to ask about in either.
 */
function organizationOf(context: ExecutionContext | undefined, record: string | undefined): string | null | undefined {
  const named = idOf(context?.tenantId);
  if (named !== undefined && record !== undefined && named !== record) return undefined;
  return named ?? record ?? null;
}

/** The lookups whose records answer for a new row, in order, and the object each one names. */
function sourcesOf(schema: unknown): Array<{ field: string; target: string }> {
  const declared = (schema as { owningBusinessUnit?: { inheritFrom?: unknown } } | undefined)?.owningBusinessUnit?.inheritFrom;
  if (Array.isArray(declared)) {
    const fields = (schema as { fields?: Record<string, unknown> }).fields ?? {};
    return declared.flatMap((field) => {
      const target = typeof field === 'string' ? referenceTargetOf(fields[field]) : undefined;
      return target ? [{ field: field as string, target }] : [];
    });
  }
  const master = resolveMasterDetailRelation(schema as never);
  return master ? [{ field: master.fk, target: master.master }] : [];
}

/** The reads of one organization's rows: the units (each read once) and any other object by id. */
class OrganizationReads implements OwningCompanyReader {
  private companyRows: Promise<ReadonlyArray<OwningCompanyUnit>> | undefined;
  private readonly unitRows = new Map<string, OwningCompanyUnit | null>();
  private readonly context: ExecutionContext;

  constructor(
    private readonly host: OwningCompanyHost,
    private readonly organizationId: string | null,
    write: ExecutionContext | undefined,
  ) {
    this.context = {
      isSystem: true, positions: [], permissions: [],
      ...(organizationId !== null ? { tenantId: organizationId } : {}),
      ...(write?.transaction !== undefined ? { transaction: write.transaction } : {}),
      ...(write?.traceId !== undefined ? { traceId: write.traceId } : {}),
    } as ExecutionContext;
  }

  private async rows(object: string, where: Row, fields: readonly string[]): Promise<Row[]> {
    try {
      const found = await this.host.find(object, { where, fields: [...fields], context: this.context });
      return Array.isArray(found) ? found as Row[] : [];
    } catch (error) {
      // Registered and never provisioned: it holds no row. Any other fault is the write's.
      if (isMissingTableError(error, object)) return [];
      throw error;
    }
  }

  /**
   * The organization's units `where` matches. The read names the organization
   * itself, because the driver's own scope stands down on a deployment without a
   * wall. ADR-0131 D1: a unit with no organization is no organization's.
   */
  private async unitsWhere(where: Row): Promise<OwningCompanyUnit[]> {
    const scope = this.organizationId === null ? {} : { [SystemFieldName.ORGANIZATION_ID]: this.organizationId };
    const own = (await this.rows(UNIT_OBJECT, { ...where, ...scope }, OWNING_COMPANY_UNIT_FIELDS))
      .map((row) => ({ ...row, id: String(row.id) }) as OwningCompanyUnit);
    for (const unit of own) this.unitRows.set(unit.id, unit);
    return own;
  }

  companies(): Promise<ReadonlyArray<OwningCompanyUnit>> {
    this.companyRows ??= this.unitsWhere({ kind: 'company' });
    return this.companyRows;
  }

  async units(ids: ReadonlyArray<string>): Promise<ReadonlyArray<OwningCompanyUnit>> {
    const missing = ids.filter((id) => !this.unitRows.has(id));
    for (const id of missing) this.unitRows.set(id, null);
    for (let i = 0; i < missing.length; i += IN_CHUNK) await this.unitsWhere({ id: { $in: missing.slice(i, i + IN_CHUNK) } });
    return ids.flatMap((id) => this.unitRows.get(id) ?? []);
  }

  /** `field` of each of `object`'s rows in `ids` that has a value in it, by the row's id. */
  async referencesOf(object: string, ids: Iterable<string>, field: string): Promise<Map<string, string>> {
    const asked = [...new Set(ids)];
    const held = new Map<string, string>();
    for (let i = 0; i < asked.length; i += IN_CHUNK) {
      for (const row of await this.rows(object, { id: { $in: asked.slice(i, i + IN_CHUNK) } }, ['id', field])) {
        const value = idOf(row[field]);
        if (value !== undefined) held.set(String(row.id), value);
      }
    }
    return held;
  }
}

/** Put a company on each of `rows` that has an answer. All of them are rows of one organization with an empty mark. */
async function derive(host: OwningCompanyHost, reads: OrganizationReads, schema: unknown, rows: Row[], actor: string | undefined): Promise<void> {
  if ((await reads.companies()).length === 0) return;
  let open = rows;
  for (const { field, target } of sourcesOf(schema)) {
    const filled = open.filter((row) => idOf(row[field]) !== undefined);
    if (filled.length === 0 || !carriesOwningCompany(host.getObject(target))) continue;
    const marks = await reads.referencesOf(target, filled.map((row) => idOf(row[field])!), COMPANY_FIELD);
    const valid = await judgeOwningCompanies(new Set(marks.values()), reads);
    for (const row of filled) {
      const mark = marks.get(idOf(row[field])!);
      if (mark !== undefined && valid.get(mark) === true) row[COMPANY_FIELD] = mark;
    }
    open = open.filter((row) => idOf(row[COMPANY_FIELD]) === undefined);
  }
  const personOf = (row: Row): string | undefined => idOf(row[SystemFieldName.OWNER_ID]) ?? actor;
  const people = open.flatMap((row) => personOf(row) ?? []);
  const users = host.getObject(USER_OBJECT) as { fields?: Record<string, unknown> } | undefined;
  if (people.length === 0 || !users?.fields?.[PRIMARY_UNIT_FIELD]) return;
  const units = await reads.referencesOf(USER_OBJECT, people, PRIMARY_UNIT_FIELD);
  const companies = await resolveOwningCompanies(new Set(units.values()), reads);
  for (const row of open) {
    const unit = units.get(personOf(row) ?? '');
    const company = unit === undefined ? undefined : companies.get(unit);
    if (company) row[COMPANY_FIELD] = company;
  }
}

/** Which of `values` name a company of the organization. None does where the write has none to ask in. */
async function companiesAmong(
  host: OwningCompanyHost,
  organizationId: string | null | undefined,
  context: ExecutionContext | undefined,
  values: Iterable<string>,
): Promise<ReadonlyMap<string, boolean>> {
  if (organizationId === undefined) return new Map();
  return judgeOwningCompanies(new Set(values), new OrganizationReads(host, organizationId, context));
}

/** The refusal of a value that names no company of the write's organization. */
function refusal(schema: unknown, value: string, messages: ValidationMessageContext | undefined): ValidationError {
  const def = (schema as { fields?: Record<string, { label?: string }> } | undefined)?.fields?.[COMPANY_FIELD];
  return new ValidationError([
    buildFieldError({ field: COMPANY_FIELD, code: 'invalid_value', messageKey: 'owning_company_invalid', def, value }, messages),
  ]);
}

/**
 * The insert's half: write the company onto every row that names none (where
 * this write derives one), in place, and judge the ones the rows name. Answers
 * a check the caller runs per row, AFTER that row's reference check, or
 * `undefined` where there is nothing to refuse. `rows` is sparse: an index with
 * no entry is a row that is already refused.
 */
export async function stampOwningCompanies(
  host: OwningCompanyHost,
  schema: unknown,
  rows: ReadonlyArray<OwningCompanyRow | undefined>,
  context: ExecutionContext | undefined,
): Promise<((index: number, messages: ValidationMessageContext | undefined) => void) | undefined> {
  if (!carriesOwningCompany(schema)) return undefined;
  const hasUnits = holdsUnits(host);
  const derives = hasUnits && (!context?.isSystem || isActionBodyElevation(context));
  const refused = new Map<number, string>();
  const byOrganization = new Map<string | null | undefined, { named: Array<[number, string]>; empty: Row[] }>();
  rows.forEach((entry, index) => {
    if (!entry) return;
    const organizationId = organizationOf(context, entry.organizationId);
    let group = byOrganization.get(organizationId);
    if (!group) { group = { named: [], empty: [] }; byOrganization.set(organizationId, group); }
    const named = idOf(entry.row[COMPANY_FIELD]);
    if (named === undefined) group.empty.push(entry.row);
    else group.named.push([index, named]);
  });
  for (const [organizationId, { named, empty }] of byOrganization) {
    if (named.length > 0) {
      // No units at all: a system write has nothing to be judged against and
      // keeps its value; a caller names a company that is not there.
      const valid = hasUnits ? await companiesAmong(host, organizationId, context, named.map(([, value]) => value)) : undefined;
      for (const [index, value] of named) {
        if (valid ? valid.get(value) !== true : !context?.isSystem) refused.set(index, value);
      }
    }
    if (derives && organizationId !== undefined && empty.length > 0) {
      await derive(host, new OrganizationReads(host, organizationId, context), schema, empty, idOf(context?.userId));
    }
  }
  if (refused.size === 0) return undefined;
  return (index, messages) => {
    const value = refused.get(index);
    if (value !== undefined) throw refusal(schema, value, messages);
  };
}

/** The company one row names, judged as the insert judges it: for the write preview. */
export async function judgeNamedOwningCompany(
  host: OwningCompanyHost,
  schema: unknown,
  row: Row,
  context: ExecutionContext | undefined,
  messages: ValidationMessageContext | undefined,
): Promise<void> {
  if (idOf(row[COMPANY_FIELD]) === undefined) return;
  const organizationId = idOf(row[SystemFieldName.ORGANIZATION_ID]);
  (await stampOwningCompanies(host, schema, [{ row, organizationId }], context))?.(0, messages);
}

/**
 * The update's half: refuse a patch that puts a value naming no company into
 * the mark of a matched row (`readStored`). Asks nothing for a patch that does
 * not write the column or clears it, nor for a row that already holds the value.
 */
export async function assertOwningCompanyOnUpdate(
  host: OwningCompanyHost,
  schema: unknown,
  patch: Row | null | undefined,
  readStored: () => Promise<ReadonlyArray<Row | null> | null>,
  context: ExecutionContext | undefined,
  messages: ValidationMessageContext | undefined,
): Promise<void> {
  const value = idOf(patch?.[COMPANY_FIELD]);
  if (value === undefined || !carriesOwningCompany(schema) || !holdsUnits(host)) return;
  const moved = ((await readStored()) ?? []).filter((row): row is Row => row !== null && idOf(row[COMPANY_FIELD]) !== value);
  const organizations = new Set(moved.map((row) => organizationOf(context, idOf(row[SystemFieldName.ORGANIZATION_ID]))));
  for (const organizationId of organizations) {
    if ((await companiesAmong(host, organizationId, context, [value])).get(value) !== true) throw refusal(schema, value, messages);
  }
}
