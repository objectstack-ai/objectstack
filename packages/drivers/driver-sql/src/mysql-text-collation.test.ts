// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41874] Which collation a table created on the MySQL family names, and the
 * DDL that names it. Compile-only and pure: the live MySQL / MariaDB cells
 * that read the row sets live beside the driver's other live-dialect pins.
 */

import { describe, expect, it, vi } from 'vitest';
import knexFactory from 'knex';
import type { Knex } from 'knex';
import {
  MARIADB_EXACT_TEXT_COLLATION,
  MYSQL_EXACT_TEXT_COLLATION,
  applyExactTextCollation,
  exactTextCollationFor,
  resolveExactTextCollation,
} from './mysql-text-collation.js';

describe('exactTextCollationFor', () => {
  it.each([
    ['8.0.46-0ubuntu0.24.04.6', MYSQL_EXACT_TEXT_COLLATION],
    ['8.0.17', MYSQL_EXACT_TEXT_COLLATION],
    ['8.4.3', MYSQL_EXACT_TEXT_COLLATION],
    ['9.1.0', MYSQL_EXACT_TEXT_COLLATION],
    ['10.11.14-MariaDB-0ubuntu0.24.04.1', MARIADB_EXACT_TEXT_COLLATION],
    ['11.4.2-MariaDB', MARIADB_EXACT_TEXT_COLLATION],
  ])('a utf8mb4 database on %s takes %s', (version, collation) => {
    expect(exactTextCollationFor(version, 'utf8mb4')).toEqual({ collation });
  });

  it.each([
    ['8.0.16'],
    ['5.7.44-log'],
    ['8.0.11-TiDB-v7.5.0'],
    [''],
    [undefined],
  ])('a server answering %s keeps the default', (version) => {
    const verdict = exactTextCollationFor(version, 'utf8mb4');
    expect(verdict.collation).toBeNull();
    expect('reason' in verdict && verdict.reason).toMatch(/has no utf8mb4_0900_bin/);
  });

  it.each([['latin1'], ['utf8mb3'], ['utf8'], [null]])('a %s database keeps the default on either family', (charset) => {
    for (const version of ['8.0.46', '10.11.14-MariaDB']) {
      const verdict = exactTextCollationFor(version, charset);
      expect(verdict.collation).toBeNull();
      expect('reason' in verdict && verdict.reason).toMatch(/not utf8mb4/);
    }
  });

  it('reads the character set case-insensitively', () => {
    expect(exactTextCollationFor('8.0.46', 'UTF8MB4')).toEqual({ collation: MYSQL_EXACT_TEXT_COLLATION });
  });
});

describe('applyExactTextCollation', () => {
  const knex = knexFactory({ client: 'mysql2', connection: {} });
  const create = (collation: string | null) =>
    knex.schema.createTable('t', (t) => {
      applyExactTextCollation(t, collation);
      t.string('id').primary();
      t.text('body');
    }).toString();

  it('names the collation as the table default', () => {
    expect(create(MYSQL_EXACT_TEXT_COLLATION)).toMatch(/\) collate utf8mb4_0900_bin$/);
  });

  it('leaves the statement as it was on null', () => {
    const sql = create(null);
    expect(sql).not.toMatch(/collate/i);
    expect(sql).toBe('create table `t` (`id` varchar(255), `body` text, primary key (`id`))');
  });
});

describe('resolveExactTextCollation', () => {
  const fakeKnex = (sv: string, cs: string) =>
    ({ raw: vi.fn(async () => [[{ sv, cs }], []]) }) as unknown as Knex;

  it('answers the collation and says nothing when it applies', async () => {
    const warn = vi.fn();
    expect(await resolveExactTextCollation(fakeKnex('8.0.46', 'utf8mb4'), { warn })).toBe(MYSQL_EXACT_TEXT_COLLATION);
    expect(warn).not.toHaveBeenCalled();
  });

  it('answers null and says so once per knex instance', async () => {
    const warn = vi.fn();
    const knex = fakeKnex('8.0.46', 'latin1');
    expect(await resolveExactTextCollation(knex, { warn })).toBeNull();
    expect(await resolveExactTextCollation(knex, { warn })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/keep its default collation, because the database's character set is latin1/);
    await resolveExactTextCollation(fakeKnex('5.7.44', 'utf8mb4'), { warn });
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
