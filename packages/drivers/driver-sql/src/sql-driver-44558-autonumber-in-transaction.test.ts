// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44558] A counter behind the stored numbers does not refuse a save made
 * inside a caller's transaction.
 *
 * Outside one, a refused INSERT re-seeds the counter and is tried again
 * (#5495, #6943). Inside one it cannot be: Postgres ends the transaction at the
 * refusal. So nothing repaired the counter there, the step it had taken rolled
 * back with the refusal, and every further save drew the same taken number.
 * The driver now looks the number up before the write, so nothing is refused.
 *
 * What the engine and `POST /batch` make of it is
 * `packages/rest/src/batch-autonumber-catch-up-44558.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import type { DriverOptions } from '@objectstack/spec/data';
import { isUniqueViolationError } from '@objectstack/types';
import { SqlDriver } from './index.js';
import { DIALECT_CELLS, declareDialectCell } from './live-dialect-matrix.testkit.js';

const SEQUENCES_TABLE = '_objectstack_sequences';
const ORG = 'org44558';

const object = (name: string, code: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  name,
  fields: {
    organization_id: { type: 'string' },
    code: { type: 'autonumber', format: 'INV-{0000}', ...code },
    email: { type: 'string', unique: true, maxLength: 100 },
    title: { type: 'string' },
  },
  ...extra,
});
/** The number is unique by its field. */
const INV = object('os44558_inv', { unique: true });
/** Nothing refuses a duplicate number. */
const LOOSE = object('os44558_loose', { unique: false });
/** The field says no, a declared unique index says yes. */
const INDEXED = object('os44558_indexed', { unique: false }, { indexes: [{ fields: ['code'], unique: 'organization' }] });
const OBJECTS = [INV, LOOSE, INDEXED];

const code = (n: number) => `INV-${String(n).padStart(4, '0')}`;

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'autonumber inside a caller transaction', () => {
    describe(`[#44558] autonumber inside a caller's transaction (${cell.label})`, () => {
      let driver: SqlDriver;
      const knex = () => (driver as unknown as { knex: Knex }).knex;

      const clean = async () => {
        for (const { name } of OBJECTS) await knex().schema.dropTableIfExists(name);
        if (await knex().schema.hasTable(SEQUENCES_TABLE)) {
          await knex()(SEQUENCES_TABLE).whereIn('object', OBJECTS.map((o) => o.name)).delete();
        }
      };

      /** Numbers that land without the counter, as an import that keeps its numbers does. */
      const importNumbers = (table: string, numbers: number[]) =>
        knex()(table).insert(numbers.map((n) => ({ id: `i${n}`, organization_id: ORG, code: code(n), title: 'imported' })));

      /** The counter at 1, the numbers 2 to 6 stored. */
      const behind = async (table: string) => {
        await driver.create(table, { organization_id: ORG, title: 'first' });
        await importNumbers(table, [2, 3, 4, 5, 6]);
      };

      const counter = async (table: string) =>
        Number((await knex()(SEQUENCES_TABLE).where({ object: table, field: 'code' }).first())?.last_value);

      const inTransaction = <T>(write: (options: DriverOptions) => Promise<T>): Promise<T> =>
        knex().transaction((trx) => write({ transaction: trx } as DriverOptions));

      beforeEach(async () => {
        driver = new SqlDriver(cell.config());
        await clean();
        await driver.initObjects(OBJECTS);
      });

      afterEach(async () => {
        await clean();
        await driver.disconnect();
      });

      it('create: saves at the first try, and the counter stays caught up', async () => {
        await behind(INV.name);
        const created = await inTransaction((o) => driver.create(INV.name, { organization_id: ORG, title: 'a' }, o));
        expect(created.code).toBe(code(7));
        expect(await counter(INV.name)).toBe(7);
        expect((await inTransaction((o) => driver.create(INV.name, { organization_id: ORG, title: 'b' }, o))).code).toBe(code(8));
        expect((await driver.create(INV.name, { organization_id: ORG, title: 'c' })).code).toBe(code(9));
      });

      it('bulkCreate: a free number below the stored ones is used, and every row gets its own', async () => {
        await driver.create(INV.name, { organization_id: ORG, title: 'first' });
        await importNumbers(INV.name, [3, 5]);
        const rows = await inTransaction((o) =>
          driver.bulkCreate(INV.name, ['a', 'b', 'c', 'd'].map((title) => ({ organization_id: ORG, title })), o));
        expect(rows.map((r) => r.code)).toEqual([2, 6, 7, 8].map(code));
      });

      it('upsert: the row it inserts gets a free number', async () => {
        await behind(INV.name);
        const row = await inTransaction((o) => driver.upsert(INV.name, { organization_id: ORG, title: 'a' }, undefined, o));
        expect(row.code).toBe(code(7));
      });

      it('issueAutonumbers: the number issued ahead of the write is free too', async () => {
        await behind(INV.name);
        const row: Record<string, unknown> = { organization_id: ORG, title: 'a' };
        await inTransaction(async (o) => {
          expect(await driver.issueAutonumbers(INV.name, [row], o)).toEqual([['code']]);
          await driver.create(INV.name, row, o);
        });
        expect(row.code).toBe(code(7));
      });

      it('a transaction that is rolled back leaves the counter as it was, and the next one saves', async () => {
        await behind(INV.name);
        await expect(inTransaction(async (o) => {
          await driver.create(INV.name, { organization_id: ORG, title: 'a' }, o);
          throw new Error('the caller gives up');
        })).rejects.toThrow('the caller gives up');
        expect(await counter(INV.name)).toBe(1);
        expect((await inTransaction((o) => driver.create(INV.name, { organization_id: ORG, title: 'b' }, o))).code).toBe(code(7));
      });

      it('a duplicate the caller typed is still refused, on the number and on another field', async () => {
        await behind(INV.name);
        await knex()(INV.name).where({ id: 'i2' }).update({ email: 'taken@example.com' });
        for (const typed of [{ code: code(3) }, { email: 'taken@example.com' }]) {
          const refused = await inTransaction((o) => driver.create(INV.name, { organization_id: ORG, ...typed }, o))
            .then(() => undefined, (e: unknown) => e);
          expect(isUniqueViolationError(refused)).toBe(true);
        }
      });

      it('a declared unique index on the number counts like the field\'s own `unique`', async () => {
        await behind(INDEXED.name);
        expect((await inTransaction((o) => driver.create(INDEXED.name, { organization_id: ORG, title: 'a' }, o))).code).toBe(code(7));
      });

      it('costs one statement per number, and none where no unique key covers the number', async () => {
        const statements = async (table: string, rows: number) => {
          await driver.create(table, { organization_id: ORG, title: 'warm' });
          let seen = 0;
          const count = () => { seen += 1; };
          knex().on('query', count);
          await inTransaction((o) => driver.bulkCreate(table, Array.from({ length: rows }, () => ({ organization_id: ORG })), o));
          knex().removeListener('query', count);
          return seen;
        };
        for (const rows of [1, 3]) {
          expect(await statements(INV.name, rows)).toBe((await statements(LOOSE.name, rows)) + rows);
        }
      });

      // SQLite's pool holds one connection, so two transactions there never overlap.
      it.skipIf(!cell.live)('callers at once on a counter that is behind each get their own number', async () => {
        await behind(INV.name);
        const rows = await Promise.all(Array.from({ length: 6 }, (_, i) =>
          inTransaction((o) => driver.create(INV.name, { organization_id: ORG, title: `c${i}` }, o))));
        expect(rows.map((r) => r.code).sort()).toEqual([7, 8, 9, 10, 11, 12].map(code));
      });
    });
  });
}
