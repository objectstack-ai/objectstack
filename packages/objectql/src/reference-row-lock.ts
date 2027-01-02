// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44795] A delete and a save that names the deleted record do not pass each
 * other.
 *
 * A delete looks for the records that refer to it (`deleteBehavior`), and then
 * removes the record. A save checks that the records its links name exist, and
 * then writes. Each looked first and wrote later, so a save that landed
 * between the look and the delete was seen by nobody: a `restrict` let the
 * delete through, a `cascade` left the new line behind, a `set_null` left the
 * link, and the stored link named a record that was gone.
 *
 * Now each holds what it looked at until its transaction ends:
 *
 * 1. **The delete** locks the record before it looks
 *    ({@link readBeforeDelete}). A save that holds it has committed by then, so
 *    the delete sees its row. A save that comes later waits.
 * 2. **The save** locks the records its links name, in the transaction of the
 *    write ({@link writeHoldingReferences}). A record that is gone by then gets
 *    the refusal a link to a missing record gets anyway: `reference_not_found`,
 *    the answer the same save gets a moment later.
 *
 * ## What it costs, and what it does not stop
 *
 * One short statement per kind of record the links name (two for an update that
 * locks its own row, {@link holdReferencesFirst}), and a transaction
 * around it and the write where none is open: the hooks and the roll-up of a
 * parent run outside it, as before. The lock of a save (`keep`) asks only that
 * the record stays. Any number of saves hold it on one record, and an update of
 * that record goes on beside them. Inside an open transaction, the first update
 * of a row that moves a total of its parent sends one statement more, to hold
 * the parent first: the lock the roll-up takes on it anyway, taken earlier. An
 * update that moves the row to another parent holds both. The
 * next one under the same parent sends none where that transaction is the
 * engine's ambient one ({@link parentsHeldIn}).
 *
 * ## Where the two can still wait for each other (#48270)
 *
 * A record that holds roll-up totals itself (an order) is locked before its own
 * parent (the region): every save of a line locks the two in that order
 * (`summary-parent-lock-order.ts`), and an update of the order must not take
 * them the other way round. A delete of the region goes from the region down to
 * its orders. So when a region is deleted while an update in a transaction
 * moves a total from one of its orders, the database can end one of the two. It
 * is answered `LOCK_CONFLICT`, nothing of it is stored, and it can be sent
 * again. No link to a missing record is stored: that rests on the two holds
 * above, not on their order.
 *
 * On MySQL a transaction that updates a record and then saves another one that
 * names it holds the two in the opposite order of a delete of that record
 * (`sql-driver-row-hold-mysql.ts` in the SQL driver), with the same answer.
 *
 * ## Where it holds nothing, and everything stays as it was
 *
 * - A driver that does not promise the hold (`IDataDriver.rowHoldFor`):
 *   SQL Server, Oracle, memory, MongoDB, remote libSQL, MariaDB, TiDB, MySQL
 *   before 8.0.1, and a MySQL driver whose lock table is not ready.
 * - A rotated object, whose name is a view over its parts.
 * - A link to an object on another datasource, and a federated object: its
 *   remote role may hold no privilege to lock.
 * - A delete of a record that is not on the default datasource, or whose
 *   cascade reaches an object that is not. It runs in no transaction
 *   (`planCascadeAtomicity`), so there is nothing to hold a lock to.
 * - An entry of `updateEach`. It runs on a stand-in for the driver, which
 *   {@link holdOf} does not take for the driver of the named record.
 * - A restore from the recycle bin. It looks for the parents and then writes
 *   through the driver, past this module.
 * - A save whose links the reference check does not judge
 *   (`assertReferencesResolve`): a system write other than a flow run's, and a
 *   link the caller did not name. Such a save may store a link to a missing
 *   record without any delete beside it.
 */

import { REFERENCE_VALUE_TYPES, driverSupportsTransactions, referenceTargetOf } from '@objectstack/spec/data';
import type { DriverOptions, QueryAST } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { IDataDriver } from '@objectstack/core';
import { keepsFlowWriteReferenceCheck } from '@objectstack/core';
import { beginUnit } from './begin-unit.js';
import { storedReferencesCallerReads, suppliedOwningCompanyKeptOnCreate } from './engine-referential-integrity.js';
import type { StoredReferenceRows } from './engine-referential-integrity.js';
import { deleteWalkTargetOf, statesDeleteSemantics } from './engine-top-level.js';
import { isFederatedObject } from './federated-object.js';
import { ValidationError, buildFieldError } from './validation/record-validator.js';
import type { ValidationMessageContext } from './validation/record-validator.js';
import { byLockOrder } from './summary-parent-lock-order.js';
import { ObjectQLStatics } from './engine.js';
import type { ObjectQL } from './engine.js';

type Row = Record<string, unknown>;
type HeldRead = NonNullable<ReturnType<NonNullable<IDataDriver['rowHoldFor']>>>;

const isOpen = (options: DriverOptions | undefined): options is DriverOptions & { transaction: unknown } =>
  options?.transaction !== undefined && options.transaction !== null;

// ── The delete ───────────────────────────────────────────────────────────────

/**
 * Read the rows a delete is about to remove, and hold them, before it looks for
 * what refers to them. `undefined` when nothing can be held and `needed` is
 * false: the caller has no use for the rows themselves.
 */
export async function readBeforeDelete(
  driver: IDataDriver,
  schema: unknown,
  ast: QueryAST,
  options: DriverOptions | undefined,
  needed: boolean,
): Promise<Row[] | undefined> {
  if (isOpen(options) && !isFederatedObject(schema)) {
    const held = driver.rowHoldFor?.(ast.object, 'remove');
    // In id order where the caller asked for no other, the order a save takes them in.
    if (held) return (await held(ast.orderBy || ast.limit !== undefined ? ast : { ...ast, orderBy: [{ field: 'id', order: 'asc' }] }, options)) ?? [];
  }
  if (!needed) return undefined;
  const locked = isOpen(options) && driver.supports?.lockRows === true ? { ...options, lockRows: true } : options;
  return ((await driver.find(ast.object, ast, locked)) ?? []) as Row[];
}

// ── The save ─────────────────────────────────────────────────────────────────

export interface ReferencingWrite {
  engine: ObjectQL;
  driver: IDataDriver;
  /** The object's registered schema. */
  schema: unknown;
  context: ExecutionContext | undefined;
  /** The statement's own options; their `transaction`, when set, is the open one the write rides. */
  driverOptions: DriverOptions | undefined;
  /** What is written, and what the caller sent: one entry per row, or the one payload of an update. */
  rows: ReadonlyArray<{ data: unknown; supplied: unknown }>;
  /** The rows an update writes to. Absent on an insert. */
  target?: QueryAST;
  /**
   * The links the updated rows store already, to records whose roll-up this
   * write moves in the same transaction. Inside an open transaction the roll-up locks the parent while
   * the row is locked too, and a delete takes the two the other way round, so
   * the parent is held first here. Outside one the roll-up runs after the
   * commit, and nothing is held for it. Absent for a row that holds roll-up
   * totals itself: it is locked before its parents (the module's docblock).
   */
  rollsUpInto?: readonly Row[];
  /**
   * [#48270] The same links as the update stores them. A row that moves from one
   * parent to another moves the totals of both, so both are held here, in the
   * order the roll-up locks them: two rows that change places wait in turn.
   */
  movesInto?: Row;
  messages?: ValidationMessageContext;
}

/** One link of the write. */
interface NamedReference {
  row: number;
  field: string;
  def: { label?: string };
  value: string | number;
}

/** The links of the write that name records of one object, and the read that holds those. */
interface Named {
  object: string;
  /** `keep`: links of the write itself, refused when their record is gone. `change`: parents, only held. */
  hold: 'keep' | 'change';
  read: HeldRead;
  options: DriverOptions | undefined;
  references: NamedReference[];
}

/**
 * Run `write` while the records its links name are held, so none of them is
 * deleted before the write is committed. `write` gets the driver options its
 * statement must use.
 */
export async function writeHoldingReferences<T>(
  w: ReferencingWrite,
  write: (driverOptions: DriverOptions | undefined) => Promise<T>,
): Promise<T> {
  let named = namedReferences(w);
  if (named.length === 0 || (!isOpen(w.driverOptions) && !driverSupportsTransactions(w.driver))) return write(w.driverOptions);
  for (;;) {
    const answer = await inTransaction(w, async (options) => {
      const gone = await holdAll(w.engine, named, options);
      return gone.length > 0 ? { gone } : { result: await write(options) };
    });
    if (answer.gone === undefined) return answer.result;
    // Not in the transaction above: on a pool of one connection this read would wait for it.
    const refused = await notStoredYet(w, answer.gone);
    if (refused.length > 0) throw missingReferences(refused, w.messages);
    // A link the row already stores to a record long gone is not this write's to answer for.
    const settled = new Set(answer.gone);
    named = named.map((one) => ({ ...one, references: one.references.filter((r) => !settled.has(r)) })).filter((one) => one.references.length > 0);
  }
}

/**
 * Hold what the links name before an update locks its OWN row, in the transaction
 * that is open: a count-up, or a write that calculates a stored field from its
 * fresh row. A delete takes the named record first and the row after it, and
 * an update that took them the other way round could wait for the delete while
 * the delete waits for it. A parent whose total moves ({@link
 * ReferencingWrite.rollsUpInto}) is held here too.
 *
 * A link is checked before the record it names is held: `check` is the
 * reference check, and a link it refuses holds nothing. The refusal itself is
 * given where the write is judged, not here, and that of a record gone since by
 * {@link writeHoldingReferences}. An error that is no refusal is thrown here.
 *
 * It holds what the payload names at that moment, and the write holds its links
 * again. For a count-up the moment is before the hooks: a link that a hook sets
 * is held only after the row, and one that is taken out of the payload stays
 * held until the transaction ends.
 */
export async function holdReferencesFirst(w: ReferencingWrite, check: () => Promise<void>): Promise<void> {
  if (!isOpen(w.driverOptions)) return;
  let named = namedReferences(w);
  if (named.some((one) => one.hold === 'keep')) {
    try {
      await check();
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      // A refused link is not held as the parent the row moves to either.
      named = namedReferences({ ...w, movesInto: undefined }).filter((one) => one.hold !== 'keep');
    }
  }
  await holdAll(w.engine, named, w.driverOptions);
}

type ReferenceCheck = (data: Row, storedRows: StoredReferenceRows, messages?: ValidationMessageContext) => Promise<void>;

/**
 * The reference check of one update, which {@link holdReferencesFirst} asks
 * before the write is judged. `judge` does not ask again for links that
 * `beforeHold` passed, unless a hook changed one, or the stored row had a part
 * in the answer: that row is read again once it is locked.
 */
export function referenceCheckOfUpdate(schema: unknown, check: ReferenceCheck): { beforeHold: ReferenceCheck; judge: ReferenceCheck } {
  let passed: unknown[][] | undefined;
  const linksOf = (data: Row) => Object.entries((schema as { fields?: Record<string, { type?: unknown } | undefined> } | undefined)?.fields ?? {})
    .filter(([, def]) => REFERENCE_VALUE_TYPES.has(String(def?.type))).map(([field]) => valuesOf(data[field]));
  return {
    beforeHold: async (data, storedRows, messages) => {
      let stored = false;
      await check(data, () => { stored = true; return storedRows(); }, messages);
      if (!stored) passed = linksOf(data);
    },
    judge: async (data, storedRows, messages) => {
      const now = passed && linksOf(data);
      if (now?.every((values, i) => values.length === passed![i]!.length && values.every((one, j) => Object.is(one, passed![i]![j])))) return;
      await check(data, storedRows, messages);
    },
  };
}

/** `driver`'s creating members, holding what the rows' links name; `driver` itself when there is nothing to hold. */
export function creatingWithReferencesHeld(w: ReferencingWrite): IDataDriver {
  if (namedReferences(w).length === 0) return w.driver;
  const { driver } = w;
  const holding: Pick<IDataDriver, 'create' | 'bulkCreate' | 'issueAutonumbers'> = {
    create: (object, data, options) => writeHoldingReferences({ ...w, driverOptions: options }, (held) => driver.create(object, data, held)),
    ...(driver.bulkCreate && { bulkCreate: (object, data, options) => writeHoldingReferences({ ...w, driverOptions: options }, (held) => driver.bulkCreate!(object, data, held)) }),
    ...(driver.issueAutonumbers && { issueAutonumbers: (...a) => driver.issueAutonumbers!(...a) }),
  };
  return holding as IDataDriver;
}

/**
 * What the write holds. `keep`: the links of the write that a delete of the
 * named record would follow, the same writes, fields and values that
 * `assertReferencesResolve` judges, for {@link writeHoldingReferences} and
 * {@link holdReferencesFirst} alike. `change`: the parents whose total it moves
 * in the open transaction; one that is gone is held by nobody and refuses
 * nothing.
 */
function namedReferences(w: ReferencingWrite): Named[] {
  const system = Boolean(w.context?.isSystem);
  const judged = !system || keepsFlowWriteReferenceCheck(w.context);
  const parents = isOpen(w.driverOptions) ? [...w.rollsUpInto ?? [], ...(w.movesInto ? [w.movesInto] : [])] : [];
  if (!judged && parents.length === 0) return [];
  const fields = (w.schema as { fields?: Record<string, { type?: unknown; readonly?: unknown; label?: string } | undefined> } | undefined)?.fields;
  if (!fields || isFederatedObject(w.schema)) return [];
  const named = new Map<string, Named | null>();
  const add = (hold: Named['hold'], row: number, field: string, def: object, values: unknown) => {
    const ids = valuesOf(values).filter((value) => typeof value === 'string' || typeof value === 'number');
    const object = ids.length === 0 ? undefined : targetObject(w.engine, def);
    if (object === undefined) return;
    // The parents first, in the order the roll-ups lock them; then the records that only have to stay, by name.
    const key = `${hold} ${object}`;
    if (!named.has(key)) named.set(key, holdOf(w, object, hold));
    named.get(key)?.references.push(...ids.map((value) => ({ row, field, def, value })));
  };
  for (const [field, def] of Object.entries(fields)) {
    if (!def || !statesDeleteSemantics(def)) continue;
    for (const row of parents) add('change', 0, field, def, row[field]);
    if (!judged) continue;
    w.rows.forEach(({ data, supplied }, row) => {
      // [ADR-0117] The company a caller names on a create is the readonly link the check judges.
      if (def.readonly === true && !suppliedOwningCompanyKeptOnCreate(
        w.schema, field, (data ?? {}) as Row, supplied as Row | null | undefined, system, w.target !== undefined,
      )) return;
      if (valuesOf((supplied as Row | null | undefined)?.[field]).length > 0) add('keep', row, field, def, (data as Row | null | undefined)?.[field]);
    });
  }
  const inOrder = byLockOrder((object) => w.engine['getSummaryDescriptors'](object));
  return [...named.values()].flatMap((one) => one ?? []).sort((a, b) => (a.hold !== b.hold
    ? (a.hold === 'change' ? -1 : 1)
    : a.hold === 'change' ? inOrder(a.object, b.object) : a.object < b.object ? -1 : 1));
}

function valuesOf(value: unknown): unknown[] {
  return (Array.isArray(value) ? value : [value]).filter((one) => one !== null && one !== undefined && one !== '');
}

/** The registered object a link names; `undefined` where the reference check cannot judge it either. */
function targetObject(engine: ObjectQL, def: object): string | undefined {
  try {
    const declared = deleteWalkTargetOf(def, 'writeHoldingReferences');
    return declared === undefined ? undefined : engine['resolveObjectName'](declared);
  } catch {
    return undefined;
  }
}

function holdOf(w: ReferencingWrite, object: string, hold: Named['hold']): Named | null {
  const schema = w.engine['_registry'].getObject(object);
  if (!schema || isFederatedObject(schema) || engineDriverOf(w.engine, object) !== w.driver) return null;
  const read = w.driver.rowHoldFor?.(object, hold);
  if (!read) return null;
  // The scope of the existence probe: the caller's organization, above its row access.
  const options = w.engine['buildDriverOptions'](object, ObjectQLStatics.referenceCheckContext(w.context)) as DriverOptions | undefined;
  return { object, hold, read, options, references: [] };
}

function engineDriverOf(engine: ObjectQL, object: string): unknown {
  try {
    return engine['getDriver'](object);
  } catch {
    return undefined;
  }
}

const parentsHeld = new WeakMap<object, Set<string>>();

/**
 * The parents `transaction` holds already (`change`): such a lock stays until
 * the end, so it is asked for once. Not for `keep`: that read is also the check
 * that the record is still there.
 *
 * Kept by the engine's own entry for the open unit, not by the driver's handle:
 * a handle may be a string, or one the driver hands out again. A savepoint
 * (`runInSavepoint`) has an entry of its own, so what it took is forgotten when
 * it is rolled back; one opened past it, in SQL, is not seen here. A hook in a
 * savepoint may still name the handle of the transaction around it: what that
 * takes goes with the savepoint too, so nothing is kept then.
 */
export function parentsHeldIn(engine: ObjectQL, transaction: unknown): Set<string> {
  const unit = engine['txStore'].getStore();
  if (!unit || unit.transaction !== transaction) return new Set();
  const held = parentsHeld.get(unit) ?? new Set();
  parentsHeld.set(unit, held);
  return held;
}

/** Hold every named record, in the order of `named` and by id; answers the links of the write whose record is gone. */
async function holdAll(engine: ObjectQL, named: readonly Named[], options: DriverOptions & { transaction: unknown }): Promise<NamedReference[]> {
  const gone: NamedReference[] = [];
  const parents = parentsHeldIn(engine, options.transaction);
  for (const { object, hold, read, options: scope, references } of named) {
    const within = { ...scope, transaction: options.transaction } as DriverOptions;
    const ids = [...new Map(references.map((r) => [String(r.value), r.value])).entries()]
      .filter(([id]) => hold !== 'change' || !parents.has(`${object} ${id}`))
      .sort(([a], [b]) => (a < b ? -1 : 1)).map(([, id]) => id);
    const found = new Set<string>();
    for (let i = 0; i < ids.length; i += ObjectQLStatics.REFERENCE_PROBE_BATCH) {
      const chunk = ids.slice(i, i + ObjectQLStatics.REFERENCE_PROBE_BATCH);
      const rows = await read({ object, where: { id: { $in: chunk } }, fields: ['id'], orderBy: [{ field: 'id', order: 'asc' }] } as QueryAST, within);
      for (const row of rows ?? []) found.add(String(row.id));
    }
    // A parent that is gone rolls nothing up, which is the roll-up's to say.
    if (hold === 'change') {
      for (const id of found) parents.add(`${object} ${id}`);
      continue;
    }
    for (const id of ids) {
      if (found.has(String(id))) continue;
      // The database may spell a key another way than the caller did (a UUID in
      // capitals), so one that did not come back is asked for by itself.
      const [row] = (await read({ object, where: { id }, fields: ['id'], limit: 1 } as QueryAST, within)) ?? [];
      if (!row) gone.push(...references.filter((r) => String(r.value) === String(id)));
    }
  }
  return gone;
}

/**
 * Those of `gone` that some row of the write does not hold right now; a row
 * that is gone itself stores nothing. The stored link is read as the caller
 * reads it, as the reference check does ({@link storedReferencesCallerReads}).
 */
async function notStoredYet(w: ReferencingWrite, gone: readonly NamedReference[]): Promise<NamedReference[]> {
  if (!w.target) return [...gone];
  const fields = [...new Set(gone.map((r) => r.field))];
  const rows = (await w.driver.find(w.target.object, { object: w.target.object, where: w.target.where, fields: ['id', ...fields] } as QueryAST, w.driverOptions)) ?? [];
  const read = await storedReferencesCallerReads.call(w.engine as never, w.target.object, rows as Row[], fields, w.context);
  return gone.filter(({ field, value }) => !read.every((row) => valuesOf((row as Row)[field]).some((one) => String(one) === String(value))));
}

/** The refusal of `assertReferencesResolve`, for the first row that has one. */
function missingReferences(gone: readonly NamedReference[], messages: ReferencingWrite['messages']): ValidationError {
  const row = Math.min(...gone.map((r) => r.row));
  return new ValidationError(gone.filter((r) => r.row === row).map(({ field, def, value }) => buildFieldError(
    { field, code: 'reference_not_found', def, value: String(value), constraint: { target: referenceTargetOf(def) } },
    messages,
  )));
}

/** Run `work` in the open transaction, or in one of its own on the object's driver. */
async function inTransaction<T>(
  { driver, driverOptions }: ReferencingWrite,
  work: (options: DriverOptions & { transaction: unknown }) => Promise<T>,
): Promise<T> {
  if (isOpen(driverOptions)) return work(driverOptions);
  // As in `predicate-write-rows.ts`: only the driver's own statements run in
  // it, so there is no engine work to enrol.
  const transaction = await beginUnit(driver);
  let answer: T;
  try {
    answer = await work({ ...driverOptions, transaction } as DriverOptions & { transaction: unknown });
    await driver.commit(transaction);
  } catch (error) {
    // The write's own error is the answer; a failed rollback adds nothing to it.
    await driver.rollback(transaction).catch(() => undefined);
    throw error;
  }
  return answer;
}
