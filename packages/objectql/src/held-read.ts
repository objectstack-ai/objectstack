// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A read that holds its records: `lockRows` on `find` / `findOne`
 * (`ReadLockOptions` in `@objectstack/spec/contracts`, whose docblock is the
 * contract). Another transaction that writes a held record waits until this
 * transaction ends, and nothing is written.
 *
 * Until this existed an app that needed "nobody changes this order while I
 * count it" sent an empty update, which ran the update hooks and moved the
 * audit columns.
 *
 * ## How one call runs
 *
 * 1. {@link holdRecords} refuses what cannot hold, before anything is read.
 * 2. It learns which records the call is about. A condition that names them by
 *    id says so; otherwise the caller's own query is read for its ids, in its
 *    own order and paging, unlocked.
 * 3. It runs the caller's query again over those ids, marked with them
 *    ({@link RecordHold}). That read passes the ordinary door, so the
 *    middleware chain scopes it to what the caller may read, and an enforcement
 *    layer refuses it for a record the caller may not edit
 *    (`OperationContext.recordHold`).
 * 4. At the driver, {@link findHeld} locks several records in id order first,
 *    then reads them in the caller's order. One record takes one statement.
 *
 * ## Why the lock is its own statement in id order
 *
 * A database locks rows in the order the statement visits them. Two
 * transactions that hold the same records in opposite orders deadlock: on
 * PostgreSQL 16, two reads of the same 100 rows ordered by id and by name did
 * so 10 times out of 10, and never when both were ordered by id. The predicate
 * writes lock in id order too (`predicate-write-rows.ts`).
 *
 * The read after it carries the lock as well. It waits for nothing, and on
 * MySQL's default isolation level only a locking read answers the current
 * values; a plain one would answer those of the transaction's first read.
 */

import type { DriverOptions, EngineQueryOptions, FilterCondition, QueryAST } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { IDataDriver } from '@objectstack/core';
import { ObjectQLStatics as ObjectQL } from './engine.js';
import type { FindHost } from './engine-find.js';
import { mergeReadContext, type EngineReadOptions } from './engine-top-level.js';
import { isFederatedObject } from './federated-object.js';
import { latestPerRequestOf } from './latest-per.js';
import { LockRowsRefusedError } from './lock-rows-refusal-error.js';
import { RELATION_SCOPE_PLAN } from './relation-semi-join.js';

/** The records one held read is about: every one it answers is among them. */
export interface RecordHold {
  readonly ids: readonly (string | number)[];
}

/** Carries the {@link RecordHold} from {@link holdRecords} to the read it runs. Not exported: no caller can name its own. */
const RECORD_HOLD: unique symbol = Symbol('objectstack.objectql.recordHold');

/** The hold a read was marked with, when {@link holdRecords} runs it. */
export function recordHoldOf(options: EngineReadOptions | undefined): RecordHold | undefined {
  return (options as { [RECORD_HOLD]?: RecordHold } | undefined)?.[RECORD_HOLD];
}

/** Does this repository query carry the key? `null` withdraws it, as it does every query key. */
export function asksToHold(query: unknown): boolean {
  return (query as { lockRows?: unknown } | null | undefined)?.lockRows != null;
}

/** A repository query that carries `lockRows`, as the engine's own two arguments: the key is a read option, never a query key. The query is taken by name, as the repository takes every other. */
export function heldReadArguments(
  query: Record<string, unknown>,
  context: ExecutionContext,
): [query: EngineQueryOptions, options: EngineReadOptions] {
  const { lockRows, ...rest } = query;
  return [{ ...Object.fromEntries(Object.entries(rest)), context } as EngineQueryOptions, { lockRows: lockRows as boolean }];
}

/** Run a read whose options carry `lockRows`. Answers the held records; `findOne`'s one record as the only entry. */
export async function holdRecords(
  this: Pick<FindHost, '_registry' | 'buildDriverOptions' | 'facade' | 'getDriver'>,
  object: string,
  verb: 'find' | 'findOne',
  query: EngineQueryOptions | undefined,
  options: EngineReadOptions,
): Promise<any[]> {
  const { lockRows, ...plain } = options;
  const read = async (q: EngineQueryOptions, o: EngineReadOptions): Promise<any[]> => {
    if (verb === 'find') return this.facade.find(object, q, o);
    const record = await this.facade.findOne(object, q, o);
    return record === null ? [] : [record];
  };
  if (lockRows === false) return read(query ?? {}, plain);
  if (lockRows !== true) {
    throw new Error(`${verb}('${object}') option 'lockRows' must be a boolean: true holds the records this read answers.`);
  }
  if (latestPerRequestOf(options) !== undefined || (options as { [RELATION_SCOPE_PLAN]?: unknown })[RELATION_SCOPE_PLAN] !== undefined) {
    throw new Error(`${verb}('${object}'): a read the engine plans itself cannot hold its records.`);
  }

  const context = mergeReadContext(query?.context, options.context);
  const own = (query as DriverOptions | undefined)?.transaction;
  const driver = this.getDriver(object);
  const covered = own != null || (!isFederatedObject(this._registry.getObject(object)) && this.facade.canRequireTransaction(object));
  if (driver?.supports?.lockRows === true && !covered) {
    throw new LockRowsRefusedError(object, 'uncovered-datasource', driver.name);
  }
  // Throws where no transaction reaches the driver, or it cannot lock.
  this.buildDriverOptions(object, context, { lockRows: true, ...(own != null && { transaction: own }) });

  const { limit, offset, ...unpaged } = query ?? {};
  const cap = ObjectQL.REFERENCE_PROBE_BATCH;
  let ids = namedIds(query?.where);
  if (ids === undefined || (verb === 'findOne' ? ids.length > 1 : limit != null || offset != null)) {
    const { expand: _expand, fields: _fields, ...selection } = query ?? {};
    const rows = await read({
      ...selection,
      fields: ['id'],
      ...(verb === 'find' && { limit: Math.min(limit ?? cap + 1, cap + 1) }),
    }, plain);
    ids = rows.map((row) => row?.id).filter((id) => id !== undefined && id !== null);
  }
  if (ids.length === 0) return [];
  if (ids.length > cap) {
    throw Object.assign(
      new Error(
        `${verb}('${object}') with lockRows holds at most ${cap} records, and this query selects more. `
        + 'None was held. Narrow the condition, or hold them in smaller parts.',
      ),
      { code: 'VALIDATION_ERROR', status: 400 },
    );
  }
  return read(
    { ...unpaged, where: withinIds(query?.where, ids) },
    { ...plain, [RECORD_HOLD]: { ids } } as EngineReadOptions,
  );
}

/** The driver bag of a held read, with the lock asked for. Any other read's bag is handed back as it came. */
export function withRowLock(bag: unknown, hold: RecordHold | undefined): any {
  return hold === undefined ? bag : { ...(bag as object | undefined), lockRows: true };
}

/** The driver call of a held read: `driverOptions` carries the lock and the transaction ({@link withRowLock}). */
export async function findHeld(
  driver: IDataDriver,
  object: string,
  ast: QueryAST,
  driverOptions: DriverOptions | undefined,
  hold: RecordHold,
): Promise<any[]> {
  if (hold.ids.length === 1) return driver.find(object, ast, driverOptions);
  const held = await driver.find(
    object,
    { object: ast.object, where: ast.where, fields: ['id'], orderBy: [{ field: 'id', order: 'asc' }] } as QueryAST,
    driverOptions,
  );
  if (held.length === 0) return [];
  // Over the held ids only: a record that comes to match in between is not locked out of order.
  const ids = held.map((row) => row.id as string | number);
  return driver.find(object, { ...ast, where: withinIds(ast.where, ids) }, driverOptions);
}

/** The ids a condition names outright, when it does: `{ id }`, `{ id: { $eq } }` or `{ id: { $in } }`, beside any other term. */
function namedIds(where: unknown): (string | number)[] | undefined {
  const id = (where as { id?: unknown } | null | undefined)?.id;
  const isId = (value: unknown): value is string | number => typeof value === 'string' || typeof value === 'number';
  if (isId(id)) return [id];
  if (id === null || typeof id !== 'object' || Object.keys(id).length !== 1) return undefined;
  const { $eq, $in } = id as { $eq?: unknown; $in?: unknown };
  if (isId($eq)) return [$eq];
  return Array.isArray($in) && $in.every(isId) ? [...new Set($in)] : undefined;
}

/** `where`, reaching none but `ids`. A condition that already names the one id stays as it is. */
function withinIds(where: unknown, ids: readonly (string | number)[]): FilterCondition {
  const id = ids.length === 1 ? ids[0] : { $in: [...ids] };
  if (where === undefined || where === null) return { id } as FilterCondition;
  if (ids.length === 1 && (where as { id?: unknown }).id === id) return where as FilterCondition;
  return { $and: [where, { id }] } as FilterCondition;
}
