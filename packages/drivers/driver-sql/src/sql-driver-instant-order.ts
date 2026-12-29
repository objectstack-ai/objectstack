// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42844] `find`'s ORDER BY on a `Field.datetime` column, at the grain a read
 * PRESENTS: the millisecond. PostgreSQL here; SQL Server and Oracle, with
 * their own statement, in `sql-driver-instant-order-federated.ts` [#42900].
 *
 * ## Why
 *
 * A filter on an instant compares at the millisecond on every dialect (ruling
 * 7838010433 「都按显示的毫秒比」, `sql-driver-instant-grain.ts`), and a cursor is
 * built from the millisecond a read presented. PostgreSQL stores the
 * microsecond, so an ORDER BY on the stored value sorts the rows of one
 * millisecond by digits no caller can see, and the cursor's tie-breaker
 * (`updated_at = t AND id > x`) then skips some of them and repeats others: a
 * page walk by `updated_at, id` answered 59 of 120 rows at page size 1.
 * Ordered by (millisecond, the remaining keys), the walk and the filter agree.
 * It holds for every ordered read, the first page included: a page that is
 * ordered differently from the next one is where the walk breaks.
 *
 * MySQL's `DATETIME(3)` and SQLite's canonical text store the millisecond
 * itself: nothing here runs for them and their SQL does not change.
 *
 * ## Why not just `ORDER BY date_trunc(…)`
 *
 * No index orders by that expression, so every page sorts the whole filtered
 * set, `(created_at, id)`, the default list order's index (#33695), included:
 * 1M rows, first page, 0.05 ms before and 150 ms after. So a page whose FIRST
 * key is an instant is cut in two steps (N = offset + limit):
 *
 * ```sql
 * WITH bound AS (SELECT <ms(k)> AS v FROM t WHERE <where> ORDER BY k LIMIT 1 OFFSET N - 1)
 * SELECT … FROM (
 *   (SELECT * FROM t WHERE <where> AND k <= <the end of v's millisecond> ORDER BY <ms(k)>, <rest> LIMIT N)
 *   UNION ALL
 *   (SELECT * FROM t WHERE <where> AND k IS NULL ORDER BY <rest> LIMIT N)
 * ) page ORDER BY <ms(k)>, <rest> LIMIT … OFFSET …
 * ```
 *
 * - **`bound`** walks the stored order, so it uses the index. Truncation never
 *   reverses two instants, so the N-th row's millisecond is the same in either
 *   order, and every row of the page lies at or before it.
 * - **The two arms** split the rows with a value from those without. As one
 *   `k <= v OR k IS NULL` the planner combined bitmaps and read the tenant's
 *   whole index range (12 ms where this reads 0.3 ms). Ascending, NULLs come
 *   last, and the NULL arm runs only when `bound` found no N-th value;
 *   descending they come first and the arm always runs.
 * - **`<where>` is one builder, cloned.** The tenant wall and the read's final
 *   filter are in all three: a `bound` over other rows would cut the page
 *   short.
 * - **The range is written with both ends** (`'-infinity'` / `'infinity'`):
 *   the planner estimates a one-sided comparison with an unknown value at a
 *   third of the table and leaves the index.
 *
 * With no index to use, the filter is evaluated up to three times instead of
 * once. The plain expression order is used where the cut cannot help or cannot
 * be written: no `limit`, a first key that is not an instant (an index on it
 * still presorts), a latest-per read, a row lock (`FOR UPDATE` is refused
 * over a UNION), and a filter with so many values that the cut would pass the
 * parameters one statement may carry ({@link MAX_PARAMETERS}).
 *
 * ## Which columns
 *
 * A declared `datetime` whose COLUMN is `timestamptz` or `timestamp`, by the
 * catalog reading `fixed-read-leaf-key-type.ts` takes once per table. A field
 * retyped to `datetime` keeps its old text column, on which `date_trunc` does
 * not exist; it, and a table the catalog did not answer for, keep the stored
 * order they had.
 *
 * A column retyped by DDL this process did not run is met both ways, without a
 * restart. A cached reading is trusted only while it says "instant": a declared
 * `datetime` cached as anything else is read again on each ordered read (one
 * catalog query, on a column that already disagrees with its declaration), so
 * the read after a migration to `timestamptz` is ordered here. A column cached
 * as an instant and since turned into text makes PostgreSQL refuse
 * `date_trunc` (42883): {@link instantColumnsRetyped} reads the type again
 * and `find` runs once more in the stored order; inside a caller's transaction,
 * which that refusal aborted, the error stands and the next read is right.
 */

import type { Knex } from 'knex';
import type { DriverOptions } from '@objectstack/spec/data';
import { markColumnBaseTypesStale, primeColumnBaseTypes, primedColumnBaseType } from './fixed-read-leaf-key-type.js';
import {
  federatedInstantPage, federatedInstants, federatedWindow, forgetFederatedInstants, isFederatedInstantDialect, overColumn,
  saysNotAnInstant,
} from './sql-driver-instant-order-federated.js';
import { MSSQL_MAX_REQUEST_PARAMETERS } from './sql-driver-in-list-ceiling.js';
import { orderByKey } from './sql-driver-option-order.js';
import type { SqlDriver } from './sql-driver.js';

/** One ORDER BY key: the declared field, its physical column, its direction. */
export interface InstantOrderKey {
  readonly field: string;
  readonly column: string;
  readonly direction: 'asc' | 'desc';
  /** [#43735] The declared codes to order by, in place of the stored value (`sql-driver-option-order.ts`). */
  readonly codes?: readonly string[];
  /** [#46607] Whether the column is JSON-stored: PostgreSQL orders it by its text (`sql-driver-option-order.ts`). */
  readonly storedJson?: boolean;
}

/** A column stored finer than a read presents it: the SQL of its presented millisecond, each `??` the column. */
export interface PresentedInstant {
  readonly sql: string;
}

/** The columns to order at the presented millisecond, by physical name. */
export type PresentedInstants = ReadonlyMap<string, PresentedInstant>;

/** What {@link presentedInstantColumns} reads off the driver. */
export interface InstantOrderHost {
  getBuilder: SqlDriver['getBuilder'];
  temporalFieldKind: SqlDriver['temporalFieldKind'];
}

/** The base types that store an instant finer than the millisecond a read presents. */
const FINER_THAN_PRESENTED = new Set(['pg_catalog.timestamptz', 'pg_catalog.timestamp']);

const NONE: PresentedInstants = new Map();

const PRESENTED: PresentedInstant = { sql: `date_trunc('milliseconds', ??)` };

/**
 * The columns among `keys` to order at the presented millisecond: none on
 * SQLite and MySQL, and no statement is sent for a read that orders by no
 * declared `datetime`.
 */
export async function presentedInstantColumns(
  host: InstantOrderHost,
  object: string,
  keys: readonly InstantOrderKey[],
  options?: DriverOptions,
): Promise<PresentedInstants> {
  const declared = keys.filter((key) => host.temporalFieldKind(object, key.field) === 'datetime');
  if (declared.length === 0) return NONE;
  const table = host.getBuilder(object);
  const { dialect } = table.client;
  if (isFederatedInstantDialect(dialect)) return among(declared, await federatedInstants(table, dialect, options));
  if (dialect !== 'postgresql') return NONE;
  const isInstant = (column: string): boolean => {
    const type = primedColumnBaseType(host, object, column, options?.transaction);
    return type !== undefined && FINER_THAN_PRESENTED.has(`${type.schema}.${type.type}`);
  };
  const fresh = await primeColumnBaseTypes(host, object, options);
  if (!fresh && !declared.every(({ column }) => isInstant(column))) {
    markColumnBaseTypesStale(host, object);
    await primeColumnBaseTypes(host, object, options);
  }
  return new Map(declared.filter(({ column }) => isInstant(column)).map(({ column }) => [column, PRESENTED]));
}

function among(keys: readonly InstantOrderKey[], instants: PresentedInstants): PresentedInstants {
  return new Map([...instants].filter(([column]) => keys.some((key) => key.column === column)));
}

/** PostgreSQL's `undefined_function`: `date_trunc(unknown, text)` among others. */
const UNDEFINED_FUNCTION = '42883';

/**
 * Whether `error` came from ordering a column at the presented millisecond
 * that is no longer an instant column, so the same read compiles differently
 * now. The reading such an error casts doubt on is always marked for a re-read.
 */
export async function instantColumnsRetyped(
  host: InstantOrderHost,
  object: string,
  keys: readonly InstantOrderKey[],
  ordered: PresentedInstants,
  error: unknown,
  options?: DriverOptions,
): Promise<boolean> {
  if (ordered.size === 0) return false;
  const table = host.getBuilder(object);
  if (isFederatedInstantDialect(table.client.dialect)) {
    if (!saysNotAnInstant(error)) return false;
    forgetFederatedInstants(table);
    // SQL Server rolls the caller's transaction back on this error: a second
    // read would run outside it.
    if (options?.transaction) return false;
    const read = await federatedInstants(table, table.client.dialect, options);
    return [...ordered.keys()].some((column) => !read.has(column));
  }
  if ((error as { code?: unknown } | null)?.code !== UNDEFINED_FUNCTION) return false;
  markColumnBaseTypesStale(host, object);
  if (options?.transaction) return false;
  const now = await presentedInstantColumns(host, object, keys, options);
  return [...ordered.keys()].some((column) => !now.has(column));
}

/**
 * The most parameters one statement may carry, by dialect; each measured on a
 * live server, one more being refused. SQL Server's protocol call spends two of
 * its {@link MSSQL_MAX_REQUEST_PARAMETERS} on the statement itself.
 */
const MAX_PARAMETERS: Readonly<Record<string, number>> = {
  mssql: MSSQL_MAX_REQUEST_PARAMETERS - 2,
  oracle: 65_535,
  postgresql: 65_535,
};

/** The parameters the cut adds to the filter's own, at most: row counts and the window. */
const CUT_PARAMETERS = 6;

/**
 * Whether the cut fits one statement: PostgreSQL's repeats the filter of `read`
 * three times, the federated one does not, and both order by `keys` three times.
 */
function cutFits(read: Knex.QueryBuilder, keys: readonly InstantOrderKey[]): boolean {
  const { dialect } = read.client;
  const copies = isFederatedInstantDialect(dialect) ? 1 : 3;
  const codes = keys.reduce((n, key) => n + (key.codes?.length ?? 0), 0);
  return copies * read.clone().toSQL().bindings.length + 3 * codes + CUT_PARAMETERS <= MAX_PARAMETERS[dialect];
}

const BOUND = '__os_instant_bound';
const BOUND_VALUE = '__os_instant';
const PAGE = '__os_instant_page';

/**
 * Order and page `read` (scoped and filtered; no select, order or window yet)
 * by `keys`, the `instants` among them at the presented millisecond. Returns
 * the builder to select from, `read` itself or the statement in the module
 * head around clones of it. `wholeRead` asks for the plain expression order.
 */
export function orderAtPresentedInstant(
  knex: Knex,
  read: Knex.QueryBuilder,
  keys: readonly InstantOrderKey[],
  instants: PresentedInstants,
  window: { readonly limit?: number; readonly offset?: number },
  wholeRead: boolean,
  options?: DriverOptions,
): Knex.QueryBuilder {
  const order = (builder: Knex.QueryBuilder, by: readonly InstantOrderKey[]): Knex.QueryBuilder => {
    for (const key of by) {
      const instant = instants.get(key.column);
      if (instant !== undefined) builder.orderByRaw(overColumn(knex, instant.sql, key.column, ` ${key.direction}`));
      else orderByKey(builder, key);
    }
    return builder;
  };
  const { dialect } = read.client;
  const paged = (builder: Knex.QueryBuilder): Knex.QueryBuilder => {
    if (isFederatedInstantDialect(dialect)) return federatedWindow(builder, dialect, window.limit, window.offset);
    if (window.offset !== undefined) builder.offset(window.offset);
    if (window.limit !== undefined) builder.limit(window.limit);
    return builder;
  };

  const [first, ...rest] = keys;
  const reach = Number(window.offset ?? 0) + Number(window.limit);
  const instant = instants.get(first.column);
  if (wholeRead || instant === undefined || !Number.isSafeInteger(reach) || !(Number(window.limit) >= 1) || !cutFits(read, keys)) {
    return paged(order(read, keys));
  }

  if (isFederatedInstantDialect(dialect)) {
    const page = federatedInstantPage(knex, read, dialect, keys, instant, reach, order);
    if (options?.transaction) page.transacting(options.transaction as Knex.Transaction);
    return paged(order(page, keys));
  }

  const { column, direction } = first;
  const ascending = direction === 'asc';
  // No N-th row: every row is within reach. An N-th row with no value: descending,
  // only rows with no value are (they come first); ascending, every value is.
  const bound = read.clone()
    .select(knex.raw(ascending ? `${PRESENTED.sql} as ??` : `coalesce(${PRESENTED.sql}, 'infinity') as ??`, [column, BOUND_VALUE]))
    .orderBy(column, direction).limit(1).offset(reach - 1);
  const v = knex.raw('(select ?? from ??)', [BOUND_VALUE, BOUND]);
  const valued = read.clone().select('*').whereRaw(
    ascending
      ? `?? >= '-infinity' and ?? <= coalesce(?, 'infinity') + interval '999 microseconds'`
      : `?? <= 'infinity' and ?? >= coalesce(?, '-infinity')`,
    [column, column, v],
  );
  const unvalued = read.clone().select('*').whereNull(column);
  if (ascending) unvalued.whereRaw('? is null', [v]);

  const page = knex.queryBuilder()
    .with(BOUND, bound)
    .from(knex.queryBuilder().unionAll([order(valued, keys).limit(reach), order(unvalued, rest).limit(reach)], true).as(PAGE));
  if (options?.transaction) page.transacting(options.transaction as Knex.Transaction);
  return paged(order(page, keys));
}
