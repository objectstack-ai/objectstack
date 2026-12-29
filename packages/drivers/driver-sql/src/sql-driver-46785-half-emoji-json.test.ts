// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46785] A JSON-stored field while one stored row holds half of a surrogate
 * pair, which is what a program leaves that cuts a text inside an emoji. `json`
 * takes it and `jsonb` does not (22P02), so on PostgreSQL that one row failed
 * the filter for every reader. SQLite stores such a text and reads it. MySQL
 * refuses it at the write itself, so no stored row there can hold one: its cells
 * run the same reads over the row without the half.
 *
 * The PostgreSQL and MySQL cells need real servers (`OS_TEST_POSTGRES_URL`,
 * `OS_TEST_MYSQL_URL`); see `live-dialect-matrix.testkit.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postgresStoredJsonbSql } from '@objectstack/core';
import { SqlDriver } from './sql-driver.js';
import { predicateValueRefusal } from './sql-driver-value-refusal.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os46785_json';
const HIGH = '\ud83d';
const LOW = '\ude00';
/** Six plain characters, a backslash and `ud83d`: not half of a pair. */
const SPELLED = '\\ud83d';

const FIELDS = {
  title: { type: 'text' },
  rank: { type: 'number' },
  labels: { type: 'tags' },
  extra: { type: 'json' },
};

const ROWS = [
  { id: 'r1', title: 'one', rank: 1, labels: ['x'], extra: ['m'] },
  { id: 'r2', title: 'two', rank: 2, labels: ['x', `cut${HIGH}`], extra: { [`k${HIGH}`]: 'v' } },
  { id: 'r3', title: 'three', rank: 3, labels: [SPELLED, `${HIGH}${LOW}`], extra: ['n'] },
  { id: 'r4', title: 'four', rank: 4, labels: [], extra: ['x'] },
];

/** What the update writes over the halves of `r2`. */
const REPAIRED = { labels: ['x', 'cut'], extra: { k: 'v' } };

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'half of an emoji in a JSON-stored field (#46785)', (c: DialectCell) => {
    describe(`half of an emoji in a JSON-stored field on ${c.label} (#46785)`, () => {
      let driver: SqlDriver;
      const ids = async (query: Record<string, unknown>) =>
        (await driver.find(T, { orderBy: [{ field: 'rank', order: 'asc' }], ...query } as never)).map((r) => r.id);

      beforeAll(async () => {
        driver = new SqlDriver(c.config());
        await driver.execute(`drop table if exists ${T}`);
        await driver.initObjects([{ name: T, fields: FIELDS }] as never);
        for (const row of ROWS) await driver.create(T, c.id === 'mysql' && row.id === 'r2' ? { ...row, ...REPAIRED } : row);
      });

      afterAll(async () => {
        await driver?.execute(`drop table if exists ${T}`).catch(() => {});
        await driver?.disconnect();
      });

      it('answers a filter, that row by its other values', async () => {
        expect(await ids({ where: { labels: { $contains: 'x' } } })).toEqual(['r1', 'r2']);
        expect(await ids({ where: { labels: { $notContains: 'x' } } })).toEqual(['r3', 'r4']);
        expect(await ids({ where: { labels: { $empty: true } } })).toEqual(['r4']);
        expect(await ids({ where: { labels: { $empty: false } } })).toEqual(['r1', 'r2', 'r3']);
        // The half stands in a key here.
        expect(await ids({ where: { extra: { $contains: 'x' } } })).toEqual(['r4']);
        expect(await ids({ where: { extra: { $notContains: 'x' } } })).toEqual(['r1', 'r2', 'r3']);
      });

      it('matches a whole emoji, and a backslash followed by ud83d as plain characters', async () => {
        expect(await ids({ where: { labels: { $contains: `${HIGH}${LOW}` } } })).toEqual(['r3']);
        expect(await ids({ where: { labels: { $contains: SPELLED } } })).toEqual(['r3']);
      });

      it('refuses a filter value that holds a half where the database cannot read one, and finds no record on SQLite', async () => {
        const refused = { code: 'INVALID_FILTER', status: 400 };
        for (const field of ['labels', 'extra']) {
          for (const half of [`cut${HIGH}`, `${LOW}x`, `${HIGH}${HIGH}`, `"'\\${HIGH}`]) {
            const contains = { [field]: { $contains: half } };
            if (c.id === 'sqlite') {
              expect(await ids({ where: contains })).toEqual([]);
              continue;
            }
            for (const where of [contains, { [field]: { $notContains: half } }, { $or: [{ [field]: { $contains: 'x' } }, contains] }]) {
              const label = JSON.stringify(where);
              await expect(driver.find(T, { where } as never), label).rejects.toMatchObject(refused);
              await expect(driver.count(T, { where } as never), label).rejects.toMatchObject(refused);
              await expect(driver.updateMany(T, { where } as never, { rank: 9 }), label).rejects.toMatchObject(refused);
            }
          }
        }
      });

      it.runIf(c.id !== 'sqlite')('a stored text that holds a half stays a fault, whatever else it and the filter spell', async () => {
        const knex = driver.getKnex();
        const stored = JSON.stringify(["unnamed portal parameter $1 = '...'", `JSON_CONTAINS(\`x\`, '["${HIGH}"]')`, HIGH]);
        await knex.raw('create temporary table os46785_text as select ? as txt', [stored]);
        const read = c.id === 'mysql'
          ? knex.raw('select * from os46785_text where JSON_CONTAINS(`txt`, ?) and txt = ?', [`["${HIGH}${LOW}","\\\\ud83d"]`, stored])
          : knex.raw('select * from os46785_text where cast(txt as jsonb) @> ?::jsonb and txt = ?', ['["x"]', stored]);
        const fault = await read.then(() => undefined, (e: { code: string }) => e);
        expect(fault?.code).toBe(c.id === 'mysql' ? 'ER_INVALID_JSON_TEXT_IN_PARAM' : '22P02');
        expect(predicateValueRefusal(fault)).toBeUndefined();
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
          for (const order of ['asc', 'desc']) {
            const sorted = await ids({ orderBy: [{ field, order }] });
            expect([...sorted].sort(), `${field} ${order}`).toEqual(['r1', 'r2', 'r3', 'r4']);
          }
          const grouped = await driver.aggregate(T, { where: { [field]: { $empty: false } }, groupBy: ['title'], aggregations: [{ function: 'count', alias: 'n' }] } as never);
          expect(grouped.map((r: any) => r.title).sort()).toContain('two');
        }
      });

      it.runIf(c.id !== 'mysql')('stores and reads the row, and an ordinary update repairs it', async () => {
        const [row] = await driver.find(T, { where: { id: 'r2' } } as never);
        expect([row.labels, row.extra]).toEqual([['x', `cut${HIGH}`], { [`k${HIGH}`]: 'v' }]);
        await driver.update(T, 'r2', REPAIRED);
        expect(await ids({ where: { labels: { $contains: 'cut' } } })).toEqual(['r2']);
      });

      it.runIf(c.id === 'mysql')('is refused by MySQL at the write, in a value and in a key', async () => {
        await expect(driver.update(T, 'r2', { labels: ROWS[1].labels })).rejects.toMatchObject({ code: 'ER_INVALID_JSON_TEXT' });
        await expect(driver.update(T, 'r2', { extra: ROWS[1].extra })).rejects.toMatchObject({ code: 'ER_INVALID_JSON_TEXT' });
        expect(await ids({ where: { labels: { $contains: 'cut' } } })).toEqual(['r2']);
      });

      it.runIf(c.id === 'pg')('casts every JSON text: a half in any place reads as U+FFFF, the rest keeps its value', async () => {
        const cast = async (text: string): Promise<unknown> => {
          const answered: any = await driver.execute(`select ${postgresStoredJsonbSql('t.v')} as v from (select cast(? as json) as v) as t`, [text]);
          return (answered.rows ?? answered)[0].v;
        };
        const hi = '\\ud83d', lo = '\\ude00', whole = `${HIGH}${LOW}`, X = '\uffff';
        const cases: Array<[string, unknown]> = [
          // Whole pairs: raw, escaped, upper case, and one after another.
          [`"${whole}"`, whole], [`"${hi}${lo}"`, whole], ['"\\uD83D\\uDE00"', whole], [`"${hi}${lo}${hi}${lo}"`, whole + whole],
          // Halves: alone, upper case, first, last, doubled, low before high.
          [`"${hi}"`, X], [`"${lo}"`, X], ['"\\uD83D"', X], [`"${hi}a"`, `${X}a`], [`"a${lo}"`, `a${X}`],
          [`"${hi}${hi}"`, X + X], [`"${lo}${hi}"`, X + X], [`"${hi}${hi}${lo}"`, X + whole], [`"${hi}${lo}${lo}"`, whole + X],
          // Two values side by side do not make a pair.
          [`["${hi}","${lo}"]`, [X, X]],
          // In a key, beside a NUL, and beside a whole emoji.
          [`{"k${hi}":1}`, { [`k${X}`]: 1 }], [`"${hi}\\u0000"`, X + X], [`"${whole}${hi}"`, whole + X],
          // An escaped backslash before the same letters is plain text; one more makes the escape again.
          [JSON.stringify(SPELLED), SPELLED], [`"\\\\${hi}"`, `\\${X}`], [`"${hi}\\\\ude00"`, `${X}\\ude00`],
          // Every other escape beside a whole pair, and a half after one.
          [`"\\"\\n\\\\\\u4e2d${hi}${lo}\\u0000"`, `"\n\\\u4e2d${whole}${X}`], [`["${hi}${lo}","a${hi}"]`, [whole, `a${X}`]],
          // Escapes next to the range of the halves.
          ['"\\ud7ff\\ue000"', '\ud7ff\ue000'], ['"\\\\u0000\\u4e2d"', '\\u0000\u4e2d'],
        ];
        for (const [text, value] of cases) expect(await cast(text), text).toEqual(value);
      });
    });
  });
}
