// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29520 codemod] The "Query Plan Analysis" section of `SqlDriver`: the bodies
 * of `explain`, `analyzeQuery` moved out of `sql-driver.ts` whole (split
 * by #29598).
 *
 * A MOVE, not a redesign. {@link QueryPlanFacet} is a stateless facet of `SqlDriver`
 * (ruling 6624345766): each static method of it is the body of the `SqlDriver`
 * method of the same name exactly as it stood: not re-indented, not
 * formatted, not edited. The method stays on the class as a one-call stub with
 * its signature, so the published surface, an instance spy and a subclass
 * override are what they were. A public or protected method keeps its
 * docblock on the class, the contract; a private method's docblock moved here
 * with its body. The state stays on `SqlDriver`.
 *
 * The bodies reach the class through {@link QueryPlanHost}: exactly the
 * `SqlDriver` members they read, private ones included. Every stub hands its
 * body, by a `.call`, the same host: `queryPlanHost` in
 * `sql-driver-facet-hosts.ts`, built once per driver by the class's static
 * block. Methods go as closures that call them on the driver at call time, so a
 * subclass override or an instance spy is still the one reached; fields and
 * accessors go as GETTERS, read when the body reads them, as they were on the
 * class, and a field a body assigns goes with a SETTER that assigns it on the
 * driver.
 *
 * The module imports `sql-driver.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type { DriverOptions } from '@objectstack/spec/data';
import type { DriverQuery } from '@objectstack/spec/contracts';
import type { SqlDriver } from './sql-driver.js';
import { readStatement, type ReadStatementHost } from './sql-driver-read-statement.js';

/**
 * The `SqlDriver` members the bodies of {@link QueryPlanFacet} read — every one of
 * them, and no other. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too. `readonly` members are the getters; the others are fields a body
 * assigns.
 */
export interface QueryPlanHost {
  analyzeQuery: SqlDriver['analyzeQuery'];
  readonly config: SqlDriver['config'];
  readonly isMysql: SqlDriver['isMysql'];
  readonly isPostgres: SqlDriver['isPostgres'];
  readonly isSqlite: SqlDriver['isSqlite'];
  readonly knex: SqlDriver['knex'];
  /** The host the CRUD bodies read, so that a plan's statement is built from what `find()`'s is. */
  readonly readHost: ReadStatementHost;
}

/** The bodies of the "Query Plan Analysis" section of `SqlDriver`: a stateless facet, called by the class's stubs. */
export class QueryPlanFacet {
  /** The body of `SqlDriver#explain`; the method's docblock there is its contract. */
  static async explain(this: Pick<QueryPlanHost, 'analyzeQuery'>, object: string, query: DriverQuery, options?: DriverOptions): Promise<unknown> {
    return this.analyzeQuery(object, query, options);
  }

  /** The body of `SqlDriver#analyzeQuery`; the method's docblock there is its contract. */
  static async analyzeQuery(this: Pick<QueryPlanHost, 'config' | 'isMysql' | 'isPostgres' | 'isSqlite' | 'knex' | 'readHost'>, object: string, query: DriverQuery, options?: DriverOptions): Promise<any> {
    // The statement `find()` runs, from the builder `find()` uses: a plan is only
    // worth reading if it explains that one. Its tenant predicate, its order and
    // its window change which index the planner picks. Without the row lock of
    // `lockRows`: the plan runs on a connection of its own, so on PostgreSQL,
    // where ANALYZE executes the statement, it would wait for the caller's own
    // transaction once that holds the rows. [#39764] Only the lock is left out:
    // the order `lockRows` asks for (the whole read, on a page sorted by an
    // instant) is the order `find` runs, so the plan keeps it.
    const { builder } = await readStatement.call(this.readHost, object, query, options, false, true);

    const sql = builder.toSQL();
    const client = (this.config as any).client;
    let explainResults: any;

    try {
      if (this.isPostgres) {
        explainResults = await this.knex.raw(`EXPLAIN (FORMAT JSON, ANALYZE) ${sql.sql}`, sql.bindings);
      } else if (this.isMysql) {
        explainResults = await this.knex.raw(`EXPLAIN FORMAT=JSON ${sql.sql}`, sql.bindings);
      } else if (this.isSqlite) {
        explainResults = await this.knex.raw(`EXPLAIN QUERY PLAN ${sql.sql}`, sql.bindings);
      } else {
        return {
          sql: sql.sql,
          bindings: sql.bindings,
          client,
          note: 'EXPLAIN not supported for this database client',
        };
      }

      return { sql: sql.sql, bindings: sql.bindings, client, plan: explainResults };
    } catch (error: any) {
      return {
        sql: sql.sql,
        bindings: sql.bindings,
        client,
        error: error.message,
        note: 'Failed to execute EXPLAIN.',
      };
    }
  }
}
