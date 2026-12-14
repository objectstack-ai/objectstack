// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * On SQLite, a row read and a boolean filter give every text spelling of a
 * boolean cell one boolean: the spelling's own, from the one table the write
 * door also reads (`SQLITE_BOOLEAN_TEXT_SPELLINGS`).
 *
 * Each spelling is stored as text in a TEXT-affinity column (a `text` field
 * retyped to `boolean`) before a boot that skips schema sync, so no convergence
 * rewrites it. For each one, `find()` and `distinct()` must present the boolean
 * the table gives it, and exactly one of `= true` / `= false` must select it:
 * the one of that same boolean.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { SqlDriver } from './sql-driver.js';
import { SQLITE_BOOLEAN_TEXT_SPELLINGS } from './sql-driver-sqlite-serialisation.js';

const TABLE = 'bool_spelling_agreement';

function sqliteDriver(): SqlDriver {
  return new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
}

const idOf = (text: string) => `s_${text.replace('.', '_')}`;

describe('driver-sql (sqlite) — a row read and a boolean filter give every text spelling of a boolean the same boolean', () => {
  let driver: SqlDriver;

  beforeAll(async () => {
    driver = sqliteDriver();
    await driver.initObjects([{ name: TABLE, fields: { flag: { type: 'text' } } }]);
    await (driver as any).knex(TABLE).insert(SQLITE_BOOLEAN_TEXT_SPELLINGS.map((s) => ({ id: idOf(s.text), flag: s.text })));
    driver.registerObjectMetadata([{ name: TABLE, fields: { flag: { type: 'boolean' } } }]);
  });

  afterAll(async () => {
    await driver.disconnect();
  });

  it('the fixture: every spelling is stored as text', async () => {
    const rows = await (driver as any).knex.raw(`select flag, typeof(flag) as t from ${TABLE} order by id`);
    expect(rows.map((r: any) => [r.flag, r.t]).sort()).toEqual(SQLITE_BOOLEAN_TEXT_SPELLINGS.map((s) => [s.text, 'text']).sort());
  });

  for (const spelling of SQLITE_BOOLEAN_TEXT_SPELLINGS) {
    it(`'${spelling.text}': find(), distinct() and the boolean filters all answer ${spelling.value}`, async () => {
      const id = idOf(spelling.text);
      const only = { id };
      const rows = (await driver.find(TABLE, { where: only } as DriverQuery)) as Array<{ flag: unknown }>;
      const distinct = await driver.distinct(TABLE, 'flag', only);
      const selectedBy = async (value: boolean) =>
        ((await driver.find(TABLE, { where: { id, flag: value } } as DriverQuery)) as unknown[]).length === 1;
      expect({
        rowRead: rows.map((r) => r.flag),
        distinct: [...distinct],
        selectedByTrue: await selectedBy(true),
        selectedByFalse: await selectedBy(false),
      }).toEqual({
        rowRead: [spelling.value],
        distinct: [spelling.value],
        selectedByTrue: spelling.value,
        selectedByFalse: !spelling.value,
      });
    });
  }
});
