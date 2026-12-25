// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44872] Two transactions at read committed each hold rows of their own in one
 * table and delete them by id. When the ids are a large share of the table,
 * MySQL would read all of it and wait at the rows the other one holds, so one of
 * the two ended in a deadlock although they share no row. The delete reads the
 * rows it names and no others.
 */

import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import { MYSQL_CELL, PG_CELL, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os44872_named';
const SHAPES = [{ name: T, fields: { side: { type: 'string' } } }];
const ROWS = Array.from({ length: 90 }, (_, i) => ({ id: `r${String(i).padStart(3, '0')}`, side: i % 2 ? 'b' : 'a' }));
const idsOf = (side: string) => ROWS.filter((row) => row.side === side).map((row) => row.id);

for (const cell of [MYSQL_CELL, PG_CELL]) {
  declareDialectCell(cell, 'a delete that names its rows (#44872)', (c: DialectCell) => {
    let driver: SqlDriver;

    beforeAll(async () => {
      driver = new SqlDriver(c.config());
      await driver.execute(`drop table if exists ${T}`);
      await driver.initObjects(SHAPES);
    });
    beforeEach(async () => {
      await driver.deleteMany(T, {});
      await driver.bulkCreate(T, ROWS);
    });
    afterAll(async () => {
      await driver.execute(`drop table if exists ${T}`).catch(() => {});
      await driver.disconnect();
    });

    /** Both transactions hold their own rows before either deletes. */
    const bothDelete = async (remove: (ids: string[], side: string, transaction: Knex.Transaction) => Promise<unknown>) => {
      const units = await Promise.all(['a', 'b'].map(async (side) => {
        const transaction: Knex.Transaction = await driver.beginTransaction({ isolationLevel: 'read_committed' });
        // One by one: a locked read of all of them may read the whole table, and wait here.
        for (const id of idsOf(side)) await driver.find(T, { where: { id } }, { transaction, lockRows: true });
        return { side, transaction };
      }));
      return Promise.allSettled(units.map(async ({ side, transaction }) => {
        try {
          const answer = await remove(idsOf(side), side, transaction);
          await driver.commit(transaction);
          return answer;
        } catch (error) {
          await driver.rollback(transaction).catch(() => {});
          throw error;
        }
      }));
    };

    it.each([
      ['the ids', (ids: string[]) => ({ id: { $in: ids } })],
      ['the condition and the ids', (ids: string[], side: string) => ({ $and: [{ side }, { id: { $in: ids } }] })],
    ])('deleteMany by %s does not wait for another transaction\'s rows', async (_, where) => {
      const answers = await bothDelete((ids, side, transaction) => driver.deleteMany(T, { where: where(ids, side) }, { transaction }));
      expect(answers).toEqual([{ status: 'fulfilled', value: 45 }, { status: 'fulfilled', value: 45 }]);
      expect(await driver.count(T)).toBe(0);
    });

    // The path every other caller has: no transaction, the count, a refusal's wording.
    it('outside a transaction, and with nothing to delete', async () => {
      expect(await driver.deleteMany(T, { where: { id: { $in: ['r000', 'r001', 'absent'] } } })).toBe(2);
      expect(await driver.deleteMany(T, { where: { id: { $in: [] } } })).toBe(0);
      expect(await driver.count(T)).toBe(88);
      await expect(driver.deleteMany(T, { where: { $and: [{ no_such_field: 'x' }, { id: { $in: ['r002'] } }] } })).rejects.toThrow();
      expect(await driver.count(T)).toBe(88);
    });

    it('bulkDelete does not either', async () => {
      const answers = await bothDelete((ids, _, transaction) => driver.bulkDelete(T, ids, { transaction }));
      expect(answers.map((answer) => answer.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(await driver.count(T)).toBe(0);
    });
  });
}
