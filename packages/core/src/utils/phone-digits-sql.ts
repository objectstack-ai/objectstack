// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The SQL of a `PhoneDigits` comparand (`@objectstack/spec/data`,
 * `phone-digits.ts`): does the column hold these digits in a row once its
 * telephone signs are left out?
 *
 * ## The plan
 *
 * The expression names the column inside a function, so an index on the column
 * cannot serve it. It takes none away: the `$icontains` clause it stands in for
 * folds the column and begins with a wildcard, so that one reads every row too.
 * Measured on `phone` with an index on it: 1,000,000 rows on PostgreSQL 16,
 * 1324 ms before and 400 ms with this; 200,000 rows on MySQL 8.0, 366 and
 * 117 ms; 200,000 rows on SQLite, 15 and 66 ms. The scan is the same kind on
 * each, and an equality beside it (`organization_id`) keeps its index.
 *
 * The signs are literals in the SQL, from the spec's fixed list, so the
 * expression can be indexed by an operator who needs it (`pg_trgm` over the
 * same `translate(…)`); the digits are bound.
 */

import { PHONE_SIGNS } from '@objectstack/spec/data';
import type { TextMatchDialect, TextMatchEmitters } from './text-match-sql.js';

/** `expr` without any of {@link PHONE_SIGNS}, by nested `REPLACE`, which every dialect has. */
function withoutSignsByReplace(expr: string): string {
  return PHONE_SIGNS.reduce((out, sign) => `REPLACE(${out}, '${sign}', '')`, expr);
}

/**
 * The predicate for `comparand` on `dialect`. The digits hold no wildcard, so
 * the `LIKE` arms need no `ESCAPE`. Only the digits are asked for, so a caller
 * that reads the spec's CommonJS types may hand over the value it checked.
 */
export function phoneDigitsMatchSql(
  dialect: TextMatchDialect,
  comparand: { readonly digits: string },
  emit: TextMatchEmitters,
): string {
  const pattern = `%${comparand.digits}%`;
  switch (dialect) {
    case 'sqlite': {
      const column = withoutSignsByReplace(emit.column());
      return `instr(${column}, ${emit.value(comparand.digits)}) > 0`;
    }
    case 'postgres': {
      const column = `translate(${emit.column()}, '${PHONE_SIGNS.join('')}', '')`;
      return `${column} LIKE ${emit.value(pattern)}`;
    }
    case 'oracle': {
      // Oracle reads an empty third argument as NULL and answers NULL for every
      // row, so one character that stays is mapped to itself.
      const column = `translate(${emit.column()}, '0${PHONE_SIGNS.join('')}', '0')`;
      return `${column} LIKE ${emit.value(pattern)}`;
    }
    case 'mysql': {
      const column = withoutSignsByReplace(`CAST(${emit.column()} AS BINARY)`);
      return `${column} LIKE CAST(${emit.value(pattern)} AS BINARY)`;
    }
    default: {
      const column = withoutSignsByReplace(emit.column());
      return `${column} LIKE ${emit.value(pattern)}`;
    }
  }
}
