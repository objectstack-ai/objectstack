// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43021] SQL Server's two instant types that are COARSER than the millisecond
 * a read presents, and the bounds a filter on one of them can use.
 *
 * `sql-driver-instant-grain.ts` compares a `Field.datetime` at the presented
 * millisecond: `[t, t + 1 ms)`, both bounds bound as text. SQL Server converts
 * that text to the COLUMN's type before it compares, and these two types round:
 *
 * | Type | Holds | A read presents |
 * |---|---|---|
 * | `datetime` | 300 values a second | `.000`, `.003`, `.007`, `.010`, … |
 * | `smalldatetime` | whole minutes | `:00.000` |
 *
 * So both bounds became the same value. Measured on SQL Server 2022: `$eq` with
 * a value just read found nothing, `$gt` returned the row it was read from, and
 * a cursor over 60 rows stayed on the first one for ever.
 *
 * ## The bounds
 *
 * Every value the column can hold is presented at a millisecond of its own, so
 * "at or after millisecond `t`" is "at or after the first value the column can
 * hold at or after `t`" ({@link firstHeldFrom}). That value is spelled as it is
 * presented, which SQL Server converts to exactly the value (all 1,000
 * milliseconds of a second measured), so nothing is rounded any more. A
 * millisecond the column cannot hold gives two equal bounds: no row is equal to
 * it, which is the answer.
 *
 * The statement is the one it always was, with other text in its parameters.
 * The column stays bare, and an index on it is used as before.
 *
 * ⛔ Not a cast of the bound to a finer type. SQL Server then compares the
 * column as that type, where the value presented as `.007` is `.0066667`, below
 * the bound that names it.
 *
 * ## Which columns
 *
 * The remote catalog says so, in the read `federatedInstants` already makes
 * (once per remote table and knex client). An author declares a `datetime`
 * field for every one of SQL Server's instant types, and a value is no evidence
 * of its column's. A table the catalog does not answer for keeps the
 * millisecond's own bounds, and the next statement asks again.
 */

import type { Knex } from 'knex';
import { temporalStorageForm } from '@objectstack/core';
import type { DriverOptions } from '@objectstack/spec/data';
import { isComposedReadableIds } from '@objectstack/spec/data';
import { readableIdsLeafObject } from './readable-ids-leaf-object.js';
import { federatedColumnTypes } from './sql-driver-instant-order-federated.js';

/** What one of the two types can hold, in milliseconds since the epoch. */
interface CoarseInstant {
  readonly first: number;
  readonly last: number;
  /** The first value at or after `ms`, as a read presents it. */
  readonly ceil: (ms: number) => number;
}

const MINUTE = 60_000;

const COARSE_INSTANTS: ReadonlyMap<string, CoarseInstant> = new Map([
  ['datetime', {
    first: Date.UTC(1753, 0, 1),
    last: Date.UTC(9999, 11, 31, 23, 59, 59, 997),
    ceil: (ms) => {
      // Three values in ten milliseconds, presented at 0, 3 and 7.
      const digit = ((ms % 10) + 10) % 10;
      return ms - digit + (digit === 0 ? 0 : digit <= 3 ? 3 : digit <= 7 ? 7 : 10);
    },
  }],
  ['smalldatetime', {
    first: Date.UTC(1900, 0, 1),
    last: Date.UTC(2079, 5, 6, 23, 59),
    ceil: (ms) => Math.ceil(ms / MINUTE) * MINUTE,
  }],
]);

/**
 * The objects whose table a filter compiles against, `object` first and then
 * the object of every composed `ReadableIds` leaf in `where`; none when no
 * comparand in it names an instant. A comparand of `id` is not asked, because
 * a numeric id reads as an instant too and a read by id needs no catalog.
 */
function objectsComparedByInstant(object: string, where: unknown): ReadonlySet<string> {
  const objects = new Set([object]);
  let named = false;
  const walk = (node: unknown, field?: string): void => {
    if (node === null || node === undefined) return;
    if (isComposedReadableIds(node)) {
      objects.add(readableIdsLeafObject(node));
      walk(node.scope);
    } else if (Array.isArray(node)) {
      for (const member of node) walk(member, field);
    } else if (typeof node === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(node))) {
      for (const [key, value] of Object.entries(node)) walk(value, key.startsWith('$') ? field : key);
    } else if (field !== 'id' && isInstant(node)) {
      named = true;
    }
  };
  walk(where);
  return named ? objects : new Set();
}

/** Whether the canonical form reads `value` as an instant, as the filter's lowering asks it. */
function isInstant(value: unknown): boolean {
  const canonical = temporalStorageForm(value, 'datetime');
  return typeof canonical === 'string' && !Number.isNaN(Date.parse(canonical));
}

/** Per knex client: the object → its remote columns of a coarse type. */
const coarseByClient = new WeakMap<object, Map<string, ReadonlyMap<string, CoarseInstant>>>();

/**
 * Learn which columns {@link coarseInstantColumn} answers for, before `where`
 * compiles: those of `object`, and of every object a scope inside `where`
 * compiles against. A no-op on every other dialect, and when `where` names no
 * instant. `options.transaction` is where the catalog is read, so a read inside
 * a transaction needs no second connection.
 */
export async function primeCoarseInstants(
  source: { getBuilder(object: string): Knex.QueryBuilder },
  object: string,
  where: unknown,
  options?: { readonly transaction?: unknown },
): Promise<void> {
  const { client } = source.getBuilder(object);
  if (client.dialect !== 'mssql') return;
  let known = coarseByClient.get(client);
  if (known === undefined) coarseByClient.set(client, (known = new Map()));
  for (const target of objectsComparedByInstant(object, where)) {
    // Asked each time: the reading is kept per remote table, so an object bound
    // to another table since is answered for the table it is bound to now.
    const types = await federatedColumnTypes(source.getBuilder(target), 'mssql', options as DriverOptions | undefined);
    const coarse = new Map<string, CoarseInstant>();
    for (const [column, type] of types) {
      const instant = COARSE_INSTANTS.get(type.name);
      if (instant !== undefined) coarse.set(column, instant);
    }
    known.set(target, coarse);
  }
}

/** What `column` of `object`'s remote table can hold, when {@link primeCoarseInstants} found it coarse. */
export function coarseInstantColumn(client: object, object: string | null, column: string): CoarseInstant | undefined {
  return object === null ? undefined : coarseByClient.get(client)?.get(object)?.get(column);
}

/**
 * The first value a `coarse` column can hold at or after `instant` (canonical
 * text, as the answer is), or `null` when it holds none.
 */
export function firstHeldFrom(coarse: CoarseInstant, instant: string): string | null {
  const held = Math.max(coarse.first, coarse.ceil(Date.parse(instant)));
  return held > coarse.last ? null : new Date(held).toISOString();
}
