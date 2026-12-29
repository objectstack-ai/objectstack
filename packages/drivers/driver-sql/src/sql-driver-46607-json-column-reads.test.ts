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
import { predicateValueRefusal } from './sql-driver-value-refusal.js';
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
  { id: 'r2', title: 'two', rank: 2, tags: ['a'], labels: ['x', `left${NUL}right`], extra: { [`k${NUL}`]: `v${NUL}` }, address: { city: 'Aachen' } },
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

      it('answers every read of the field as it does without that row', async () => {
        const without = ROWS.filter((r) => r.id !== 'r2').map((r) => r.id);
        const answer = async (run: () => Promise<unknown>) => run().catch((e) => `${e.code}/${e.status}`);
        const operators: Array<[string, unknown]> = [
          ['$eq', 'x'], ['$ne', 'x'], ['$in', ['x']], ['$nin', ['x']], ['$gt', 'x'], ['$gte', 'x'], ['$lt', 'x'], ['$lte', 'x'],
          ['$between', ['a', 'z']], ['$contains', 'x'], ['$notContains', 'x'], ['$startsWith', 'x'], ['$endsWith', 'x'],
          ['$like', '%x%'], ['$ilike', '%x%'], ['$empty', true], ['$empty', false], ['$null', true], ['$null', false], ['$exists', true],
        ];
        for (const field of ['labels', 'extra']) {
          const wheres = [
            ...operators.map(([op, value]) => ({ [field]: { [op]: value } })),
            { $or: [{ [field]: { $contains: 'x' } }, { [field]: { $empty: true } }, { rank: 3 }] },
            { $not: { [field]: { $contains: 'x' } } },
          ];
          for (const where of wheres) {
            const label = JSON.stringify(where);
            const all = await answer(() => ids({ where }));
            const rest = await answer(() => ids({ where: { $and: [where, { id: { $in: without } }] } }));
            expect(Array.isArray(all) ? all.filter((id) => id !== 'r2') : all, label).toEqual(rest);
            // A list or a refusal the caller can act on, never a fault of the server.
            if (!Array.isArray(all)) expect(all, label).toBe('INVALID_FILTER/400');
            else expect(await driver.count(T, { where } as never), label).toBe(all.length);
          }
          const counted = await driver.aggregate(T, { aggregations: [{ function: 'count', field, alias: 'n' }] } as never);
          expect(Number(counted[0].n)).toBe(4);
          const grouped = await driver.aggregate(T, { where: { [field]: { $empty: false } }, groupBy: ['title'], aggregations: [{ function: 'count', alias: 'n' }] } as never);
          expect(grouped.map((r: any) => r.title).sort()).toContain('two');
        }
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
        expect([row.labels, row.extra]).toEqual([['x', `left${NUL}right`], { [`k${NUL}`]: `v${NUL}` }]);
        await driver.update(T, 'r2', { labels: ['x', 'left right'], extra: { k: 'v' } });
        expect(await ids({ where: { labels: { $contains: 'left right' } } })).toEqual(['r2']);
      });

      it.runIf(c.id === 'pg')('answers 400 for a NUL written to a jsonb column, which PostgreSQL refuses itself', async () => {
        await driver.execute(`alter table ${T} alter column address type jsonb using address::text::jsonb`);
        const error = await caught(() => driver.update(T, 'r1', { address: { city: `secret${NUL}` } }));
        expect({ code: error.code, status: error.status, fields: error.fields.map((f: any) => [f.field, f.code]) })
          .toEqual({ code: 'VALIDATION_FAILED', status: 400, fields: [['address', 'invalid_format']] });
        expect(error.message).not.toContain('secret');
      });
    });
  });
}

describe('a 22P05 of PostgreSQL in a read (#46607)', () => {
  const fault = (where?: string) => Object.assign(new Error('unsupported Unicode escape sequence'), {
    code: '22P05', detail: '\\u0000 cannot be converted to text.', where,
  });

  it('is the caller\'s only when it names a bound value, not a stored one', () => {
    expect(predicateValueRefusal(fault('JSON data, line 1: ["a\\u0000...\nunnamed portal parameter $1 = \'...\''))).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
    expect(predicateValueRefusal(fault('JSON data, line 1: ["a\\u0000...'))).toBeUndefined();
  });
});
