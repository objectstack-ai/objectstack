// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42900] The instant order of `sql-driver-instant-order.ts` on the two
 * federation-only dialects, SQL Server and Oracle: which columns store an
 * instant finer than the millisecond a read presents, how the presented
 * millisecond is written, and the statement that cuts a page to it.
 *
 * Both databases store finer than the millisecond when the remote schema says
 * so (`datetime2(7)`, `TIMESTAMP(6)`), the filter compares at the millisecond
 * (ruling 7838010433), so an ORDER BY on the stored value skips and repeats the
 * rows of one millisecond exactly as PostgreSQL did.
 *
 * ## The presented millisecond
 *
 * - **SQL Server** subtracts the part below the millisecond with `DATEADD(ns, …)`,
 *   which every release that has `OFFSET … FETCH` has. `DATETRUNC` is newer
 *   than that, and `CAST(… AS datetime2(3))` rounds.
 * - **Oracle** subtracts it as an interval, for the same reason: `TRUNC` stops
 *   at the second and a `CAST` to `TIMESTAMP(3)` rounds. A `TIMESTAMP WITH TIME
 *   ZONE` is read through `SYS_EXTRACT_UTC` everywhere: Oracle orders and
 *   indexes such a column by that value, so an index on it serves the page.
 *
 * ## The statement (N = offset + limit), ascending
 *
 * ```sql
 * WITH read AS (SELECT * FROM t WHERE <where>),
 *      bound AS (SELECT <end of the millisecond of max(k)> AS v, count(k) AS n
 *                  FROM (<the first N values of k in read, in the stored order>))
 * SELECT … FROM (
 *   <first N by <ms(k)>, <rest> of (read WHERE k <= v, walked in the order of k>
 *   UNION ALL
 *   <first N by <rest> of read WHERE k IS NULL>
 * ) page ORDER BY <ms(k)>, <rest> OFFSET … FETCH …
 * ```
 *
 * It cuts what PostgreSQL's does, by the same argument. It is written in
 * another way because these planners do other things with it, each measured on
 * 1M rows:
 *
 * - **`read` holds the filter once.** Both planners put a named query back into
 *   each place that names it (Oracle is told to), so each still seeks on the
 *   filter, and its values are bound once: SQL Server takes 2,098 parameters
 *   in a statement, and three copies of a filter over a related record, which
 *   is lowered to a list of up to 1,000 ids, pass that.
 * - **`bound` is an aggregate**, so it always has one row, and needs no "beyond
 *   every instant" literal: with fewer than N rows `max(k)` is the last of
 *   them all, and with N NULLs first `v` is NULL and no valued row is read.
 * - **The walk.** Neither planner knows `v`, guesses that the range holds a
 *   large share of the table, and scans the table instead of the index (SQL
 *   Server: 460 ms, slower than the plain expression order's 110 ms). The rows
 *   up to `v` are therefore asked for in the stored order under a row count
 *   that is unlimited in fact and unknown to the planner, which it plans as a
 *   short read: the index is walked and the read ends at `v` (2 ms).
 * - **SQL Server reads `bound` once, through `CROSS APPLY`.** It has no
 *   materialised CTE: every reference runs it again.
 * - **SQL Server is given `v` as a one-row `VALUES`.** Written bare next to a
 *   filter that bounds the same side (`k >= ?`, newest first: "the last 30
 *   days"), it seeks to the filter's bound alone and reads everything the
 *   filter admits (150 ms; 6 ms as written here).
 * - **Oracle reads it as an inlined CTE.** Materialised, its own plan loses the
 *   index as soon as the read has a filter (75 ms against 1.5 ms). ⛔ Not
 *   `CROSS APPLY` there: `bound` is then a name resolved several query blocks
 *   up, measured on one release only, and an unresolved name is what `find`'s
 *   recovery ladder answers by dropping the sort.
 *
 * NULLs sort first ascending on SQL Server and last on Oracle, and the other
 * way round descending. Where they come first their arm always runs; where they
 * come last it runs only when the first N rows did not all have a value.
 *
 * ## Which columns
 *
 * A declared `datetime` whose remote column keeps more than three fractional
 * digits, by one catalog read per remote table and knex client. DDL made on
 * the remote system is not observable here (as with the other catalog primes
 * of these dialects), except where the statement fails on it (see
 * `instantColumnsRetyped`) and before a value is refused for a uuid column of
 * SQL Server ({@link federatedColumnTypes}, `maxAge`). A table the catalog does not answer for keeps the
 * stored order, and the next read asks again.
 */

import type { Knex } from 'knex';
import { mssqlWindow } from '@objectstack/core';
import type { DriverOptions } from '@objectstack/spec/data';
import type { InstantOrderKey, PresentedInstant } from './sql-driver-instant-order.js';

/** The dialects this module writes the instant order for, by knex's `client.dialect`. */
export type FederatedInstantDialect = 'mssql' | 'oracle';

export function isFederatedInstantDialect(dialect: unknown): dialect is FederatedInstantDialect {
  return dialect === 'mssql' || dialect === 'oracle';
}

/** One remote column's SQL: every `??` is the column (or, in `lastOfMillisecond`, its aggregate's argument). */
interface FederatedInstant extends PresentedInstant {
  /** The value the column is ordered and compared by. */
  readonly key: string;
  /** The last value the column can hold in the millisecond of `max(k)`; `k` is the bound's own column. */
  readonly last: string;
  /** The first value in the millisecond of `min(k)`. */
  readonly first: string;
}

/** `below(x)`: the nanoseconds of `x` past its millisecond. */
const mssqlBelow = (x: string): string => `(datepart(nanosecond, ${x}) % 1000000)`;
const oracleBelow = (x: string): string => `numtodsinterval(mod(extract(second from ${x}), 0.001), 'SECOND')`;

/** The digits both catalogs count: `datetime2(7)` has 7, `TIMESTAMP(6)` has 6. */
const PRESENTED_DIGITS = 3;

function mssqlInstant(digits: number): FederatedInstant {
  // The step between two values of the column, so that the last value of a
  // millisecond is one the column's own type can spell: DATEADD answers in that
  // type, and rounding up would overflow on the last representable instant.
  const lastBelow = 1_000_000 - 10 ** (9 - digits);
  return {
    key: '??',
    sql: `dateadd(nanosecond, -${mssqlBelow('??')}, ??)`,
    last: `dateadd(nanosecond, ${lastBelow} - ${mssqlBelow('max(??)')}, max(??))`,
    first: `dateadd(nanosecond, -${mssqlBelow('min(??)')}, min(??))`,
  };
}

function oracleInstant(zoned: boolean): FederatedInstant {
  const key = zoned ? 'sys_extract_utc(??)' : '??';
  return {
    key,
    sql: `(${key} - ${oracleBelow(key)})`,
    last: `(max(??) - ${oracleBelow('max(??)')} + interval '0.000999999' second(0, 9))`,
    first: `(min(??) - ${oracleBelow('min(??)')})`,
  };
}

/** A knex builder's table, as `getBuilder` addressed it. */
type AddressedBuilder = Knex.QueryBuilder & { _single?: { table?: unknown; schema?: unknown } };

/** A remote column's type by its catalog name, and its scale: the digits of a second, or of a decimal, after the point. */
export interface FederatedColumnType {
  readonly name: string;
  readonly digits: number;
  /** [#46598] The digits a number keeps in all; `undefined` when the catalog states none. */
  readonly precision?: number;
  /** [#46598] The bytes a text or a binary column holds; `undefined` for another type, and for one with no limit of its own. */
  readonly bytes?: number;
}

/** What one catalog read of a remote table says: every column's type, and those finer than the presented millisecond. */
interface TableReading {
  /** [#46598] When the catalog was last asked for it, in milliseconds. */
  askedAt: number;
  readonly types: ReadonlyMap<string, FederatedColumnType>;
  readonly instants: ReadonlyMap<string, FederatedInstant>;
}

/** Per knex client: the remote table's key → its reading. */
const readingsByClient = new WeakMap<object, Map<string, TableReading>>();

function addressOf(builder: Knex.QueryBuilder): { table: string; schema: string | undefined; key: string } | undefined {
  const { table, schema: named } = (builder as AddressedBuilder)._single ?? {};
  if (typeof table !== 'string') return undefined;
  const schema = typeof named === 'string' ? named : undefined;
  return { table, schema, key: JSON.stringify([schema ?? null, table]) };
}

/**
 * The columns of `table` (a builder over the remote table, nothing else on it)
 * that store an instant finer than the presented millisecond, read from the
 * catalog once, until {@link forgetFederatedInstants}. On the caller's
 * transaction when there is one: a read on the pool would wait for a schema
 * change that transaction holds.
 */
export async function federatedInstants(
  table: Knex.QueryBuilder,
  dialect: FederatedInstantDialect,
  options: DriverOptions | undefined,
): Promise<ReadonlyMap<string, FederatedInstant>> {
  return (await tableReading(table, dialect, options))?.instants ?? new Map();
}

/**
 * [#43021] The type of every column of `table`, from the same catalog read; none
 * when the catalog does not answer. [#46598] A reading that is `maxAge`
 * milliseconds old, or older, is made again first; it is replaced only when the
 * catalog answers, so a statement that is on its way keeps the one it read.
 */
export async function federatedColumnTypes(
  table: Knex.QueryBuilder,
  dialect: FederatedInstantDialect,
  options: DriverOptions | undefined,
  maxAge?: number,
): Promise<ReadonlyMap<string, FederatedColumnType>> {
  return (await tableReading(table, dialect, options, maxAge))?.types ?? new Map();
}

/**
 * [#46598] What {@link federatedColumnTypes} last answered for `table`, without
 * a catalog read: a write that SQL Server refused has ended its transaction, so
 * nothing can be asked there any more. None when the types were never read.
 */
export function heldColumnTypes(table: Knex.QueryBuilder): ReadonlyMap<string, FederatedColumnType> | undefined {
  const address = addressOf(table);
  return address === undefined ? undefined : readingsByClient.get(table.client)?.get(address.key)?.types;
}

async function tableReading(
  table: Knex.QueryBuilder,
  dialect: FederatedInstantDialect,
  options: DriverOptions | undefined,
  maxAge = Infinity,
): Promise<TableReading | undefined> {
  const address = addressOf(table);
  if (address === undefined) return undefined;
  const { client } = table;
  let known = readingsByClient.get(client);
  if (known === undefined) readingsByClient.set(client, (known = new Map()));
  const cached = known.get(address.key);
  if (cached !== undefined) {
    if (Date.now() - cached.askedAt < maxAge) return cached;
    // Set before the question, so a catalog that does not answer is not asked by every caller.
    cached.askedAt = Date.now();
  }
  try {
    const columns = dialect === 'mssql' ? mssqlColumnsRead(table) : oracleColumnsRead(client, address.table, address.schema);
    if (options?.transaction) columns.transacting(options.transaction as Knex.Transaction);
    const rows = (await columns) as unknown as RemoteColumn[];
    if (!Array.isArray(rows) || rows.length === 0) return cached;
    const types = new Map<string, FederatedColumnType>();
    const instants = new Map<string, FederatedInstant>();
    for (const row of rows) {
      types.set(row.column_name, {
        name: row.type_name,
        digits: Number(row.digits),
        ...(row.total_digits == null || Number(row.total_digits) === 0 ? {} : { precision: Number(row.total_digits) }),
        ...(row.byte_length == null || Number(row.byte_length) <= 0 ? {} : { bytes: Number(row.byte_length) }),
      });
      const instant = dialect === 'mssql' ? mssqlColumnInstant(row) : oracleColumnInstant(row);
      if (instant !== undefined) instants.set(row.column_name, instant);
    }
    const reading = { askedAt: Date.now(), types, instants };
    known.set(address.key, reading);
    return reading;
  } catch {
    // A catalog that cannot be read records nothing: this read keeps the
    // stored order it always had, and the next one asks again. A reading that
    // was to be made again stays.
    return cached;
  }
}

/** Drop the reading {@link federatedInstants} keeps for `table`: the next one asks the catalog. */
export function forgetFederatedInstants(table: Knex.QueryBuilder): void {
  const address = addressOf(table);
  if (address !== undefined) readingsByClient.get(table.client)?.delete(address.key);
}

interface RemoteColumn {
  column_name: string;
  type_name: string;
  digits: number | null;
  /** Absent where a stand-in catalog states neither. */
  total_digits?: number | null;
  byte_length?: number | null;
}

/**
 * The columns `select *` answers over the table, as SQL Server itself describes
 * them: a view and a synonym are described like a table.
 */
function mssqlColumnsRead(table: Knex.QueryBuilder): Knex.Raw {
  const { sql } = table.clone().select('*').toSQL();
  return table.client.raw(
    `select r.name as column_name, type_name(r.system_type_id) as type_name, r.scale as digits,
            r.precision as total_digits, r.max_length as byte_length
       from sys.dm_exec_describe_first_result_set(?, null, 0) r where r.name is not null`,
    [sql],
  );
}

function mssqlColumnInstant({ type_name: type, digits }: RemoteColumn): FederatedInstant | undefined {
  if (type !== 'datetime2' && type !== 'datetimeoffset') return undefined;
  return Number(digits) > PRESENTED_DIGITS ? mssqlInstant(Number(digits)) : undefined;
}

/**
 * The columns of the table, or of the one a synonym of that name stands for
 * (the caller's own first, then a public one), addressed as
 * `oracleRawUuidColumns` addresses it.
 */
function oracleColumnsRead(client: Knex.Client, remoteTable: string, remoteSchema: string | undefined): Knex.Raw {
  const dot = remoteSchema === undefined ? remoteTable.indexOf('.') : -1;
  const owner = dot < 0 ? remoteSchema ?? null : remoteTable.slice(0, dot);
  const table = remoteTable.slice(dot + 1);
  return client.raw(
    `with named as (select coalesce(?, sys_context('USERENV', 'CURRENT_SCHEMA')) as owner, ? as name from dual),
          target as (
            select owner, name, 0 as preference from named
            union all
            select s.table_owner, s.table_name, case when s.owner = 'PUBLIC' then 2 else 1 end
              from all_synonyms s join named n on s.synonym_name = n.name and s.owner in (n.owner, 'PUBLIC')
             where s.db_link is null
          )
     select column_name as "column_name", data_type as "type_name", data_scale as "digits",
            data_precision as "total_digits", data_length as "byte_length" from (
       select c.column_name, c.data_type, c.data_scale, c.data_precision, c.data_length, t.preference, min(t.preference) over () as best
         from all_tab_columns c join target t on c.owner = t.owner and c.table_name = t.name
     ) where preference = best`,
    [owner, table],
  );
}

function oracleColumnInstant({ type_name: type, digits }: RemoteColumn): FederatedInstant | undefined {
  if (!type.startsWith('TIMESTAMP') || !(Number(digits) > PRESENTED_DIGITS)) return undefined;
  return oracleInstant(type.endsWith('WITH TIME ZONE'));
}

/**
 * What the two databases answer when the part below the millisecond is asked of
 * a column that is no longer an instant: SQL Server 9810 (a type without that
 * part), 241 (text) and 206 (a type no date converts to); Oracle ORA-30076
 * (`EXTRACT`) and ORA-30175 (`SYS_EXTRACT_UTC`).
 */
const NOT_AN_INSTANT = new Set<unknown>([9810, 241, 206, 30076, 30175]);

export function saysNotAnInstant(error: unknown): boolean {
  const fault = error as { number?: unknown; errorNum?: unknown } | null | undefined;
  return NOT_AN_INSTANT.has(fault?.number) || NOT_AN_INSTANT.has(fault?.errorNum);
}

/** `builder` windowed by `limit` / `offset`; the read is ordered. */
export function federatedWindow(
  builder: Knex.QueryBuilder,
  dialect: FederatedInstantDialect,
  limit: number | undefined,
  offset: number | undefined,
): Knex.QueryBuilder {
  if (dialect === 'oracle') {
    if (offset !== undefined) builder.offset(offset);
    if (limit !== undefined) builder.limit(limit);
    return builder;
  }
  const window = mssqlWindow(limit, offset, true);
  if (window.offset !== null) builder.offset(window.offset);
  const rows = window.top ?? window.fetch;
  if (rows !== null) builder.limit(rows);
  return builder;
}

const READ = '__os_instant_read';
const BOUND = '__os_instant_bound';
const BOUND_VALUE = '__os_instant';
const BOUND_COUNT = '__os_instant_count';
const PAGE = '__os_instant_page';
const PART = '__os_instant_part';
/** More rows than a page can reach. Added to {@link BOUND_COUNT}, so no planner knows the sum (module head, "The walk"). */
const UNLIMITED = '1000000000000';

/** `sql` with every `??` in it bound to `column`; `tail` follows it, `names` are the bindings of the tail's own. */
export function overColumn(knex: Knex, sql: string, column: string, tail = '', ...names: string[]): Knex.Raw {
  return knex.raw(`${sql}${tail}`, [...Array(sql.split('??').length - 1).fill(column), ...names]);
}

/**
 * The statement of the module head over `read` (scoped and filtered;
 * no select, order or window yet). Neither ordered nor windowed: the caller
 * does both, as it does for a read that needs no cut. `order` appends the
 * page's order by the keys it is handed.
 */
export function federatedInstantPage(
  knex: Knex,
  read: Knex.QueryBuilder,
  dialect: FederatedInstantDialect,
  keys: readonly InstantOrderKey[],
  instant: PresentedInstant,
  reach: number,
  order: (builder: Knex.QueryBuilder, by: readonly InstantOrderKey[]) => Knex.QueryBuilder,
): Knex.QueryBuilder {
  const [{ column, direction }, ...rest] = keys;
  const { key, last, first } = instant as FederatedInstant;
  const ascending = direction === 'asc';
  // Every inner read is of these rows: the tenant wall and the filter are in READ, once.
  const filtered = () => knex.queryBuilder().from(READ);
  const stored = (builder: Knex.QueryBuilder) => builder.orderByRaw(overColumn(knex, key, column, ` ${direction}`));
  const over = (inner: Knex.QueryBuilder) => knex.queryBuilder().select('*').from(inner.as(PART));
  const within = (value: Knex.Raw) =>
    stored(filtered().whereRaw(`? ${ascending ? '<=' : '>='} ?`, [overColumn(knex, key, column), value]));
  const unvalued = order(filtered().whereRaw(overColumn(knex, key, column, ' is null')), rest).select('*');
  const nullsLast = ascending === (dialect === 'oracle');

  const reached = stored(filtered().select(overColumn(knex, key, column, ' as ??', PART)));
  const bound = knex.queryBuilder().select(
    overColumn(knex, ascending ? last : first, PART, ' as ??', BOUND_VALUE),
    knex.raw('count(??) as ??', [PART, BOUND_COUNT]),
  );

  if (dialect === 'mssql') {
    const value = knex.raw('??.??', [BOUND, BOUND_VALUE]);
    const count = knex.raw('??.??', [BOUND, BOUND_COUNT]);
    const walked = within(knex.raw('(select max(v) from (values (?)) s(v))', [value]))
      .select(knex.raw(`top (cast(${UNLIMITED} as bigint) + ?) *`, [count]));
    if (nullsLast) unvalued.whereRaw('? < ?', [count, reach]);
    const arms = over(order(over(walked), keys).limit(reach)).unionAll([over(unvalued.limit(reach))]);
    return knex.queryBuilder().with(READ, read.clone().select('*')).from(
      knex.queryBuilder().select(`${PAGE}.*`)
        .from(knex.raw('? as ?? cross apply ? as ??', [bound.from(reached.limit(reach).as(PART)), BOUND, arms, PAGE]))
        .as(PAGE),
    );
  }

  const value = knex.raw('(select ?? from ??)', [BOUND_VALUE, BOUND]);
  const count = knex.raw('(select ?? from ??)', [BOUND_COUNT, BOUND]);
  const top = (builder: Knex.QueryBuilder, rows: number | Knex.Raw) => over(builder).whereRaw('rownum <= ?', [rows]);
  const walked = top(within(value).select('*'), knex.raw(`(select ${UNLIMITED} + ?? from ??)`, [BOUND_COUNT, BOUND]));
  if (nullsLast) unvalued.whereRaw('? < ?', [count, reach]);
  const arms = top(order(over(walked), keys), reach).unionAll([top(unvalued, reach)]);
  return knex.queryBuilder()
    .with(READ, read.clone().hintComment('INLINE').select('*'))
    .with(BOUND, bound.hintComment('INLINE').from(top(reached, reach).as(PART)))
    .from(arms.as(PAGE));
}
