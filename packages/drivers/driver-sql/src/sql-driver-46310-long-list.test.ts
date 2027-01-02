// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D3] A list longer than `LONG_LIST_MEMBERS` is bound as one value on
 * PostgreSQL and SQLite (`long-list-one-value.ts`, `sql-driver-in-list-ceiling.ts`),
 * with sharing or without. Read here on every live dialect cell:
 *
 * - **the same rows from both forms.** The reference asks the same list in runs
 *   short enough to keep the old form, and joins the answers: their union for
 *   `$in`, their intersection for `$nin`. On MySQL both are the old form;
 * - **the same refusal** of a member that is not of the column's type;
 * - **a statement past the values it may bind**, one list or two together.
 *
 * The unit-grant leaf's own long set is read in `sql-driver-44857-unit-leaf.test.ts`,
 * and its plan on PostgreSQL in `fixed-read-leaf-many-shares-45995.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { LONG_LIST_MEMBERS } from '@objectstack/core';
import { lowerFilterCondition } from '@objectstack/spec/data';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';
import { LONG_INSTANT_LIST_MEMBERS } from './instant-long-list.js';
import { SqlDriver } from './sql-driver.js';

const TABLE = 'long_list_rows';
/** A table the platform did not make, with a key type it never makes. */
const TYPED = 'long_list_typed';
const ROWS = 400;

const seamed = (where: unknown): any => lowerFilterCondition(where, { isDatetimeColumn: () => false });
const day = (i: number): string => new Date(Date.UTC(1950, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
const clock = (i: number): string => new Date(i * 1_000).toISOString().slice(11, 19);
const uuid = (i: number): string => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

/** Text that an array literal or JSON has to quote, each held by one row. */
const AWKWARD = ['', 'NULL', 'null', '{a,b}', 'a"b', 'a\\b', "it's", 'a,b', ' lead', '1', '1.0', 'é😀', '9007199254740993'];

/** Text under a `number` declaration: a number's spellings, by row. */
const LOOSE: ((i: number) => string)[] = [(i) => `${i}.0`, String, (i) => `${i}.25`, (i) => ` ${i}`];

/** Value number `i` of each column, for the rows (`i < ROWS`) and for the lists. */
const VALUE: Record<string, (i: number) => unknown> = {
  label: (i) => AWKWARD[i] ?? `t${i}`,
  amount: (i) => i - 20,
  price: (i) => i + 0.25,
  born: day,
  opens: clock,
};

function declareLongList(cell: DialectCell): void {
  describe(`[ADR-0172 D3] driver-sql, a long list (${cell.label})`, () => {
    let driver: SqlDriver;
    let knex: Knex;

    const idsOf = async (object: string, where: unknown): Promise<string[]> =>
      (await driver.find(object, { where: seamed(where) })).map((r: any) => String(r.id)).sort();

    /** `run`'s answer and the statements it sent. */
    const sent = async <T>(run: () => Promise<T>): Promise<{ answer: T; sql: string[]; bound: number }> => {
      const sql: string[] = [];
      let bound = 0;
      const onQuery = (q: { sql: string; bindings?: readonly unknown[] }) => {
        if (!q.sql.includes('long_list_')) return;
        sql.push(q.sql);
        bound = Math.max(bound, q.bindings?.length ?? 0);
      };
      knex.on('query', onQuery);
      try {
        return { answer: await run(), sql, bound };
      } finally {
        knex.removeListener('query', onQuery);
      }
    };

    /** The answer of the old form: the list in runs that keep it, joined. */
    const inRuns = async (object: string, field: string, op: '$in' | '$nin', list: readonly unknown[]): Promise<string[]> => {
      let joined: string[] | undefined;
      for (let i = 0; i < list.length; i += LONG_LIST_MEMBERS) {
        const part = await idsOf(object, { [field]: { [op]: list.slice(i, i + LONG_LIST_MEMBERS) } });
        joined = joined === undefined ? part : op === '$in' ? [...new Set([...joined, ...part])] : joined.filter((id) => part.includes(id));
      }
      return joined!.sort();
    };

    const drop = async () => {
      for (const table of [TABLE, TYPED]) await driver.execute(`drop table if exists ${table}`).catch(() => {});
    };

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      knex = (driver as any).knex;
      await drop();
      await driver.initObjects([{
        name: TABLE,
        fields: {
          label: { type: 'text', maxLength: 100 },
          amount: { type: 'number' },
          price: { type: 'currency' },
          born: { type: 'date' },
          opens: { type: 'time' },
        },
      }] as any);
      const row = (i: number) => ({ id: `r${i}`, ...Object.fromEntries(Object.entries(VALUE).map(([field, value]) => [field, value(i)])) });
      // The last row holds no value at all: outside every `$in`, inside every `$nin`.
      await driver.bulkCreate(TABLE, [...Array.from({ length: ROWS }, (_, i) => row(i)), { id: 'empty' }]);

      const key = cell.id === 'pg' ? 'uuid' : 'varchar(36)';
      await driver.execute(`create table ${TYPED} (id ${key} primary key, ref ${key}, code integer, loose varchar(40))`);
      driver.registerExternalObject({
        name: TYPED,
        fields: { ref: { type: 'text' }, code: { type: 'number' }, loose: { type: 'number' } },
        external: { remoteName: TYPED },
      } as any);
      await knex(TYPED).insert(Array.from({ length: ROWS }, (_, i) => ({ id: uuid(i), ref: uuid(i + 7), code: i, loose: LOOSE[i % 4]!(i) })));
    }, 60_000);

    afterAll(async () => {
      await drop();
      await driver?.disconnect?.();
    });

    const COLUMNS: [object: string, field: string, value: (i: number) => unknown][] = [
      ...Object.entries(VALUE).map(([field, value]): [string, string, (i: number) => unknown] => [TABLE, field, value]),
      [TYPED, 'id', uuid],
      [TYPED, 'ref', uuid],
      [TYPED, 'code', (i) => i],
    ];

    for (const [object, field, value] of COLUMNS) {
      describe(`${object}.${field}`, () => {
        /** `n` members: every other row's value, then values no row holds. */
        const list = (n: number) => Array.from({ length: n }, (_, i) => value(i * 2));

        for (const op of ['$in', '$nin'] as const) {
          for (const n of [LONG_LIST_MEMBERS - 1, LONG_LIST_MEMBERS, LONG_LIST_MEMBERS + 1, 2_500]) {
            it(`${op} of ${n}: the rows of the list in short runs`, async () => {
              const { answer, sql, bound } = await sent(() => idsOf(object, { [field]: { [op]: list(n) } }));
              expect(answer).toEqual(await inRuns(object, field, op, list(n)));
              expect(answer.length).toBeGreaterThan(0);
              expect(sql).toHaveLength(1);
              const oneValue = cell.id !== 'mysql' && n > LONG_LIST_MEMBERS;
              if (oneValue) expect(bound).toBeLessThan(100);
              else expect(bound).toBeGreaterThanOrEqual(n);
            });
          }

          it(`${op} with members named twice`, async () => {
            const twice = [...list(LONG_LIST_MEMBERS), ...list(LONG_LIST_MEMBERS)];
            expect(await idsOf(object, { [field]: { [op]: twice } })).toEqual(await idsOf(object, { [field]: { [op]: list(LONG_LIST_MEMBERS) } }));
          });

          it(`${op} with a null member answers as a short list with one does`, async () => {
            const short = [...list(300), null];
            const long = [...list(300), ...Array.from({ length: LONG_LIST_MEMBERS }, (_, i) => value(5_000 + i)), null];
            const answer = async (members: unknown[]) => idsOf(object, { [field]: { [op]: members } }).catch((e) => ({ code: e.code, status: e.status }));
            expect(await answer(long)).toEqual(await answer(short));
          });
        }
      });
    }

    describe("a member that is not of the column's type: the same rows, or the same refusal", () => {
      const MISTYPED: [object: string, field: string, member: unknown][] = [
        [TABLE, 'label', 1],
        [TABLE, 'label', 12.5],
        [TABLE, 'label', true],
        [TABLE, 'amount', 'twelve'],
        [TABLE, 'amount', '12'],
        [TABLE, 'amount', ' 12'],
        [TABLE, 'amount', '9007199254740993'],
        [TABLE, 'price', '12.25'],
        [TABLE, 'born', 'yesterday'],
        [TABLE, 'born', 12],
        [TYPED, 'id', 'not-a-uuid'],
        [TYPED, 'id', uuid(3).toUpperCase()],
        [TYPED, 'code', 'x'],
        [TYPED, 'code', 3.5],
      ];
      for (const [object, field, member] of MISTYPED) {
        for (const op of ['$in', '$nin'] as const) {
          it(`${object}.${field} ${op} […, ${JSON.stringify(member)}]`, async () => {
            const value = object === TABLE ? VALUE[field]! : field === 'id' ? uuid : (i: number) => i;
            const answer = async (absent: number) => {
              const members = [member, value(30), ...Array.from({ length: absent }, (_, i) => value(5_000 + i))];
              return idsOf(object, { [field]: { [op]: members } }).catch((e) => ({ code: e.code, status: e.status }));
            };
            expect(await answer(LONG_LIST_MEMBERS + 100)).toEqual(await answer(5));
          });
        }
      }
    });

    describe('numbers against a text column: the same rows where the storage differs from the declaration', () => {
      const LISTS: [string, (n: number) => number[]][] = [
        ['whole numbers', (n) => Array.from({ length: n }, (_, i) => i)],
        ['fractions', (n) => Array.from({ length: n }, (_, i) => i + 0.25)],
      ];
      for (const [name, list] of LISTS) {
        for (const op of ['$in', '$nin'] as const) {
          it(`${op}, ${name}`, async () => {
            // `loose` is declared a number and stored as text; `label` is declared text.
            for (const [object, field] of [[TYPED, 'loose'], [TABLE, 'label']] as const) {
              const members = [...list(2_500), 5_000_000_000];
              const { answer, bound } = await sent(() => idsOf(object, { [field]: { [op]: members } }));
              expect(answer, field).toEqual(await inRuns(object, field, op, members));
              if (cell.id !== 'mysql') expect(bound, field).toBeLessThan(100);
            }
          });
        }
      }

      if (cell.id === 'sqlite') {
        it('a stored `4.0` is found, and left out, as by a short list', async () => {
          for (const n of [5, 2_500]) {
            const members = Array.from({ length: n }, (_, i) => i + 4);
            expect(await idsOf(TYPED, { loose: { $in: members } }), `$in of ${n}`).toContain(uuid(4));
            expect(await idsOf(TYPED, { loose: { $nin: members } }), `$nin of ${n}`).not.toContain(uuid(4));
          }
        });
      }
    });

    describe('a statement past the values it may bind', () => {
      const texts = (n: number) => Array.from({ length: n }, (_, i) => VALUE.label!(i));
      const amounts = (n: number) => Array.from({ length: n }, (_, i) => VALUE.amount!(i));

      it('one list of 70,000 values is answered, `$in` and `$nin`', async () => {
        expect(await driver.count(TABLE, { where: seamed({ label: { $in: texts(70_000) } }) })).toBe(ROWS);
        expect(await driver.count(TABLE, { where: seamed({ label: { $nin: texts(70_000) } }) })).toBe(1);
      });

      it('two lists that together pass the limit, and neither alone does', async () => {
        const n = cell.id === 'sqlite' ? 20_000 : 40_000;
        const where = seamed({ label: { $in: texts(n) }, amount: { $in: amounts(n) } });
        expect(await driver.count(TABLE, { where })).toBe(ROWS);
        expect(await driver.find(TABLE, { where, orderBy: [{ field: 'id', order: 'asc' }], limit: 5 })).toHaveLength(5);
      });
    });

    if (cell.id === 'sqlite') {
      it('a time column read through its repair expression takes the one value too', async () => {
        await knex(TABLE).insert({ id: 'legacy', opens: '1970-01-01T00:00:08.000Z' });
        // As on a database whose column is not yet proved to hold one form.
        const proved = (driver as any).canonicalTimeFields;
        (driver as any).canonicalTimeFields = {};
        try {
          const list = Array.from({ length: 2_500 }, (_, i) => clock(i * 2));
          for (const op of ['$in', '$nin'] as const) {
            const { answer, sql } = await sent(() => idsOf(TABLE, { opens: { [op]: list } }));
            expect(answer).toEqual(await inRuns(TABLE, 'opens', op, list));
            expect(answer.includes('legacy')).toBe(op === '$in');
            expect(sql[0]).toMatch(/case .*json_each/is);
          }
        } finally {
          (driver as any).canonicalTimeFields = proved;
          await knex(TABLE).where({ id: 'legacy' }).del();
        }
      });
    }
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'a long list', declareLongList);

// ─────────────────────────────────────────────────────────────────────────────
// [#46510] The same on a `datetime` column (`instant-long-list.ts`),
// where a member names a millisecond and not one stored value. The reference is
// again the list in runs short enough to keep the ranges.
// ─────────────────────────────────────────────────────────────────────────────

const INSTANTS = 'long_list_instants';
/** A table the platform did not make: the column types an instant can also be stored in. */
const FOREIGN = 'long_list_foreign';

/** One row a minute and a bit, so that the milliseconds differ. */
const instant = (i: number): string => new Date(Date.UTC(2020, 0, 1) + i * 61_001).toISOString();
const LAST = '9999-12-31T23:59:59.999Z';

function declareLongInstantList(cell: DialectCell): void {
  describe(`[#46510] driver-sql, a long list on a datetime column (${cell.label})`, () => {
    let driver: SqlDriver;
    let knex: Knex;

    const idsOf = async (object: string, where: unknown): Promise<string[]> =>
      (await driver.find(object, { where: lowerFilterCondition(where, { isDatetimeColumn: () => true }) as any })).map((r: any) => String(r.id)).sort();

    const inRuns = async (object: string, field: string, op: '$in' | '$nin', list: readonly unknown[]): Promise<string[]> => {
      let joined: string[] | undefined;
      for (let i = 0; i < list.length; i += LONG_INSTANT_LIST_MEMBERS) {
        const part = await idsOf(object, { [field]: { [op]: list.slice(i, i + LONG_INSTANT_LIST_MEMBERS) } });
        joined = joined === undefined ? part : op === '$in' ? [...new Set([...joined, ...part])] : joined.filter((id) => part.includes(id));
      }
      return joined!.sort();
    };

    /** The values of the largest statement `run` sends. */
    const boundBy = async (run: () => Promise<unknown>): Promise<number> => {
      let bound = 0;
      const onQuery = (q: { bindings?: readonly unknown[] }) => { bound = Math.max(bound, q.bindings?.length ?? 0); };
      knex.on('query', onQuery);
      try {
        await run();
      } finally {
        knex.removeListener('query', onQuery);
      }
      return bound;
    };

    const drop = async () => {
      for (const table of [INSTANTS, FOREIGN]) await driver.execute(`drop table if exists ${table}`).catch(() => {});
    };

    /** `text` with microseconds, as a clock of the database stamps it, where the column holds them. */
    const fine = (i: number): string => {
      const text = instant(i).slice(0, -1);
      if (cell.id === 'sqlite') return `${text}Z`;
      return cell.id === 'pg' ? `${text}456+00` : `${text.replace('T', ' ')}456`;
    };

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      knex = (driver as any).knex;
      await drop();
      await driver.initObjects([{ name: INSTANTS, fields: { at: { type: 'datetime' }, label: { type: 'text', maxLength: 40 } } }] as any);
      await driver.bulkCreate(INSTANTS, [
        ...Array.from({ length: ROWS }, (_, i) => ({ id: `r${i}`, at: instant(i), label: instant(i) })),
        // The neighbours of a listed millisecond, the last instant there is, and no value.
        { id: 'before', at: new Date(Date.parse(instant(10)) - 1).toISOString() },
        { id: 'after', at: new Date(Date.parse(instant(10)) + 1).toISOString() },
        { id: 'last', at: LAST },
        { id: 'empty' },
      ]);

      const type = { sqlite: ['text', 'text'], pg: ['timestamptz', 'timestamp'], mysql: ['datetime(6)', 'datetime'] }[cell.id as 'sqlite' | 'pg' | 'mysql'];
      await driver.execute(`create table ${FOREIGN} (id varchar(36) primary key, fine ${type[0]}, plain ${type[1]}, words varchar(40))`);
      driver.registerExternalObject({
        name: FOREIGN,
        fields: { fine: { type: 'datetime' }, plain: { type: 'datetime' }, words: { type: 'datetime' } },
        external: { remoteName: FOREIGN },
      } as any);
      const stored = (i: number) => (driver as any).coerceFilterValue(FOREIGN, 'words', instant(i));
      await knex(FOREIGN).insert([
        ...Array.from({ length: ROWS }, (_, i) => ({ id: `f${i}`, fine: fine(i), plain: fine(i), words: stored(i) })),
        { id: 'empty' },
      ]);
    }, 60_000);

    afterAll(async () => {
      await drop();
      await driver?.disconnect?.();
    });

    /** `n` members: every other row's millisecond, then ones no row holds; not in order. */
    const list = (n: number) => Array.from({ length: n }, (_, i) => instant(i * 2)).reverse();

    for (const op of ['$in', '$nin'] as const) {
      for (const n of [LONG_INSTANT_LIST_MEMBERS, LONG_INSTANT_LIST_MEMBERS + 1, LONG_LIST_MEMBERS, 1_100]) {
        it(`${op} of ${n}: the rows of the list in short runs, on every column an instant is stored in`, async () => {
          for (const [object, field] of [[INSTANTS, 'at'], [FOREIGN, 'fine'], [FOREIGN, 'plain'], [FOREIGN, 'words']] as const) {
            const answer = await idsOf(object, { [field]: { [op]: list(n) } });
            expect(answer, field).toEqual(await inRuns(object, field, op, list(n)));
            // MySQL's `datetime` holds whole seconds: its rows are of other milliseconds, and may match none.
            if (!(cell.id === 'mysql' && field === 'plain')) expect(answer.length, field).toBeGreaterThan(100);
            expect(answer.includes('empty'), field).toBe(op === '$nin');
          }
        });
      }

      for (const n of [1_100, 33_000, 70_000]) {
        it(`${op} of ${n}: the rows the same instants give on a text field`, async () => {
          const only = { id: { $nin: ['before', 'after', 'last'] } };
          const answer = await idsOf(INSTANTS, { $and: [{ at: { [op]: list(n) } }, only] });
          expect(answer).toEqual(await idsOf(INSTANTS, { $and: [{ label: { [op]: list(n) } }, only] }));
          expect(answer).toHaveLength(op === '$in' ? ROWS / 2 : ROWS / 2 + 1);
        });
      }

      it(`${op}: neighbouring milliseconds, the last instant, a member named twice or spelled otherwise`, async () => {
        const ten = Date.parse(instant(10));
        const members = [
          ...list(600), ...list(600), LAST, new Date(ten), new Date(ten + 1).toISOString().replace('Z', '+00:00'),
          new Date(ten + 2).toISOString(), instant(11).replace('Z', '999Z'),
        ];
        const answer = await idsOf(INSTANTS, { at: { [op]: members } });
        expect(answer).toEqual(await inRuns(INSTANTS, 'at', op, members));
        for (const [id, listed] of [['r10', true], ['after', true], ['last', true], ['r11', true], ['before', false], ['r13', false]] as const) {
          expect(answer.includes(id), id).toBe(listed === (op === '$in'));
        }
      });

      it(`${op} inside $not, $or and $and answers as a short list does`, async () => {
        const around: [string, (test: unknown) => unknown][] = [
          ['$not', (test) => ({ $not: test })],
          ['$or', (test) => ({ $or: [{ id: 'r1' }, test, { id: 'empty' }] })],
          ['$not $or', (test) => ({ $not: { $or: [{ id: 'r1' }, test] } })],
          ['$and $or', (test) => ({ $and: [{ id: { $ne: 'r2' } }, { $or: [test, { id: 'r3' }] }] })],
        ];
        // The long list adds only milliseconds no row holds.
        const short = list(200);
        const long = [...short, ...Array.from({ length: 1_000 }, (_, i) => instant(5_000 + i))];
        for (const [name, wrap] of around) {
          expect(await idsOf(INSTANTS, wrap({ at: { [op]: long } })), name).toEqual(await idsOf(INSTANTS, wrap({ at: { [op]: short } })));
        }
      });

      it(`${op} with a member that is no instant answers as a short list with it does`, async () => {
        for (const odd of [null, 'yesterday', 12]) {
          const answer = async (absent: number) =>
            idsOf(INSTANTS, { at: { [op]: [odd, instant(4), ...Array.from({ length: absent }, (_, i) => instant(5_000 + i))] } })
              .catch((e) => ({ code: e.code, status: e.status }));
          expect(await answer(1_200), String(odd)).toEqual(await answer(5));
        }
      });
    }

    it('two long lists in one statement, paged in the order of the column', async () => {
      const where = { $and: [{ at: { $in: list(33_000) } }, { at: { $nin: [instant(0), ...list(33_000).slice(0, 32_990)] } }] } as any;
      expect(await driver.find(INSTANTS, { where, orderBy: [{ field: 'at', order: 'asc' }], limit: 5 })).toHaveLength(5);
      const bound = await boundBy(() => driver.find(INSTANTS, { where }));
      if (cell.id !== 'mysql') expect(bound).toBeLessThan(100);
    });

    if (cell.id === 'sqlite') {
      it('a column read through its repair expression', async () => {
        await knex(INSTANTS).insert({ id: 'legacy', at: Date.parse(instant(20)) });
        // As on a database whose column is not yet proved to hold one form.
        const proved = (driver as any).canonicalDatetimeFields;
        (driver as any).canonicalDatetimeFields = {};
        try {
          for (const op of ['$in', '$nin'] as const) {
            const answer = await idsOf(INSTANTS, { at: { [op]: list(1_100) } });
            expect(answer).toEqual(await inRuns(INSTANTS, 'at', op, list(1_100)));
            expect(answer.includes('legacy')).toBe(op === '$in');
          }
        } finally {
          (driver as any).canonicalDatetimeFields = proved;
          await knex(INSTANTS).where({ id: 'legacy' }).del();
        }
      });
    }
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'a long list on a datetime column', declareLongInstantList);
