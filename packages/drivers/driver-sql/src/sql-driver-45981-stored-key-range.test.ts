// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45981] A related record's id that an external MySQL table cannot hold.
 *
 * Without strict mode MySQL stored `3000000000` in an `int` lookup as 2147483647,
 * and a `null` in a NOT NULL one as 0, and every door reported success: the row
 * was linked to a record that nobody chose. A NOT NULL lookup with no default that
 * a new row left out was 0 as well. All are refused now, in either mode.
 * [#47313] So is one longer than its text column, which MySQL cut, and one that is
 * no member of its `enum` or `set`, which MySQL stored as an empty text or, where it
 * is digits, as the member at that place, the latter in every mode.
 *
 * The live block runs in the "Temporal Conformance (live PG + MySQL)" job.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { notNullViolationSite } from '@objectstack/types';
import { SqlDriver } from './sql-driver.js';
import { changesMissing, isCut, isNoMember, mysqlMembers, mysqlStoredRange, mysqlTextLength, outsideRange, storesNullAsZero } from './sql-driver-mysql-stored-key.js';
import { LIVE_CELL_TIMEOUT_MS, MYSQL_CELL, declareDialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os45981_orders';
const FILLED = 'os45981_filled';
const KEYED = 'os45981_keyed';
const BARE = 'os45981_bare';
const LOGGED = 'os45981_logged';
const LOG = 'os45981_log';
const MYISAM = 'os45981_myisam';
const VIEW = 'os45981_view';
const NULLED = 'os45981_nulled';
const NULL_LOG = 'os45981_null_log';
const BYPASS = { bypassTenantAudit: true } as never;
const SILENT = { warn() {}, error() {}, info() {}, debug() {} };
const refusing = (field: string, code: string) => ({
  code: 'VALIDATION_FAILED', status: 400, fields: [expect.objectContaining({ field, code })],
});

/** By lookup column: its type, what it cannot hold, and the ends of what it can. */
const COLUMNS = [
  ['small', 'int', [[3_000_000_000, 'max_value'], ['3000000000', 'max_value'], [3_000_000_000n, 'max_value'], ['-3000000000', 'min_value']], ['2147483647', -2_147_483_648]],
  ['positive', 'int unsigned', [[-3, 'min_value'], ['4294967296', 'max_value']], ['4294967295', 0]],
  ['big', 'bigint', [['9223372036854775808', 'max_value']], ['9223372036854775807', '-9223372036854775808']],
  ['exact', 'decimal(5,0)', [[123_456, 'max_value'], ['1e5', 'max_value'], ['-100000', 'min_value']], ['99999', '-99999']],
  ['scaled', 'decimal(5,2)', [['1000', 'max_value'], [999.996, 'max_value']], ['999.99', -999.99]],
  ['floating', 'double(5,0)', [[123_456, 'max_value']], [99_999]],
  // [#47313] Characters where the type counts them, bytes where it counts those.
  ['code', 'char(4)', [['abcdef', 'max_length'], [123_456, 'max_length'], [123_456n, 'max_length'], ['\u{1F600}'.repeat(5), 'max_length']], ['abcd', 'abc', '\u{1F600}'.repeat(4), 1234]],
  ['name_key', 'varchar(5)', [['\u00e9'.repeat(6), 'max_length']], ['\u00e9'.repeat(5), '']],
  ['raw_key', 'varbinary(4)', [['abcde', 'max_length'], ['\u00e9'.repeat(3), 'max_length'], ['abcd ', 'max_length']], ['\u00e9'.repeat(2)]],
  ['long_key', 'tinytext', [['x'.repeat(256), 'max_length'], ['\u00e9'.repeat(128), 'max_length']], ['x'.repeat(255)]],
  ['latin_key', 'tinytext character set latin1', [['x'.repeat(256), 'max_length']], ['\u00e9'.repeat(255)]],
  // A number names the place of a member, and so do digits that are none.
  ['one_of', "enum('a','B','7','it''s','x,y','\\\\n')", [['zz', 'invalid_type'], ['2', 'invalid_type'], [2, 'invalid_type'], [7, 'invalid_type'], [9n, 'invalid_type'], ['a,B', 'invalid_type']], ['a', 'B', '7', "it's", 'x,y', '\\n']],
  ['numbered', "enum('1','2','3')", [[4, 'invalid_type'], ['4', 'invalid_type']], ['2', 2, 3n]],
  ['exact_case', "enum('a','b') character set utf8mb4 collate utf8mb4_bin", [['A', 'invalid_type']], ['a']],
  // What the server takes as a member by its collation is left to it, and so is the space a binary one keeps.
  ['folded', "enum('s','Y') character set utf8mb4 collate utf8mb4_general_ci", [['zz', 'invalid_type'], ['1', 'invalid_type']], ['s']],
  ['swedish', "enum('q','Ü') character set latin1 collate latin1_swedish_ci", [['1', 'invalid_type']], ['Ü']],
  ['spaced', "enum('a ','b') character set binary", [['a', 'invalid_type'], ['b ', 'invalid_type']], ['a ', 'b']],
  ['some_of', "set('x','y','4')", [['zz', 'invalid_type'], ['x,zz', 'invalid_type'], ['2', 'invalid_type'], [2, 'invalid_type'], [1n, 'invalid_type']], ['x', 'x,y', 4, '']],
] as const;

declareDialectCell(MYSQL_CELL, 'a related id its column cannot hold', (cell) => {
  for (const mode of ['', 'STRICT_TRANS_TABLES', 'STRICT_ALL_TABLES']) {
    describe(`${cell.label}, sql_mode '${mode}'`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      let driver: SqlDriver;
      const strict = mode !== '';
      const run = (sql: string) => driver.getKnex().raw(sql);
      const drop = async () => { await run(`drop view if exists ${VIEW}`); for (const table of [T, FILLED, KEYED, BARE, LOGGED, LOG, NULLED, NULL_LOG, MYISAM]) await run(`drop table if exists ${table}`); };
      const reset = async () => {
        await run(`delete from ${T}`);
        await run(`insert into ${T} (id, title) values ('seed', 'seed')`);
      };
      const rows = async (table = T) => (await driver.getKnex()(table).select('*').orderBy('id')) as Array<Record<string, unknown>>;

      const doors = (row: Record<string, unknown>): ReadonlyArray<readonly [string, () => Promise<unknown>]> => [
        ['create', () => driver.create(T, { id: 'n1', title: 'new', ...row }, BYPASS)],
        ['bulkCreate', () => driver.bulkCreate(T, [{ id: 'n2', title: 'new' }, { id: 'n3', title: 'new', ...row }], BYPASS)],
        ['upsert', () => driver.upsert(T, { id: 'n4', title: 'new', ...row }, ['id'], BYPASS)],
        ['update', () => driver.update(T, 'seed', row, BYPASS)],
        ['updateMany', () => driver.updateMany(T, { where: { title: 'seed' } } as never, row, BYPASS)],
        ['bulkUpdate', () => driver.bulkUpdate(T, [{ id: 'seed', data: { title: 'seed' } }, { id: 'seed', data: row }], BYPASS)],
        ['incrementById', () => driver.incrementById(T, 'seed', { increment: { hits: { by: 1 } }, set: row } as never, BYPASS)],
      ];

      beforeAll(async () => {
        driver = new SqlDriver({
          ...cell.config(), schemaMode: 'external',
          pool: {
            min: 0, max: 2,
            afterCreate: (conn: { query: (sql: string, done: (err: unknown) => void) => void }, done: (err: unknown, conn: unknown) => void) =>
              conn.query(`set session sql_mode = '${mode}'`, (err) => done(err, conn)),
          },
        } as never);
        (driver as unknown as { logger: unknown }).logger = SILENT;
        await drop();
        const required = "must int not null default 5, must_text varchar(20) not null default 'x', must_uuid binary(16) not null default 'x', several varchar(13), several_json json";
        await run(`create table ${T} (id varchar(20) primary key, title varchar(20), hits int not null default 1, quantity int, ` +
          `${COLUMNS.map(([name, type]) => `${name} ${type}`).join(', ')}, ${required})`);
        await run(`create table ${FILLED} (id varchar(20) primary key, parent int not null)`);
        await run(`create trigger os45981_fill before insert on ${FILLED} for each row set new.parent = coalesce(new.parent, 77)`);
        await run(`create table ${KEYED} (id int primary key auto_increment, title varchar(20))`);
        await run(`create table ${BARE} (id varchar(20) primary key, title varchar(20), organization_id int not null, remote_parent int not null, preset int not null default 5)`);
        await run(`create table ${LOG} (id int primary key auto_increment, note varchar(20), parent int not null)`);
        await run(`create table ${LOGGED} (id varchar(20) primary key, parent int not null)`);
        await run(`create trigger os45981_log_it before insert on ${LOGGED} for each row insert into ${LOG} (note) values (new.id)`);
        await run(`create table ${MYISAM} (id varchar(20) primary key, parent int not null) engine=myisam`);
        await run(`create view ${VIEW} as select * from ${MYISAM}`);
        await run(`create table ${NULL_LOG} (remote_parent int not null)`);
        await run(`create table ${NULLED} (id varchar(20) primary key, remote_parent int not null)`);
        await run(`create trigger os45981_null_it before insert on ${NULLED} for each row insert into ${NULL_LOG} values (null)`);
        const lookup = { type: 'lookup', reference: KEYED };
        const fields = {
          id: { type: 'text' }, title: { type: 'text' }, hits: { type: 'number' }, quantity: { type: 'number' },
          ...Object.fromEntries(COLUMNS.map(([name]) => [name, lookup])), owner: lookup, must_text: lookup, must_uuid: lookup,
          several: { ...lookup, multiple: true }, several_json: { ...lookup, multiple: true },
        };
        driver.registerExternalObject({ name: T, external: { remoteName: T, columnMap: { must: 'owner' } }, fields } as never);
        driver.registerExternalObject({ name: FILLED, external: { remoteName: FILLED }, fields: { id: { type: 'text' }, parent: lookup } } as never);
        driver.registerExternalObject({
          name: BARE, external: { remoteName: BARE, columnMap: { remote_parent: 'parent' } },
          fields: { id: { type: 'text' }, title: { type: 'text' }, organization_id: lookup, parent: lookup, preset: lookup },
        } as never);
        for (const name of [MYISAM, VIEW]) {
          driver.registerExternalObject({ name, external: { remoteName: name }, fields: { id: { type: 'text' }, parent: lookup } } as never);
        }
        driver.registerExternalObject({ name: LOGGED, external: { remoteName: LOGGED }, fields: { id: { type: 'text' }, parent: lookup } } as never);
        driver.registerExternalObject({
          name: NULLED, external: { remoteName: NULLED, columnMap: { remote_parent: 'parent' } }, fields: { id: { type: 'text' }, parent: lookup },
        } as never);
        driver.registerExternalObject({ name: KEYED, external: { remoteName: KEYED }, fields: { id: { type: 'text' }, title: { type: 'text' } } } as never);
      });
      afterAll(async () => {
        await drop();
        await driver.disconnect();
      });

      it('one out of range is a 400 that names the field at every door, and no row is written', async () => {
        await reset();
        const before = await rows();
        for (const [field, , refused] of COLUMNS) {
          for (const [value, code] of refused) {
            for (const [door, call] of doors({ [field]: value })) {
              await expect(call(), `${door} ${field} ${value}`).rejects.toMatchObject(refusing(field, code));
            }
          }
        }
        expect(await rows()).toEqual(before);
      });

      it('the ends of the range are stored', async () => {
        for (const [field, , , held] of COLUMNS) {
          for (const value of held) {
            for (const [door, call] of doors({ [field]: value })) {
              await reset();
              await call();
              const id = { create: 'n1', bulkCreate: 'n3', upsert: 'n4' }[door] ?? 'seed';
              expect(String((await rows()).find((row) => row.id === id)?.[field]), `${door} ${field} ${value}`).toBe(String(value));
            }
          }
        }
      });

      it('a member of an enum or a set is found as the column compares it', async () => {
        for (const [sent, stored] of [[{ one_of: 'A' }, 'a'], [{ one_of: 'b  ' }, 'B'], [{ some_of: 'Y,x' }, 'x,y'], [{ folded: 'ß' }, 's'], [{ swedish: 'y' }, 'Ü']] as const) {
          await reset();
          await driver.update(T, 'seed', { ...sent }, BYPASS);
          expect((await rows())[0]).toMatchObject({ [Object.keys(sent)[0]!]: stored });
        }
        // An empty text is stored as it was sent, or refused by the server itself.
        const empty = driver.update(T, 'seed', { one_of: '' }, BYPASS);
        if (strict) await expect(empty).rejects.toMatchObject(refusing('one_of', 'invalid_type'));
        else expect(await empty).toMatchObject({ one_of: '' });
      });

      it('[#47313] a lookup of several ids is as long as its text of JSON', async () => {
        const before = await reset().then(() => rows());
        for (const [door, call] of doors({ several: ['abc', 'defg'] })) await expect(call(), door).rejects.toMatchObject(refusing('several', 'max_length'));
        expect(await rows()).toEqual(before);
        for (const [door, call] of doors({ several: ['abc', 'def'], several_json: ['abc'.repeat(9)] })) {
          await reset();
          await call();
          expect((await rows()).filter((row) => row.several === '["abc","def"]').length, door).toBe(1);
        }
      });

      it('null in a NOT NULL lookup is a 400 that names the field at every door, and no row is written', async () => {
        await reset();
        const before = await rows();
        for (const field of ['owner', 'must_text', 'must_uuid']) {
          for (const [door, call] of doors({ [field]: null })) {
            const error = await call().then(() => undefined, (err: unknown) => err);
            // The server refuses it itself in strict mode, and an INSERT of one row in any, and names the
            // column, which the engine reads as the field. `owner` has a remote name of its own, so the
            // driver names that one.
            if ((!strict && !['create', 'upsert'].includes(door)) || field === 'owner') expect(error, `${door} ${field}`).toMatchObject(refusing(field, 'required'));
            else expect(notNullViolationSite(error), `${door} ${field}`).toEqual({ column: field });
          }
        }
        expect(await rows()).toEqual(before);
      });

      it('a quantity is no key: the server judges it alone', async () => {
        await reset();
        const write = driver.update(T, 'seed', { quantity: 3_000_000_000 }, BYPASS);
        if (strict) await expect(write).rejects.toMatchObject(refusing('quantity', 'max_value'));
        else expect(await write).toMatchObject({ quantity: 2_147_483_647 });
      });

      it("a row's own id follows the same rule, and the database still makes one", async () => {
        await run(`delete from ${KEYED}`);
        await expect(driver.create(KEYED, { id: '3000000000' }, BYPASS)).rejects.toMatchObject(refusing('id', 'max_value'));
        await driver.create(KEYED, { id: null, title: 'made' }, BYPASS);
        const [{ id }] = await rows(KEYED) as [{ id: number }];
        await expect(driver.update(KEYED, id, { id: null }, BYPASS)).rejects.toThrow(/id/);
        // A key no row can have finds none: it is compared, not stored.
        expect(await driver.update(KEYED, '3000000000', { title: 'x' }, BYPASS)).toBeNull();
        expect(await rows(KEYED)).toEqual([{ id, title: 'made' }]);
      });

      it('a trigger that fills the column still does, but where MySQL would store 0 without it', async () => {
        const filled = { parent: 77 };
        expect(await driver.create(FILLED, { id: 'a', parent: null }, BYPASS)).toMatchObject(filled);
        expect(await driver.bulkCreate(FILLED, [{ id: 'b', parent: null }], BYPASS)).toMatchObject([filled]);
        expect(await driver.upsert(FILLED, { id: 'c', parent: null }, ['id'], BYPASS)).toMatchObject(filled);
        for (const write of [
          () => driver.create(FILLED, { id: 'd' }, BYPASS),
          () => driver.bulkCreate(FILLED, [{ id: 'e', parent: 1 }, { id: 'f', parent: null }], BYPASS),
        ]) {
          if (strict) await expect(write()).resolves.toBeTruthy();
          else await expect(write()).rejects.toMatchObject(refusing('parent', 'required'));
        }
        expect((await rows(FILLED)).map((row) => row.parent)).toEqual(strict ? [77, 77, 77, 77, 1, 77] : [77, 77, 77]);
      });

      it('a new row that leaves out a NOT NULL lookup with no default is a 400 that names the field', async () => {
        await run(`delete from ${BARE}`);
        const whole = { title: 'x', organization_id: 1, parent: 2 };
        const inserts = (row: Record<string, unknown>): ReadonlyArray<readonly [string, () => Promise<unknown>]> => [
          ['create', () => driver.create(BARE, { id: 'n1', ...row }, BYPASS)],
          ['bulkCreate', () => driver.bulkCreate(BARE, [{ id: 'n2', ...whole }, { id: 'n3', ...row }], BYPASS)],
          ['upsert', () => driver.upsert(BARE, { id: 'n4', ...row }, ['id'], BYPASS)],
        ];
        for (const field of ['organization_id', 'parent'] as const) {
          for (const [door, call] of inserts({ ...whole, [field]: undefined })) {
            await expect(call(), `${door} ${field}`).rejects.toMatchObject(refusing(field, 'required'));
          }
        }
        expect(await rows(BARE)).toEqual([]);
        // A column with a default takes it, and an update names what it changes.
        for (const [, call] of inserts(whole)) await call();
        expect((await rows(BARE)).map((row) => row.preset)).toEqual([5, 5, 5, 5]);
        expect(await driver.update(BARE, 'n1', { title: 'y' }, BYPASS)).toMatchObject({ title: 'y', parent: 2 });
      });

      it('the organization the driver stamps is not missing', async () => {
        await run(`delete from ${BARE}`);
        const inOrg = { tenantId: '7' } as never;
        await driver.create(BARE, { id: 'a', parent: 2 }, inOrg);
        await driver.bulkCreate(BARE, [{ id: 'b', parent: 2 }, { id: 'c', parent: 2, organization_id: null }], inOrg);
        expect((await rows(BARE)).map((row) => row.organization_id)).toEqual([7, 7, 7]);
      });

      it('a refusal ends once the column is changed, without a new connection pool', async () => {
        await run(`delete from ${BARE}`);
        const row = { id: 'late', organization_id: 1, parent: 3_000_000_000 };
        await expect(driver.create(BARE, row, BYPASS)).rejects.toMatchObject(refusing('parent', 'max_value'));
        await run(`alter table ${BARE} modify remote_parent bigint not null`);
        const now = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 5_000);
        try {
          await expect(driver.create(BARE, row, BYPASS)).rejects.toMatchObject(refusing('parent', 'max_value'));
          clock.mockReturnValue(now + 11_000);
          expect(await driver.create(BARE, row, BYPASS)).toMatchObject({ parent: 3_000_000_000 });
        } finally {
          clock.mockRestore();
          await run(`delete from ${BARE}`);
          await run(`alter table ${BARE} modify remote_parent int not null`);
        }
      });

      it('an organization the column cannot hold is refused, though the driver stamps it', async () => {
        const refused = (row: Record<string, unknown>, tenantId: string) =>
          driver.create(BARE, { id: 'a', parent: 2, ...row }, { tenantId } as never).then(() => undefined, (err: Error) => err);
        const stamped = await refused({}, 'org_abc');
        expect(stamped).toMatchObject(refusing('organization_id', 'invalid_number'));
        // No other key is the right one, so the refusal names what is: the column.
        expect(stamped!.message).toMatch(/organization_id .*change the type of its database column/i);
        expect(stamped!.message).not.toMatch(/Send the related record's key/);
        // One the caller chose is the caller's to correct.
        expect((await refused({ organization_id: 'org_x' }, '7'))!.message).toMatch(/Send the related record's key/);
        expect((await refused({ parent: 'x' }, '7'))!.message).toMatch(/parent .*Send the related record's key/);
      });

      it("a null a trigger's own insert writes is no mistake of the caller", async () => {
        await expect(driver.create(NULLED, { id: 'a', parent: 5 }, BYPASS)).rejects.toMatchObject({ code: 'ER_BAD_NULL_ERROR' });
      });

      it('a view and a table without transactions', async () => {
        const none = mode === '';
        const loose = mode !== 'STRICT_ALL_TABLES';
        for (const table of [MYISAM, VIEW]) {
          await run(`delete from ${table}`);
          const pair = (second: Record<string, unknown>) => driver.bulkCreate(table, [{ id: 'a', parent: 1 }, { id: 'b', ...second }], BYPASS);
          // A later row of one statement is stored as 0 there under STRICT_TRANS_TABLES too.
          for (const second of [{ parent: null }, {}]) {
            if (loose) await expect(pair(second), table).rejects.toMatchObject(refusing('parent', 'required'));
            else await expect(pair(second), table).rejects.toThrow();
          }
          await driver.create(table, { id: 'c', parent: 1 }, BYPASS);
          const many = driver.updateMany(table, { where: {} } as never, { parent: null }, BYPASS);
          if (loose) await expect(many, table).rejects.toMatchObject(refusing('parent', 'required'));
          else await expect(many, table).rejects.toThrow();
          // One row is refused by the server, which runs a trigger first.
          const one = driver.update(table, 'c', { parent: null }, BYPASS);
          if (none) await expect(one, table).rejects.toMatchObject(refusing('parent', 'required'));
          else await expect(one, table).rejects.toMatchObject({ code: 'ER_BAD_NULL_ERROR' });
          await expect(driver.create(table, { id: 'd', parent: null }, BYPASS), table).rejects.toMatchObject({ code: 'ER_BAD_NULL_ERROR' });
        }
      });

      it("a column a trigger's own insert leaves out is no mistake of the caller", async () => {
        const write = driver.create(LOGGED, { id: 'a', parent: 2 }, BYPASS);
        if (strict) await expect(write).rejects.toMatchObject({ code: 'ER_NO_DEFAULT_FOR_FIELD' });
        else expect(await write).toMatchObject({ parent: 2 });
      });
    });
  }
});

// [#47313] MySQL stores a text in a binary column in the bytes of the connection's character set.
declareDialectCell(MYSQL_CELL, 'a text in a binary column', (cell) => {
  const BYTES = 'os47313_bytes';
  const E = '\u00e9';
  const HAN = '\u4e2d';
  for (const mode of ['', 'STRICT_TRANS_TABLES']) {
    // How the character set is chosen, the longest text that four bytes hold, and what is one longer.
    for (const [label, charset, names, held, longer] of [
      ['as it is', undefined, undefined, E.repeat(2), E.repeat(3)],
      ['charset latin1', 'latin1', undefined, E.repeat(4), E.repeat(5)],
      ['set names latin1', undefined, 'latin1', E.repeat(4), E.repeat(5)],
      ['charset gbk', 'gbk', undefined, HAN.repeat(2), HAN.repeat(5)],
    ] as const) {
      it(`${cell.label}, sql_mode '${mode}', connection ${label}: what fits is stored whole, and what does not is refused`, { timeout: LIVE_CELL_TIMEOUT_MS }, async () => {
        const { connection, ...config } = cell.config() as { connection: string };
        const url = new URL(connection);
        if (charset) url.searchParams.set('charset', charset);
        const session = [`set session sql_mode = '${mode}'`, ...(names ? [`set names ${names}`] : [])];
        const driver = new SqlDriver({
          ...config, connection: url.toString(), schemaMode: 'external',
          pool: {
            min: 0, max: 1,
            afterCreate: (conn: { query: (sql: string, done: (err: unknown) => void) => void }, done: (err: unknown, conn: unknown) => void) => {
              const next = (at: number): void => { if (at === session.length) done(null, conn); else conn.query(session[at]!, (err) => (err ? done(err, conn) : next(at + 1))); };
              next(0);
            },
          },
        } as never);
        (driver as unknown as { logger: unknown }).logger = SILENT;
        const run = (sql: string) => driver.getKnex().raw(sql);
        // As MySQL holds them, in the set the connection speaks.
        const stored = async (column: string) => {
          const [rows] = (await run(`select convert(${column} using ${charset ?? names ?? 'utf8mb4'}) as text from ${BYTES} order by title`)) as unknown as [Array<{ text: string }>];
          return rows.map(({ text }) => text);
        };
        try {
          await run(`drop table if exists ${BYTES}`);
          await run(`create table ${BYTES} (id varbinary(4) primary key, title varchar(20), parent varbinary(4), small tinyblob)`);
          const lookup = { type: 'lookup', reference: BYTES };
          driver.registerExternalObject({
            name: BYTES, external: { remoteName: BYTES }, fields: { id: { type: 'text' }, title: { type: 'text' }, parent: lookup, small: lookup },
          } as never);
          await driver.create(BYTES, { id: 'a', title: '1', parent: held }, BYPASS);
          // Stored whole. Over a set other than UTF-8 the driver cannot read such a key back, which is not judged here.
          await driver.create(BYTES, { id: held, title: '2', parent: 'abcd' }, BYPASS).catch((err: unknown) => expect(err).not.toMatchObject({ status: 400 }));
          await driver.update(BYTES, 'a', { small: held }, BYPASS);
          const before = [await stored('id'), await stored('parent'), await stored('small')];
          expect(before).toEqual([['a', held], [held, 'abcd'], [held, null]]);
          await expect(driver.create(BYTES, { id: longer, title: '3' }, BYPASS)).rejects.toMatchObject(refusing('id', 'max_length'));
          await expect(driver.create(BYTES, { id: 'b', title: '3', parent: longer }, BYPASS)).rejects.toMatchObject(refusing('parent', 'max_length'));
          await expect(driver.update(BYTES, 'a', { parent: longer }, BYPASS)).rejects.toMatchObject(refusing('parent', 'max_length'));
          expect([await stored('id'), await stored('parent'), await stored('small')]).toEqual(before);
        } finally {
          await run(`drop table if exists ${BYTES}`);
          await driver.disconnect();
        }
      });
    }
  }
});

describe('the rule, with no server', () => {
  it('reads the range from the column type', () => {
    for (const [type, least, most, scale] of [
      ['tinyint(1)', -128n, 127n, 0], ['smallint unsigned', 0n, 65_535n, 0], ['mediumint', -8_388_608n, 8_388_607n, 0],
      ['int(10) unsigned zerofill', 0n, 4_294_967_295n, 0], ['bigint', -(2n ** 63n), 2n ** 63n - 1n, 0], ['bigint(20) unsigned', 0n, 2n ** 64n - 1n, 0],
      ['decimal(10,2)', -9_999_999_999n, 9_999_999_999n, 2], ['decimal(20,0) unsigned', 0n, 10n ** 20n - 1n, 0], ['float(7,3)', -9_999_999n, 9_999_999n, 3],
    ] as const) {
      expect(mysqlStoredRange(type), type).toEqual({ least, most, scale });
    }
    for (const type of ['varchar(20)', 'binary(16)', 'datetime(6)', 'bit(8)', "enum('int')", undefined]) expect(mysqlStoredRange(type), String(type)).toBeUndefined();
  });

  it('reads the members of an enum or a set from the column type', () => {
    for (const [type, members] of [
      ["enum('a','it''s','x,y')", ['a', "it's", 'x,y']], ["set('\\\\','\\n','')", ['\\', '\n', '']], ["enum('中')", ['中']],
    ] as const) {
      expect(mysqlMembers(type, null)?.members, type).toEqual(members);
    }
    // Not read whole: left to the server.
    for (const type of ['varchar(3)', "enum('a", "enum('a' 'b')", 'int', undefined]) expect(mysqlMembers(type, null), String(type)).toBeUndefined();
  });

  it('refuses only what is a member under no comparison the column can make', () => {
    const refused = (type: string, collation: string | null, value: unknown, json = false) => isNoMember(value, mysqlMembers(type, collation)!, json);
    const general = 'utf8mb4_general_ci';
    for (const [type, collation, taken, no] of [
      // A number is a place, and so are digits that are no member.
      ["enum('1','2','10')", general, [1, 2n, '2', '10', '', null, undefined], [3, 10, 10n, 0, -1, 1.5, '3', '01', '0', '-1', '1.5']],
      ["set('x','y','4')", general, [4, 4n, 'y,x', 'x,x', 'X', 'x  ', ''], [1, 0, 8, -1, 1.5, '1', 'x,1', 'x,zz', 'x,,y', 'x,', ',']],
      // By the collation: the case, the accent, every character.
      ["enum('a','é')", general, ['A', 'a  ', 'É', 'e', 'ß'], ['1', '+2', '  2', 7]],
      ["enum('a','b')", 'utf8mb4_0900_as_cs', ['a', 'á'], ['A', 'zz']],
      ["enum('a','b')", 'utf8mb4_uca1400_ai_cs', ['a', 'á'], ['A', 'zz']],
      ["enum('a','é')", 'utf8mb4_0900_as_ci', ['A', 'É'], ['2']],
      ["enum('a','é')", 'utf8mb4_bin', ['a ', 'é'], ['A', 'e', 'á']],
      // The collation takes more than the case for one: left to the server.
      ["enum('s','Y')", general, ['ß', 'S'], ['zz', '1']],
      ["enum('q','Ü')", 'latin1_swedish_ci', ['y', 'Ü'], ['1']],
      ["enum('2²')", 'utf8mb4_0900_ai_ci', ['22'], []],
      // MySQL skips six plain spaces before a place. U+FEFF has no weight, so it is the member `2` to the server.
      ["enum('1','2','3')", 'utf8mb4_0900_ai_ci', ['\ufeff2', '\u00a02', '\u20032'], [' \t\n\v\f\r2', '\t+2']],
      ["enum('E','y')", 'big5_chinese_ci', ['`', '~'], ['zz']],
      ["enum('i','u')", 'utf8mb4_lt_0900_ai_ci', ['y'], ['1']],
      ["enum('i','u')", 'utf8mb4_uca1400_roman_ai_cs', ['J', 'V'], ['1']],
      ["enum('cscs')", 'utf8mb4_hu_0900_ai_ci', ['ccs'], ['1']],
      // A binary one keeps the spaces at the end. MySQL names no collation for it, MariaDB does.
      ["enum('a ','b')", null, ['a ', 'b'], ['a', 'b ', 'B', 'zz']],
      ["enum('a ','b')", 'binary', ['a ', 'b'], ['a', 'b ', 'B', 'zz']],
    ] as const) {
      for (const value of taken) expect(refused(type, collation, value), `${collation} ${type} takes ${String(value)}`).toBe(false);
      for (const value of no) expect(refused(type, collation, value), `${collation} ${type} refuses ${String(value)}`).toBe(true);
    }
    // A lookup of several ids is its text of JSON; another value is another check's.
    expect(refused(`enum('["a"]')`, general, ['a'], true)).toBe(false);
    expect(refused(`enum('["a"]')`, general, ['b'], true)).toBe(true);
    expect(refused("enum('a')", general, { id: 'b' })).toBe(false);
  });

  it('cuts the spaces at the end in one pass, and no others', () => {
    const spaces = ' '.repeat(200_000);
    for (const type of ["enum('a')", "set('a')"]) {
      const stored = mysqlMembers(type, 'utf8mb4_general_ci')!;
      expect(isNoMember(`a${spaces}`, stored), type).toBe(false);
      expect(isNoMember(`${spaces}a`, stored), type).toBe(true);
      expect(isNoMember(`a${spaces}a`, stored), type).toBe(true);
    }
    // MySQL cuts them at the end of a set's whole text, not at the end of a part.
    expect(isNoMember('a ,a', mysqlMembers("set('a')", 'utf8mb4_general_ci')!)).toBe(true);
  });

  it('judges a value as the column rounds it', () => {
    const side = (type: string, value: unknown) => outsideRange(value, mysqlStoredRange(type)!);
    for (const [type, value, expected] of [
      ['int', 2_147_483_647.4, undefined], ['int', 2_147_483_647.5, 'max_value'], ['int', ' +2147483648 ', 'max_value'], ['int', '-2147483648', undefined],
      ['int', '0002147483647', undefined], ['int', 1e21, 'max_value'], ['int', '-0', undefined], ['int unsigned', '-0.4', undefined], ['int unsigned', '-1', 'min_value'],
      ['decimal(5,2)', '999.994', undefined], ['decimal(5,2)', '999.995', 'max_value'], ['decimal(5,2)', '99999e-2', undefined], ['decimal(5,2)', '1e3', 'max_value'],
      ['decimal(20,0)', '99999999999999999999', undefined], ['decimal(20,0)', '100000000000000000000', 'max_value'],
      ['float', 1e39, 'max_value'], ['float', 3.4e38, undefined], ['double', 1.7e308, undefined], ['int', '1e999999999', 'max_value'], ['int', '1e-999999999', undefined],
    ] as const) {
      expect(side(type, value), `${type} ${value}`).toBe(expected);
    }
    for (const value of [null, undefined, '', 'abc', true, ['3000000000'], Number.NaN]) expect(side('int', value), String(value)).toBeUndefined();
  });

  it('judges a long run of digits in linear time', () => {
    const range = mysqlStoredRange('int')!;
    const started = performance.now();
    expect(outsideRange('9'.repeat(200_000), range)).toBe('max_value');
    expect(outsideRange(`${'0'.repeat(200_000)}7`, range)).toBeUndefined();
    expect(outsideRange(`1.${'0'.repeat(200_000)}x`, range)).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('[#47313] judges a text by the length its column counts', () => {
    const cut = (type: string, most: number | string | null, charset: string | null, value: unknown, json = false, spoken: string | null = 'utf8mb4') => {
      const length = mysqlTextLength(type, most, charset, spoken);
      return length && isCut(value, length, json);
    };
    for (const [type, most, charset, value, json, expected] of [
      ['varchar', '3', 'utf8mb4', '\u{1F600}'.repeat(3), false, false], ['varchar', 3, 'utf8mb4', '\u{1F600}'.repeat(4), false, true],
      ['varchar', 3, 'utf8mb4', 'abc  ', false, false], ['varbinary', 3, null, 'abc ', false, true], ['blob', 3, null, '\u00e9\u00e9', false, true],
      ['text', 3, 'utf8mb3', '\u00e9\u00e9', false, true], ['text', 3, 'latin1', '\u00e9\u00e9', false, false], ['text', 3, undefined, 'abcd', false, true],
      ['char', 3, 'utf8mb4', 1234, false, true], ['char', 3, 'utf8mb4', null, false, false], ['char', 3, 'utf8mb4', undefined, true, false],
      ['char', 3, 'utf8mb4', ['a'], false, false], ['char', 4, 'utf8mb4', ['a'], true, true], ['char', 5, 'utf8mb4', ['a'], true, false],
      // No length, or no text: left to the server.
      ['varchar', null, 'utf8mb4', 'abcd', false, undefined], ['enum', 3, 'utf8mb4', 'abcd', false, undefined], ['json', null, null, 'abcd', true, undefined],
    ] as const) {
      expect(cut(type, most, charset as string | null, value, json), `${type}(${most}) ${charset} ${JSON.stringify(value)}`).toBe(expected);
    }
    // Bytes in a binary column are those of the connection, and a `text` has its own.
    for (const [type, charset, spoken, fits] of [
      ['varbinary', null, 'utf8mb4', 1], ['blob', null, 'utf8mb3', 1], ['varbinary', null, 'latin1', 3], ['binary', null, 'latin1', 3],
      ['blob', null, 'latin1', 3], ['varbinary', null, null, 3], ['text', 'utf8mb4', 'latin1', 1], ['varchar', 'utf8mb4', 'latin1', 3],
    ] as const) {
      const judged = [1, 2, 3, 4].filter((count) => !cut(type, 3, charset, '\u00e9'.repeat(count), false, spoken));
      expect(Math.max(...judged), `${type} ${charset} over ${spoken}`).toBe(fits);
    }
    const started = performance.now();
    expect(cut('varchar', 3, 'utf8mb4', `${' '.repeat(200_000)}x`)).toBe(true);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('knows the modes that refuse a missing value themselves', () => {
    for (const [mode, engine, stores] of [
      ['', 'InnoDB', 'each'], ['ONLY_FULL_GROUP_BY', 'InnoDB', 'each'], ['STRICT_ALL_TABLES', 'MyISAM', undefined],
      ['ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES', 'InnoDB', undefined], ['STRICT_TRANS_TABLES', 'ndbcluster', undefined],
      ['STRICT_TRANS_TABLES', 'MyISAM', 'several'], ['STRICT_TRANS_TABLES', null, 'several'], [undefined, 'InnoDB', undefined],
    ] as const) {
      expect(storesNullAsZero(mode, engine), `${mode} ${engine}`).toBe(stores);
    }
  });

  it('leaves to the server what the server refuses', () => {
    const doors = ['insertOne', 'insertSeveral', 'updateOne', 'updateSeveral'] as const;
    const changed = (stores: 'each' | 'several' | undefined, sent: boolean) => doors.filter((door) => changesMissing(stores, door, sent));
    expect(changed('each', true)).toEqual(['insertSeveral', 'updateOne', 'updateSeveral']);
    expect(changed('each', false)).toEqual(['insertOne', 'insertSeveral']);
    expect(changed('several', true)).toEqual(['insertSeveral', 'updateSeveral']);
    expect(changed('several', false)).toEqual(['insertSeveral']);
    expect(changed(undefined, true)).toEqual([]);
  });
});
