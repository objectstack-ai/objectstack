// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * On MySQL, the ObjectQL face's SQL echo of a read-scoped query is spelt in
 * ONE identifier dialect throughout.
 *
 * ## The shape this closes
 *
 * `ObjectQLStrategy.generateSql` hands the read-scope compiler the datasource's
 * dialect, and on MySQL that compiler lowers its fragment to backtick
 * identifiers (`compileScopedFilterToSql`, `read-scope-sql.ts`). The rest of the
 * echo — the select list, `FROM "table"`, `GROUP BY`, `ORDER BY` — was written
 * in the ANSI `"name"` spelling and never lowered. So a read-scoped query on
 * MySQL echoed `SELECT "region" … FROM "deal" WHERE (\`owner\` = $1) …`: in
 * MySQL's stock `sql_mode` the double-quoted tokens are string literals, and
 * the text answers neither quoting style.
 *
 * ## Which arm of the card, and why
 *
 * The echo is lowered at its exit, with the same `lowerIdentifierQuotes` the
 * native face's `assembleStatement` applies to the statement it runs, so both
 * faces print MySQL identifiers on MySQL. The other arm (keep the echo ANSI
 * and compile the scope fragment ANSI to match) would print a statement that
 * still does not parse on a stock MySQL server, and would need the scope
 * compiler to drop the dialect it uses for its MySQL-only constructs.
 *
 * ## The cells
 *
 *   - **mysql, read-scoped** → no `"` anywhere in the echo; the base table, the
 *     grouped column and the scope's column are backtick identifiers.
 *   - **mysql, no read scope** → the same: the lowering is the echo's, not the
 *     scope's.
 *   - **sqlite / postgres / unknown** → the echo keeps its ANSI spelling (the
 *     lowering returns its input unchanged on every dialect but MySQL).
 *   - **the bound params** are the same on MySQL and on SQLite: the lowering
 *     rewrites identifier quotes only, never a value.
 *
 * TEXT only: the echo is a rendering and is never executed; no MySQL server
 * is provisioned in this cell.
 */

import { describe, it, expect } from 'vitest';
import type { Cube } from '@objectstack/spec/data';
import type { AnalyticsQuery } from '@objectstack/spec/contracts';

import { ObjectQLStrategy } from '../strategies/objectql-strategy.js';
import type { DatasetScopedStrategyContext } from '../strategies/types.js';

const TABLE = 'os42034_deal';

const CUBE: Cube = {
  name: 'os42034_cube',
  title: 'Echo dialect cube',
  sql: TABLE,
  measures: { amount_sum: { label: 'Amount', type: 'sum', sql: 'amount' } },
  dimensions: { region: { label: 'Region', type: 'string', sql: 'region' } },
  public: true,
} as unknown as Cube;

const QUERY = {
  cube: 'os42034_cube',
  measures: ['amount_sum'],
  dimensions: ['region'],
  order: { region: 'asc' },
  limit: 10,
  timezone: 'UTC',
} as unknown as AnalyticsQuery;

const SCOPE = { owner: 'u1' };

const ctxFor = (dialect: string | undefined, scoped: boolean): DatasetScopedStrategyContext =>
  ({
    getCube: (name: string) => (name === CUBE.name ? CUBE : undefined),
    queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }),
    ...(dialect ? { sqlDialect: () => dialect } : {}),
    ...(scoped ? { getReadScope: (object: string) => (object === TABLE ? SCOPE : undefined) } : {}),
  }) as unknown as DatasetScopedStrategyContext;

const echo = (dialect: string | undefined, scoped = true) =>
  new ObjectQLStrategy().generateSql(QUERY, ctxFor(dialect, scoped));

describe('the ObjectQL echo on MySQL is one identifier dialect throughout', () => {
  it('a read-scoped query echoes backtick identifiers only', async () => {
    const { sql } = await echo('mysql');
    expect(sql).not.toContain('"');
    expect(sql).toContain(`FROM \`${TABLE}\``);
    expect(sql).toContain('`region`');
    expect(sql).toContain('`owner`');
  });

  it('a query with no read scope is lowered the same way', async () => {
    const { sql } = await echo('mysql', false);
    expect(sql).not.toContain('"');
    expect(sql).toContain(`FROM \`${TABLE}\``);
  });

  it('the lowering rewrites identifiers only: the bound params match the SQLite echo', async () => {
    const mysql = await echo('mysql');
    const sqlite = await echo('sqlite');
    expect(mysql.params).toEqual(sqlite.params);
    expect(mysql.params).toContain('u1');
  });

  it.each(['sqlite', 'postgres', undefined])('dialect %s keeps the ANSI spelling', async (dialect) => {
    const { sql } = await echo(dialect);
    expect(sql).toContain(`FROM "${TABLE}"`);
    expect(sql).not.toContain('`');
  });
});
