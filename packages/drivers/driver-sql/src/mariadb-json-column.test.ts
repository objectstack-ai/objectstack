// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43128] `mariadbJsonColumns` without a server: whom it asks, and what each
 * answer means. The live half is `schema-drift.mariadb-json.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { mariadbJsonColumns } from './mariadb-json-column.js';

/** A connection that answers `VERSION()` with `version` and the catalog read with `catalog`. */
function connection(version: string, catalog: () => unknown[]) {
  const asked: Array<{ sql: string; bindings?: unknown[] }> = [];
  const knex = {
    raw: async (sql: string, bindings?: unknown[]) => {
      asked.push({ sql, bindings });
      return sql.includes('VERSION()') ? [[{ sv: version }], []] : [catalog(), []];
    },
  } as unknown as Knex;
  return { knex, asked };
}

const MARIADB = '10.11.20-MariaDB-ubu2204';

describe('[#43128] mariadbJsonColumns', () => {
  it('answers the columns the catalog names, for the table asked', async () => {
    const { knex, asked } = connection(MARIADB, () => [{ name: 'tags' }, { name: 'meta' }]);
    expect([...(await mariadbJsonColumns(knex, 'orders'))]).toEqual(['tags', 'meta']);
    expect(asked[1]!.bindings).toEqual([null, 'orders']);
  });

  it('[#43198] takes the check in either quote style, so a session under ANSI_QUOTES reads the same columns', async () => {
    const { knex, asked } = connection(MARIADB, () => []);
    await mariadbJsonColumns(knex, 'orders');
    expect(asked[1]!.sql).toContain("CONCAT('json_valid(`', REPLACE(c.COLUMN_NAME, '`', '``'), '`)')");
    expect(asked[1]!.sql).toContain(`CONCAT('json_valid("', REPLACE(c.COLUMN_NAME, '"', '""'), '")')`);
  });

  it('reads the named database when one is given', async () => {
    const { knex, asked } = connection(MARIADB, () => []);
    await mariadbJsonColumns(knex, 'orders', 'legacy');
    expect(asked[1]!.bindings).toEqual(['legacy', 'orders']);
  });

  it('asks MySQL for its version and nothing more', async () => {
    const { knex, asked } = connection('8.0.46', () => [{ name: 'tags' }]);
    expect((await mariadbJsonColumns(knex, 'orders')).size).toBe(0);
    expect(asked).toHaveLength(1);
  });

  it('answers none where the server has no CHECK_CONSTRAINTS', async () => {
    const { knex } = connection('10.2.7-MariaDB', () => {
      throw Object.assign(new Error("Unknown table 'check_constraints' in information_schema"), { errno: 1109 });
    });
    expect((await mariadbJsonColumns(knex, 'orders')).size).toBe(0);
  });

  it('throws any other failed read instead of answering none', async () => {
    const { knex } = connection(MARIADB, () => {
      throw Object.assign(new Error('Connection lost'), { errno: -104 });
    });
    await expect(mariadbJsonColumns(knex, 'orders')).rejects.toThrow('Connection lost');
  });
});
