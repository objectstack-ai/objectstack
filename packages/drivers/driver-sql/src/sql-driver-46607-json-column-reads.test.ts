// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46607] Two reads of a JSON-stored field that PostgreSQL answered 500 and
 * SQLite and MySQL answered: a sort by it (42883, `json` has no order), and a
 * filter while one stored row holds an escaped U+0000 (22P05, `jsonb` cannot
 * hold it).
 *
 * The PostgreSQL and MySQL cells need real servers (`OS_TEST_POSTGRES_URL`,
 * `OS_TEST_MYSQL_URL`); see `live-dialect-matrix.testkit.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LATEST_PER_DIRECTIVE } from './sql-driver-latest-per.js';
import { SqlDriver } from './sql-driver.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os46607_json';
const NUL = '\u0000';
/** Six plain characters, a backslash and `u0000`: not the NUL character. */
const SPELLED = '\\u0000';

const FIELDS = {
  title: { type: 'text' },
  rank: { type: 'number' },
  tags: { type: 'multiselect', multiple: true, options: ['a', 'b', 'c'] },
  labels: { type: 'tags' },
  extra: { type: 'json' },
  address: { type: 'address' },
};

const ROWS = [
  { id: 'r1', title: 'one', rank: 1, tags: ['b'], labels: ['x'], extra: ['m'], address: { city: 'Berlin' } },
  { id: 'r2', title: 'two', rank: 2, tags: ['a'], labels: ['x', `left${NUL}right`], extra: { k: `v${NUL}` }, address: { city: 'Aachen' } },
  { id: 'r3', title: 'three', rank: 3, tags: ['c', 'a'], labels: [SPELLED], extra: ['n'], address: { city: 'Celle' } },
  { id: 'r4', title: 'four', rank: 4, tags: [], labels: [], extra: ['l'], address: { city: 'Dresden' } },
];

const caught = async (run: () => Promise<unknown>): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('expected a refusal, and the call was answered');
};

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'reads of a JSON-stored field (#46607)', (c: DialectCell) => {
    describe(`a JSON-stored field on ${c.label} (#46607)`, () => {
      let driver: SqlDriver;
      const ids = async (query: Record<string, unknown>) =>
        (await driver.find(T, { orderBy: [{ field: 'rank', order: 'asc' }], ...query } as never)).map((r) => r.id);

      beforeAll(async () => {
        driver = new SqlDriver(c.config());
        await driver.execute(`drop table if exists ${T}`);
        await driver.initObjects([{ name: T, fields: FIELDS }] as never);
        for (const row of ROWS) await driver.create(T, row);
      });

      afterAll(async () => {
        await driver?.execute(`drop table if exists ${T}`).catch(() => {});
        await driver?.disconnect();
      });

      it('sorts by it, in the order of the stored value', async () => {
        const by = (field: string, order: string) => ids({ orderBy: [{ field, order }] });
        // MySQL has an order for JSON scalars only: a list or an object is a tie there.
        if (c.id !== 'mysql') {
          expect(await by('address', 'asc')).toEqual(['r2', 'r1', 'r3', 'r4']);
          expect(await by('address', 'desc')).toEqual(['r4', 'r3', 'r1', 'r2']);
        }
        for (const field of ['address', 'tags', 'labels', 'extra']) {
          const up = await by(field, 'asc');
          expect([...up].sort(), field).toEqual(['r1', 'r2', 'r3', 'r4']);
          const down = await by(field, 'desc');
          if (c.id !== 'mysql') expect(down, field).toEqual([...up].reverse());
          else expect([...down].sort(), field).toEqual(['r1', 'r2', 'r3', 'r4']);
        }
      });

      it('pages through a sort by it, each row once', async () => {
        const page = (offset: number) => ids({ orderBy: [{ field: 'address', order: 'asc' }], limit: 2, offset });
        const pages = [...(await page(0)), ...(await page(2))];
        if (c.id !== 'mysql') expect(pages).toEqual(['r2', 'r1', 'r3', 'r4']);
        expect([...pages].sort()).toEqual(['r1', 'r2', 'r3', 'r4']);
      });

      it('takes the latest row of each group by it, and the first row in its order', async () => {
        const latest = (by: string, field: string) =>
          ids({ [LATEST_PER_DIRECTIVE]: { by: [by], orderBy: [{ field, order: 'desc' }] } });
        expect(await latest('address', 'rank')).toEqual(['r1', 'r2', 'r3', 'r4']);
        expect(await latest('title', 'address')).toEqual(['r1', 'r2', 'r3', 'r4']);
      });

      it('answers a filter while one row holds a stored NUL, that row by its other values', async () => {
        expect(await ids({ where: { labels: { $contains: 'x' } } })).toEqual(['r1', 'r2']);
        expect(await ids({ where: { labels: { $notContains: 'x' } } })).toEqual(['r3', 'r4']);
        expect(await ids({ where: { labels: { $empty: true } } })).toEqual(['r4']);
        expect(await ids({ where: { labels: { $empty: false } } })).toEqual(['r1', 'r2', 'r3']);
        expect(await driver.count(T, { where: { labels: { $contains: 'x' } } } as never)).toBe(2);
      });

      it('keeps a backslash followed by u0000 apart from the NUL character', async () => {
        expect(await ids({ where: { labels: { $contains: SPELLED } } })).toEqual(['r3']);
      });

      it('refuses a filter value that holds NUL on PostgreSQL, and answers it elsewhere', async () => {
        const run = () => ids({ where: { labels: { $contains: `left${NUL}right` } } });
        if (c.id !== 'pg') return expect(await run()).toEqual(['r2']);
        const error = await caught(run);
        expect({ code: error.code, status: error.status }).toEqual({ code: 'INVALID_FILTER', status: 400 });
        expect(error.message).not.toMatch(/left|jsonb|select /);
      });

      it('reads the row that holds NUL, and an ordinary update repairs it', async () => {
        const [row] = await driver.find(T, { where: { id: 'r2' } } as never);
        expect([row.labels, row.extra]).toEqual([['x', `left${NUL}right`], { k: `v${NUL}` }]);
        await driver.update(T, 'r2', { labels: ['x', 'left right'], extra: { k: 'v' } });
        expect(await ids({ where: { labels: { $contains: 'left right' } } })).toEqual(['r2']);
      });
    });
  });
}
