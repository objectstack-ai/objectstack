// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43139] An external MySQL table keyed by a uuid kept in a `BINARY(16)` column
 * is listed, opened, changed and deleted by that uuid, and no create stores a
 * row with an empty key.
 *
 * The client answers such a column as a `Buffer`, so a list showed an id no door
 * took back: a read, an update and a delete by the uuid reached nothing, and a
 * create without an id stored 16 characters of a platform id as the key.
 *
 * Three parts:
 *  1. what is decided without a server: which columns the catalog's answer
 *     names, and what counts as an empty key;
 *  2. the doors on a live MySQL, which runs in the "Temporal Conformance
 *     (live PG + MySQL)" job;
 *  3. an empty key on every dialect; SQL Server and Oracle are opt-in through
 *     `OS_TEST_MSSQL_URL` and `OS_TEST_ORACLE_URL` (a named skip without them).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Knex } from 'knex';
import { ReadableIds, SharedRecordIds, lowerFilterCondition } from '@objectstack/spec/data';
import { SqlDriver } from './sql-driver.js';
import { RELATION_GROUP_JOINS } from './sql-driver-aggregation.js';
import { dropEmptyKey, insertKeySource, type InsertKeyHost } from './sql-driver-federated-key.js';
import { textKeyFromNumber } from './text-key-number.js';
import { binaryUuidBytes, binaryUuidProjection } from './mysql-binary-uuid.js';
import {
  DIALECT_CELLS, EXPECT_MSSQL_FEDERATION, LIVE_CELL_TIMEOUT_MS, MSSQL_FEDERATION_CELL, MYSQL_CELL, ORACLE_CELL, declareDialectCell,
} from './live-dialect-matrix.testkit.js';

const BYPASS = { bypassTenantAudit: true } as never;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Letters in every group, so a comparison by case or by raw text would show. */
const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const C = 'cccccccc-0000-4000-8000-00000000000c';
const NEW = 'dddddddd-0000-4000-8000-00000000000d';
const undashed = (uuid: string): string => uuid.replace(/-/g, '');
/** Every spelling of one uuid. */
const spellings = (uuid: string): string[] => [uuid, uuid.toUpperCase(), undashed(uuid), undashed(uuid).toUpperCase()];
const NOT_UUIDS = ['', ' ', 'abc', '12', 12, `${A}0`, A.slice(1), `${A}\n`, `{${A}}`, 'g'.repeat(32), Buffer.alloc(15), new Date(0)];
const refusedFilter = { code: 'INVALID_FILTER', status: 400 };
const refusedKey = { code: 'VALIDATION_FAILED', status: 400, fields: [expect.objectContaining({ field: 'id', code: 'invalid_format' })] };

describe('[#43139] decided without a server', () => {
  const host = (dialect: string, answer: unknown = []) => ({
    physicalTableByObject: { ext: 'accounts' },
    getBuilder: () => ({ client: { dialect, raw: async () => answer }, _single: { table: 'accounts' } }),
    remoteColumn: () => 'id',
  }) as unknown as InsertKeyHost;

  it.each([
    ['binary', 16, 'uuid'],
    ['binary', '16', 'uuid'],
    ['varbinary', 16, 'nanoid'],
    ['char', 36, 'nanoid'],
  ])('a MySQL %s(%s) key given none gets a %s', async (type, length, source) => {
    expect(await insertKeySource(host('mysql', [[{ type, length, extra: '' }]]), 'ext')).toBe(source);
  });

  it('a null id and an empty text are no key on an external table', () => {
    const kept = (dialect: string, object: string, id: unknown) => {
      const row: Record<string, unknown> = { id };
      dropEmptyKey(host(dialect), object, row);
      return 'id' in row;
    };
    for (const dialect of ['sqlite3', 'postgresql', 'mysql', 'mssql', 'oracle']) {
      expect(kept(dialect, 'ext', null), dialect).toBe(false);
      expect(kept(dialect, 'ext', ''), dialect).toBe(false);
      expect(kept(dialect, 'ext', 0), dialect).toBe(true);
      expect(kept(dialect, 'managed', null), dialect).toBe(true);
      expect(kept(dialect, 'managed', ''), dialect).toBe(true);
    }
  });

  // The live cells of it are the `none_*` keys of `sql-driver-42787-insert-key-form.test.ts`, which no CI job runs.
  it.each([
    ['mssql', [{ type: 'int', unfilled: 1 }]],
    ['oracle', [{ DATA_TYPE: 'NUMBER', DATA_LENGTH: 22, UNFILLED: 1 }]],
  ])('%s: a number id given for a number key nothing fills in is written, not asked for', async (dialect, answer) => {
    const row = { id: 7 };
    await textKeyFromNumber(host(dialect, answer), 'ext', [row]);
    expect(row).toEqual({ id: 7 });
    await expect(insertKeySource(host(dialect, answer), 'ext')).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
  });

  it('a batch gives a key to each row that sent an empty one, and leaves its other rows', async () => {
    const rows = [{ id: null }, { id: 'mine' }, { title: 'no id' }, null, { id: '' }] as Array<Record<string, unknown> | null>;
    await textKeyFromNumber(host('mssql', [{ type: 'uniqueidentifier' }]), 'ext', rows);
    expect([rows[0]!.id, rows[4]!.id]).toEqual([expect.stringMatching(UUID), expect.stringMatching(UUID)]);
    expect(rows.slice(1, 4)).toEqual([{ id: 'mine' }, { title: 'no id' }, null]);
  });

  it('reads uuid text and 16 bytes, and nothing else', () => {
    for (const text of spellings(A)) expect(binaryUuidBytes(text)?.toString('hex')).toBe(undashed(A));
    expect(binaryUuidBytes(new Uint8Array(16))).toEqual(Buffer.alloc(16));
    for (const value of [...NOT_UUIDS, null, undefined]) expect(binaryUuidBytes(value), String(value)).toBeUndefined();
  });
});

declareDialectCell(MYSQL_CELL, 'a uuid key kept as bytes', (cell) => {
  describe(`[#43139] a BINARY(16) uuid key (${cell.label})`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
    const ROWS = 'os43139_rows';
    const CHILDREN = 'os43139_children';
    const MAPPED = 'os43139_mapped';
    const OTHER_CASE = 'os43139_other_case';
    const SHARES = 'sys_record_share';
    const OTHERS = 'os43139_others';
    const STOCK = 'os43139_stock';
    let driver: SqlDriver;
    let knex: Knex;
    const hex = (uuid: string): Knex.Raw => knex.raw('UNHEX(?)', [undashed(uuid)]);

    beforeAll(async () => {
      driver = new SqlDriver({ ...(cell.config() as object), schemaMode: 'external' } as never);
      (driver as unknown as { logger: unknown }).logger = { warn() {}, error() {}, info() {}, debug() {} };
      knex = driver.getKnex();
      await drop();
      await knex.raw(`create table ${ROWS} (id binary(16) primary key, sku varchar(50) unique, title varchar(50), n int)`);
      await knex.raw(`create table ${CHILDREN} (id int primary key, parent binary(16), title varchar(50))`);
      await knex.raw(`create table ${MAPPED} (Row_Key BINARY(16) primary key, Boss_Key BINARY(16), title varchar(50))`);
      await knex.raw(`create table ${STOCK} (Row_Key BINARY(16) primary key, n int)`);
      await knex.raw(`create table ${OTHERS} (id varbinary(16) primary key, digest binary(20), title varchar(50))`);
      await knex.raw(`create table ${SHARES} (id varchar(50) primary key, object_name varchar(50), record_id varchar(255), recipient_type varchar(50), recipient_id varchar(50), access_level varchar(50))`);
      const title = { title: { type: 'text' } };
      const object = (name: string, external: object, fields: object) => driver.registerExternalObject({ name, external: { remoteName: name, ...external }, fields } as never);
      object(ROWS, {}, { id: { type: 'text' }, sku: { type: 'text' }, n: { type: 'number' }, ...title });
      object(CHILDREN, {}, { id: { type: 'number' }, parent: { type: 'lookup', reference: ROWS }, ...title });
      const mapped = { id: { type: 'text' }, boss: { type: 'lookup', reference: MAPPED }, ...title };
      object(MAPPED, { columnMap: { Row_Key: 'id', Boss_Key: 'boss' } }, mapped);
      // A map may spell a column in another case than the table, as MySQL lets it.
      object(OTHER_CASE, { remoteName: MAPPED, columnMap: { row_key: 'id', BOSS_KEY: 'boss' } }, mapped);
      object(STOCK, { columnMap: { Row_Key: 'id' } }, { id: { type: 'text' }, n: { type: 'number' } });
      object(OTHERS, {}, { id: { type: 'text' }, digest: { type: 'text' }, ...title });
      object(SHARES, {}, {});
    });
    beforeEach(async () => {
      for (const table of [ROWS, CHILDREN, MAPPED, OTHERS, STOCK, SHARES]) await knex(table).del();
      await knex(ROWS).insert([{ id: hex(A), sku: 'a', title: 'a', n: 1 }, { id: hex(B), sku: 'b', title: 'b', n: 2 }, { id: hex(C), sku: 'c', title: 'c', n: 3 }]);
      await knex(CHILDREN).insert([{ id: 1, parent: hex(A), title: 'one' }, { id: 2, parent: hex(A), title: 'two' }, { id: 3, parent: hex(B), title: 'three' }, { id: 4, parent: null, title: 'four' }]);
      await knex(MAPPED).insert([{ Row_Key: hex(A), Boss_Key: null, title: 'a' }, { Row_Key: hex(B), Boss_Key: hex(A), title: 'b' }]);
    });
    const drop = async (): Promise<void> => {
      for (const table of [ROWS, CHILDREN, MAPPED, OTHERS, STOCK, SHARES]) await knex.raw(`drop table if exists ${table}`);
    };
    afterAll(async () => {
      if (!driver) return;
      await drop();
      await driver.disconnect();
    });

    const titles = async (object: string, where?: unknown): Promise<unknown[]> =>
      (await driver.find(object, { ...(where ? { where } : {}) } as never, BYPASS)).map((row) => row.title).sort();
    /** What the table holds, past the driver. */
    const stored = async (): Promise<Record<string, unknown>> =>
      Object.fromEntries((await knex(ROWS).select(knex.raw('lower(hex(id)) as id'), 'title')).map((row: any) => [row.id, row.title]));

    it('a first read, with no filter, answers the uuid', async () => {
      expect((await driver.find(ROWS, { orderBy: [{ field: 'id', order: 'asc' }] } as never, BYPASS)).map((row) => row.id)).toEqual([A, B, C]);
      expect((await driver.find(CHILDREN, { orderBy: [{ field: 'id', order: 'asc' }] } as never, BYPASS)).map((row) => row.parent)).toEqual([A, A, B, null]);
    });

    it('opens, changes and deletes the row by every spelling of its uuid', async () => {
      for (const id of spellings(A)) {
        expect(await driver.findOne(ROWS, { where: { id } } as never, BYPASS), id).toMatchObject({ id: A, sku: 'a' });
        expect(await driver.update(ROWS, id, { title: id }, BYPASS), id).toMatchObject({ id: A, title: id });
        expect(await stored(), id).toEqual({ [undashed(A)]: id, [undashed(B)]: 'b', [undashed(C)]: 'c' });
      }
      expect(await driver.update(ROWS, NEW, { title: 'x' }, BYPASS)).toBeNull();
      expect(await driver.delete(ROWS, NEW, BYPASS)).toBe(false);
      expect(await driver.delete(ROWS, A.toUpperCase(), BYPASS)).toBe(true);
      expect(Object.keys(await stored())).toEqual([undashed(B), undashed(C)]);
    });

    it('[#44846] changes a number by an amount by every spelling of the uuid, and only within its bound', async () => {
      const take = (object: string, id: unknown, by: number) =>
        driver.incrementById(object, id as string, { increment: { n: { by, min: 0 } } }, BYPASS);
      for (const [i, id] of spellings(C).entries()) expect(await take(ROWS, id, i % 2 ? 1 : -1), id).toMatchObject({ id: C, n: i % 2 ? 3 : 2 });
      expect(await take(ROWS, C, -4)).toBeNull();
      expect(await take(ROWS, NEW, -1)).toBeNull();
      for (const value of NOT_UUIDS) await expect(take(ROWS, value, -1), String(value)).rejects.toMatchObject(refusedKey);
      expect((await driver.find(ROWS, { orderBy: [{ field: 'id', order: 'asc' }] } as never, BYPASS)).map((row) => row.n)).toEqual([1, 2, 3]);
      // A key under another name in the remote table.
      await knex(STOCK).insert([{ Row_Key: hex(A), n: 5 }, { Row_Key: hex(B), n: 5 }]);
      expect(await take(STOCK, B, -1)).toEqual({ id: B, n: 4 });
      expect(await driver.findOne(STOCK, { where: { id: A } } as never, BYPASS)).toEqual({ id: A, n: 5 });
    });

    it('[#43516] reports a BINARY column with its width, so an import can tell a uuid', async () => {
      const { tables } = await driver.introspectSchema();
      const types = (table: string) => Object.fromEntries(tables[table]!.columns.map((column) => [column.name, column.type]));
      expect(types(ROWS)).toMatchObject({ id: 'binary(16)', sku: 'varchar', n: 'int' });
      expect(types(CHILDREN)).toMatchObject({ id: 'int', parent: 'binary(16)' });
      expect(types(OTHERS)).toMatchObject({ id: 'varbinary', digest: 'binary(20)' });
    });

    it('changes and deletes in bulk by uuid', async () => {
      const changed = await driver.bulkUpdate(ROWS, [{ id: A, data: { title: 'x' } }, { id: undashed(B), data: { title: 'y' } }], BYPASS);
      expect(changed.map((row) => [row.id, row.title])).toEqual([[A, 'x'], [B, 'y']]);
      await driver.bulkDelete(ROWS, [A, undashed(C)], BYPASS);
      expect(await stored()).toEqual({ [undashed(B)]: 'y' });
      expect(await driver.updateMany(ROWS, { where: { id: { $in: [B, C] } } } as never, { title: 'z' }, BYPASS)).toBe(1);
      expect(await driver.deleteMany(ROWS, { where: { id: B } } as never, BYPASS)).toBe(1);
      expect(await stored()).toEqual({});
    });

    it('creates with an id given, and makes a uuid where none is', async () => {
      expect(await driver.create(ROWS, { id: NEW.toUpperCase(), title: 'given' }, BYPASS)).toMatchObject({ id: NEW, title: 'given' });
      const made = [
        await driver.create(ROWS, { title: 'made' }, BYPASS),
        await driver.create(ROWS, { id: null, title: 'made' }, BYPASS),
        await driver.create(ROWS, { id: '', title: 'made' }, BYPASS),
        await driver.upsert(ROWS, { id: null, title: 'made' }, undefined, BYPASS),
        await driver.upsert(ROWS, { id: '', title: 'made' }, undefined, BYPASS),
        ...(await driver.bulkCreate(ROWS, [{ title: 'made' }, { id: undashed(NEW).replace(/d$/, 'e'), title: 'made' }], BYPASS)),
        await driver.upsert(ROWS, { sku: 'new', title: 'made' }, ['sku'], BYPASS),
        await driver.upsert(ROWS, { title: 'made' }, ['sku'], BYPASS),
      ];
      expect(new Set(made.map((row) => row.id)).size).toBe(9);
      const table = await stored();
      for (const row of made) {
        expect(String(row.id)).toMatch(UUID);
        expect(table[undashed(String(row.id))]).toBe('made');
        expect(await driver.findOne(ROWS, { where: { id: row.id } } as never, BYPASS)).toEqual(row);
      }
    });

    it('a batch answers each row as it was given, in order', async () => {
      const ids = Array.from({ length: 40 }, (_, i) => `ffffffff-ffff-4fff-bfff-ffffffffff${(0xc0 + i).toString(16)}`);
      const rows = await driver.bulkCreate(ROWS, ids.map((id, i) => ({ id, title: `t${i}` })), BYPASS);
      expect(rows.map((row) => [row.id, row.title])).toEqual(ids.map((id, i) => [id, `t${i}`]));
    });

    it('upserts onto the row its uuid or another unique key names', async () => {
      expect(await driver.upsert(ROWS, { id: A.toUpperCase(), title: 'by id' }, undefined, BYPASS)).toMatchObject({ id: A, sku: 'a', title: 'by id' });
      expect(await driver.upsert(ROWS, { sku: 'b', title: 'by sku' }, ['sku'], BYPASS)).toMatchObject({ id: B, title: 'by sku' });
      expect(await stored()).toEqual({ [undashed(A)]: 'by id', [undashed(B)]: 'by sku', [undashed(C)]: 'c' });
      // `sku` is a rival unique key: this id names no row, and the merge would land on row a.
      await expect(driver.upsert(ROWS, { id: NEW, sku: 'a', title: 'x' }, ['id'], BYPASS)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      expect(await stored()).toEqual({ [undashed(A)]: 'by id', [undashed(B)]: 'by sku', [undashed(C)]: 'c' });
    });

    it('filters by the uuid with every comparison, and inside a group', async () => {
      const cases: Array<[unknown, string[]]> = [
        [{ id: A }, ['a']],
        [{ id: { $eq: undashed(A) } }, ['a']],
        [{ id: { $ne: A } }, ['b', 'c']],
        [{ id: { $in: [A.toUpperCase(), C] } }, ['a', 'c']],
        [{ id: { $in: [A] } }, ['a']],
        [{ id: { $nin: [A, B] } }, ['c']],
        [{ id: { $gt: A } }, ['b', 'c']],
        [{ id: { $gte: B, $lt: C } }, ['b']],
        [{ id: { $between: [A, B] } }, ['a', 'b']],
        [{ $or: [{ id: A }, { $and: [{ id: { $in: [B, C] } }, { title: 'b' }] }] }, ['a', 'b']],
        [{ $not: { id: { $in: [A, B] } } }, ['c']],
        [{ id: Buffer.from(undashed(A), 'hex') }, ['a']],
        [{ id: { $ne: null } }, ['a', 'b', 'c']],
      ];
      for (const [where, expected] of cases) {
        expect(await titles(ROWS, where), JSON.stringify(where)).toEqual(expected);
        expect(await driver.count(ROWS, { where } as never, BYPASS), JSON.stringify(where)).toBe(expected.length);
      }
      expect(await titles(CHILDREN, { parent: A })).toEqual(['one', 'two']);
      expect(await titles(CHILDREN, { parent: { $ne: A } })).toEqual(['four', 'three']);
      expect(await titles(CHILDREN, { parent: null })).toEqual(['four']);
      expect(await titles(CHILDREN, { parent: { $in: ReadableIds.compose(ReadableIds.of(ROWS), { id: B }) } })).toEqual(['three']);
    });

    it('distinct, a group key, min and max answer the uuid', async () => {
      expect((await driver.distinct(CHILDREN, 'parent', undefined, BYPASS)).sort()).toEqual([A, B, null].sort());
      expect(await driver.aggregate(CHILDREN, {
        where: { parent: { $ne: null } }, groupBy: ['parent'],
        aggregations: [{ function: 'count', alias: 'n' }, { function: 'max', field: 'parent', alias: 'last' }],
      } as never, BYPASS)).toEqual(expect.arrayContaining([{ parent: A, n: 2, last: A }, { parent: B, n: 1, last: B }]));
      expect(await driver.aggregate(CHILDREN, { groupBy: [{ field: 'parent', alias: 'who' }], aggregations: [{ function: 'count', alias: 'n' }] } as never, BYPASS))
        .toEqual(expect.arrayContaining([{ who: A, n: 2 }, { who: null, n: 1 }]));
      expect((await driver.findWithWindowFunctions(ROWS, { where: { id: A } } as never, BYPASS)).map((row) => row.id)).toEqual([A]);
    });

    it('writes a lookup by uuid, and clears it', async () => {
      expect(await driver.update(CHILDREN, 4, { parent: C.toUpperCase() }, BYPASS)).toMatchObject({ parent: C });
      expect(await titles(CHILDREN, { parent: C })).toEqual(['four']);
      expect(await driver.updateMany(CHILDREN, { where: { parent: A } } as never, { parent: B }, BYPASS)).toBe(2);
      expect(await titles(CHILDREN, { parent: B })).toEqual(['one', 'three', 'two']);
      expect(await driver.update(CHILDREN, 4, { parent: null }, BYPASS)).toMatchObject({ parent: null });
      await expect(driver.update(CHILDREN, 4, { parent: 'abc' }, BYPASS)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      await expect(driver.create(CHILDREN, { id: 5, parent: '' }, BYPASS)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    });

    it('does all of it through a column map', async () => {
      for (const object of [MAPPED, OTHER_CASE]) {
        expect(await driver.find(object, { where: { boss: A } } as never, BYPASS)).toEqual([{ id: B, boss: A, title: 'b' }]);
        expect(await driver.update(object, B, { title: object }, BYPASS)).toEqual({ id: B, boss: A, title: object });
        await driver.update(object, B, { title: 'b' }, BYPASS);
      }
      expect(await driver.create(MAPPED, { id: NEW, boss: B, title: 'new' }, BYPASS)).toEqual({ id: NEW, boss: B, title: 'new' });
      expect(String((await driver.create(MAPPED, { title: 'made' }, BYPASS)).id)).toMatch(UUID);
      expect(await driver.update(MAPPED, NEW, { boss: A }, BYPASS)).toEqual({ id: NEW, boss: A, title: 'new' });
      expect((await driver.distinct(MAPPED, 'boss', { boss: { $ne: null } } as never, BYPASS))).toEqual([A]);
      expect(await driver.delete(MAPPED, NEW, BYPASS)).toBe(true);
    });

    it('runs on the caller\'s own transaction, the catalog read included', async () => {
      const own = new SqlDriver({ ...(cell.config() as object), schemaMode: 'external', pool: { min: 0, max: 1 }, acquireConnectionTimeout: 3_000 } as never);
      try {
        own.registerExternalObject({ name: ROWS, external: { remoteName: ROWS }, fields: { id: { type: 'text' }, title: { type: 'text' } } });
        await own.getKnex().transaction(async (transaction) => {
          const options = { bypassTenantAudit: true, transaction } as never;
          expect(await own.findOne(ROWS, { where: { id: A } } as never, options)).toMatchObject({ id: A });
          expect(await own.update(ROWS, A, { title: 'x' }, options)).toMatchObject({ id: A, title: 'x' });
          expect(await own.create(ROWS, { id: NEW, title: 'new' }, options)).toMatchObject({ id: NEW });
        });
      } finally {
        await own.disconnect();
      }
      expect(await stored()).toMatchObject({ [undashed(A)]: 'x', [undashed(NEW)]: 'new' });
    });

    it('refuses a value that is no uuid with a 400 at every door, and stores nothing', async () => {
      const before = await stored();
      for (const value of NOT_UUIDS) {
        const id = value as string;
        const label = String(value);
        for (const where of [{ id }, { id: { $ne: id } }, { id: { $in: [A, id] } }, { id: { $nin: [id] } }, { $or: [{ id }, { title: 'a' }] }]) {
          await expect(driver.find(ROWS, { where } as never, BYPASS), label).rejects.toMatchObject(refusedFilter);
        }
        await expect(driver.find(CHILDREN, { where: { parent: id } } as never, BYPASS), label).rejects.toMatchObject(refusedFilter);
        await expect(driver.updateMany(ROWS, { where: { id } } as never, { title: 'x' }, BYPASS), label).rejects.toMatchObject(refusedFilter);
        await expect(driver.deleteMany(ROWS, { where: { id } } as never, BYPASS), label).rejects.toMatchObject(refusedFilter);
        for (const call of [
          // To a create an empty text is no id: the row is given one instead.
          ...(id === '' ? [] : [
            () => driver.create(ROWS, { id, title: 'x' }, BYPASS),
            () => driver.bulkCreate(ROWS, [{ id: NEW, title: 'x' }, { id, title: 'x' }], BYPASS),
            () => driver.upsert(ROWS, { id, title: 'x' }, undefined, BYPASS),
          ]),
          () => driver.update(ROWS, id, { title: 'x' }, BYPASS),
          () => driver.delete(ROWS, id, BYPASS),
          () => driver.bulkDelete(ROWS, [A, id], BYPASS),
        ]) await expect(call(), `${label} ${call}`).rejects.toMatchObject(refusedKey);
      }
      expect(await stored()).toEqual(before);
    });

    it('leaves a VARBINARY(16) key and a BINARY of another width as they were', async () => {
      await driver.create(OTHERS, { id: 'abc', title: 'x' }, BYPASS);
      const [row] = await driver.find(OTHERS, { where: { id: 'abc' } } as never, BYPASS);
      expect(row).toMatchObject({ id: Buffer.from('abc'), title: 'x' });
    });

    describe('a share grant, read inside the statement', () => {
      const grant = (id: string, record_id: string) => ({ id, object_name: ROWS, record_id, recipient_type: 'user', recipient_id: 'u1', access_level: 'read' });
      const seamed = (where: unknown): unknown => lowerFilterCondition(where as never, { isDatetimeColumn: () => false });
      const shared = () => ({ id: { $in: SharedRecordIds.read(ROWS, 'u1') } });

      it('answers what the list of the same ids answers', async () => {
        await knex(SHARES).insert([grant('g1', A), grant('g2', undashed(B).toUpperCase()), grant('g3', NEW)]);
        expect(await titles(ROWS, seamed(shared()))).toEqual(await titles(ROWS, { id: { $in: [A, B, NEW] } }));
        expect(await titles(ROWS, seamed({ $not: shared() }))).toEqual(['c']);
      });

      it('two grants that spell one uuid differently are one record in a count (#46742)', async () => {
        await knex(SHARES).insert([A, A.toUpperCase(), undashed(A), undashed(A).toUpperCase(), B].map((id, i) => grant(`g${i}`, id)));
        const seen: string[] = [];
        const onQuery = (q: { sql: string }) => void seen.push(q.sql);
        knex.on('query', onQuery);
        try {
          expect(await driver.count(ROWS, { where: seamed(shared()) } as never, BYPASS)).toBe(2);
        } finally {
          knex.removeListener('query', onQuery);
        }
        // The key is bytes here, equal however it was spelled, so no `spelling` stands beside it to keep the two apart.
        const sql = seen.find((q) => q.includes(SHARES))!;
        expect(sql).toMatch(/from \(select distinct /);
        expect(sql).not.toContain('spelling');
      });

      it('a grant that is no uuid fails the statement, and never widens a negated one', async () => {
        for (const bad of ['abc', '1', `${A}\n`, `${undashed(A)}\n`, A.slice(1), 'g'.repeat(32), `${undashed(A).slice(0, 28)}----`]) {
          await knex(SHARES).del();
          await knex(SHARES).insert([grant('g1', bad)]);
          for (const where of [shared(), { $not: shared() }]) {
            await expect(driver.find(ROWS, { where: seamed(where) } as never, BYPASS), JSON.stringify(bad)).rejects.toMatchObject({ code: 'DATABASE_ERROR', status: 500 });
          }
        }
      });

      // Every position a grant list takes in a statement, and the rows it answers for a grant on row `a`.
      const positions: ReadonlyArray<readonly [string, (on: SqlDriver) => Promise<unknown>, unknown]> = [
        ...([
          ['the filter', () => shared(), ['a']],
          ['a negation', () => ({ $not: shared() }), ['b', 'c']],
          ['an $or', () => ({ $or: [shared(), { title: 'b' }] }), ['a', 'b']],
          ['an $or inside a $not', () => ({ $not: { $or: [shared(), { title: 'b' }] } }), ['c']],
          ['an $and inside an $or', () => ({ $or: [{ $and: [shared(), { title: 'a' }] }, { title: 'c' }] }), ['a', 'c']],
        ] as const).map(([label, where, rows]) => [
          label, async (on: SqlDriver) => (await on.find(ROWS, { where: seamed(where()) } as never, BYPASS)).map((row) => row.title).sort(), rows,
        ] as const),
        ['the scope of a readable-ids list', async (on) =>
          (await on.find(CHILDREN, { where: { parent: { $in: ReadableIds.compose(ReadableIds.of(ROWS), seamed(shared()) as never) } } } as never, BYPASS))
            .map((row) => row.title).sort(), ['one', 'two']],
        ['an aggregation', (on) => on.aggregate(ROWS, { where: seamed(shared()), aggregations: [{ function: 'count', alias: 'n' }] } as never, BYPASS), [{ n: 1 }]],
        ['the scope of an aggregation join', async (on) => (await on.aggregate(CHILDREN, {
          aggregations: [{ function: 'count', alias: 'n' }],
          [RELATION_GROUP_JOINS]: [{ field: 'parent', parent: ReadableIds.compose(ReadableIds.of(ROWS), seamed(shared()) as never), attrs: [{ attr: 'title', alias: 'rg_title' }], resolvedAlias: 'rg_resolved' }],
        } as never, BYPASS)).map((row) => `${row.rg_title}: ${row.n}`).sort(), ['a: 2', 'null: 2']],
      ];
      it.each(positions)('in %s: is not run where the catalog did not answer, and the next read asks it again', async (_label, read, rows) => {
        await knex(SHARES).del();
        await knex(SHARES).insert([grant('g1', A)]);
        const own = new SqlDriver({ ...(MYSQL_CELL.config() as object), schemaMode: 'external' } as never);
        try {
          for (const [name, fields] of [
            [ROWS, { id: { type: 'text' }, title: { type: 'text' } }],
            [CHILDREN, { id: { type: 'number' }, parent: { type: 'lookup', reference: ROWS }, title: { type: 'text' } }],
          ] as const) own.registerExternalObject({ name, external: { remoteName: name }, fields } as never);
          const { client } = own.getKnex();
          const raw = client.raw.bind(client);
          for (const answer of [() => Promise.reject(new Error('catalog down')), () => Promise.resolve([[]])]) {
            const spy = vi.spyOn(client, 'raw').mockImplementation(((sql: string, ...rest: unknown[]) =>
              /information_schema\.COLUMNS/.test(sql) ? answer() : raw(sql, ...(rest as []))) as never);
            await expect(read(own)).rejects.toMatchObject({ code: 'INTERNAL_ERROR', status: 500 });
            spy.mockRestore();
          }
          expect(await read(own)).toEqual(rows);
        } finally {
          await own.disconnect();
        }
      });

      it('reads the pattern the same way under a collation that tells case apart', async () => {
        const [[row]] = (await knex.raw('select hex(x) as hex from (select ? as x) as t', [
          knex.raw(binaryUuidProjection(knex, 'v').toString().replace(/`v`/g, `(CONVERT('${A.toUpperCase()}' USING utf8mb4) COLLATE utf8mb4_bin)`)),
        ])) as unknown as [[{ hex: string }]];
        expect(row.hex.toLowerCase()).toBe(undashed(A));
      });
    });
  });
});

/** A nullable key of each kind a dialect may hold. An empty id must end as a key, or be refused, never be stored. */
interface EmptyKeyCell {
  config(): ConstructorParameters<typeof SqlDriver>[0];
  keys: Record<string, string>;
  text: string;
  /** Whether the driver upserts on this dialect: not on SQL Server or Oracle. The key is then unique, as its conflict target must be. */
  upserts?: boolean;
  /** What a create on `number_key`, a number nothing fills in, answers. */
  unfilled: unknown;
}
function declareEmptyKeys(label: string, cell: EmptyKeyCell): void {
  describe(`[#43139] no create stores an empty key (${label})`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
    let driver: SqlDriver;
    let knex: Knex;
    const table = (shape: string): string => `OS43139_${shape.toUpperCase()}`;
    const shapes = Object.keys(cell.keys);
    const drop = async (): Promise<void> => {
      for (const shape of shapes) await knex.schema.dropTableIfExists(table(shape));
    };
    beforeAll(async () => {
      driver = new SqlDriver({ ...(cell.config() as object), schemaMode: 'external' } as never);
      knex = driver.getKnex();
      await drop();
      for (const shape of shapes) {
        await knex.raw(`CREATE TABLE ?? (?? ${cell.keys[shape]}, ?? ${cell.text})`, [table(shape), 'KEY_COL', 'TITLE']);
        if (cell.upserts) await knex.raw(`CREATE UNIQUE INDEX ?? ON ?? (??)`, [`UX_${table(shape)}`, table(shape), 'KEY_COL']);
        driver.registerExternalObject({ name: shape, external: { remoteName: table(shape), columnMap: { KEY_COL: 'id', TITLE: 'title' } }, fields: { id: { type: 'text' }, title: { type: 'text' } } } as never);
      }
    });
    afterAll(async () => {
      if (!driver) return;
      await drop();
      await driver.disconnect();
    });

    const doors: ReadonlyArray<readonly [string, (shape: string, row: Record<string, unknown>) => Promise<Record<string, unknown>>]> = [
      ['create', (shape, row) => driver.create(shape, row, BYPASS)],
      ['bulkCreate', async (shape, row) => (await driver.bulkCreate(shape, [row], BYPASS))[0]!],
      ...(cell.upserts ? [['upsert', (shape: string, row: Record<string, unknown>) => driver.upsert(shape, row, undefined, BYPASS)] as const] : []),
    ];
    it.each(doors.flatMap(([door, write]) => shapes.map((shape) => [door, shape, write] as const)))('%s, %s', async (_door, shape, write) => {
      for (const empty of [null, '']) {
        for (const row of [{ id: empty, title: 'one' }, { _id: empty, title: 'one' }]) {
          const outcome = await write(shape, row).then((stored) => ({ stored }), (error) => ({ error }));
          if (shape === 'number_key') expect(outcome).toMatchObject(cell.unfilled as object);
          else if ('error' in outcome) throw outcome.error;
          else expect(await driver.findOne(shape, { where: { id: outcome.stored.id } } as never, BYPASS)).toEqual(outcome.stored);
        }
      }
      // `_id` names the row only where no `id` is sent, so an empty `id` beside one still asks for a key.
      if (shape === 'text_key') expect((await write(shape, { _id: 'x', id: null, title: 'one' })).id).not.toBe('x');
      const keys = (await knex(table(shape)).select('KEY_COL')).map((row) => row.KEY_COL);
      expect(keys.filter((key) => key === null || key === '' || key === 0)).toEqual([]);
    });
  });
}

const EMPTY_KEYS: Record<string, Record<string, string>> = {
  sqlite: { rowid: 'INTEGER PRIMARY KEY', number_key: 'integer', text_key: 'text', uuid_key: 'uuid' },
  pg: { serial_key: 'serial', number_key: 'integer', text_key: 'varchar(100)', uuid_key: 'uuid' },
  mysql: { auto_key: 'bigint AUTO_INCREMENT PRIMARY KEY', number_key: 'bigint', text_key: 'varchar(100)', uuid_key: 'binary(16)' },
};
// Here the row is given the platform's own id, a text. SQLite keeps it, PostgreSQL refuses it. On MySQL the row is refused as one without a key (#47122).
const NO_NUMBER = { code: 'VALIDATION_FAILED', status: 400, fields: [{ field: 'id', code: 'invalid_number' }] };
const TEXT_IN_A_NUMBER: Record<string, unknown> = {
  sqlite: { stored: { title: 'one' } },
  pg: { error: NO_NUMBER },
  mysql: { error: { code: 'VALIDATION_FAILED', status: 400, fields: [{ field: 'id', code: 'required' }] } },
};
for (const dialect of DIALECT_CELLS) {
  declareDialectCell(dialect, 'an empty key at create', (c) => declareEmptyKeys(c.label, { config: () => c.config(), keys: EMPTY_KEYS[c.id]!, text: 'varchar(50)', upserts: true, unfilled: TEXT_IN_A_NUMBER[c.id] }));
}

/** Part A's refusal: the catalog says nothing fills this number in. */
const NO_KEY = { error: { code: 'VALIDATION_FAILED', status: 400 } };
const mssqlKeys = { identity: 'int IDENTITY(1,1)', number_key: 'int NULL', text_key: 'nvarchar(100) NULL', uuid_key: 'uniqueidentifier NULL' };
if (MSSQL_FEDERATION_CELL.available) {
  declareEmptyKeys(MSSQL_FEDERATION_CELL.label, { config: () => MSSQL_FEDERATION_CELL.config() as never, keys: mssqlKeys, text: 'nvarchar(50)', unfilled: NO_KEY });
} else {
  (EXPECT_MSSQL_FEDERATION ? it : it.skip)('[#43139] SQL Server: OS_TEST_MSSQL_URL names no server, the cell did not run', () => {
    expect.fail('OS_EXPECT_MSSQL_FEDERATION=1 but OS_TEST_MSSQL_URL is unset');
  });
}

const oracleKeys = { identity: 'NUMBER GENERATED ALWAYS AS IDENTITY', number_key: 'NUMBER', text_key: 'VARCHAR2(100)', uuid_key: 'RAW(16)' };
declareDialectCell(ORACLE_CELL, 'an empty key at create', (c) =>
  declareEmptyKeys(c.label, { config: () => c.config(), keys: oracleKeys, text: 'VARCHAR2(50)', unfilled: NO_KEY }));

/** A login that inserts by a system privilege may not be shown the trigger that fills a key. No `INSERT` grant on the table stands for one here. */
declareDialectCell(ORACLE_CELL, 'a key of a table of another owner', (c) => {
  const NO_GRANT = "NOT EXISTS (SELECT 1 FROM ALL_TAB_PRIVS p WHERE p.TABLE_SCHEMA = c.OWNER AND p.TABLE_NAME = c.TABLE_NAME AND p.PRIVILEGE = 'INSERT')";
  /** What the driver makes for a number column that may be empty and that no default, identity or visible trigger fills. */
  const sourceOf = async (which: string, skip: (note: string) => never): Promise<unknown> => {
    const driver = new SqlDriver({ ...(c.config() as object), schemaMode: 'external' } as never);
    try {
      const [found] = (await driver.getKnex().raw(
        `SELECT c.OWNER, c.TABLE_NAME, c.COLUMN_NAME FROM ALL_TAB_COLUMNS c JOIN ALL_TABLES t ON t.OWNER = c.OWNER AND t.TABLE_NAME = c.TABLE_NAME
          WHERE c.OWNER <> USER AND c.DATA_TYPE = 'NUMBER' AND c.NULLABLE = 'Y' AND c.DEFAULT_LENGTH IS NULL AND c.IDENTITY_COLUMN = 'NO'
            AND NOT EXISTS (SELECT 1 FROM ALL_TRIGGERS g WHERE g.TABLE_OWNER = c.OWNER AND g.TABLE_NAME = c.TABLE_NAME)
            AND ${which} AND ROWNUM = 1`,
      )) as unknown as Array<{ OWNER: string; TABLE_NAME: string; COLUMN_NAME: string }>;
      if (found === undefined) skip(`this login sees no such table where ${which}`);
      driver.registerExternalObject({
        name: 'foreign', external: { remoteName: found!.TABLE_NAME, remoteSchema: found!.OWNER, columnMap: { [found!.COLUMN_NAME]: 'id' } }, fields: { id: { type: 'text' } },
      } as never);
      return await insertKeySource(driver as never, 'foreign').catch((error: { code?: unknown }) => error.code);
    } finally {
      await driver.disconnect();
    }
  };
  it('is left to the database where the login holds no grant to insert', { timeout: LIVE_CELL_TIMEOUT_MS }, async ({ skip }) => {
    expect(await sourceOf(NO_GRANT, skip)).toBe('database');
  });
  it('is refused where the login holds one', { timeout: LIVE_CELL_TIMEOUT_MS }, async ({ skip }) => {
    // Every login may insert into the plan table.
    expect(await sourceOf("c.TABLE_NAME = 'PLAN_TABLE$'", skip)).toBe('VALIDATION_FAILED');
  });
});
