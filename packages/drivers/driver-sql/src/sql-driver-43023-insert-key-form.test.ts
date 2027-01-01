// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43023] A row written without an id into an imported SQLite, PostgreSQL or
 * MySQL table gets a key the table can hold, on a create, a batch create and an
 * upsert. #42787 did the first two on SQL Server and Oracle
 * (`sql-driver-42787-insert-key-form.test.ts`), whose upsert is refused whatever
 * the key.
 *
 * SQLite runs everywhere; PostgreSQL and MySQL where `OS_TEST_POSTGRES_URL` and
 * `OS_TEST_MYSQL_URL` name a server (a named skip without them).
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import { DIALECT_CELLS, LIVE_CELL_TIMEOUT_MS, declareDialectCell, type DialectId } from './live-dialect-matrix.testkit.js';

const BYPASS = { bypassTenantAudit: true } as const;
const FORM = {
  uuid: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,
  number: /^\d+$/,
  /** The platform's own 16-character id. */
  minted: /^[\w-]{16}$/,
} as const;

/** The key columns of each dialect: the DDL, and the form of the key a row given none ends up with. */
const KEYS: Record<DialectId, Record<string, [ddl: string, form: keyof typeof FORM, tail?: string]>> = {
  sqlite: {
    rowid: ['INTEGER PRIMARY KEY', 'number'],
    autoincrement: ['integer PRIMARY KEY AUTOINCREMENT', 'number'],
    uuid: ['uuid PRIMARY KEY', 'uuid'],
    text: ['text PRIMARY KEY', 'minted'],
    // Neither is the rowid, so nothing would fill it in.
    not_the_rowid: ['INT PRIMARY KEY', 'minted'],
    without_rowid: ['INTEGER PRIMARY KEY', 'minted', 'WITHOUT ROWID'],
  },
  pg: {
    uuid: ['uuid PRIMARY KEY', 'uuid'],
    uuid_default: ['uuid PRIMARY KEY DEFAULT gen_random_uuid()', 'uuid'],
    serial: ['serial PRIMARY KEY', 'number'],
    identity: ['bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY', 'number'],
    numeric_default: ["numeric PRIMARY KEY DEFAULT nextval('os43023_seq')", 'number'],
    domain: ['os43023_key PRIMARY KEY', 'uuid'],
    text: ['varchar(100) PRIMARY KEY', 'minted'],
  },
  mysql: {
    auto_increment: ['bigint AUTO_INCREMENT PRIMARY KEY', 'number'],
    char36: ['char(36) PRIMARY KEY', 'minted'],
    text: ['varchar(100) PRIMARY KEY', 'minted'],
  },
};

for (const dialect of DIALECT_CELLS) {
  declareDialectCell(dialect, '[#43023] insert key forms', (cell) => {
    describe(`[#43023] key forms: ${cell.label}`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      const keys = KEYS[cell.id];
      let driver: SqlDriver;
      let knex: Knex;

      const setUp = async (table: string, ddl: string, tail = ''): Promise<string> => {
        const name = `o_${table}`;
        await knex.raw(`DROP TABLE IF EXISTS ${table}`);
        await knex.raw(`CREATE TABLE ${table} (key_col ${ddl}, sku varchar(50) UNIQUE, title varchar(50)) ${tail}`);
        driver.registerExternalObject({
          name,
          external: { remoteName: table, columnMap: { key_col: 'id' } },
          fields: { sku: { type: 'text' }, title: { type: 'text' } },
        });
        return name;
      };
      const stored = (table: string): Promise<Array<Record<string, unknown>>> => knex(table).select('*').orderBy('sku') as never;

      beforeAll(async () => {
        driver = new SqlDriver(cell.config());
        await driver.connect();
        knex = driver.getKnex();
        if (cell.id === 'pg') {
          await knex.raw('CREATE SEQUENCE IF NOT EXISTS os43023_seq START WITH 500');
          await knex.raw(`DO $$ BEGIN CREATE DOMAIN os43023_key AS uuid; EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
        }
      });
      afterAll(async () => {
        for (const shape of [...Object.keys(keys), 'extra', 'behind', 'unfilled', 'unbacked', 'big', ...['decimal_10_2_', 'decimal_20_0_', 'bigint', 'decimal_8_2_zerofill', 'bigint_20_zerofill'].map((type) => `spelled_${type}`)]) await knex.raw(`DROP TABLE IF EXISTS t43023_${shape}`);
        if (cell.id === 'pg') {
          await knex.raw('DROP SEQUENCE IF EXISTS os43023_seq');
          await knex.raw('DROP DOMAIN IF EXISTS os43023_key');
        }
        await driver.disconnect();
      });

      it.each(Object.entries(keys))('%s: every write answers the row the table holds', async (shape, [ddl, form, tail]) => {
        const table = `t43023_${shape}`;
        const name = await setUp(table, ddl, tail);
        const answers = [
          await driver.create(name, { sku: 'a', title: 'created' }, BYPASS),
          ...(await driver.bulkCreate(name, [{ sku: 'b', title: 'b1' }, { sku: 'c', title: 'b2' }], BYPASS)),
          await driver.upsert(name, { sku: 'd', title: 'by sku' }, ['sku'], BYPASS),
          await driver.upsert(name, { sku: 'e', title: 'by id' }, undefined, BYPASS),
          await driver.upsert(name, { title: 'no sku' }, ['sku'], BYPASS),
        ];
        for (const row of answers) expect(String(row.id)).toMatch(FORM[form]);
        expect(new Set(answers.map((row) => String(row.id))).size).toBe(6);

        // The id each call answered is the id of the row it wrote.
        for (const row of answers) {
          expect(await driver.findOne(name, { where: { id: row.id } } as never, BYPASS)).toEqual(row);
        }
        expect(await stored(table)).toHaveLength(6);

        // An upsert that merges keeps the stored key.
        const merged = await driver.upsert(name, { sku: 'd', title: 'again' }, ['sku'], BYPASS);
        expect(merged).toEqual({ ...answers[3], title: 'again' });
        expect(await stored(table)).toHaveLength(6);
      });

      const generated = Object.entries(keys).find(([, [, form]]) => form === 'number')![1][0];

      it('a batch that names some of its ids keeps them, and is stored whole or not at all', async () => {
        // An identity column that is always generated takes no named id.
        const name = await setUp('t43023_extra', cell.id === 'pg' ? 'serial PRIMARY KEY' : generated);
        const rows = await driver.bulkCreate(name, [{ sku: 'a' }, { id: 700, sku: 'b' }, { sku: 'c' }], BYPASS);
        expect(rows.map((r) => r.sku)).toEqual(['a', 'b', 'c']);
        expect(Number(rows[1]!.id)).toBe(700);
        expect((await stored('t43023_extra')).map((r) => String(r.key_col))).toEqual(rows.map((r) => String(r.id)));

        await expect(driver.bulkCreate(name, [{ sku: 'd' }, { sku: 'a' }], BYPASS)).rejects.toThrow();
        expect(await stored('t43023_extra')).toHaveLength(3);

        const trx = await knex.transaction();
        const inside = await driver.bulkCreate(name, [{ sku: 'e' }, { sku: 'f' }], { ...BYPASS, transaction: trx } as never);
        expect(inside).toHaveLength(2);
        await trx.rollback();
        expect(await stored('t43023_extra')).toHaveLength(3);
      });

      it('a table the platform made is not looked up, and keeps its own id', async () => {
        await driver.initObjects([{ name: 't43023_managed', fields: { title: { type: 'text' } } }] as never);
        const asked = vi.fn();
        knex.on('query', asked);
        const row = await driver.create('t43023_managed', { title: 'x' }, BYPASS);
        knex.removeListener('query', asked);
        expect(String(row.id)).toMatch(FORM.minted);
        const statements = asked.mock.calls.map(([q]) => String(q.sql));
        expect(statements.filter((sql) => /pg_attribute|information_schema|pragma_table_info/i.test(sql))).toEqual([]);
        await knex.raw('DROP TABLE t43023_managed');
      });

      it('a conflict target no unique index backs is refused, whether or not the row fills it', async () => {
        const name = await setUp('t43023_unbacked', generated);
        for (const row of [{ title: 'x' }, { sku: 'a' }]) {
          await expect(driver.upsert(name, row, ['title'], BYPASS)).rejects.toThrow(/conflict/i);
        }
        expect(await stored('t43023_unbacked')).toEqual([]);
      });

      // [#45982] MySQL stored the row, looked for the text that was sent, found `12.00` and failed.
      if (cell.id === 'mysql' || cell.id === 'pg') {
        it.each([
          ['decimal(10,2)', { '12': '12.00', '+13.5': '13.50', '014': '14.00', '1.5e1': '15.00', '-16.0': '-16.00', '.5': '0.50', '0': '0.00' }, 17, '17.00'],
          ['decimal(20,0)', { '7.0': '7', '1e2': '100', '+9007199254740993': '9007199254740993', '9007199254740992.0': '9007199254740992' }, 8, '8'],
          ['bigint', { '+9007199254740993': '9007199254740993', '0012': '12', '-7': '-7' }, 8, '8'],
          ...(cell.id === 'mysql' ? [
            ['decimal(8,2) zerofill', { '12': '000012.00', '+13.5': '000013.50' }, 8, '000008.00'],
            ['bigint(20) zerofill', { '+9007199254740993': '00009007199254740993', '0012': '12' }, 8, '8'],
          ] as const : []),
        ] as const)('an own id over %s is answered as the column prints it, however it was spelled', async (ddl, spellings, number, printed) => {
          // A table of its own: the driver keeps what it read of a table's columns.
          const table = `t43023_spelled_${ddl.replace(/\W+/g, '_')}`;
          const name = await setUp(table, `${ddl} PRIMARY KEY`);
          const wanted = Object.entries(spellings).map(([id, answered]) => [id, answered] as const);
          const named = (rows: Array<Record<string, unknown>>) => rows.map((row) => [String(row.id), row.title]);
          for (const [id, answered] of wanted) {
            expect(named([await driver.create(name, { id, title: id }, BYPASS)])).toEqual([[answered, id]]);
          }
          expect(named([await driver.create(name, { id: number, title: 'number' }, BYPASS)])).toEqual([[printed, 'number']]);
          expect(await stored(table)).toHaveLength(wanted.length + 1);

          await knex(table).delete();
          // In the written order, which is not the order of the keys.
          expect(named(await driver.bulkCreate(name, wanted.map(([id]) => ({ id, title: id })), BYPASS))).toEqual(wanted.map(([id, answered]) => [answered, id]));
          expect(await stored(table)).toHaveLength(wanted.length);

          // An upsert, over the rows that are there and as new ones.
          for (const emptied of [false, true]) {
            if (emptied) await knex(table).delete();
            for (const [id, answered] of wanted) {
              expect(named([await driver.upsert(name, { id, title: `again ${id}` }, ['id'], BYPASS)])).toEqual([[answered, `again ${id}`]]);
            }
            expect(await stored(table)).toHaveLength(wanted.length);
          }
        });
      }

      if (cell.id === 'mysql') {
        it('a generated key past 2^53 is answered exactly', async () => {
          const name = await setUp('t43023_big', generated);
          await knex.raw('ALTER TABLE t43023_big AUTO_INCREMENT = 9007199254740993');
          const answers = [
            await driver.create(name, { sku: 'a' }, BYPASS),
            ...(await driver.bulkCreate(name, [{ sku: 'b' }, { sku: 'c' }], BYPASS)),
            await driver.upsert(name, { sku: 'd' }, undefined, BYPASS),
          ];
          expect(answers.map((row) => row.id)).toEqual(['9007199254740993', '9007199254740994', '9007199254740995', '9007199254740996']);
        });
      }

      if (cell.id === 'pg') {
        it('a number the database hands out twice is refused, and never overwrites the row that has it', async () => {
          const name = await setUp('t43023_behind', 'serial PRIMARY KEY');
          await knex('t43023_behind').insert({ key_col: 1, sku: 'theirs', title: 'kept' });
          await expect(driver.upsert(name, { sku: 'mine', title: 'x' }, undefined, BYPASS)).rejects.toThrow(/duplicate key/);
          expect(await stored('t43023_behind')).toEqual([{ key_col: 1, sku: 'theirs', title: 'kept' }]);
        });

        it('a numeric key nothing fills in is never stored empty', async () => {
          const name = await setUp('t43023_unfilled', 'int');
          await expect(driver.create(name, { sku: 'a' }, BYPASS)).rejects.toThrow();
          expect(await stored('t43023_unfilled')).toEqual([]);
        });

        it('the table is found in the schema the object names', async () => {
          await knex.raw('CREATE SCHEMA IF NOT EXISTS "os43023 Erp"');
          await knex.raw('CREATE TABLE IF NOT EXISTS "os43023 Erp".orders ("Key" uuid PRIMARY KEY, title text)');
          driver.registerExternalObject({
            name: 'o_schema',
            external: { remoteName: 'orders', remoteSchema: 'os43023 Erp', columnMap: { Key: 'id' } },
            fields: { title: { type: 'text' } },
          });
          expect(String((await driver.create('o_schema', { title: 'x' }, BYPASS)).id)).toMatch(FORM.uuid);
          await knex.raw('DROP SCHEMA "os43023 Erp" CASCADE');
        });
      }
    });
  });
}

/**
 * An upsert that left the key to the database would have nothing to match on
 * and go out as a plain INSERT, past the conflict clause knex refuses there.
 * knex's own SQL Server compiler over a connection that answers nothing.
 */
it.each([
  ['no conflict keys', { sku: 'a' }, undefined],
  ['an empty conflict key', { title: 'x' }, ['sku']],
  ['a filled conflict key', { sku: 'a' }, ['sku']],
  ['no values at all', {}, undefined],
])('[#43023] SQL Server refuses an upsert, and sends nothing: %s', async (_label, row, conflictKeys) => {
  const driver = new SqlDriver({ client: 'mssql', connection: { server: 'nowhere' } as never });
  const sent: string[] = [];
  Object.assign((driver.getKnex() as unknown as { client: object }).client, {
    acquireConnection: async () => ({}),
    releaseConnection: async () => undefined,
    _query: async (_connection: unknown, query: { sql: string }) => { 
      // [#46598] The column types are read before any write; what the upsert sends is what counts here.
      if (!/dm_exec_describe_first_result_set/.test(query.sql)) sent.push(query.sql);
      return { ...query, response: [{ type: 'int' }] };
    },
    processResponse: (query: { response: unknown }) => query.response,
  });
  driver.registerExternalObject({
    name: 'o_mssql',
    external: { remoteName: 't43023', columnMap: { key_col: 'id' } },
    fields: { sku: { type: 'text' }, title: { type: 'text' } },
  });
  await expect(driver.upsert('o_mssql', row, conflictKeys, BYPASS)).rejects.toThrow(/onConflict/);
  expect(sent).toEqual([]);
});
