// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117] The owning company of a new record (`owning_company_id`):
 * which company it is marked with when it is created, and which values a write
 * may put there.
 *
 * ## Which company a new record gets
 *
 * The first line that answers wins. The mark is read at insert, and once more
 * only for a record that came out of it with none ("Which writes derive it"):
 *
 *  1. the company the write names;
 *  2. where the object declares its source documents
 *     (`owningCompany.inheritFrom`), the mark of the first listed lookup
 *     that is filled and whose record has one; a lookup to an object that is not
 *     registered is passed over, as one with no mark. Such an object never asks its
 *     master: a customer the whole group shares keeps the mark of the company
 *     that created it, and its quotes belong to whoever sells;
 *  3. where the object declares none and is the detail of exactly one master,
 *     the master's mark;
 *  4. for a system write alone, the mark of the record the flow or the app's
 *     hook that writes it runs for ({@link triggeringRecordOf}): what an
 *     automation makes from a record of a company is that company's;
 *  5. the company of the record's owner, or of the acting person where the
 *     record has no owner, from their primary business unit;
 *  6. nothing. The column stays empty.
 *
 * "Which company" is `resolveOwningCompanies` (`@objectstack/core`) for every
 * line. A stored mark of a source, a master or a triggering record is asked
 * again: one that names no company any more, or a company of another
 * organization, answers nothing and the next line is asked. The mark of a record
 * that a delete took away is the one it had.
 *
 * ## Which writes derive it
 *
 * Every insert that names none: a person's, an API caller's and the system's.
 * An action body's is the one system write that stands for a person's own create
 * (`isActionBodyElevation`), so line 4 is not asked for it. An organization with
 * no unit of kind company costs one read of the units, and nothing is written.
 * An update derives one only where it gives an owner to a record that has no
 * company (`first-owner-company.ts`, [#47830]): a lead taken from a queue gets
 * the company of who takes it. ⛔ A mark that is there never changes this way:
 * changing the owner, the master or the source document leaves it as it is, and
 * a master or a source that changes alone fills no empty one. A record created
 * before its organization had a company, a seed loaded ahead of the units among
 * them, stays empty until it gets another owner or somebody names one.
 *
 * ## Which values a write may name
 *
 * A company of the write's organization, or nothing. The top unit of a group and
 * a unit of another kind are refused (`VALIDATION_FAILED` on the field), in
 * every context, on insert and on update. A value the caller supplied on an
 * insert is also judged as the lookup it is, by the engine's reference check,
 * which runs first: a unit the caller cannot read answers there as one that does
 * not exist, so this refusal tells nobody about a unit they cannot see. On an
 * update a non-system caller's value is taken by the read-only strip, unless the
 * write asks for a move to another company (`move-record-company.ts` in
 * `@objectstack/core`, [#44086]); so a system write and a move are judged here.
 *
 * Whether a person REACHES the company they name is not asked here: the
 * authorization step has refused that before ([#46272], `company-naming-gate.ts`
 * in `@objectstack/plugin-security`).
 *
 * ⛔ A unit is looked up inside the write's organization only, by a system write
 * too ({@link organizationOf}): the organization the context names, and where it
 * names none, the record's. Where neither names one (an object without the
 * organization column, written by the system or in a session with no active
 * organization), only a unit that has no
 * organization either. A unit of another organization is never read, so it
 * answers exactly as a unit that does not exist.
 *
 * ## A unit deleted while the record is saved
 *
 * The company a caller names on a create is held until the record is committed,
 * as every link the caller names is (`reference-row-lock.ts`): one deleted
 * meanwhile is refused as a missing unit. A company derived here is not held,
 * nor is one a system write names, as with any link the platform fills. Where its unit is
 * deleted between the read and the commit, the mark names a unit that is gone:
 * it answers nothing for the next record, and no company is reached by it: a sharing
 * rule within the record's company counts such a record as one without a company.
 *
 * ## On which objects
 *
 * An object with an owning person whose column is the platform's own and has
 * storage behind it ({@link carriesOwningCompany}). An object with
 * `ownership: 'org'` or `'none'` has no such column. ⛔ A
 * field of an app's own named `owning_business_unit_id` is another fact (it may
 * be a department) and is neither written nor judged here. A kernel with no
 * `sys_business_unit` derives nothing.
 *
 * ## As which identity
 *
 * The system's, pinned to the write's organization and inside the write's
 * transaction. The mark is a fact about the record, not something handed to the
 * caller: a source or a master the caller cannot read refuses the insert in the
 * reference check, before anything is stored. The record scope `company`, a default
 * visibility that says "own company", a sharing rule that shares within the record's
 * company (`sharedWith.withinRecordCompany`, plugin-sharing), and a row rule or a
 * sharing rule whose condition names the column decide access by the mark.
 */

import {
  OWNING_COMPANY_UNIT_FIELDS,
  currentInboundRequest,
  isActionBodyElevation,
  judgeOwningCompanies,
  resolveOwningCompanies,
  triggeringRecordOf,
  type OwningCompanyReader,
  type OwningCompanyUnit,
  type TriggeringRecord,
} from '@objectstack/core';
import { isMissingTableError } from '@objectstack/metadata/errors';
import {
  referenceTargetOf,
  resolveInjectedColumnProvenance,
  resolveInjectedSystemColumns,
} from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { StorageNameMapping, SystemFieldName } from '@objectstack/spec/system';
import type { ObjectQL } from './engine.js';
import { isCompanySource } from './owning-company-declaration.js';
import { resolveMasterDetailRelation } from './master-detail.js';
import { trioCommitQueueOf, type UnitSettlement } from './unit-detach.js';
import { ValidationError, buildFieldError, type ValidationMessageContext } from './validation/record-validator.js';

const COMPANY_FIELD = SystemFieldName.OWNING_COMPANY_ID;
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
  /** What the write shares its reads with: {@link openTransactionOf}. */
  readonly transaction?: object;
}

/** Per inbound request, what stands for each engine it writes through. One engine's rows never answer another's. */
const enginesOfRequest = new WeakMap<object, WeakMap<ObjectQL, object>>();
/** Everything {@link engineInRequest} has answered, to tell it from a transaction. */
const requestKeys = new WeakSet<object>();

/** What `engine` keeps its reads under for the inbound request that runs, or `undefined` outside one. */
function engineInRequest(engine: ObjectQL): object | undefined {
  const request = currentInboundRequest();
  if (!request) return undefined;
  let engines = enginesOfRequest.get(request);
  if (!engines) { engines = new WeakMap(); enginesOfRequest.set(request, engines); }
  let key = engines.get(engine);
  if (!key) { key = {}; engines.set(engine, key); requestKeys.add(key); }
  return key;
}

/**
 * What stands for the open transaction `context` runs in, as {@link OwningCompanyHost.transaction}
 * wants it: the engine's own record of the unit, which is new for every unit even
 * where a driver hands one handle out twice, else the handle. A handle may be a
 * function: the SQL driver's is. None inside a savepoint (`runInSavepoint`): a
 * rollback to it takes back rows that a read in it has seen, so nothing read
 * there is kept.
 *
 * With no transaction open it stands for this engine in the inbound request the
 * write is part of, if any: see "One request reads the units once".
 */
export function openTransactionOf(engine: ObjectQL, context: ExecutionContext | undefined): object | undefined {
  const ambient = engine['txStore'].getStore() as { transaction?: unknown; savepoint?: boolean } | undefined;
  if (ambient?.savepoint) return undefined;
  const named: unknown = context?.transaction;
  const handle = named !== undefined && !engine['isClosedUnitHandle'](named) ? named : ambient?.transaction;
  if (handle === undefined) return engineInRequest(engine);
  if (handle === null || (typeof handle !== 'object' && typeof handle !== 'function')) return undefined;
  return engine['openedUnits'].get(handle) ?? trioCommitQueueOf(handle) ?? handle;
}

/** One new row, with the organization it lands in, as far as the insert knows it. */
export interface OwningCompanyRow {
  readonly row: Row;
  readonly organizationId: string | undefined;
}

/**
 * Does this object carry a company mark the platform writes? See "On which objects" above.
 * An object that is not registered (`undefined`) has no column to read or write. The two
 * readers below take a body with no declaration for one with every platform column, so it is asked first.
 */
export function carriesOwningCompany(schema: unknown): boolean {
  return Boolean(schema) && resolveInjectedSystemColumns(schema).owningCompany
    && resolveInjectedColumnProvenance(schema, COMPANY_FIELD) === 'injected-provisioned';
}

/**
 * May this caller name a company on a record it creates at all? Anyone who may
 * create it, but the guest (ADR-0138 D1): an anonymous caller assigns nobody, a
 * company no more than an owner, so the create-side read-only strip keeps the
 * column. WHICH company is the authorization step's (module header).
 */
export function callerMayNameOwningCompany(schema: unknown, context: ExecutionContext | undefined): boolean {
  const guest = context?.principalKind === 'guest' && !context.userId;
  return !guest && carriesOwningCompany(schema);
}

/** Does this kernel register the business units, with the column that says which are companies? */
export function holdsUnits(host: OwningCompanyHost): boolean {
  return Boolean((host.getObject(UNIT_OBJECT) as { fields?: Record<string, unknown> } | undefined)?.fields?.kind);
}

/** The id a reference column holds, or `undefined` for an empty one. */
export function idOf(value: unknown): string | undefined {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * The one organization whose units a write may ask about: the organization its
 * context names, else the record's; `null` where neither names one. `undefined`
 * where the two differ: a write in one organization's name, on another one's
 * record, has no unit to ask about in either.
 */
export function organizationOf(context: ExecutionContext | undefined, record: string | undefined): string | null | undefined {
  const named = idOf(context?.tenantId);
  if (named !== undefined && record !== undefined && named !== record) return undefined;
  return named ?? record ?? null;
}

/**
 * The lookups whose records answer for a new row, in order, and the object each
 * one names. A body can reach the registry unparsed, so the parse's rule for an
 * entry is asked again here: anything but a single-value lookup is no source,
 * and the next line answers.
 */
export function sourcesOf(schema: unknown): Array<{ field: string; target: string }> {
  const declared = (schema as { owningCompany?: { inheritFrom?: unknown } } | undefined)?.owningCompany?.inheritFrom;
  if (Array.isArray(declared)) {
    const fields = (schema as { fields?: Record<string, unknown> }).fields ?? {};
    return declared.flatMap((field) => {
      const target = typeof field === 'string' && isCompanySource(fields[field]) ? referenceTargetOf(fields[field]) : undefined;
      return target ? [{ field: field as string, target }] : [];
    });
  }
  const master = resolveMasterDetailRelation(schema as never);
  return master ? [{ field: master.fk, target: master.master }] : [];
}

/** The rows one read answered, by id: `null` for an id with no row. Each is asked once, by whoever asks first. */
type RowsById = Map<string, Promise<Row | null>>;
/** What was read of one object in one organization. `companies` is asked of the units alone. */
interface ReadRows {
  byId: RowsById;
  companies?: Promise<ReadonlyArray<OwningCompanyUnit>>;
}

/**
 * ## One transaction reads a row once
 *
 * A document saved with its lines is one insert per record inside one
 * transaction, and each of them asks for the same units and the same master. On
 * a remote database every read is a round trip the person waits for (#44245),
 * so what one insert read answers the next one of the same transaction.
 *
 * Kept by the transaction ({@link openTransactionOf}), so it ends with it, and a
 * write outside any transaction keeps nothing. What was read of an object is dropped
 * once the engine has written that object, whoever wrote, and all of it once a
 * raw command has run, because nobody can tell what that wrote
 * ({@link droppingOwningCompanyReads}). While such a write runs, nothing is kept
 * or answered from here: its hooks run before and after the row changes. A
 * change another process commits meanwhile is seen by the next transaction.
 *
 * ## One request reads the units once
 *
 * [#46524] The steps of a flow are writes of one inbound request, each on its
 * own, and each asks which companies the organization has. So where no
 * transaction is open the UNITS, and nothing else, are kept by the request
 * (`currentInboundRequest`), and served while a fresh read would agree:
 *
 * - to the engine that read them, and to no other the request writes through;
 * - until a write of a unit starts, by this request or another. While one runs,
 *   or in a unit of work that has not ended, nothing is kept or answered: at
 *   the commit or the rollback they are read again;
 * - for {@link MAX_KEPT_MS} at most, for a change another process commits. After
 *   a write whose end is not told, nothing is kept for as long: one in a
 *   transaction this engine did not open, or a raw command in an
 *   `engine.transaction`.
 *
 * A transaction is never answered from what the request read, nor the request
 * from what a transaction did.
 */
const readsOfTransaction = new WeakMap<object, Map<string, { version: number; readAt: number; rows: ReadRows }>>();
/** The longest a request is answered from a read of its own. */
const MAX_KEPT_MS = 30_000;
/**
 * Per object, by its stored name, or `''` for a write of nobody knows what: how
 * many writes have ended, and how many are running. Only a name the registry
 * resolves gets an entry, and it resolves an object by two names at most. The
 * rest is known of the units and of `''` alone: how many of the ended writes sit
 * in a unit of work that is still open, and until when a write with an unknown
 * end may still land.
 */
interface Writes { ended: number; running: number; open: number; unsureUntil: number }
const writesOf = new Map<string, Writes>();

/** Which state of `object` a read sees, or `undefined` while a write of it runs. */
function versionOf(object: string): number | undefined {
  const own = writesOf.get(object);
  const raw = writesOf.get('');
  return own?.running || raw?.running ? undefined : (own?.ended ?? 0) + (raw?.ended ?? 0);
}

/** {@link versionOf} for a read outside every transaction: it sees a write once the write's unit of work has ended. */
function committedVersionOf(object: string, now: number): number | undefined {
  let version = 0;
  for (const writes of [writesOf.get(object), writesOf.get('')]) {
    if (!writes) continue;
    if (writes.running > 0 || writes.open > 0 || now < writes.unsureUntil) return undefined;
    version += writes.ended;
  }
  return version;
}

/**
 * Run a write of `object`, a name the registry resolves, or with none a write
 * that may touch any (a raw command, a restore, an unknown name), and drop what
 * the open transactions and requests have read of it. `whenUnitEnds` is the
 * engine's `runWhenOpenUnitSettles` for that write.
 */
export async function droppingOwningCompanyReads<T>(
  object: string | undefined,
  write: () => Promise<T>,
  whenUnitEnds: (ended: (outcome: UnitSettlement) => void) => void,
): Promise<T> {
  const key = object ?? '';
  let writes = writesOf.get(key);
  if (!writes) { writes = { ended: 0, running: 0, open: 0, unsureUntil: 0 }; writesOf.set(key, writes); }
  const counted = writes;
  counted.running += 1;
  try {
    return await write();
  } finally {
    counted.running -= 1;
    counted.ended += 1;
    if (object === undefined || object === UNIT_OBJECT) {
      counted.open += 1;
      whenUnitEnds((outcome) => {
        counted.open -= 1;
        if (outcome === 'unknown') counted.unsureUntil = performance.now() + MAX_KEPT_MS;
      });
    }
  }
}

/** The reads of one organization's rows: the units and any other object by id, each row once per write or per transaction. */
export class OrganizationReads implements OwningCompanyReader {
  private readonly held = new Map<string, ReadRows>();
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

  /**
   * What is already read of `object`: the transaction's, or of the units the
   * request's, where it has one, else this write's own. `field` is the column asked for, and `''` stands for the
   * columns of a unit: a row read for one of them does not answer for another.
   */
  private rowsOf(object: string, field: string): ReadRows {
    const key = JSON.stringify([object, field, this.organizationId]);
    let rows = this.held.get(key);
    if (rows) return rows;
    rows = { byId: new Map() };
    const { transaction } = this.host;
    const readAt = performance.now();
    const name = StorageNameMapping.resolveTableName(this.host.getObject(object) as never);
    const ofRequest = transaction !== undefined && requestKeys.has(transaction);
    const version = !ofRequest ? versionOf(name) : object === UNIT_OBJECT ? committedVersionOf(name, readAt) : undefined;
    if (transaction !== undefined && version !== undefined) {
      let kept = readsOfTransaction.get(transaction);
      if (!kept) { kept = new Map(); readsOfTransaction.set(transaction, kept); }
      const earlier = kept.get(key);
      if (earlier?.version === version && (!ofRequest || readAt - earlier.readAt < MAX_KEPT_MS)) rows = earlier.rows;
      else kept.set(key, { version, readAt, rows });
    }
    this.held.set(key, rows);
    return rows;
  }

  private async find(object: string, where: Row, fields: readonly string[]): Promise<Row[]> {
    try {
      const found = await this.host.find(object, { where, fields: [...fields], context: this.context });
      return Array.isArray(found) ? found as Row[] : [];
    } catch (error) {
      // Registered and never provisioned: it holds no row. Any other fault is the write's.
      if (isMissingTableError(error, object)) return [];
      throw error;
    }
  }

  /** The rows of `object` with these ids that `scope` matches too. A read that fails or finds no row is not kept. */
  private async rowsById(object: string, field: string, ids: Iterable<string>, fields: readonly string[], scope: Row = {}): Promise<Map<string, Row>> {
    const { byId } = this.rowsOf(object, field);
    const asked = [...new Set(ids)];
    const missing = asked.filter((id) => !byId.has(id));
    for (let i = 0; i < missing.length; i += IN_CHUNK) {
      const chunk = missing.slice(i, i + IN_CHUNK);
      const read = this.find(object, { id: { $in: chunk }, ...scope }, fields)
        .then((rows) => new Map(rows.map((row) => [String(row.id), row])));
      for (const id of chunk) {
        const row = read.then((rows) => rows.get(id) ?? null);
        byId.set(id, row);
        const drop = (found: Row | null) => { if (found === null && byId.get(id) === row) byId.delete(id); };
        row.then(drop, () => drop(null));
      }
    }
    const answers = await Promise.all(asked.map((id) => byId.get(id)!.then((row) => [id, row] as const)));
    return new Map(answers.flatMap(([id, row]) => (row ? [[id, row]] : [])));
  }

  /**
   * The read of a unit names the organization itself, because the driver's own
   * scope stands down on a deployment without a wall, and on a system read that
   * names none. ADR-0131 D1: a unit with no organization is no organization's,
   * so a write with none is asked about those units alone.
   */
  private get unitScope(): Row {
    return { [SystemFieldName.ORGANIZATION_ID]: this.organizationId };
  }

  companies(): Promise<ReadonlyArray<OwningCompanyUnit>> {
    const rows = this.rowsOf(UNIT_OBJECT, '');
    if (!rows.companies) {
      const read = this.find(UNIT_OBJECT, { kind: 'company', ...this.unitScope }, OWNING_COMPANY_UNIT_FIELDS).then((found) => {
        const units = found.map((row) => ({ ...row, id: String(row.id) }) as OwningCompanyUnit);
        for (const unit of units) rows.byId.set(unit.id, Promise.resolve(unit as unknown as Row));
        return units;
      });
      rows.companies = read;
      read.catch(() => { if (rows.companies === read) rows.companies = undefined; });
    }
    return rows.companies;
  }

  async units(ids: ReadonlyArray<string>): Promise<ReadonlyArray<OwningCompanyUnit>> {
    const rows = await this.rowsById(UNIT_OBJECT, '', ids, OWNING_COMPANY_UNIT_FIELDS, this.unitScope);
    return [...rows].map(([id, row]) => ({ ...row, id }) as OwningCompanyUnit);
  }

  /** `field` of each of `object`'s rows in `ids` that has a value in it, by the row's id. */
  async referencesOf(object: string, ids: Iterable<string>, field: string): Promise<Map<string, string>> {
    const rows = await this.rowsById(object, field, ids, ['id', field]);
    return new Map([...rows].flatMap(([id, row]) => {
      const value = idOf(row[field]);
      return value === undefined ? [] : [[id, value]];
    }));
  }
}

/** The company of the record an automation runs for, where it has one that is still a company of the organization. */
async function companyOfTriggering(host: OwningCompanyHost, reads: OrganizationReads, record: TriggeringRecord): Promise<string | undefined> {
  const schema = host.getObject(record.object);
  if (!carriesOwningCompany(schema)) return undefined;
  const mark = (await reads.referencesOf(record.object, [record.id], COMPANY_FIELD)).get(record.id) ?? record.deletedCompany;
  return mark !== undefined && (await judgeOwningCompanies(new Set([mark]), reads)).get(mark) === true ? mark : undefined;
}

/**
 * Put a company on each of `rows` that has an answer. All of them are rows of one organization with an empty mark.
 * `actor` is the acting person, `triggeredBy` the record the automation that writes them runs for.
 */
export async function derive(host: OwningCompanyHost, reads: OrganizationReads, schema: unknown, rows: Row[], actor: string | undefined, triggeredBy?: TriggeringRecord): Promise<void> {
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
  const triggering = open.length > 0 && triggeredBy ? await companyOfTriggering(host, reads, triggeredBy) : undefined;
  if (triggering !== undefined) {
    for (const row of open) row[COMPANY_FIELD] = triggering;
    return;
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
 * The insert's half: write the company onto every row that names none, in
 * place, and judge the ones the rows name. Answers a check the caller runs per
 * row, AFTER that row's reference check, or `undefined` where there is nothing
 * to refuse. `rows` is sparse: an index with no entry is a row that is already
 * refused.
 */
export async function stampOwningCompanies(
  host: OwningCompanyHost,
  schema: unknown,
  rows: ReadonlyArray<OwningCompanyRow | undefined>,
  context: ExecutionContext | undefined,
): Promise<((index: number, messages: ValidationMessageContext | undefined) => void) | undefined> {
  if (!carriesOwningCompany(schema)) return undefined;
  const hasUnits = holdsUnits(host);
  const triggeredBy = context?.isSystem && !isActionBodyElevation(context) ? triggeringRecordOf(context) : undefined;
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
    if (hasUnits && organizationId !== undefined && empty.length > 0) {
      await derive(host, new OrganizationReads(host, organizationId, context), schema, empty, idOf(context?.userId), triggeredBy);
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
