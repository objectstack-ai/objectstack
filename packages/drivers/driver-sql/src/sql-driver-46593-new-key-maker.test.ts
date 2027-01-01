// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46593] An introspection says who makes the key of a new row, so an import
 * can ask for the key where nobody does. SQLite runs everywhere; PostgreSQL and
 * MySQL where `OS_TEST_POSTGRES_URL` and `OS_TEST_MYSQL_URL` name a server (a
 * named skip without them). SQL Server and Oracle: the statement each is asked
 * with, and what is made of its answer.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SqlDriver } from './sql-driver.js';
import { newKeyMaker, type NewKeyMaker } from './sql-driver-federated-key.js';
import { DIALECT_CELLS, LIVE_CELL_TIMEOUT_MS, declareDialectCell, type DialectId } from './live-dialect-matrix.testkit.js';

const KEYS: Record<DialectId, Record<string, [ddl: string, maker: NewKeyMaker]>> = {
  sqlite: {
    rowid: ['INTEGER PRIMARY KEY', 'database'],
    not_the_rowid: ['INT PRIMARY KEY', 'none'],
    bigint: ['bigint PRIMARY KEY', 'none'],
    numeric: ['numeric(12,2) PRIMARY KEY', 'none'],
    date: ['date PRIMARY KEY', 'none'],
    text: ['text PRIMARY KEY', 'none'],
    text_default: ["text DEFAULT (hex(randomblob(4))) PRIMARY KEY", 'database'],
    uuid: ['uuid PRIMARY KEY', 'uuid'],
  },
  pg: {
    plain: ['integer PRIMARY KEY', 'none'],
    serial: ['serial PRIMARY KEY', 'database'],
    identity: ['bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY', 'database'],
    text: ['varchar(100) PRIMARY KEY', 'none'],
    text_default: ['text DEFAULT md5(random()::text) PRIMARY KEY', 'database'],
    uuid: ['uuid PRIMARY KEY', 'uuid'],
  },
  mysql: {
    plain: ['bigint PRIMARY KEY', 'none'],
    auto_increment: ['bigint AUTO_INCREMENT PRIMARY KEY', 'database'],
    // [#47223] MySQL does not say what key a default made, so a create needs one.
    number_default: ['bigint DEFAULT 7 PRIMARY KEY', 'none'],
    text: ['varchar(100) PRIMARY KEY', 'none'],
    uuid: ['binary(16) PRIMARY KEY', 'uuid'],
  },
};

/** A trigger that numbers the row, on the dialects whose trigger can set a key. */
const TRIGGER: Partial<Record<DialectId, string[]>> = {
  pg: [
    'CREATE OR REPLACE FUNCTION f46593() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.key_col := 7; RETURN NEW; END $$',
    'CREATE TRIGGER g46593 BEFORE INSERT ON t46593_plain FOR EACH ROW EXECUTE FUNCTION f46593()',
  ],
  mysql: ['CREATE TRIGGER g46593 BEFORE INSERT ON t46593_plain FOR EACH ROW SET NEW.key_col = 7'],
};

/** One that runs once the row is stored, so it can set no key. */
const AFTER_TRIGGER: Partial<Record<DialectId, string[]>> = {
  pg: [
    'CREATE OR REPLACE FUNCTION f46593_after() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$',
    'CREATE TRIGGER g46593_after AFTER INSERT ON t46593_plain FOR EACH ROW EXECUTE FUNCTION f46593_after()',
  ],
  mysql: ['CREATE TRIGGER g46593_after AFTER INSERT ON t46593_plain FOR EACH ROW SET @os46593 = NEW.key_col'],
};

for (const dialect of DIALECT_CELLS) {
  declareDialectCell(dialect, '[#46593] who makes a new key', (cell) => {
    describe(`[#46593] who makes a new key: ${cell.label}`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      let driver: SqlDriver;
      const tables = [...Object.keys(KEYS[cell.id]), 'two', 'nothing'].map((shape) => `t46593_${shape}`);
      const drop = async () => { for (const table of tables) await driver.getKnex().raw(`DROP TABLE IF EXISTS ${table}`); };
      const makers = async () => Object.fromEntries(Object.entries((await driver.introspectSchema()).tables)
        .filter(([name]) => tables.includes(name)).map(([name, table]) => [name.slice('t46593_'.length), (table as { newKeyMaker?: NewKeyMaker }).newKeyMaker]));
      beforeAll(async () => {
        driver = new SqlDriver(cell.config());
        await driver.connect();
        await drop();
        for (const [shape, [ddl]] of Object.entries(KEYS[cell.id])) await driver.getKnex().raw(`CREATE TABLE t46593_${shape} (key_col ${ddl}, title varchar(50))`);
        await driver.getKnex().raw('CREATE TABLE t46593_two (a integer, b integer, PRIMARY KEY (a, b))');
        await driver.getKnex().raw('CREATE TABLE t46593_nothing (a integer)');
      });
      afterAll(async () => {
        await drop();
        if (cell.id === 'pg') await driver.getKnex().raw('DROP FUNCTION IF EXISTS f46593()');
        await driver.disconnect();
      });

      it('the introspection says it of a key of one column, and of no other table', async () => {
        const said = Object.fromEntries(Object.entries(KEYS[cell.id]).map(([shape, [, maker]]) => [shape, maker]));
        expect(await makers()).toEqual({ ...said, two: undefined, nothing: undefined });
      });

      it.runIf(AFTER_TRIGGER[cell.id])('a trigger that runs after the row is stored makes no key', async () => {
        for (const statement of AFTER_TRIGGER[cell.id]!) await driver.getKnex().raw(statement);
        expect((await makers()).plain).toBe('none');
      });

      // [#47223] Nor what a trigger made, though the trigger sets it.
      it.runIf(TRIGGER[cell.id])('a trigger that may set the key counts as the database, but not on MySQL', async () => {
        for (const statement of TRIGGER[cell.id]!) await driver.getKnex().raw(statement);
        expect((await makers()).plain).toBe(cell.id === 'mysql' ? 'none' : 'database');
      });
    });
  });
}

describe('[#46593] what is made of a catalog that is not run here', () => {
  const asked: string[] = [];
  const answering = (dialect: string, answer: () => unknown) => ({
    client: { dialect }, raw: async (sql: string) => { asked.push(sql); return answer(); },
  }) as unknown as Parameters<typeof newKeyMaker>[0];

  it.each<[string, unknown[], NewKeyMaker | undefined]>([
    ['an identity', [{ type: 'int', unfilled: 0 }], 'database'],
    ['a plain number', [{ type: 'int', unfilled: 1 }], 'none'],
    ['a plain text', [{ type: 'nvarchar', unfilled: 1 }], 'none'],
    ['a uniqueidentifier', [{ type: 'uniqueidentifier', unfilled: 1 }], 'uuid'],
    ['no such column', [], undefined],
  ])('SQL Server, %s', async (_, rows, maker) => {
    expect(await newKeyMaker(answering('mssql', () => rows), ['dbo', 'orders'], 'order_no')).toBe(maker);
    expect(asked.pop()).not.toContain('is_nullable');
  });

  it.each<[string, unknown[], NewKeyMaker | undefined]>([
    ['an identity', [{ DATA_TYPE: 'NUMBER', DATA_LENGTH: 22, DATA_DEFAULT: '"A"."S".nextval', UNFILLED: 1 }], 'database'],
    ['a trigger', [{ DATA_TYPE: 'NUMBER', DATA_LENGTH: 22, UNFILLED: 0 }], 'database'],
    ['a plain number', [{ DATA_TYPE: 'NUMBER', DATA_LENGTH: 22, UNFILLED: 1 }], 'none'],
    ['a default that was taken back', [{ DATA_TYPE: 'VARCHAR2', DATA_LENGTH: 20, DATA_DEFAULT: 'NULL ', UNFILLED: 1 }], 'none'],
    ['RAW(16)', [{ DATA_TYPE: 'RAW', DATA_LENGTH: 16, UNFILLED: 1 }], 'uuid'],
  ])('Oracle, %s', async (_, rows, maker) => {
    expect(await newKeyMaker(answering('oracle', () => rows), ['ERP', 'ORDERS'], 'ORDER_NO')).toBe(maker);
    expect(asked.pop()).not.toContain('NULLABLE');
  });

  it('a catalog that cannot be read, or a dialect that is not known, says nothing', async () => {
    expect(await newKeyMaker(answering('postgresql', () => { throw new Error('permission denied'); }), ['orders'], 'order_no')).toBeUndefined();
    expect(await newKeyMaker(answering('snowflake', () => []), ['orders'], 'order_no')).toBeUndefined();
  });
});
