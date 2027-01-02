// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44389] The statement of a predicate (`multi: true`) write whose object has
 * `after*` hooks, and which of the rows read before it that statement wrote.
 *
 * The engine reads the matched rows, runs the `before*` hooks and validation,
 * and then writes by the condition (ADR-0058 Addendum II, D7). Another writer
 * can change or delete a row in between. The statement then skips that row, but
 * the driver answers only a count, so the `after*` hooks used to run for every
 * row read: two servers that each ran `update({ is_low: true }, { where: { id,
 * is_low: false }, multi: true })` sent every notice twice, although the counts
 * named one winner.
 *
 * What decides it, cheapest first:
 *
 * - **A count of 0** wrote no row. No driver needs help with this one.
 * - **One row read:** its id joins the condition, so the count (0 or 1) speaks
 *   about that row and no other. (An update on a driver that locks rows reads it
 *   again, as several rows are: #47876 below.)
 * - **Several rows read, and a driver that locks rows** (`supports.lockRows`):
 *   the ids that still match are read again under the lock, in the open
 *   transaction or one opened here for these two statements, and the write
 *   follows. No other writer reaches a locked row in between. For a delete this
 *   read serves the statement only. The `before*` hooks and validation keep the
 *   one read of D7. (An update that stores an expression is the exception, below.)
 *
 * [#47876] The `afterUpdate` handlers are handed `previous`, and a flow that
 * starts on a change compares it. Read before the hooks, it put another update's
 * change down to this one, and the flow started twice. So an update brings
 * {@link PredicateWrite.readAgain}: the locked read above then fetches the whole
 * rows, and those are answered as written. That adds no statement for several
 * rows. One row had no such read and gets it, as an update by id does (#47837).
 * Where no lock can be held, the rows are read again without one.
 *
 * What stays undecided, and dispatches for every row read as before: several
 * rows read, a count above 0 and below that number, and no row lock (the
 * memory, MongoDB and OData drivers, remote libSQL, a federated object). Too
 * many notices are better than a missing one.
 *
 * A federated object is never addressed by a second read of its ids here. Its
 * remote role may hold no privilege to lock (`DriverCapabilities.lockRows`),
 * which would refuse a delete that works today.
 *
 * [#44793] An update that stores an expression has read its matched rows again
 * already (`stored-expression-fresh-row.ts`) and hands them over as `settled`:
 * the write follows on those rows, and nothing is read here.
 */

import { driverSupportsTransactions } from '@objectstack/spec/data';
import type { DriverOptions, QueryAST } from '@objectstack/spec/data';
import type { IDataDriver } from '@objectstack/core';
import { isFederatedObject } from './federated-object.js';

type Row = Record<string, unknown>;

export interface PredicateWrite {
  driver: IDataDriver;
  object: string;
  /** The object's registered schema. */
  schema: unknown;
  /** The composed, row-scoped condition the write binds. */
  ast: QueryAST;
  driverOptions: DriverOptions | undefined;
  /** The rows read before the write, when the object has `after*` hooks; `null` when nothing asks which were written. */
  matched: Row[] | null;
  /**
   * [#44793] The rows the payload was settled on, read again just before this
   * call and held where the driver locks rows. The write reaches these and no
   * other ({@link reachOf}).
   */
  settled?: Row[];
  /**
   * [#47830] The statements of `settled`, where its rows do not all get the same
   * values (`first-owner-company.ts`). Each writes its own rows by their ids, so
   * a row that came to match since is not written.
   */
  groupsOf?: (rows: Row[]) => PredicateWriteGroup[];
  /** The most ids one statement binds. */
  idLimit: number;
  /**
   * Past `idLimit`, write the locked rows in slices of that many ids instead of
   * by the condition alone. For a delete: on MySQL a delete by a condition may
   * read, and wait for, rows another transaction holds (#44872).
   */
  inSlices?: boolean;
  /**
   * [ADR-0172 D2] Write none but rows of `matched`, however many they are: an
   * `after*` hook must follow every row this update writes, and one that came to
   * match since the read would be written without it. Of `settled` it writes those that
   * are in both. For a driver that locks rows.
   */
  matchedOnly?: boolean;
  /**
   * [#46847] Foreign keys the caller needs of each row as it is when the write
   * lands. The locked read brings them along into `noted`; where none is made,
   * `noted` stays empty and `write` asks for itself (`summary-moved-parent.ts`).
   * A delete (`inSlices`) of rows nobody has read yet makes it for them, here
   * and not there, so that its unit asks for no isolation level.
   */
  noting?: { keys: readonly string[]; noted: Row[] };
  /**
   * [#47876] Read the rows of a condition whole, shaped as `matched` is. Given,
   * the rows answered as written are the ones the statement replaced.
   */
  readAgain?: (ast: QueryAST, driverOptions: DriverOptions | undefined) => Promise<Row[]>;
  /**
   * `driver` stands in for the object's own one (`updateEach`): it holds the row
   * and takes one write, so none is sent here that may find no row on purpose.
   */
  standIn?: boolean;
  /** The driver's `updateMany` / `deleteMany`, bound to the payload, or to the group's own. */
  write: (ast: QueryAST, driverOptions: DriverOptions | undefined, group?: PredicateWriteGroup) => Promise<unknown>;
}

/** Rows of one predicate update that get the same values. */
export interface PredicateWriteGroup {
  rows: Row[];
  payload: Row;
  /** Values the rows must still hold, beside the write's own condition. */
  expect?: Row;
}

export interface PredicateWriteOutcome {
  /** The driver's answer, as given: the affected count. */
  result: unknown;
  /** The rows to dispatch `after*` hooks for, as read last: those of `matched`, or the same read again (`readAgain`). `null` when `matched` was. */
  written: Row[] | null;
}

/** Issue the write, and say which of the matched rows it wrote. */
export async function writeMatchedRows(w: PredicateWrite): Promise<PredicateWriteOutcome> {
  const { matched, ast, driverOptions, settled } = w;
  if (settled) {
    const heard = w.matchedOnly && matched ? new Set(matched.map((row) => String(row?.id))) : undefined;
    const rows = heard ? settled.filter((row) => heard.has(String(row?.id))) : settled;
    if (rows.length === 0) return { result: 0, written: matched && [] };
    const result = w.groupsOf
      ? await writeGroups(w, w.groupsOf(rows), driverOptions)
      : w.matchedOnly && rows.length > w.idLimit
      ? await writeInSlices(w, rows, driverOptions)
      : await w.write(reachOf(ast, rows, w.schema, w.idLimit), driverOptions);
    return matched === null ? { result, written: null } : byCount(matched, result);
  }
  if (w.matchedOnly && matched?.length === 0) return { result: 0, written: matched };
  const notes = matched === null && w.inSlices === true && (w.noting?.keys.length ?? 0) > 0 && w.driver.supports?.lockRows === true && !isFederatedObject(w.schema);
  if (!notes && (matched === null || matched.length === 0)) {
    return { result: await w.write(ast, driverOptions), written: matched };
  }
  if (matched && matched.some((row) => row?.id === undefined || row?.id === null)) {
    return byCount(matched, await w.write(ast, driverOptions));
  }
  if (matched && isFederatedObject(w.schema)) {
    return writeUnlocked(w, matched, ast);
  }
  const open = driverOptions?.transaction !== undefined && driverOptions.transaction !== null;
  const locks = w.driver.supports?.lockRows === true && (open || driverSupportsTransactions(w.driver));
  if (matched?.length === 1 && !(w.readAgain && locks)) {
    return writeUnlocked(w, matched, withinIds(ast, [matched[0]!.id]));
  }
  if (matched && !locks) {
    return writeUnlocked(w, matched, ast);
  }
  if (open) {
    return writeLocked(w, matched, driverOptions);
  }
  if (!driverSupportsTransactions(w.driver)) {
    return { result: await w.write(ast, driverOptions), written: null };
  }
  // The driver's own transaction, not `engine.transaction()`: only the two
  // statements below run in it, so there is no engine work to enrol, and the
  // object may live on another datasource than the default one.
  //
  // It asks for no isolation level, the one unit here that does not (`begin-unit.ts`).
  // Its first statement is the locked read, so it reads current rows at MySQL's
  // default too, and there two such writes over the same rows queue. At read
  // committed a server that does not take the driver's primary key hint (MariaDB,
  // MySQL before 8.0.20) can answer one of them with a deadlock, when it deletes
  // by reading the whole table.
  const noted = w.noting?.noted.length ?? 0;
  return runUnitAgain(w.driver, () => w.driver.beginTransaction(), (transaction) => {
    if (w.noting) w.noting.noted.length = noted;
    return writeLocked(w, matched, { ...driverOptions, transaction } as DriverOptions);
  });
}

/** How often {@link runUnitAgain} runs a unit at most. */
const UNIT_TRIES = 3;

/**
 * [#47657] A unit of the driver's own statements, run again when the database
 * ended it to resolve a deadlock. The engine owns it whole: no hook ran in it
 * and nothing of it is stored, so the same statements can be sent again. ⛔ Not
 * for the caller's transaction, which ends with everything in it.
 *
 * The driver answers `LOCK_CONFLICT` for a deadlock and for a lock that was not
 * free in time, and only its text tells them apart (`sql-driver-lock-conflict.ts`).
 * The second is not waited for again.
 */
export async function runUnitAgain<T>(driver: IDataDriver, begin: () => Promise<unknown>, work: (transaction: unknown) => Promise<T>): Promise<T> {
  for (let tried = 1; ; tried++) {
    const transaction = await begin();
    try {
      const answer = await work(transaction);
      await driver.commit(transaction);
      return answer;
    } catch (error) {
      // The write's own error is the answer; a failed rollback adds nothing to it.
      await driver.rollback(transaction).catch(() => undefined);
      const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
      if (tried >= UNIT_TRIES || code !== 'LOCK_CONFLICT' || !String(message).includes('each waiting for a row')) throw error;
    }
  }
}

async function writeLocked(w: PredicateWrite, matched: Row[] | null, driverOptions: DriverOptions): Promise<PredicateWriteOutcome> {
  // In id order, so two such writes over the same rows queue instead of deadlocking.
  // One row by its id as well: by a condition without an index, MySQL locks every row it looks at.
  const reach = matched?.length === 1 ? withinIds(w.ast, [matched[0]!.id]) : w.ast;
  const inIdOrder = { ...reach, orderBy: [{ field: 'id', order: 'asc' }] } as QueryAST;
  const options = { ...driverOptions, lockRows: true } as DriverOptions;
  const held: Row[] = (await (w.readAgain
    ? w.readAgain(inIdOrder, options)
    : w.driver.find(w.object, { ...inIdOrder, fields: ['id', ...(w.noting?.keys ?? [])] } as QueryAST, options))) ?? [];
  noteKeys(w, held);
  const byId = new Map(held.map((row) => [String(row.id), row]));
  const rows = matched === null
    ? held
    : matched.filter((row) => byId.has(String(row.id))).map((row) => (w.readAgain ? byId.get(String(row.id))! : row));
  const written = matched && rows;
  if (rows.length === 0) return { result: 0, written };
  if ((w.inSlices || w.matchedOnly) && rows.length > w.idLimit) return { result: await writeInSlices(w, rows, driverOptions), written };
  // Past the limit the condition runs alone. The rows it reaches are the locked
  // ones; a row that came to match since the read is written without hooks, as
  // every predicate write did before.
  const bound = rows.length <= w.idLimit ? withinIds(w.ast, rows.map((row) => row.id)) : w.ast;
  return { result: await w.write(bound, driverOptions), written };
}

/** Write each group's rows with its own values: how many were written, or the first answer that is no count. */
async function writeGroups(w: PredicateWrite, groups: PredicateWriteGroup[], driverOptions: DriverOptions | undefined): Promise<unknown> {
  let count = 0;
  for (const group of groups) {
    const ast = group.expect ? holdingLinks(w.ast, group.expect) : w.ast;
    const answer = await writeInSlices({ ...w, ast, write: (reach, options) => w.write(reach, options, group) }, group.rows, driverOptions);
    if (typeof answer !== 'number') return answer;
    count += answer;
  }
  return count;
}

/** Write `rows` and no other, `idLimit` at a time: how many were written, or the first answer that is no count. */
async function writeInSlices(w: PredicateWrite, rows: Row[], driverOptions: DriverOptions | undefined): Promise<unknown> {
  let count = 0;
  for (let i = 0; i < rows.length; i += w.idLimit) {
    const answer = await w.write(withinIds(w.ast, rows.slice(i, i + w.idLimit).map((row) => row.id)), driverOptions);
    // Left for the caller's shape check.
    if (typeof answer !== 'number') return answer;
    count += answer;
  }
  return count;
}

/**
 * The write where no lock holds the rows. [#47876] They are read again first:
 * that closes the time the hooks took, and leaves the moment up to the
 * statement. A row that is not found any more stays as it was read, because the
 * count decides what was written.
 *
 * Where the caller needs foreign keys, this read takes them along in place of
 * the one `summary-moved-parent.ts` makes, which still makes its own where this
 * one finds no row. It covers every row the write reaches, and the write keeps
 * to the rows it found, as there. One row is written only if it still holds
 * those keys, as there too: where another save moved it since, it is read and
 * written once more.
 */
async function writeUnlocked(w: PredicateWrite, matched: Row[], target: QueryAST): Promise<PredicateWriteOutcome> {
  const { readAgain, noting, driverOptions } = w;
  if (!readAgain) return byCount(matched, await w.write(target, driverOptions));
  const notes = noting && noting.keys.length > 0 ? noting : undefined;
  const before = notes?.noted.length ?? 0;
  const read = async () => {
    const rows = await readAgain(notes ? target : reachOf(w.ast, matched, w.schema, w.idLimit), driverOptions);
    if (notes) notes.noted.length = before;
    noteKeys(w, rows);
    return rows;
  };
  const answer = (rows: Row[], result: unknown) => {
    const now = new Map(rows.map((row) => [String(row?.id), row]));
    return byCount(matched.map((row) => now.get(String(row.id)) ?? row), result);
  };
  let rows = await read();
  const reach = () => (notes ? reachOf(target, rows, w.schema, w.idLimit) : target);
  if (notes && rows.length === 1 && !w.standIn) {
    const links = Object.fromEntries(notes.keys.map((key) => [key, rows[0]![key] ?? null]));
    const result = await w.write(holdingLinks(reach(), links), driverOptions);
    if (result !== 0) return answer(rows, result);
    rows = await read();
  }
  return answer(rows, await w.write(reach(), driverOptions));
}

/** The keys alone: the rows themselves may go to the hooks, which may edit them. */
function noteKeys({ noting }: PredicateWrite, rows: Row[]): void {
  if (!noting || noting.keys.length === 0) return;
  const fields = ['id', ...noting.keys];
  for (const row of rows) noting.noted.push(Object.fromEntries(fields.map((key) => [key, row[key]])));
}

/** The rows the count accounts for. An answer that is no count is left for the caller's shape check. */
function byCount(matched: Row[], result: unknown): PredicateWriteOutcome {
  return { result, written: result === 0 ? [] : matched };
}

/**
 * `ast`, reaching none but `rows` where their ids can say so. The condition
 * runs alone past the ids one statement binds, for rows that carry no id, and
 * on a federated object, as in {@link writeMatchedRows}.
 */
export function reachOf(ast: QueryAST, rows: Row[], schema: unknown, idLimit: number): QueryAST {
  const byCondition = rows.length === 0 || rows.length > idLimit || isFederatedObject(schema)
    || rows.some((row) => row?.id === undefined || row?.id === null);
  return byCondition ? ast : withinIds(ast, rows.map((row) => row.id));
}

/** `ast`, reaching none but the rows that hold `links`. */
export function holdingLinks(ast: QueryAST, links: Readonly<Row>): QueryAST {
  const where = ast.where as Row | undefined | null;
  return { ...ast, where: where === undefined || where === null ? links : { $and: [where, links] } } as QueryAST;
}

/** `ast`, reaching none but the rows named. */
function withinIds(ast: QueryAST, ids: unknown[]): QueryAST {
  const where = ast.where as Row | undefined | null;
  const id = ids.length === 1 ? ids[0] : { $in: ids };
  if (where === undefined || where === null) return { ...ast, where: { id } } as QueryAST;
  // The caller already named this one row.
  if (ids.length === 1 && where.id === id) return ast;
  return { ...ast, where: { $and: [where, { id }] } } as QueryAST;
}
