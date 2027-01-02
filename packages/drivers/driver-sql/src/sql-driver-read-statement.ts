// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42902] The statement a read runs, built in one place for the two doors that
 * need it: `find` / `findOne`, which run it, and `explain`, which asks the
 * database for its plan.
 *
 * `explain` used to build its own. A plan is only worth reading when it is the
 * plan of the statement `find` runs, and the copy fell behind each time the
 * original changed: the tenant predicate (#6792), `limit: 0` (#6577), the
 * remote columns (#42785), and at last the whole ORDER BY (the tie-breaker a
 * page is given, and the presented millisecond of #42844).
 *
 * The module imports `sql-driver.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type { DriverOptions } from '@objectstack/spec/data';
import type { DriverQuery, DriverRowHold } from '@objectstack/spec/contracts';
import type { Knex } from 'knex';
import { MSSQL_NEUTRAL_ORDER_SQL, mssqlWindow } from '@objectstack/core';
import { primeFixedReadLeafKeyTypes } from './fixed-read-leaf-key-type.js';
import { forRecords } from './fixed-read-leaf-compile.js';
import { hintFixedReadLeafPlan } from './fixed-read-leaf-mysql-plan.js';
import { primeKeyColumnTypes } from './sql-driver-federated-key-text.js';
import type { SqlDriver } from './sql-driver.js';
import type { ClassHeadHost } from './sql-driver-class-head.js';
import type { CrudHost } from './sql-driver-crud.js';
import { orderAtPresentedInstant, presentedInstantColumns, type InstantOrderKey } from './sql-driver-instant-order.js';
import { latestPerDirectiveOf, latestPerIdSubquery } from './sql-driver-latest-per.js';
import { optionOrderDirectiveOf, orderByKey } from './sql-driver-option-order.js';
import { mysqlRowHoldFor } from './sql-driver-row-hold-mysql.js';
import type { SequenceSemanticsHost } from './sql-driver-sequence-semantics.js';
import { lockOutsideTransactionRefusal } from './sql-driver-skip-locked.js';

/**
 * [`DriverOptions.lockRows`] Lock the rows a `find()` returns until its
 * transaction ends, the promise `supports.lockRows` makes for this driver.
 *
 * PostgreSQL takes `FOR NO KEY UPDATE`, the lock its own `UPDATE` takes on a
 * row whose key stays. Every writer still waits for it: `UPDATE`, `DELETE`,
 * another locked read, `FOR SHARE`. The one request it lets through is
 * `FOR KEY SHARE`, which a foreign key check takes and which asks only that
 * the row stays and keeps its key. `FOR UPDATE` refuses that one too, and two
 * transactions that each hold a key share on a row deadlock when both then
 * lock it here (#44795).
 *
 * Elsewhere knex compiles `forUpdate()` per dialect: `FOR UPDATE` on MySQL and
 * Oracle, the `UPDLOCK` table hint on SQL Server, and nothing at all on
 * SQLite, whose single-connection pool and database lock already keep another
 * writer from changing a returned row behind the transaction: it waits, or one
 * side fails busy (the capability's TSDoc in `data/driver.zod.ts`). That
 * behaviour is measured on PostgreSQL, MySQL and SQLite only
 * (`sql-driver-34373-lock-rows.test.ts`); on SQL Server and Oracle only the
 * compiled SQL above is known.
 *
 * A request with no `transaction` is refused, PRECONDITION_REQUIRED / 428: a
 * read outside a transaction has nothing to hold the lock to (on PostgreSQL a
 * bare row lock releases at the statement's own implicit commit), and
 * answering it as if the rows were locked is the one wrong answer. The engine
 * refuses the same request before it reaches a driver; this is the answer a
 * direct caller gets.
 *
 * With `skipLockedRows` the lock is `SKIP LOCKED` on PostgreSQL and MySQL: a
 * row another transaction holds is left out instead of waited for. Whether the
 * database can keep that, and what SQLite does in its place, is settled before
 * this statement is built (`sql-driver-skip-locked.ts`).
 */
function lockRowsIfAsked(builder: Knex.QueryBuilder, object: string, options?: DriverOptions, forPlan = false): Knex.QueryBuilder {
  if (options?.lockRows !== true || forPlan) return builder;
  if (!options.transaction) throw lockOutsideTransactionRefusal(object);
  const dialect = (builder as { client?: { dialect?: string } }).client?.dialect;
  const asked = (options as { [ROW_HOLD]?: DriverRowHold })[ROW_HOLD];
  const hold = dialect === 'postgresql' ? asked ?? 'change' : 'remove';
  const locked = dialect === 'mysql' && asked === 'keep' ? builder.forShare() : hold === 'keep' ? builder.forKeyShare() : hold === 'change' ? builder.forNoKeyUpdate() : builder.forUpdate();
  return options.skipLockedRows === true && (dialect === 'postgresql' || dialect === 'mysql') ? locked.skipLocked() : locked;
}

/**
 * [#44795] Which hold a `find()` was asked for ({@link DriverRowHold}, the
 * contract of `rowHoldFor`). Module-private: a hold is no driver option.
 *
 * On PostgreSQL `keep` is `FOR KEY SHARE`, the lock a foreign key check takes,
 * and `remove` is `FOR UPDATE`, the one lock that waits for its holders and
 * keeps new ones out. `change` is the lock of `lockRows`, which lets them in.
 *
 * On MySQL the hold is another row (`sql-driver-row-hold-mysql.ts`), and this is
 * the lock on the record itself: `FOR UPDATE`, and a shared one for a `keep`
 * above read committed.
 */
const ROW_HOLD = Symbol('objectstack.rowHold');

/** What {@link rowHoldFor} reads of the driver, beside its public members. */
type RowHoldHost = Pick<SequenceSemanticsHost, 'isPostgres' | 'isSqlite' | 'rotationWriteTarget'>;

/**
 * [#44795] The held read of `object`, or `undefined` where this driver does not
 * promise one and the caller goes on as if the member did not exist:
 *
 * - SQL Server and Oracle. They have no lock like `FOR KEY SHARE`, and they are
 *   not measured.
 * - A MySQL server that `sql-driver-row-hold-mysql.ts` does not serve. MySQL has
 *   no such lock either, so the hold there is a row of the driver's own table.
 * - A transport without row locks (`supports.lockRows` off).
 * - A rotated object, whose base name is a view over its shards.
 *
 * On SQLite the read takes no lock and needs none: the pool has one
 * connection, and the open transaction has it.
 */
export function rowHoldFor(
  this: RowHoldHost,
  crud: Pick<CrudHost, 'backendStatementFault'>,
  head: Pick<ClassHeadHost, 'isMysql' | 'knex' | 'schemaMode' | 'logger'>,
  driver: Pick<SqlDriver, 'find' | 'supports'>,
  object: string,
  hold: DriverRowHold,
): ReturnType<SqlDriver['rowHoldFor']> {
  if (driver.supports.lockRows !== true || this.rotationWriteTarget(object) !== undefined) return undefined;
  const locked = (query: DriverQuery, options: DriverOptions, how = hold) => driver.find(object, query, { ...options, lockRows: true, [ROW_HOLD]: how } as DriverOptions);
  if (head.isMysql) return mysqlRowHoldFor(crud, head, driver, object, hold, locked);
  return this.isPostgres || this.isSqlite ? (query, options) => locked(query, options) : undefined;
}

/** What {@link readStatement} reads of the driver. */
export type ReadStatementHost = Pick<CrudHost, 'applyFilters' | 'applyTenantScope' | 'getBuilder' | 'isJsonColumn' | 'isMssql' | 'isOracle' | 'knex' | 'mapSortField' | 'orderKeysFor' | 'primeMssqlGuidColumns' | 'primeMssqlPagingKey' | 'primeOracleRawUuidColumns' | 'remoteColumn' | 'temporalFieldKind'>;

/** A read, ready to run. */
export interface ReadStatement {
  /** The whole ORDER BY: the caller's keys, then what the driver added, as remote columns. */
  readonly orderColumns: readonly InstantOrderKey[];
  /** Those of them ordered at the presented millisecond. */
  readonly instantColumns: Awaited<ReturnType<typeof presentedInstantColumns>>;
  /** The statement without its SELECT list, once more: `find`'s recovery rebuilds it without a clause that failed. */
  readonly buildBase: (opts?: { withOrderBy?: boolean }) => Knex.QueryBuilder;
  /** The statement. */
  readonly builder: Knex.QueryBuilder;
}

/**
 * Read what the filter and the order need from a catalog, then build the
 * statement of `query` over `object`. `singleRowLookup`: see `CrudFacet.findRows`.
 *
 * `forPlan`: the statement `explain` asks a plan for. It is `find`'s statement
 * whole, the order `lockRows` asks for included, without the row lock itself
 * (`QueryPlanFacet.analyzeQuery` says why), so it needs no transaction.
 */
export async function readStatement(this: ReadStatementHost, object: string, query: DriverQuery, options?: DriverOptions, singleRowLookup = false, forPlan = false): Promise<ReadStatement> {
  // [#31390] On Oracle a federated object's RAW(16) uuid columns are read from
  // the remote catalog before a comparand or a written value is bound.
  if (this.isOracle) await this.primeOracleRawUuidColumns(object, query.where);
  // [#31327] On SQL Server a federated object's paging key is read from the
  // remote catalog before the ORDER BY is decided (`primeMssqlPagingKey`).
  if (this.isMssql) await this.primeMssqlPagingKey(object);
  // [#31395] …and which of its columns are GUIDs, before a text operator compiles.
  if (this.isMssql) await this.primeMssqlGuidColumns(object, query.where);
  // [ADR-0155 O2] PostgreSQL: the key type a fixed-read leaf's inner read is cast to.
  await primeFixedReadLeafKeyTypes(this, object, query.where, options);
  // [#43013] The key columns' types, for a key text the database would round.
  await primeKeyColumnTypes(this, object, query.where, options);
  // The whole ORDER BY, decided once: the caller's keys plus whatever this
  // driver has to add to make a paged read deterministic. Derived out here
  // rather than inside `buildBase` so `find`'s recovery ladder can ask
  // whether the statement HAS a sort to drop, instead of asking whether the
  // caller supplied one — since #4363 those are different questions.
  const orderKeys = this.orderKeysFor(object, query, { singleRowLookup });
  // [#42844, #42900] The instant keys to order at the millisecond a read
  // presents, the grain a cursor's filter compares at.
  // [#43735] …and the option fields to order as their options are declared,
  // when the engine handed the codes.
  const optionOrder = optionOrderDirectiveOf(query);
  const orderColumns: InstantOrderKey[] = orderKeys.map((key) => ({
    field: key.field, column: this.remoteColumn(object, key.field, this.mapSortField(key.field)), direction: key.direction,
    codes: optionOrder?.get(key.field), storedJson: this.isJsonColumn(object, key.field),
  }));
  const instantColumns = await presentedInstantColumns(this, object, orderColumns, options);
  // [latest per group] One row per group, when the engine handed the window
  // directive (`sql-driver-latest-per.ts`): one more predicate on the same
  // statement, so every clause below holds for it unchanged.
  const latestPer = latestPerDirectiveOf(query);

  // Build everything EXCEPT the SELECT list, so `find`'s unknown-column
  // retry can rebuild without re-deriving where/order/pagination.
  const buildBase = (opts?: { withOrderBy?: boolean }) => {
    const withOrderBy = opts?.withOrderBy !== false;
    const b = this.getBuilder(object, options);
    this.applyTenantScope(b, object, options);

    // WHERE
    if (query.where) {
      this.applyFilters(b, query.where, forRecords(options));
      // [ADR-0170 D3] MySQL: the plan of a fixed-read leaf, stated on the top SELECT.
      hintFixedReadLeafPlan(b, query.where);
    }
    if (latestPer !== undefined) {
      b.whereIn(
        this.remoteColumn(object, 'id', 'id'),
        latestPerIdSubquery.call(this, object, query.where, latestPer, options, optionOrder),
      );
    }

    // ORDER BY
    if (withOrderBy && instantColumns.size > 0) {
      // [#42844] Carries its own pagination: `sql-driver-instant-order.ts`.
      const wholeRead = latestPer !== undefined || options?.lockRows === true;
      return lockRowsIfAsked(orderAtPresentedInstant(this.knex, b, orderColumns, instantColumns, query, wholeRead, options), object, options, forPlan);
    }
    if (withOrderBy) {
      for (const key of orderColumns) orderByKey(b, key);
    }
    // PAGINATION
    if (this.isMssql) {
      // [#31327, #31626] SQL Server's window — an `OFFSET` ordered by
      // `(SELECT NULL)` when nothing above ordered the read (a keyless
      // federated table, or the #3821 rung that dropped the sort; the
      // nondeterministic-paging warning has already been given), and
      // `limit: 0` as `TOP (0)` with no offset — decided by `mssqlWindow`
      // in `@objectstack/core`, which the analytics echo renders too.
      const window = mssqlWindow(query.limit, query.offset, withOrderBy && orderKeys.length > 0);
      if (window.neutralOrder) b.orderByRaw(MSSQL_NEUTRAL_ORDER_SQL);
      if (window.offset !== null) b.offset(window.offset);
      const rows = window.top ?? window.fetch;
      if (rows !== null) b.limit(rows);
      return lockRowsIfAsked(b, object, options, forPlan);
    }
    if (query.offset !== undefined) b.offset(query.offset);
    if (query.limit !== undefined) b.limit(query.limit);

    return lockRowsIfAsked(b, object, options, forPlan);
  };

  const builder = buildBase();

  // SELECT
  if (Array.isArray(query.fields) && query.fields.length > 0) {
    // [#42785] The column each field names, as WHERE and ORDER BY resolve it:
    // the `external.columnMap` remote column on a federated object that maps
    // it, `mapSortField`'s spelling otherwise. `formatOutput` renames the
    // remote column back to the field.
    builder.select(query.fields.map((f) => this.remoteColumn(object, f, this.mapSortField(f))));
  } else {
    builder.select('*');
  }

  return { orderColumns, instantColumns, buildBase, builder };
}
