// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45994] An external column of more than one bit, bound to a text field. Its
 * value is the bits, `'00000101'`, on PostgreSQL and on MySQL alike: read,
 * filtered by every operator a text has, grouped and written.
 *
 * PostgreSQL has no `LIKE` over a type that is no text, so the pattern operators
 * failed there over a `uuid` column too. Both are read as text for them.
 *
 * The tables are the ones an import would bind: raw DDL and
 * `registerExternalObject`.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { SqlDriver } from './sql-driver.js';
import { LIVE_CELL_TIMEOUT_MS, LIVE_DIALECT_CELLS, declareDialectCell } from './live-dialect-matrix.testkit.js';

type Knexed = { knex: import('knex').Knex };
type Row = Record<string, unknown>;

const TABLE = 'parts_45994';
const LONG = '1'.repeat(63) + '0';
const UUID = '0b2f6c1e-5f5a-4b7e-9d53-3a1c5f0e7ab1';

for (const cell of LIVE_DIALECT_CELLS) {
  declareDialectCell(cell, `[#45994] a wide bit column as text on ${cell.label}`, () => {
    describe(`[#45994] a wide bit column as text on ${cell.label}`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      const isPostgres = cell.label.toLowerCase().includes('postgres');
      let driver: SqlDriver;
      const knexOf = () => (driver as unknown as Knexed).knex;
      const find = async (where?: unknown) =>
        (await driver.find(TABLE, { where, orderBy: [{ field: 'id', order: 'asc' }] } as DriverQuery)) as Row[];
      const ids = async (where: unknown) => (await find(where)).map((row) => row.id);

      beforeAll(async () => {
        driver = new SqlDriver({ ...cell.config(), schemaMode: 'external' } as never);
        const knex = knexOf();
        await knex.raw(`drop table if exists ${TABLE}`);
        await knex.raw(
          `create table ${TABLE} (id varchar(20) primary key, Flags bit(12), eight bit(8), huge bit(64), one bit(1), ` +
            `${isPostgres ? 'loose bit varying(8), token uuid' : 'loose varchar(8), token varchar(36)'})`,
        );
        await knex.raw(
          `insert into ${TABLE} values ('a', b'000000000101', b'00000101', b'${LONG}', b'1', '101', '${UUID}'), ` +
            `('b', b'100000000000', b'00000000', b'${'0'.repeat(64)}', b'0', '1', null), ('c', null, null, null, null, null, null)`,
        );
        await driver.registerExternalObject({
          name: TABLE,
          external: { remoteName: TABLE, writable: true, columnMap: { [isPostgres ? 'flags' : 'Flags']: 'mask' } },
          fields: {
            mask: { type: 'text' }, eight: { type: 'text' }, huge: { type: 'text' }, one: { type: 'boolean' },
            loose: { type: 'text' }, token: { type: 'text' },
          },
        } as never);
      }, LIVE_CELL_TIMEOUT_MS);

      afterAll(async () => {
        await knexOf().raw(`drop table if exists ${TABLE}`);
        await driver.disconnect();
      });

      it('reads the bits, with their zeros in front', async () => {
        const rows = await find();
        expect(rows.map((row) => row.mask)).toEqual(['000000000101', '100000000000', null]);
        expect(rows.map((row) => row.eight)).toEqual(['00000101', '00000000', null]);
        expect(rows.map((row) => row.huge)).toEqual([LONG, '0'.repeat(64), null]);
        expect(rows.map((row) => row.one)).toEqual([true, false, null]);
        expect(await driver.findOne(TABLE, { where: { id: 'a' } } as DriverQuery)).toMatchObject({ eight: '00000101', mask: '000000000101' });
      });

      it.each([
        [{ eight: '00000101' }, ['a']],
        [{ eight: '5' }, []],
        [{ eight: '101' }, []],
        [{ huge: LONG }, ['a']],
        [{ eight: { $ne: '00000101' } }, ['b', 'c']],
        [{ eight: { $in: ['00000101', 'x'] } }, ['a']],
        [{ eight: { $nin: ['00000101'] } }, ['b', 'c']],
        [{ eight: { $gt: '00000001' } }, ['a']],
        [{ mask: { $between: ['000000000001', '011111111111'] } }, ['a']],
        [{ eight: { $contains: '0101' } }, ['a']],
        [{ eight: { $notContains: '0101' } }, ['b', 'c']],
        [{ eight: { $icontains: '0101' } }, ['a']],
        [{ mask: { $startsWith: '1' } }, ['b']],
        [{ mask: { $endsWith: '01' } }, ['a']],
        [{ eight: { $like: '0000_101' } }, ['a']],
        [{ eight: { $ilike: '%101' } }, ['a']],
        [{ eight: { $empty: true } }, ['c']],
        [{ eight: { $empty: false } }, ['a', 'b']],
        [{ eight: { $null: true } }, ['c']],
        [{ $or: [{ mask: { $startsWith: '1' } }, { eight: '00000101' }] }, ['a', 'b']],
        [{ loose: { $contains: '01' } }, ['a']],
        [{ loose: '1' }, ['b']],
        [{ token: { $contains: '5f5a-4b7e' } }, ['a']],
        [{ token: { $startsWith: '0b2f' } }, ['a']],
        [{ token: { $icontains: '5F5A' } }, ['a']],
        [{ token: { $notContains: '5f5a' } }, ['b', 'c']],
        [{ token: { $like: '0b2f%' } }, ['a']],
      ])('%j finds %j', async (where, expected) => {
        expect(await ids(where)).toEqual(expected);
      });

      it('a yes/no over one bit is compared as before', async () => {
        expect(await ids({ one: true })).toEqual(['a']);
      });

      it('lists and groups the bits', async () => {
        expect((await driver.distinct(TABLE, 'eight')).sort()).toEqual(['00000000', '00000101', null].sort());
        const groups = (await driver.aggregate(TABLE, {
          groupBy: ['mask'], aggregations: [{ function: 'count', alias: 'n' }],
        } as never)) as Row[];
        expect(groups.map((row) => row.mask).sort()).toEqual(['000000000101', '100000000000', null].sort());
      });

      it('stores what is written, and refuses what the column cannot hold', async () => {
        await driver.create(TABLE, { id: 'w', mask: '000000000110', eight: '00000110', huge: LONG, one: true });
        const stored = `${isPostgres ? 'eight::int' : 'eight + 0'}`;
        const value = async () => {
          const answer = (await knexOf().raw(`select ${stored} as n from ${TABLE} where id = 'w'`)) as never as { rows: Row[] } & Row[][];
          return Number((isPostgres ? answer.rows[0] : answer[0]![0])!.n);
        };
        expect(await value()).toBe(6);
        expect(await driver.findOne(TABLE, { where: { id: 'w' } } as DriverQuery)).toMatchObject({ mask: '000000000110', eight: '00000110', huge: LONG });
        await driver.update(TABLE, 'w', { eight: '10000000' });
        expect(await value()).toBe(128);
        for (const wrong of ['5', '101', '000000101', 5, '', 'B1', 'x05', 'b00000101', ' 0000101', '0000010１']) {
          const refused = { status: 400, message: expect.stringContaining('eight') };
          await expect(driver.update(TABLE, 'w', { eight: wrong }), String(wrong)).rejects.toMatchObject(refused);
          // Beside other values that are only 0s and 1s, which are not the ones at fault.
          await expect(driver.update(TABLE, 'w', { eight: wrong, mask: '000000000111', one: true }), String(wrong)).rejects.toMatchObject(refused);
          await expect(driver.create(TABLE, { id: 'v', eight: wrong }), String(wrong)).rejects.toMatchObject(refused);
          await expect(driver.upsert(TABLE, { id: 'v', eight: wrong }, ['id']), String(wrong)).rejects.toMatchObject(refused);
          await expect(driver.bulkCreate(TABLE, [{ id: 'u', eight: '00000001' }, { id: 'v', eight: wrong }]), String(wrong)).rejects.toMatchObject(refused);
          await expect(driver.updateMany(TABLE, { where: { id: 'w' } } as DriverQuery, { eight: wrong }), String(wrong)).rejects.toMatchObject(refused);
          await expect(driver.bulkUpdate(TABLE, [{ id: 'w', data: { eight: wrong } }]), String(wrong)).rejects.toMatchObject(refused);
        }
        expect(await ids({ id: { $in: ['u', 'v', 'w'] } })).toEqual(['w']);
        expect(await value()).toBe(128);
        await driver.update(TABLE, 'w', { eight: null });
        expect((await driver.findOne(TABLE, { where: { id: 'w' } } as DriverQuery) as Row).eight).toBeNull();
        await driver.delete(TABLE, 'w');
      });

      it.runIf(isPostgres)('a `bit varying` takes fewer digits and an empty text, and nothing it would spell in another way', async () => {
        await driver.create(TABLE, { id: 'l', loose: '' });
        const loose = async () => ((await driver.findOne(TABLE, { where: { id: 'l' } } as DriverQuery)) as Row).loose;
        expect(await loose()).toBe('');
        for (const held of ['1', '00000101']) {
          await driver.update(TABLE, 'l', { loose: held });
          expect(await loose()).toBe(held);
        }
        for (const wrong of ['000000001', 'x05', 'b101', '2', 101]) {
          await expect(driver.update(TABLE, 'l', { loose: wrong }), String(wrong)).rejects.toMatchObject({ status: 400, fields: [{ field: 'loose' }] });
        }
        expect(await loose()).toBe('00000101');
        await driver.delete(TABLE, 'l');
      });

      it.runIf(isPostgres)('a key and a value are judged by the new width once the column is widened, and no later than ten seconds after', async () => {
        const knex = knexOf();
        const WIDENED = `${TABLE}_w`;
        await knex.raw(`drop table if exists ${WIDENED}`);
        await knex.raw(`create table ${WIDENED} (id bit(8) primary key, bits bit(8), name varchar(20))`);
        try {
          await driver.registerExternalObject({
            name: WIDENED, external: { remoteName: WIDENED, writable: true }, fields: { id: { type: 'text' }, bits: { type: 'text' }, name: { type: 'text' } },
          } as never);
          await driver.create(WIDENED, { id: '00000101', bits: '00000001', name: 'five' });
          await knex.raw(`alter table ${WIDENED} alter column id type bit(10) using id::bit(10), alter column bits type bit(10) using bits::bit(10)`);
          const ten = '0000010100';
          const now = Date.now.bind(Date);
          let later = 10_000;
          const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + later);
          try {
            expect(await driver.update(WIDENED, ten, { name: 'V' })).toMatchObject({ id: ten, name: 'V' });
            await knex.raw(`alter table ${WIDENED} alter column id type bit(12) using id::bit(12), alter column bits type bit(12) using bits::bit(12)`);
            later += 10_000;
            expect(await driver.update(WIDENED, `${ten}00`, { bits: '000000000011' })).toMatchObject({ bits: '000000000011' });
            await knex.raw(`alter table ${WIDENED} alter column id type varchar(20) using 'k' || id::text`);
            later += 10_000;
            expect(await driver.delete(WIDENED, `k${ten}00`)).toBe(true);
          } finally {
            clock.mockRestore();
          }
        } finally {
          await knex.raw(`drop table if exists ${WIDENED}`);
        }
      });

      it('opens, changes and deletes a record keyed by bits', async () => {
        const KEYED = `${TABLE}_k`;
        const knex = knexOf();
        await knex.raw(`drop table if exists ${KEYED}`);
        await knex.raw(`create table ${KEYED} (id bit(8) primary key, name varchar(20))`);
        try {
          await driver.registerExternalObject({
            name: KEYED, external: { remoteName: KEYED, writable: true }, fields: { id: { type: 'text' }, name: { type: 'text' } },
          } as never);
          await driver.create(KEYED, { id: '00000101', name: 'five' });
          expect(await driver.findOne(KEYED, { where: { id: '00000101' } } as DriverQuery)).toMatchObject({ id: '00000101', name: 'five' });
          expect(await driver.update(KEYED, '00000101', { name: 'V' })).toMatchObject({ id: '00000101', name: 'V' });
          // A text that is no key of it finds no row, whether or not this client has read the column types yet.
          for (const wrong of ['5', '101', 'abc', 'x05', '']) {
            const fresh = new SqlDriver({ ...cell.config(), schemaMode: 'external' } as never);
            try {
              await fresh.registerExternalObject({
                name: KEYED, external: { remoteName: KEYED, writable: true }, fields: { id: { type: 'text' }, name: { type: 'text' } },
              } as never);
              for (let round = 0; round < 2; round++) {
                expect(await fresh.find(KEYED, { where: { id: wrong } } as DriverQuery), wrong).toEqual([]);
                expect(await fresh.find(KEYED, { where: { id: { $in: [wrong, '00000101'] } } } as DriverQuery), wrong).toHaveLength(1);
              }
            } finally {
              await fresh.disconnect();
            }
            expect(await driver.update(KEYED, wrong, { name: 'no' }), wrong).toBeNull();
            expect(await driver.delete(KEYED, wrong), wrong).toBe(false);
            await driver.bulkDelete(KEYED, [wrong]);
            await expect(driver.create(KEYED, { id: wrong, name: 'no' }), wrong).rejects.toMatchObject({ status: 400 });
          }
          await driver.delete(KEYED, '00000101');
          expect(await driver.find(KEYED, {} as DriverQuery)).toEqual([]);
        } finally {
          await knex.raw(`drop table if exists ${KEYED}`);
        }
      });
    });
  });
}
