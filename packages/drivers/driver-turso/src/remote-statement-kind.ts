// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44244] What a raw statement does, read from its first keyword.
 *
 * Two readers, and each is wrong on the safe side when a text is unclear:
 * {@link isReadStatement} answers `false` (the statement waits with the
 * writes), {@link runsInUnit} answers `false` (the statement is refused).
 */

/** The first keyword of `sql`, upper-case, after white space, comments and a leading `;`. */
export function firstKeyword(sql: string): string {
  let at = 0;
  for (;;) {
    while (/[\s;]/.test(sql.charAt(at))) at += 1;
    const [open, close] = sql.startsWith('--', at) ? ['--', '\n'] : sql.startsWith('/*', at) ? ['/*', '*/'] : ['', ''];
    if (!open) return (/^[A-Za-z]+/.exec(sql.slice(at))?.[0] ?? '').toUpperCase();
    const end = sql.indexOf(close, at + open.length);
    // A comment that never ends: there is no statement behind it.
    if (end < 0) return '';
    at = end + close.length;
  }
}

const READS: ReadonlySet<string> = new Set(['SELECT', 'VALUES', 'EXPLAIN']);
const WRITES_IN_WITH = /\b(?:INSERT|UPDATE|DELETE|REPLACE)\b/i;
const TABLE_INFO = /^\W*PRAGMA\s+table_info\b/i;

/** Whether `sql` is known to be a read. */
export function isReadStatement(sql: string): boolean {
  const keyword = firstKeyword(sql);
  if (keyword === 'WITH') return !WRITES_IN_WITH.test(sql);
  return READS.has(keyword) || (keyword === 'PRAGMA' && TABLE_INFO.test(sql));
}

const IN_UNIT: ReadonlySet<string> = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'REPLACE', 'WITH', 'VALUES']);

/** Whether a raw statement may run in a short transaction: rows only, no schema work and no transaction control. */
export function runsInUnit(sql: string): boolean {
  return IN_UNIT.has(firstKeyword(sql));
}
