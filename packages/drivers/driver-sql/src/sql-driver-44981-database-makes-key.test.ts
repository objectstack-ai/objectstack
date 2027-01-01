// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44981] `databaseMakesKey` says who makes the key of a new row that is sent
 * without one, and `create()` does what it says. SQLite runs everywhere;
 * PostgreSQL and MySQL where `OS_TEST_POSTGRES_URL` and `OS_TEST_MYSQL_URL` name
 * a server (a named skip without them).
 *
 * [#47314] `makeKeys` gives the keys themselves where the driver makes them.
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
    short_text: ['char(20) PRIMARY KEY', false],
    uuid: ['uuid PRIMARY KEY DEFAULT gen_random_uuid()', false],
  },
  mysql: {
    auto_increment: ['bigint AUTO_INCREMENT PRIMARY KEY', true],
    text: ['varchar(100) PRIMARY KEY', false],
    short_text: ['varchar(16) PRIMARY KEY', false],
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
        for (const shape of [...Object.keys(KEYS[cell.id]), 'own', 'lost']) await driver.getKnex().raw(`DROP TABLE IF EXISTS t44981_${shape}`);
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
        // [#47314] The keys the driver makes are of the form that create got, and the column holds them.
        const keys = await driver.makeKeys(name, 2);
        expect(keys?.length).toBe(made ? undefined : 2);
        for (const key of keys ?? []) {
          expect(key).toHaveLength(String(id).trimEnd().length);
          expect(String((await driver.create(name, { id: key, title: 'b' }, BYPASS)).id).trimEnd()).toBe(key);
        }
      });

      it('a lost answer is not read as a taken number, so the row is not written again', async () => {
        const knex = driver.getKnex();
        const [ddl] = Object.values(KEYS[cell.id]).find(([, made]) => made)!;
        await knex.raw('DROP TABLE IF EXISTS t44981_lost');
        await knex.raw(`CREATE TABLE t44981_lost (id ${ddl}, code varchar(20), title varchar(80))`);
        driver.registerExternalObject({
          name: 'o44981_lost', external: { remoteName: 't44981_lost' },
          fields: { id: { type: 'text' }, code: { type: 'autonumber', format: 'N-{0000}' }, title: { type: 'text' } },
        });
        await driver.create('o44981_lost', { title: 'first' }, BYPASS);
        // Below knex, which then puts the statement and its values before the message.
        const client = knex.client as { _query(connection: unknown, query: { sql?: string }): Promise<unknown> };
        const send = client._query.bind(client);
        client._query = async (connection, query) => {
          const answer = await send(connection, query);
          if (!/^insert into .t44981_lost/i.test(query.sql ?? '')) return answer;
          client._query = send;
          throw new Error('Connection lost: The server closed the connection.');
        };
        await expect(driver.create('o44981_lost', { title: 'a duplicate entry, a duplicate key' }, BYPASS)).rejects.toThrow('Connection lost');
        expect((await knex('t44981_lost').select('code').orderBy('id')).map((row: { code: string }) => row.code)).toEqual(['N-0001', 'N-0002']);
      });

      it('a table this driver created takes the ids it is given', async () => {
        await driver.initObjects([{ name: 't44981_own', fields: { title: { type: 'text' } } }]);
        expect(await driver.databaseMakesKey('t44981_own')).toBe(false);
        expect(await driver.makeKeys('t44981_own', 1)).toBeUndefined();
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
    await driver.makeKeys('ext', 1);
    expect(sent).toHaveLength(asked);
    await driver.create('ext', { title: 'a' }, BYPASS);
    expect(sent.slice(asked).filter((sql) => /pragma|sqlite_master/i.test(sql))).toEqual([]);
    await driver.disconnect();
  });
});
