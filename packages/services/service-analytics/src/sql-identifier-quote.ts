// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The identifier quote of the dialect that runs a statement.
 *
 * ## Why this module exists
 *
 * Every SQL compiler in this package writes identifiers in the ANSI spelling,
 * `"name"`: the native-SQL strategy's statement (`SELECT … AS "count" FROM
 * "task" GROUP BY "status"`), the read-scope compiler's `"t"."owner"`, the
 * per-dialect arms of `text-match-sql.ts` and `duration-measure-sql.ts`, which
 * receive an already-quoted column. SQLite, PostgreSQL and SQL Server (with its
 * default `QUOTED_IDENTIFIER ON`) read `"name"` as an identifier. MySQL does
 * not: it does not run with `ANSI_QUOTES` in its stock `sql_mode`, so `"name"`
 * there is a STRING LITERAL, and every analytics statement was an
 * `ER_PARSE_ERROR` — measured on MySQL 8.0.46 at `POST /api/v1/analytics/query`
 * and `POST /api/v1/analytics/dataset/query`, both answering 500
 * `DATABASE_ERROR`, while `/api/v1/analytics/sql` echoed the same unrunnable
 * statement.
 *
 * ## Why ONE lowering at the statement's exit, not a dialect at every site
 *
 * The ANSI spelling is written at dozens of sites across three compilers, and
 * the next site written will spell it the same way. Threading a dialect
 * through each of them makes every future site a chance to forget it, and a
 * forgotten site is invisible until a MySQL deployment runs that shape. So the
 * compilers keep ONE canonical spelling, and the statement is rendered into the
 * executing dialect's identifier quote where it leaves the compiler — the place
 * that already knows the dialect (`sqlDialectFor`) and the place both the
 * executed statement and the `/analytics/sql` echo come from, so the two stay
 * byte-identical. The same idea as `metadata-protocol`'s per-dialect
 * `quoteIdent` (the migration statements' fix for this class), applied once
 * per statement rather than once per identifier.
 *
 * ## Why the rewrite is exact
 *
 * In the ANSI SQL these compilers emit, a double-quoted token IS an identifier
 * and nothing else: every value is a bound parameter, and the few literals
 * written into the text (`''`, `'[]'`) are single-quoted. The lowering walks
 * the text with MySQL's own lexical rules for the tokens it must not touch —
 * single-quoted literals (doubled `''` and the backslash escape MySQL applies
 * by default), backtick identifiers, and comments are copied unchanged — and
 * rewrites each double-quoted identifier to a backtick one, its inner backticks
 * doubled and its doubled `""` undone. An unterminated token is a compiler
 * defect, and it is refused rather than guessed at.
 *
 * ## What a refusal is
 *
 * A declared server fault, `INTERNAL_ERROR` / **500**, in the ADR-0112
 * envelope; its message names the token kind and its offset. The read-scope
 * compiler re-declares it in its own envelope (`READ_SCOPE_COMPILE_FAILED` /
 * 500).
 *
 * Every dialect but MySQL gets its input back unchanged, byte for byte.
 */

import type { StandardErrorCode } from '@objectstack/spec/api';
import type { AnalyticsSqlDialect } from './text-match-sql.js';

/** The declared code of a statement this module cannot lower (see the module header). */
const INTERNAL_ERROR: StandardErrorCode = 'INTERNAL_ERROR';

/** Whether `dialect` reads a double-quoted token as something other than an identifier. */
export function needsIdentifierLowering(dialect: AnalyticsSqlDialect | string | undefined | null): boolean {
  return dialect === 'mysql';
}

/**
 * `name` quoted as one identifier in `dialect`: a backtick identifier on
 * MySQL, the ANSI `"name"` everywhere else. The quote character inside the
 * name is doubled, the escape both spellings share.
 */
export function quoteSqlIdentifier(name: string, dialect: AnalyticsSqlDialect | string | undefined | null): string {
  if (needsIdentifierLowering(dialect)) return `\`${name.replace(/`/g, '``')}\``;
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * `sql` — a statement or fragment written with ANSI `"identifier"` quotes —
 * with every identifier quoted for `dialect` (see the module header). The
 * input comes back unchanged on every dialect but MySQL.
 */
export function lowerIdentifierQuotes(sql: string, dialect: AnalyticsSqlDialect | string | undefined | null): string {
  if (!needsIdentifierLowering(dialect) || !sql.includes('"')) return sql;
  let out = '';
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    if (ch === "'" || ch === '`') {
      // A literal or an identifier already in the target spelling: copied as is.
      const end = closingQuote(sql, i, ch, ch === "'");
      out += sql.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      const stop = end === -1 ? n : end + 1;
      out += sql.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end === -1) throw unterminated('comment', i);
      out += sql.slice(i, end + 2);
      i = end + 2;
      continue;
    }
    if (ch === '"') {
      const end = closingQuote(sql, i, '"', false);
      const name = sql.slice(i + 1, end).replace(/""/g, '"');
      out += quoteSqlIdentifier(name, dialect);
      i = end + 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * The index of the quote that closes the token opened at `start`. A doubled
 * quote is an escaped one; with `backslash`, a backslash escapes the next
 * character (MySQL's default for string literals).
 */
function closingQuote(sql: string, start: number, quote: string, backslash: boolean): number {
  let j = start + 1;
  while (j < sql.length) {
    const c = sql[j];
    if (backslash && c === '\\') {
      j += 2;
      continue;
    }
    if (c === quote) {
      if (sql[j + 1] === quote) {
        j += 2;
        continue;
      }
      return j;
    }
    j += 1;
  }
  throw unterminated(quote === "'" ? 'string literal' : 'quoted identifier', start);
}

/** The refusal of a statement that cannot be lowered: `INTERNAL_ERROR` / 500 (module header). */
function unterminated(what: string, at: number): Error {
  const err = new Error(
    `[analytics] the compiled statement has an unterminated ${what} at offset ${at}, so its identifiers cannot ` +
      `be quoted for MySQL; the statement was NOT run`,
  ) as Error & { code?: string; status?: number };
  err.code = INTERNAL_ERROR;
  err.status = 500;
  return err;
}
