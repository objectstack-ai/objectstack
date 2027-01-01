// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { PhoneDigits } from '@objectstack/spec/data';
import { phoneDigitsMatchSql } from './phone-digits-sql.js';
import type { TextMatchDialect } from './text-match-sql.js';

const compile = (dialect: TextMatchDialect) => {
  const bindings: unknown[] = [];
  const sql = phoneDigitsMatchSql(dialect, PhoneDigits.of('2025550133'), {
    column: () => 'c',
    value: (v) => { bindings.push(v); return '?'; },
  });
  return { sql, bindings };
};
const replaced = (expr: string) =>
  `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(${expr}, ' ', ''), '-', ''), '(', ''), ')', ''), '.', ''), '+', '')`;

describe('phoneDigitsMatchSql', () => {
  it.each<[TextMatchDialect, string, string]>([
    ['sqlite', `instr(${replaced('c')}, ?) > 0`, '2025550133'],
    ['postgres', "translate(c, ' -().+', '') LIKE ?", '%2025550133%'],
    // An empty third argument is NULL on Oracle, so `0` is mapped to itself.
    ['oracle', "translate(c, '0 -().+', '0') LIKE ?", '%2025550133%'],
    ['mysql', `${replaced('CAST(c AS BINARY)')} LIKE CAST(? AS BINARY)`, '%2025550133%'],
    ['mssql', `${replaced('c')} LIKE ?`, '%2025550133%'],
  ])('%s', (dialect, sql, bound) => {
    expect(compile(dialect)).toEqual({ sql, bindings: [bound] });
  });
});
