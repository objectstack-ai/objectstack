// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The per-table questions the catalog reads in `sql-driver-introspection.ts`
 * share: how a name handed to one of them is spelled for SQLite, which
 * PostgreSQL relation it means, when its own name has to be marked, and what the whole-schema read says when one
 * table of the list cannot be read. `index.ts` re-exports nothing from this module.
 */

import { StandardErrorCode } from '@objectstack/spec/api';
import { redactStatementFromMessage } from '@objectstack/types';
import { OWN_STATEMENT_FAULT } from './sql-driver.js';

const quotePostgresIdentifier = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/**
 * A catalog name as the argument of a SQLite `PRAGMA`, which takes no bind.
 *
 * Quoted, never stripped to its plain characters: `order items` stripped is
 * `orderitems`, so the read answered an empty key for the table, or the key of
 * a table that really has that name. Index names need it too. SQLite builds the
 * name of an automatic index from the table's (`sqlite_autoindex_order items_1`).
 */
export const quoteSqliteIdentifier = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/**
 * The `ownName` key of an introspected table: present only when the table's own
 * name contains a dot, so a reader can tell it from a `schema.table` name.
 */
export const dottedOwnName = (ownName: string): { ownName?: string } =>
  ownName.includes('.') ? { ownName } : {};

/**
 * The two spellings a PostgreSQL read resolves `tableName` through, as binds
 * for `COALESCE(to_regclass(?), <second read>)`: first the whole name as ONE
 * identifier, then, for a name with a dot, `schema.table` split at its first
 * dot. A name with no dot has one spelling, bound twice.
 *
 * Both are quoted. `to_regclass` and the `regclass` cast parse their text the
 * way a statement does, so an unquoted `ERP_ORDERS` folds to `erp_orders`, a
 * name with a space does not parse, and `a.b` reads as table `b` in schema `a`.
 * The names here are catalog names, already exact, and must not be parsed
 * again. Folding is worse than a miss when both tables exist: `Orders` then
 * answers with the key of `orders`.
 *
 * The whole name goes first because the table list hands over bare catalog
 * names, and a dot is a legal character in one. A quoted name still resolves
 * along the session's `search_path`.
 *
 * ⚠️ Cast the second bind as `(?::text)::regclass`, never `?::regclass`. The
 * latter types the parameter itself as `regclass`, so the server converts it
 * while binding, and it throws even when the first spelling already resolved.
 */
export function postgresRelationSpellings(tableName: string): [whole: string, qualified: string] {
  const whole = quotePostgresIdentifier(tableName);
  const dot = tableName.indexOf('.');
  if (dot <= 0 || dot === tableName.length - 1) return [whole, whole];
  return [
    whole,
    `${quotePostgresIdentifier(tableName.slice(0, dot))}.${quotePostgresIdentifier(tableName.slice(dot + 1))}`,
  ];
}

/**
 * The refusal `introspectSchema` raises when one listed table cannot be read:
 * the whole call fails, and the message names the table.
 *
 * Skipping the table with a warning was the alternative. The answer has no
 * member that says "one more table exists, unread", so the skip would reach
 * the server log only: the person importing tables would see a shorter list,
 * the saved catalog would record the table as absent, and validation would
 * report a bound object's table as missing. A lost connection fails every
 * remaining read the same way, and skipping would then answer an almost empty
 * database as a success.
 *
 * `DATABASE_ERROR` / 500, the pair this driver declares for a backend fault
 * the request did not cause. The database's own diagnostic is kept, with the
 * statement cut: these statements bind catalog names only, never a caller's
 * value, and without it "permission denied" and "timed out" read alike. The
 * original error travels under a non-enumerable `cause`, as in
 * `rawStatementFaultError`. An error that already declares a `status` is a
 * refusal with its own words and is passed through unchanged.
 */
export function tableIntrospectionError(tableName: string, cause: unknown): Error {
  if (typeof (cause as { status?: unknown } | null | undefined)?.status === 'number') return cause as Error;
  const detail = (cause as { message?: unknown } | null | undefined)?.message;
  const diagnostic = redactStatementFromMessage(
    typeof detail === 'string' ? detail : String(cause),
    OWN_STATEMENT_FAULT,
  );
  const err = new Error(
    `Cannot introspect this database: reading the table '${tableName}' failed, so no table is listed. ` +
      `The database answered: ${diagnostic}. Try again first. If it stops at the same table every time, correct ` +
      'what the database reports about that table, or connect as a database user with no access to it, so that ' +
      'it is not listed.',
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.DATABASE_ERROR;
  err.status = 500;
  Object.defineProperty(err, 'cause', { value: cause, enumerable: false, writable: true, configurable: true });
  return err;
}
