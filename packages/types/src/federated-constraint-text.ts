// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46598] How SQL Server and Oracle say that a row broke a constraint, for the
 * two readers next door: `unique-violation.ts` and `data-error-classification.ts`.
 *
 * Both dialects reach this platform through an external datasource only, and
 * neither states a condition the way the other three do: SQL Server's `code` is
 * `EREQUEST` for every refusal and its `number` tells them apart; Oracle's
 * `code` is the `ORA-` number itself. Each text below was thrown by a live
 * server (SQL Server 2022 through tedious, Oracle Database 23ai through
 * node-oracledb).
 *
 * | | SQL Server | Oracle |
 * |:--|:--|:--|
 * | NOT NULL, insert | 515 `Cannot insert the value NULL into column 'c', table 'db.dbo.t'; column does not allow nulls. INSERT fails.` | `ORA-01400: cannot insert NULL into ("OWNER"."t"."c")` |
 * | NOT NULL, update | 515, `… UPDATE fails.` | `ORA-01407: cannot update ("OWNER"."t"."c") to NULL` |
 * | duplicate | `Cannot insert duplicate key in object 'dbo.t'`: no column | `ORA-00001: unique constraint (OWNER.NAME) violated on table OWNER.t columns (c)`; before 23ai it ends at `violated` |
 *
 * A refusal raised inside a trigger or a procedure is about a row the caller did
 * not send, so its column is not one of the caller's: SQL Server names the
 * procedure on `procName`, and Oracle adds an `ORA-06512: at "OWNER.NAME"` line.
 * An `ORA-06512: at line 1` names no program: knex sends an Oracle insert of
 * several rows as an anonymous block, and that is the caller's own statement.
 */

/** Oracle's line for a stored program an error passed through. */
const ORACLE_PLSQL_FRAME = /\bORA-06512: at "/;

/** The columns Oracle 23ai names in a unique violation, as it lists them. */
const ORACLE_UNIQUE_TARGETS = /\bORA-00001: unique constraint \([^)]*\) violated on table [^\n]*? columns \(([^)\n]+)\)/;

const MSSQL_NOT_NULL = /Cannot insert the value NULL into column '([a-z0-9_]+)', table '([^'\n]+)'; column does not allow nulls\./i;
const ORACLE_NOT_NULL = /\bORA-(?:01400: cannot insert NULL into|01407: cannot update) \("[^"\n]*"\."([^"\n]+)"\."([a-z0-9_]+)"\)/i;

/** The columns a unique violation of Oracle lists, comma-separated; `undefined` when the text lists none. */
export function oracleUniqueTargets(text: string): string | undefined {
    return ORACLE_PLSQL_FRAME.test(text) ? undefined : ORACLE_UNIQUE_TARGETS.exec(text)?.[1];
}

/** The column and the table a NOT NULL refusal of SQL Server or Oracle names in `text`. */
export function federatedNotNullSite(text: string): { column: string; table: string } | undefined {
    const mssql = MSSQL_NOT_NULL.exec(text);
    // `master.dbo.t`: the server spells the database and the schema, and an object knows the table alone.
    if (mssql) return { column: mssql[1]!, table: mssql[2]!.slice(mssql[2]!.lastIndexOf('.') + 1) };
    const oracle = ORACLE_PLSQL_FRAME.test(text) ? null : ORACLE_NOT_NULL.exec(text);
    return oracle ? { column: oracle[2]!, table: oracle[1]! } : undefined;
}

/**
 * Whether an error of one of the two dialects states a NOT NULL refusal of the
 * caller's own row; `undefined` for an error of another dialect.
 */
export function statesFederatedNotNull(error: unknown): boolean | undefined {
    const err = error as { code?: unknown; number?: unknown; procName?: unknown; message?: unknown } | null | undefined;
    if (typeof err !== 'object' || err === null || typeof err.code !== 'string') return undefined;
    if (err.code === 'EREQUEST' && typeof err.number === 'number') {
        return err.number === 515 && (typeof err.procName !== 'string' || err.procName === '');
    }
    if (!/^ORA-\d{5}$/.test(err.code)) return undefined;
    return (err.code === 'ORA-01400' || err.code === 'ORA-01407') && !ORACLE_PLSQL_FRAME.test(String(err.message));
}
