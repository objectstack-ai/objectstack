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
 * written into the text (`''`, `'[]'`) are single-quoted. That rests on two
 * premises about text the compilers forward but do not write. First,
 * `CubeSchema`'s column-reference rule (#20943): a cube member's `sql` is a
 * column reference, so an authored cube cannot hand in a double-quoted string.
 * Second, the in-repo driver hook: `SqlDriver#temporalFilterColumnSql`, which
 * the host's `coerceTemporalFilterColumn` asks, wraps the column it is handed
 * and writes no double-quoted token of its own. Text that breaks either
 * premise (a cube that never met the parse, another host's hook) is re-spelt
 * by the same rule.
 *
 * The lowering walks the text and copies unchanged the tokens it must not
 * touch: single-quoted literals (a doubled `''`, and the backslash escape that
 * MySQL applies under its default `sql_mode`), backtick identifiers (a doubled
 * backtick), and comments. The comment arms are ANSI's, not MySQL's: `--`
 * opens a comment to the end of the line with or without the whitespace MySQL
 * requires after it, `/*` opens a block comment that ends at the first
 * star-slash, and there is no `#` arm. No compiler here writes a comment.
 * Each double-quoted identifier is rewritten to a backtick one, its inner
 * backticks doubled and its doubled `""` undone. An unterminated token is a
 * compiler defect, and it is refused rather than guessed at.
 *
 * ## What a refusal is
 *
 * A declared server fault, `INTERNAL_ERROR` / **500**, in the ADR-0112
 * envelope; its message names the token kind and its offset. The read-scope
 * compiler re-declares it in its own envelope (`READ_SCOPE_COMPILE_FAILED` /
 * 500).
 *
 * The message travels to the caller, so it carries nothing else from the
 * input. An offset alone gives the operator nothing to count it in, so a
 * caller that hands {@link lowerIdentifierQuotes} an
 * {@link IdentifierQuoteRefusalLog} also gets ONE server-side `error` line
 * per refusal: the subject the caller names (the object, and the alias or
 * cube), the offset, the text's length, and an excerpt of the text from
 * {@link REFUSAL_EXCERPT_BEFORE} characters before the offset to
 * {@link REFUSAL_EXCERPT_AFTER} after it, JSON-quoted so a newline in the text
 * cannot split the line. The text holds identifiers and SQL the compilers and
 * the host composed; every value is a bound parameter, so no value reaches
 * the line. The thrown message is the same with or without the log.
 *
 * Every dialect but MySQL gets its input back unchanged, byte for byte.
 */

import type { StandardErrorCode } from '@objectstack/spec/api';
import type { AnalyticsSqlDialect } from './text-match-sql.js';

/** The declared code of a statement this module cannot lower (see the module header). */
const INTERNAL_ERROR: StandardErrorCode = 'INTERNAL_ERROR';

/** Characters of the refused text the log line keeps before the offset (module header). */
export const REFUSAL_EXCERPT_BEFORE = 40;
/** Characters of the refused text the log line keeps from the offset on (module header). */
export const REFUSAL_EXCERPT_AFTER = 80;

/**
 * Where a refusal is written for the operator, and what the refused text is
 * (module header, "What a refusal is").
 */
export interface IdentifierQuoteRefusalLog {
  /** The server logger; absent writes no line. */
  readonly logger: { error?(message: string): void; warn(message: string): void } | undefined;
  /** The text named for the operator, e.g. `the statement for object "task" (cube "task")`. */
  readonly subject: string;
}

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
 * input comes back unchanged on every dialect but MySQL. A refusal is written
 * to `refusalLog` when one is given.
 */
export function lowerIdentifierQuotes(
  sql: string,
  dialect: AnalyticsSqlDialect | string | undefined | null,
  refusalLog?: IdentifierQuoteRefusalLog,
): string {
  if (!needsIdentifierLowering(dialect) || !sql.includes('"')) return sql;
  let out = '';
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    if (ch === "'" || ch === '`') {
      // A literal or an identifier already in the target spelling: copied as is.
      const end = closingQuote(sql, i, ch, ch === "'", refusalLog);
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
      if (end === -1) throw unterminated('comment', sql, i, refusalLog);
      out += sql.slice(i, end + 2);
      i = end + 2;
      continue;
    }
    if (ch === '"') {
      const end = closingQuote(sql, i, '"', false, refusalLog);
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
function closingQuote(
  sql: string,
  start: number,
  quote: string,
  backslash: boolean,
  refusalLog: IdentifierQuoteRefusalLog | undefined,
): number {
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
  throw unterminated(quote === "'" ? 'string literal' : 'quoted identifier', sql, start, refusalLog);
}

/**
 * The refusal of a statement that cannot be lowered: `INTERNAL_ERROR` / 500,
 * its message bounded, and the server-side line written (module header).
 */
function unterminated(what: string, sql: string, at: number, refusalLog: IdentifierQuoteRefusalLog | undefined): Error {
  const logger = refusalLog?.logger;
  if (logger) {
    const from = Math.max(0, at - REFUSAL_EXCERPT_BEFORE);
    const to = Math.min(sql.length, at + REFUSAL_EXCERPT_AFTER);
    const line =
      `[analytics] identifier-quote refusal: ${refusalLog.subject} has an unterminated ${what} at offset ${at} ` +
      `of ${sql.length}, so it was NOT run; the text from offset ${from} to ${to}: ${JSON.stringify(sql.slice(from, to))}`;
    if (typeof logger.error === 'function') logger.error(line);
    else logger.warn(line);
  }
  const err = new Error(
    `[analytics] the compiled statement has an unterminated ${what} at offset ${at}, so its identifiers cannot ` +
      `be quoted for MySQL; the statement was NOT run`,
  ) as IdentifierQuoteRefusal;
  err.code = INTERNAL_ERROR;
  err.status = 500;
  err.token = what;
  err.offset = at;
  return err;
}

/**
 * The refusal {@link lowerIdentifierQuotes} throws: the declared code and
 * status, and the token kind and offset its message names, so a caller that
 * lowers something other than a whole statement (the read-scope compiler's
 * fragment) can say so in its own sentence.
 */
export type IdentifierQuoteRefusal = Error & { code?: string; status?: number; token?: string; offset?: number };
