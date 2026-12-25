// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44981] `databaseMakesKey` says who makes the key of a new row that is sent
 * without one, and `create()` does what it says. SQLite runs everywhere;
 * PostgreSQL and MySQL where `OS_TEST_POSTGRES_URL` and `OS_TEST_MYSQL_URL` name
 * a server (a named skip without them).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SqlDriver } from './sql-driver.js';
import { DIALECT_CELLS, LIVE_CELL_TIMEOUT_MS, declareDialectCell, type DialectId } from './live-dialect-matrix.testkit.js';

const BYPASS = { bypassTenantAudit: true } as const;

/** The key columns of each dialect: the DDL, and whether the database makes the key. */
const KEYS: Record<DialectId, Record<string, [ddl: string, made: boolean]>> = {
  sqlite: {
    rowid: ['INTEGER PRIMARY KEY', true],
    not_the_rowid: ['INT PRIMARY KEY', false],
    text: ['text PRIMARY KEY', false],
    uuid: ['uuid PRIMARY KEY', false],
  },
  pg: {
    serial: ['serial PRIMARY KEY', true],
    identity: ['bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY', true],
    text: ['varchar(100) PRIMARY KEY', false],
    uuid: ['uuid PRIMARY KEY DEFAULT gen_random_uuid()', false],
  },
  mysql: {
    auto_increment: ['bigint AUTO_INCREMENT PRIMARY KEY', true],
    text: ['varchar(100) PRIMARY KEY', false],
  },
};

for (const dialect of DIALECT_CELLS) {
  declareDialectCell(dialect, '[#44981] who makes the key', (cell) => {
    describe(`[#44981] who makes the key: ${cell.label}`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      let driver: SqlDriver;
      beforeAll(async () => {
        driver = new SqlDriver(cell.config());
        await driver.connect();
      });
      afterAll(async () => {
        for (const shape of [...Object.keys(KEYS[cell.id]), 'own']) await driver.getKnex().raw(`DROP TABLE IF EXISTS t44981_${shape}`);
        await driver.disconnect();
      });

      it.each(Object.entries(KEYS[cell.id]))('%s: the answer is what a create does', async (shape, [ddl, made]) => {
        const table = `t44981_${shape}`;
        const name = `o44981_${shape}`;
        await driver.getKnex().raw(`DROP TABLE IF EXISTS ${table}`);
        await driver.getKnex().raw(`CREATE TABLE ${table} (key_col ${ddl}, title varchar(50))`);
        driver.registerExternalObject({ name, external: { remoteName: table, columnMap: { key_col: 'id' } }, fields: { title: { type: 'text' } } });
        expect(await driver.databaseMakesKey(name)).toBe(made);
        const { id } = await driver.create(name, { title: 'a' }, BYPASS);
        expect(/^\d+$/.test(String(id))).toBe(made);
      });

      it('a table this driver created takes the ids it is given', async () => {
        await driver.initObjects([{ name: 't44981_own', fields: { title: { type: 'text' } } }]);
        expect(await driver.databaseMakesKey('t44981_own')).toBe(false);
      });
    });
  });
}

describe('[#44981] what the question costs', () => {
  it('the catalog is read once, and the create after it reads nothing more', async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    const knex = driver.getKnex();
    await knex.raw('CREATE TABLE numbers (id INTEGER PRIMARY KEY, title text)');
    driver.registerExternalObject({ name: 'ext', external: { remoteName: 'numbers' }, fields: { title: { type: 'text' } } });
    const sent: string[] = [];
    knex.on('query', ({ sql }: { sql: string }) => sent.push(sql));
    await driver.databaseMakesKey('ext');
    const asked = sent.length;
    expect(asked).toBeGreaterThan(0);
    await driver.databaseMakesKey('ext');
    expect(sent).toHaveLength(asked);
    await driver.create('ext', { title: 'a' }, BYPASS);
    expect(sent.slice(asked).filter((sql) => /pragma|sqlite_master/i.test(sql))).toEqual([]);
    await driver.disconnect();
  });
});
