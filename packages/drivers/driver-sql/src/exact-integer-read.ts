// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A 64-bit integer read without rounding.
 *
 * A federated table may key its rows by a `bigint` whose values pass 2^53
 * (snowflake ids all do). A JavaScript number skips integers there, so a key
 * read as one is a neighbouring row's key, and an edit or a delete by the id a
 * list just answered reached that neighbour and reported success.
 *
 * The rule, on every dialect: an integer inside the safe range is a number, as
 * it always was, and one outside it is its own decimal text. That is the form
 * node-postgres and tedious already answer such a column in, the OData v2
 * dialect's reading of `Edm.Int64`, and the form every dialect binds back
 * exactly. What differs is where each client rounds:
 *
 *  - PostgreSQL, SQL Server: the client answers text; only this driver's own
 *    numeric read coercion rounded it ({@link presentRecordKey}).
 *  - MySQL: `mysql2` rounds unless asked not to ({@link withExactMysqlIntegers}).
 *  - SQLite: `better-sqlite3` rounds unless asked not to
 *    ({@link withExactSqliteIntegers}); `driver-sqlite-wasm` reads the cell itself.
 *  - Oracle: `node-oracledb` rounds a `NUMBER` ({@link integerTextAsRead}, asked
 *    by the dialect's fetch handler).
 *
 * ⚠️ The KEY only. A declared numeric field other than `id` still presents one
 * JS double (`valueSchemaFor`, #16318): `formatOutput` turns the text this
 * module lets through back into a number for it.
 */

import { exactNumberOf } from '@objectstack/core';

const INTEGER_TEXT = /^-?\d+$/;

/**
 * A stored `id` as a row presents it: a number while a number names it
 * exactly, else its text. A value that is not decimal text is returned as given.
 */
export function presentRecordKey(value: unknown): unknown {
  return typeof value === 'string' ? exactNumberOf(value.trim()) ?? value : value;
}

/**
 * The text of a SQL number as a client that parses it itself would answer it:
 * a number, except an integer outside the safe range, which stays text.
 */
export function integerTextAsRead(text: string): number | string {
  const value = Number(text);
  return INTEGER_TEXT.test(text) && !Number.isSafeInteger(value) ? text : value;
}

/**
 * `mysql2` answering a `BIGINT` outside the safe range as text
 * (`supportBigNumbers`); inside it, still a number. A host that set the option,
 * or that builds each connection itself, is left alone.
 */
export function withExactMysqlIntegers(knexConfig: Record<string, any>): Record<string, any> {
  const conn = knexConfig.connection;
  if (!conn || typeof conn !== 'object' || conn.supportBigNumbers !== undefined) return knexConfig;
  return { ...knexConfig, connection: { ...conn, supportBigNumbers: true } };
}

/**
 * `better-sqlite3` reading every integer as a `bigint`, handed on as a number
 * or, outside the safe range, as text. Both halves are needed: no `bigint` may
 * leave the driver (JSON has none).
 *
 * The switch is thrown on the connection the pool hands over and skipped where
 * the client has none (sql.js, whose dialect reads the cell exactly itself).
 * A host's own `afterCreate` and `postProcessResponse` still run, after these.
 */
export function withExactSqliteIntegers<C extends object>(knexConfig: C): C {
  const { pool, postProcessResponse } = knexConfig as {
    pool?: { afterCreate?: (connection: unknown, done: (err?: unknown, connection?: unknown) => void) => void };
    postProcessResponse?: (response: unknown, queryContext: unknown) => unknown;
  };
  return {
    ...knexConfig,
    pool: {
      ...pool,
      afterCreate(connection: any, done: (err?: unknown, connection?: unknown) => void) {
        if (typeof connection?.defaultSafeIntegers === 'function') connection.defaultSafeIntegers(true);
        if (!pool?.afterCreate) return done(undefined, connection);
        pool.afterCreate(connection, (err?: unknown) => done(err, connection));
      },
    },
    postProcessResponse(response: unknown, queryContext: unknown) {
      const exact = withoutBigints(response);
      return postProcessResponse ? postProcessResponse(exact, queryContext) : exact;
    },
  };
}

/** A knex response (rows, one row, plucked values or a run result) with each `bigint` cell presented. */
function withoutBigints(response: unknown): unknown {
  if (!Array.isArray(response)) return presentCells(response);
  for (let i = 0; i < response.length; i += 1) response[i] = presentCells(response[i]);
  return response;
}

function presentCells(value: unknown): unknown {
  if (typeof value === 'bigint') return integerTextAsRead(String(value));
  if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
  const row = value as Record<string, unknown>;
  for (const key in row) if (typeof row[key] === 'bigint') row[key] = integerTextAsRead(String(row[key]));
  return row;
}

/**
 * A list comparand with its numbers written as text when any member is text.
 *
 * MySQL compares a list of mixed types as doubles: over a `bigint` primary key,
 * `id IN (1, '9007199254740993')` also matches 9007199254740992. A list of one
 * type converts each member to the column's type and is exact.
 */
export function oneTypeList(members: unknown[]): unknown[] {
  if (!members.some((m) => typeof m === 'string') || !members.some((m) => typeof m === 'number')) return members;
  return members.map((m) => (typeof m === 'number' ? String(m) : m));
}

/** A plain decimal numeral: optional sign, digits, optional fraction. No exponent. */
const DECIMAL_NUMERAL = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

/**
 * [#43363] Whether a MySQL list comparand must be compared member by member.
 *
 * MySQL compares a list of two or more texts against a `decimal` column as
 * doubles, so `parent IN ('9007199254740993', '77')` also matches
 * 9007199254740992 (measured on MySQL 8.0.46, `decimal(20,0)` and
 * `decimal(30,2)`, with no index on the column). A single equality, and a
 * one-member list, compare exactly. A double holds every numeral of at most 15
 * significant digits exactly, so only a list with a numeral text of 16 or more
 * digits (leading zeros not counted) can meet a neighbour; every other list
 * keeps its `IN`.
 */
export function listNeedsExactEqualities(members: unknown): members is unknown[] {
  if (!Array.isArray(members) || members.length < 2) return false;
  return members.some(
    (m) => typeof m === 'string' && DECIMAL_NUMERAL.test(m) && m.replace(/[^\d]/g, '').replace(/^0+/, '').length >= 16,
  );
}
