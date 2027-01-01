// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47224, #47223] A row of an external MySQL table that arrives without a key.
 *
 * It is stored where MySQL answers the key it made (`AUTO_INCREMENT`), or where
 * the driver makes one the column holds. Otherwise it is refused before the
 * statement: under a key cut to its column, or one made by a default or a
 * trigger, the row was stored and the caller was told that the create failed.
 * An import asks for the key of exactly these tables. The same with and without
 * strict mode, on a live MySQL (`OS_TEST_MYSQL_URL`); the last block needs none.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from './sql-driver.js';
import { insertKeyReading, insertKeySource, newKeyMaker, type InsertKeyHost } from './sql-driver-federated-key.js';
import { LIVE_CELL_TIMEOUT_MS, MYSQL_CELL, declareDialectCell } from './live-dialect-matrix.testkit.js';

const BYPASS = { bypassTenantAudit: true } as never;
const refused = (code: string) => ({ code: 'VALIDATION_FAILED', status: 400, fields: [expect.objectContaining({ field: 'id', code })] });

/** Each key column with the trigger that fills it, if any: how a create without a key ends, and who an import is told makes the key. */
const KEYS: Record<string, { ddl: string; trigger?: string; create: RegExp | 'required'; maker: string }> = {
  auto: { ddl: 'bigint auto_increment', create: /^\d+$/, maker: 'database' },
  auto_trigger: { ddl: 'bigint auto_increment', trigger: 'set new.k = 700 + (select count(*) from os47224_other)', create: /^70\d$/, maker: 'database' },
  text: { ddl: 'varchar(16)', create: /^[\w-]{16}$/, maker: 'none' },
  text_default: { ddl: "varchar(30) default 'x'", create: /^[\w-]{16}$/, maker: 'none' },
  uuid_text: { ddl: 'char(36) default (uuid())', create: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, maker: 'uuid' },
  uuid_bytes: { ddl: 'binary(16) default (uuid_to_bin(uuid()))', create: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, maker: 'uuid' },
  // Filled by the database, which does not say with what.
  literal: { ddl: 'int not null default 7', create: 'required', maker: 'none' },
  literal_zero: { ddl: "int not null default '0'", create: 'required', maker: 'none' },
  expression: { ddl: 'bigint not null default (40 + 2)', create: 'required', maker: 'none' },
  trigger: { ddl: 'bigint not null', trigger: 'set new.k = 77', create: 'required', maker: 'none' },
  // Cannot hold the id the driver makes.
  moment: { ddl: 'timestamp not null default current_timestamp', create: 'required', maker: 'none' },
  short_char: { ddl: 'char(10)', create: 'required', maker: 'none' },
  short_varchar: { ddl: 'varchar(15)', create: 'required', maker: 'none' },
  short_bytes: { ddl: 'varbinary(8)', create: 'required', maker: 'none' },
  padded_bytes: { ddl: 'binary(20)', create: 'required', maker: 'none' },
  bits: { ddl: 'bit(8)', create: 'required', maker: 'none' },
  year: { ddl: 'year', create: 'required', maker: 'none' },
  date: { ddl: 'date', create: 'required', maker: 'none' },
  choice: { ddl: "enum('a', 'b')", create: 'required', maker: 'none' },
  // [#47122] Filled by nothing that is seen.
  number: { ddl: 'bigint', create: 'required', maker: 'none' },
  number_decimal: { ddl: 'decimal(20,0)', create: 'required', maker: 'none' },
};

declareDialectCell(MYSQL_CELL, 'a key left out', (cell) => {
  for (const mode of ['', 'STRICT_TRANS_TABLES']) {
    describe(`[#47224] ${cell.label}, sql_mode '${mode}'`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      let driver: SqlDriver;
      const table = (shape: string) => `os47224_${shape}`;
      const run = (sql: string) => driver.getKnex().raw(sql);
      const drop = async () => { for (const shape of [...Object.keys(KEYS), 'other']) await run(`drop table if exists ${table(shape)}`); };
      const count = async (shape: string) => Number((await driver.getKnex()(table(shape)).count({ n: '*' }))[0]!.n);
      const doors: ReadonlyArray<readonly [string, (shape: string) => Promise<ReadonlyArray<Record<string, unknown>>>]> = [
        ['create', async (shape) => [await driver.create(shape, { title: 'a' }, BYPASS)]],
        ['bulkCreate of one', (shape) => driver.bulkCreate(shape, [{ title: 'a' }], BYPASS)],
        ['upsert', async (shape) => [await driver.upsert(shape, { title: 'a' }, undefined, BYPASS)]],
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
        await drop();
        await run(`create table ${table('other')} (n int)`);
        for (const [shape, { ddl, trigger }] of Object.entries(KEYS)) {
          await run(`create table ${table(shape)} (k ${ddl} primary key, title varchar(50), code varchar(20) unique)`);
          if (trigger) await run(`create trigger g47224_${shape} before insert on ${table(shape)} for each row ${trigger}`);
          driver.registerExternalObject({
            name: shape, external: { remoteName: table(shape), columnMap: { k: 'id' } },
            fields: { id: { type: 'text' }, title: { type: 'text' }, code: { type: 'text' } },
          } as never);
        }
      });
      beforeEach(async () => { for (const shape of Object.keys(KEYS)) await run(`delete from ${table(shape)}`); });
      afterAll(async () => {
        if (!driver) return;
        await drop();
        await driver.disconnect();
      });

      it.each(Object.entries(KEYS).flatMap(([shape, { create }]) => doors.map(([door, write]) => [shape, door, create, write] as const)))(
        '%s, %s: the stored record is answered, or nothing is stored', async (shape, _door, ends, write) => {
          if (typeof ends === 'string') {
            await expect(write(shape)).rejects.toMatchObject(refused(ends));
            expect(await count(shape)).toBe(0);
            return;
          }
          const [record] = await write(shape);
          expect(String(record!.id)).toMatch(ends);
          expect(await count(shape)).toBe(1);
          expect(await driver.findOne(shape, { where: { id: record!.id } } as never, BYPASS)).toEqual(record);
        });

      it('one row without a key refuses its batch, whatever the others carry', async () => {
        for (const shape of ['literal', 'expression', 'trigger', 'year', 'number']) {
          await expect(driver.bulkCreate(shape, [{ id: 2001, title: 'a' }, { title: 'b' }], BYPASS)).rejects.toMatchObject(refused('required'));
          expect(await count(shape)).toBe(0);
        }
      });

      it('an import is told who makes the key by the reading a create acts on', async () => {
        const { tables } = await driver.introspectSchema();
        expect(Object.fromEntries(Object.keys(KEYS).map((shape) => [shape, (tables[table(shape)] as { newKeyMaker?: string }).newKeyMaker])))
          .toEqual(Object.fromEntries(Object.entries(KEYS).map(([shape, { maker }]) => [shape, maker])));
        for (const [shape, { create }] of Object.entries(KEYS)) {
          expect(await driver.databaseMakesKey(shape), shape).toBe(create === 'required' || shape.startsWith('auto'));
        }
      });

      it('a key that is sent is stored, and an upsert without one changes no record of the literal default', async () => {
        for (const [shape, id] of [['literal', 7], ['literal_zero', 3], ['expression', 5], ['short_char', 'ab'], ['year', 2024]] as const) {
          expect(String((await driver.create(shape, { id, title: 'mine' }, BYPASS)).id), shape).toBe(String(id));
        }
        await expect(driver.upsert('literal', { title: 'other' }, undefined, BYPASS)).rejects.toMatchObject(refused('required'));
        expect(await driver.findOne('literal', { where: { id: 7 } } as never, BYPASS)).toMatchObject({ title: 'mine' });
      });

      it('a sent key longer than its column is refused, never cut', async () => {
        const long = '\u{1F600}'.repeat(11);
        for (const [shape, id] of [['short_char', '12345678901'], ['short_char', long], ['short_bytes', '123456789'], ['uuid_text', 'x'.repeat(37)]] as const) {
          for (const write of [
            () => driver.create(shape, { id, title: 'a' }, BYPASS),
            () => driver.bulkCreate(shape, [{ id: 'ok', title: 'a' }, { id, title: 'b' }], BYPASS),
            () => driver.upsert(shape, { id, title: 'a' }, undefined, BYPASS),
          ]) await expect(write()).rejects.toMatchObject(refused('max_length'));
          expect(await count(shape)).toBe(0);
        }
        // [#47122] A key that is no number is still refused as one, and only a missing one as missing.
        await expect(driver.create('number', { id: 'abc', title: 'a' }, BYPASS)).rejects.toMatchObject(refused('invalid_number'));
        await expect(driver.upsert('number', { id: 'abc', title: 'a' }, undefined, BYPASS)).rejects.toMatchObject(refused('invalid_number'));
        for (const id of [null, '']) await expect(driver.create('number', { id, title: 'a' }, BYPASS)).rejects.toMatchObject(refused('required'));
        expect(String((await driver.create('number', { id: 12, title: 'a' }, BYPASS)).id)).toBe('12');
        expect((await driver.create('short_varchar', { id: '\u{1F600}'.repeat(15), title: 'a' }, BYPASS)).id).toBe('\u{1F600}'.repeat(15));
      });

      it('the catalog is read once for the creates that work, and again for one that an old reading would refuse', async () => {
        const own = new SqlDriver({ ...cell.config(), schemaMode: 'external' } as never);
        try {
          for (const shape of ['auto', 'literal']) own.registerExternalObject({ name: shape, external: { remoteName: table(shape), columnMap: { k: 'id' } }, fields: { title: { type: 'text' } } } as never);
          const sent: string[] = [];
          own.getKnex().on('query', ({ sql }: { sql: string }) => { if (/information_schema\.TRIGGERS/.test(sql)) sent.push(sql); });
          for (let i = 0; i < 3; i++) await own.create('auto', { title: 'a' }, BYPASS);
          expect(sent).toHaveLength(1);
          for (let id = 1; id < 4; id++) await own.create('literal', { id, title: 'a' }, BYPASS);
          expect(sent).toHaveLength(2);
          for (let i = 0; i < 3; i++) await expect(own.create('literal', { title: 'a' }, BYPASS)).rejects.toMatchObject(refused('required'));
          expect(sent).toHaveLength(2);
          // The remedy counts without a reconnect.
          await run(`alter table ${table('literal')} modify k int not null auto_increment`);
          const now = Date.now();
          vi.spyOn(Date, 'now').mockImplementation(() => now + 10_000);
          expect(String((await own.create('literal', { title: 'a' }, BYPASS)).id)).toBe('4');
          expect(sent).toHaveLength(3);
        } finally {
          vi.restoreAllMocks();
          await run(`alter table ${table('literal')} modify k int not null default 7`);
          await own.disconnect();
        }
      });
    });
  }
});

describe('[#47224] what is made of the catalog of MySQL, without a server', () => {
  const NUMBER = { type: 'bigint', length: null, extra: '', preset: null, triggered: 0 };
  const TEXT = { ...NUMBER, type: 'varchar', length: 36 };
  it.each<[string, Record<string, unknown>, string]>([
    ['AUTO_INCREMENT beside a trigger', { ...NUMBER, extra: 'auto_increment', triggered: 1 }, 'database'],
    ['a literal default', { ...NUMBER, preset: '7' }, 'unreported'],
    ['a trigger', { ...NUMBER, triggered: '1' }, 'unreported'],
    ["MariaDB's spelling of no default", { ...NUMBER, preset: 'NULL' }, 'unset'],
    ['a number nothing fills', NUMBER, 'unset'],
    ['a short text', { ...TEXT, length: '15' }, 'unfit'],
    ['a short text with a default', { ...TEXT, length: 15, preset: '' }, 'unfit'],
    ['a date with a trigger', { ...NUMBER, type: 'date', triggered: 1 }, 'unfit'],
    ['a text that fits', { ...TEXT, length: 16, preset: 'x', triggered: 1 }, 'nanoid'],
    ['a text whose default is a uuid', { ...TEXT, preset: 'UUID()' }, 'uuid'],
    ['a text too short for the uuid of its default', { ...TEXT, length: 32, preset: 'uuid()' }, 'nanoid'],
    ['a type that is not known', { ...NUMBER, type: 'inet6' }, 'unfit'],
  ])('%s', async (_, row, reading) => {
    const client = { dialect: 'mysql', raw: async () => [[row]] };
    const host = {
      physicalTableByObject: { ext: 'orders' }, remoteColumn: () => 'order_no', getBuilder: () => ({ client, _single: { table: 'orders' } }),
    } as unknown as InsertKeyHost;
    expect(await insertKeyReading(host, 'ext')).toBe(reading);
    const refuses = ['unreported', 'unset', 'unfit'].includes(reading);
    if (refuses) await expect(insertKeySource(host, 'ext')).rejects.toMatchObject(refused('required'));
    else expect(await insertKeySource(host, 'ext')).toBe(reading);
    expect(await newKeyMaker({ client, raw: client.raw } as never, ['orders'], 'order_no'))
      .toBe(refuses || reading === 'nanoid' ? 'none' : reading);
  });

  it('a refusal stands when the catalog cannot be read again, and ends when it can', async () => {
    let answer: () => unknown = () => [[{ ...TEXT, length: 10 }]];
    const raw = vi.fn(async () => answer());
    const client = { dialect: 'mysql', raw };
    const host = {
      physicalTableByObject: { ext: 'orders' }, remoteColumn: () => 'order_no', getBuilder: () => ({ client, _single: { table: 'orders' } }),
    } as unknown as InsertKeyHost;
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      await expect(insertKeySource(host, 'ext')).rejects.toMatchObject(refused('required'));
      clock.mockReturnValue(start + 9_999);
      await expect(insertKeySource(host, 'ext')).rejects.toMatchObject(refused('required'));
      expect(raw).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(start + 10_000);
      for (const lost of [() => { throw new Error('connection lost'); }, () => [[]]]) {
        answer = lost;
        await expect(insertKeySource(host, 'ext')).rejects.toMatchObject(refused('required'));
      }
      expect(raw).toHaveBeenCalledTimes(3);
      answer = () => [[TEXT]];
      expect(await insertKeySource(host, 'ext')).toBe('nanoid');
    } finally {
      clock.mockRestore();
    }
  });
});
