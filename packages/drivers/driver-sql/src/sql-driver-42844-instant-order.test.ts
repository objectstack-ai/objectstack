// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42844] A page walk ordered by a `datetime` column returns each row once.
 *
 * The cursor is the one an integration writes from the rows it read: "later
 * than the last `updated_at`, or equal to it with a greater id". The filter
 * compares at the presented millisecond, so the ORDER BY must too
 * (`sql-driver-instant-order.ts`). The matrix half runs on every dialect; the
 * PostgreSQL half pins the statement that keeps the index, against the plain
 * `ORDER BY date_trunc(…)` it must be equivalent to.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LONG_LIST_MEMBERS } from '@objectstack/core';
import type { DriverOptions, FilterCondition, QueryAST } from '@objectstack/spec/data';
import { SqlDriver } from './sql-driver.js';
import { DIALECT_CELLS, PG_CELL, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

type Row = Record<string, any>;
type Direction = 'asc' | 'desc';

const BYPASS = { bypassTenantAudit: true } as DriverOptions;
const TABLE = 'os42844_stamp';
const ROWS = 120;

/** The id order and the stored order disagree inside every millisecond. */
const idAt = (i: number) => `r${String((i * 37) % ROWS).padStart(3, '0')}`;

const byInstant = (order: Direction): QueryAST['orderBy'] => [{ field: 'updated_at', order }, { field: 'id', order }];

const iso = (value: unknown) => new Date(value as string).toISOString();

async function statementsOf(driver: SqlDriver, run: () => Promise<unknown>): Promise<string[]> {
  const seen: string[] = [];
  const listen = (q: { sql: string }) => { seen.push(q.sql); };
  driver.getKnex().on('query', listen);
  try {
    await run();
  } finally {
    driver.getKnex().removeListener('query', listen);
  }
  return seen;
}

function measureWalk(cell: DialectCell): void {
  describe(`[#42844] paging by updated_at returns each row once — ${cell.label}`, () => {
    let driver: SqlDriver;

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      await driver.execute(`drop table if exists ${TABLE}`).catch(() => {});
      await driver.initObjects([{ name: TABLE, fields: { subject: { type: 'text' }, updated_at: { type: 'datetime' } } } as any]);
      for (let i = 0; i < ROWS; i++) {
        // 230 µs apart: four or five rows to a millisecond, 28 milliseconds.
        const micros = String(i * 230).padStart(6, '0');
        await driver.create(TABLE, { id: idAt(i), subject: 's', updated_at: `2026-02-01T10:00:00.${micros.slice(0, 3)}Z` }, BYPASS);
        if (cell.id === 'pg') {
          await driver.execute(`update ${TABLE} set updated_at = '2026-02-01 10:00:00.${micros}+00' where id = '${idAt(i)}'`);
        }
      }
    });

    afterAll(async () => {
      await driver.execute(`drop table if exists ${TABLE}`).catch(() => {});
      await driver.disconnect();
    });

    for (const size of [1, 5]) {
      for (const direction of ['asc', 'desc'] as const) {
        it(`page size ${size}, ${direction}: ${ROWS} rows, each once`, async () => {
          const past = direction === 'asc' ? '$gt' : '$lt';
          const seen: string[] = [];
          let where: FilterCondition | undefined;
          for (let page = 0; page <= ROWS; page++) {
            const rows: Row[] = await driver.find(TABLE, { object: TABLE, where, orderBy: byInstant(direction), limit: size } as QueryAST, BYPASS);
            if (rows.length === 0) break;
            seen.push(...rows.map((r) => r.id));
            const last = rows[rows.length - 1];
            const at = iso(last.updated_at);
            where = { $or: [{ updated_at: { [past]: at } }, { updated_at: at, id: { [past]: last.id } }] } as FilterCondition;
          }
          expect(seen).toHaveLength(ROWS);
          expect(new Set(seen).size).toBe(ROWS);
        });
      }
    }

    it('the first page, with no filter at all, is already in (presented millisecond, id) order', async () => {
      const rows: Row[] = await driver.find(TABLE, { object: TABLE, orderBy: byInstant('asc'), limit: 7 } as QueryAST, BYPASS);
      // The first two milliseconds hold rows 0-4 and 5-8.
      const expected = [[0, 1, 2, 3, 4], [5, 6, 7, 8]].flatMap((ms) => ms.map(idAt).sort());
      expect(rows.map((r) => r.id)).toEqual(expected.slice(0, 7));
      if (cell.id === 'pg') {
        const raw: any = await driver.execute(`select id from ${TABLE} order by updated_at, id limit 7`);
        expect(raw.rows.map((r: Row) => r.id), 'non-vacuity: the stored order is another one').not.toEqual(expected.slice(0, 7));
      }
    });

    if (cell.id !== 'pg') {
      it('sends the statement it always sent: the stored value is the millisecond', async () => {
        const sent = await statementsOf(driver, () =>
          driver.find(TABLE, { object: TABLE, orderBy: byInstant('desc'), limit: 5, offset: 5 } as QueryAST, BYPASS));
        expect(sent.map((sql) => sql.replace(/`/g, ''))).toEqual([
          `select * from ${TABLE} order by updated_at desc, id desc limit ? offset ?`,
        ]);
      });
    }
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'instant order page walk', measureWalk);

// ── PostgreSQL: the bounded statement answers what the plain one would ───────

const PAGED = 'os42844_paged';
const SOLID = 'os42844_solid';

function measureBounded(cell: DialectCell): void {
  describe(`[#42844] the bounded page equals ORDER BY date_trunc over the same rows — ${cell.label}`, () => {
    let driver: SqlDriver;
    const seeds = 90;

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      for (const table of [PAGED, SOLID]) await driver.execute(`drop table if exists ${table}`);
      const fields = {
        organization_id: { type: 'text' }, owner_id: { type: 'text' }, rank: { type: 'number' }, due_at: { type: 'datetime' },
      };
      await driver.initObjects([PAGED, SOLID].map((name) => ({ name, fields, tenancy: { enabled: true, tenantField: 'organization_id' } }) as any));
      // Every third `due_at` is NULL in PAGED, none is in SOLID; ~6 valued rows
      // to a millisecond. Another tenant holds the earliest and the latest
      // milliseconds, and another owner every other row.
      for (const table of [PAGED, SOLID]) {
        await driver.execute(`
          insert into ${table} (id, organization_id, owner_id, rank, due_at)
          select 'p' || lpad(((i * 53) % ${seeds})::text, 3, '0'),
                 case when i < 20 or i >= 70 then 'org_b' else 'org_a' end,
                 case when i % 2 = 0 then 'me' else 'other' end,
                 i % 4,
                 ${table === PAGED ? 'case when i % 3 = 0 then null else' : ''} timestamptz '2026-02-01 10:00:00+00' + i * interval '170 microseconds' ${table === PAGED ? 'end' : ''}
            from generate_series(0, ${seeds - 1}) i`);
      }
    });

    afterAll(async () => {
      for (const table of [PAGED, SOLID]) await driver.execute(`drop table if exists ${table}`).catch(() => {});
      await driver.disconnect();
    });

    const reference = async (table: string, where: string, direction: Direction, limit: number, offset: number): Promise<string[]> => {
      const raw: any = await driver.execute(
        `select id from ${table} where ${where} order by date_trunc('milliseconds', due_at) ${direction}, id ${direction} limit ${limit} offset ${offset}`);
      return raw.rows.map((r: Row) => r.id);
    };

    const orderBy = (direction: Direction) => [{ field: 'due_at', order: direction }, { field: 'id', order: direction }];

    const windows: Array<[number, number]> = [
      // Every split point of a millisecond, a NULL run and the end of the set.
      ...Array.from({ length: 12 }, (_, i): [number, number] => [i + 1, 0]),
      ...Array.from({ length: 14 }, (_, i): [number, number] => [7, i * 7]),
      [seeds, 0], [seeds + 10, 0], [5, seeds - 2], [5, seeds], [5, seeds + 50],
    ];

    for (const table of [PAGED, SOLID]) {
      for (const direction of ['asc', 'desc'] as const) {
        it(`${table === PAGED ? 'with NULLs' : 'no NULL'}, ${direction}: every window, whole set and short pages included`, async () => {
          for (const [limit, offset] of windows) {
            const rows: Row[] = await driver.find(table, { object: table, orderBy: orderBy(direction), limit, offset } as QueryAST, BYPASS);
            expect(rows.map((r) => r.id), `limit ${limit} offset ${offset}`).toEqual(await reference(table, 'true', direction, limit, offset));
          }
        });

        // The reverse pin: a bound cut over MORE rows than the page may show (one
        // condition fewer in the inner read) lands too early and the page is short.
        it(`${table === PAGED ? 'with NULLs' : 'no NULL'}, ${direction}: the tenant wall and the read's filter bind the inner reads too`, async () => {
          for (const [limit, offset] of windows) {
            const rows: Row[] = await driver.find(
              table, { object: table, where: { owner_id: 'me' }, orderBy: orderBy(direction), limit, offset } as QueryAST, { tenantId: 'org_a' } as DriverOptions);
            expect(rows.map((r) => r.id), `limit ${limit} offset ${offset}`)
              .toEqual(await reference(table, `organization_id = 'org_a' and owner_id = 'me'`, direction, limit, offset));
          }
        });
      }
    }

    // [#42900] The cut carries the filter three times, and PostgreSQL serves
    // 65,535 parameters in one statement: a longer list is read by the plain
    // order, which carries it once.
    it('a filter with so many values that three copies pass the parameter limit: the plain order, the same rows', async () => {
      const expected = await reference(PAGED, `owner_id = 'me'`, 'desc', 7, 3);
      for (const [length, cut] of [[21_843, true], [21_844, false], [60_000, false]] as const) {
        // Lists short enough to be sent value by value, each naming the one owner.
        const lists: string[][] = [];
        for (let left: number = length; left > 0; left -= LONG_LIST_MEMBERS) {
          lists.push(['me', ...Array.from({ length: Math.min(left, LONG_LIST_MEMBERS) - 1 }, (_, i) => `nobody${i}`)]);
        }
        const where: FilterCondition = { $and: lists.map((list) => ({ owner_id: { $in: list } })) };
        let rows: Row[] = [];
        const sent = await statementsOf(driver, async () => {
          rows = await driver.find(PAGED, { object: PAGED, where, orderBy: orderBy('desc'), limit: 7, offset: 3 } as QueryAST, BYPASS);
        });
        expect(rows.map((r) => r.id), `${length} values`).toEqual(expected);
        expect(sent[sent.length - 1].includes('__os_instant_bound'), `${length} values`).toBe(cut);
      }
    });

    it('one list of that length is one bound value, so the bounded page stays', async () => {
      const expected = await reference(PAGED, `owner_id = 'me'`, 'desc', 7, 3);
      const list = ['me', ...Array.from({ length: 69_999 }, (_, i) => `nobody${i}`)];
      let rows: Row[] = [];
      const sent = await statementsOf(driver, async () => {
        rows = await driver.find(PAGED, { object: PAGED, where: { owner_id: { $in: list } }, orderBy: orderBy('desc'), limit: 7, offset: 3 } as QueryAST, BYPASS);
      });
      expect(rows.map((r) => r.id)).toEqual(expected);
      expect(sent[sent.length - 1]).toContain('__os_instant_bound');
    });

    it('nothing matches: an empty page', async () => {
      const query = { object: PAGED, where: { owner_id: 'nobody' }, orderBy: orderBy('asc'), limit: 5 } as QueryAST;
      expect(await driver.find(PAGED, query, BYPASS)).toEqual([]);
      expect(await driver.find(PAGED, { ...query, where: undefined, limit: 0 } as QueryAST, BYPASS)).toEqual([]);
    });

    it('a projection, an unknown projected column and an instant that is not the first key', async () => {
      const page = { object: SOLID, orderBy: orderBy('asc'), limit: 4 };
      const expected = await reference(SOLID, 'true', 'asc', 4, 0);
      expect(await driver.find(SOLID, { ...page, fields: ['id'] } as QueryAST, BYPASS)).toEqual(expected.map((id) => ({ id })));
      const recovered: Row[] = await driver.find(SOLID, { ...page, fields: ['id', 'no_such_column'] } as QueryAST, BYPASS);
      expect(recovered.map((r) => r.id)).toEqual(expected);
      const raw: any = await driver.execute(`select id from ${SOLID} order by rank, date_trunc('milliseconds', due_at) desc, id desc limit 30`);
      const second: Row[] = await driver.find(SOLID, { object: SOLID, orderBy: [{ field: 'rank', order: 'asc' }, ...orderBy('desc')], limit: 30 } as QueryAST, BYPASS);
      expect(second.map((r) => r.id)).toEqual(raw.rows.map((r: Row) => r.id));
    });

    it('no limit, and a locked read in a transaction: the same order', async () => {
      const all = await reference(SOLID, 'true', 'asc', seeds, 0);
      const query = { object: SOLID, orderBy: orderBy('asc') } as QueryAST;
      expect((await driver.find(SOLID, query, BYPASS)).map((r: Row) => r.id)).toEqual(all);
      const transaction = await driver.beginTransaction();
      try {
        const inTrx = { ...BYPASS, transaction } as DriverOptions;
        expect((await driver.find(SOLID, { ...query, limit: 9 } as QueryAST, inTrx)).map((r: Row) => r.id)).toEqual(all.slice(0, 9));
        expect((await driver.find(SOLID, { ...query, limit: 9 } as QueryAST, { ...inTrx, lockRows: true } as DriverOptions)).map((r: Row) => r.id))
          .toEqual(all.slice(0, 9));
      } finally {
        await driver.rollback(transaction);
      }
    });

    it('reaches the page through a range on the ordered column, so an index on it is used', async () => {
      await driver.execute(`create index os42844_solid_due on ${SOLID} (due_at, id)`);
      const [sql] = (await statementsOf(driver, () => driver.find(SOLID, { object: SOLID, orderBy: orderBy('desc'), limit: 5 } as QueryAST, BYPASS))).slice(-1);
      expect(sql).toContain('union all');
      const plan = await driver.getKnex().transaction(async (trx) => {
        await trx.raw('set local enable_seqscan = off');
        const literal = sql.replace(/\$\d+/g, (_m, at: number) => (/offset $/.test(sql.slice(0, at)) ? '4' : '5'));
        const answer: any = await trx.raw(`explain ${literal}`);
        return answer.rows.map((r: Row) => r['QUERY PLAN']).join('\n') as string;
      });
      expect(plan).toMatch(/Index Cond: \(\(due_at <= 'infinity'::timestamp with time zone\) AND \(due_at >= COALESCE/);
    });

    describe('the column type is read from the catalog, and read again when it can have moved', () => {
      const RETYPED = 'os42844_retyped';
      const read = async (field: string, options: DriverOptions = BYPASS) =>
        (await driver.find(RETYPED, { object: RETYPED, orderBy: [{ field, order: 'asc' }], limit: 5 } as QueryAST, options)).map((r: Row) => r.id);
      const declare = (...fields: string[]) =>
        driver.initObjects([{ name: RETYPED, fields: Object.fromEntries(fields.map((f) => [f, { type: 'datetime' }])) } as any]);

      // By the stored microsecond `b` is first; by (millisecond, id) `a` is.
      beforeEach(async () => {
        await driver.execute(`drop table if exists ${RETYPED}`);
        await driver.execute(`create table ${RETYPED} (id varchar(255) primary key, noted text)`);
        await driver.execute(`insert into ${RETYPED} values ('a', '2026-02-01 10:00:00.000900+00'), ('b', '2026-02-01 10:00:00.000100+00')`);
        await declare('noted');
      });
      afterAll(async () => { await driver.execute(`drop table if exists ${RETYPED}`).catch(() => {}); });

      const toInstant = () => driver.execute(`alter table ${RETYPED} alter column noted type timestamptz using noted::timestamptz`);
      const toText = () => driver.execute(`alter table ${RETYPED} alter column noted type text using to_char(noted at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US')`);

      it('a declared datetime over a text column keeps the stored order; migrated elsewhere, the next read is ordered', async () => {
        expect(await read('noted')).toEqual(['b', 'a']);
        await toInstant();
        expect(await read('noted')).toEqual(['a', 'b']);
      });

      it('an instant column turned into text elsewhere: the read answers, in the stored order', async () => {
        await toInstant();
        expect(await read('noted')).toEqual(['a', 'b']);
        await toText();
        expect(await read('noted')).toEqual(['b', 'a']);
      });

      it('the same inside a transaction: that read fails, and drops the reading for the next one', async () => {
        await toInstant();
        expect(await read('noted')).toEqual(['a', 'b']);
        await toText();
        const transaction = await driver.beginTransaction();
        try {
          await expect(read('noted', { ...BYPASS, transaction } as DriverOptions)).rejects.toMatchObject({ status: 500 });
        } finally {
          await driver.rollback(transaction);
        }
        expect(await read('noted')).toEqual(['b', 'a']);
      });

      it('a column the schema sync added after the table was read is ordered', async () => {
        await toInstant();
        expect(await read('noted')).toEqual(['a', 'b']);
        await declare('noted', 'seen_at');
        await driver.execute(`update ${RETYPED} set seen_at = noted`);
        expect(await read('seen_at')).toEqual(['a', 'b']);
      });

      it('an instant column is read from the catalog once', async () => {
        await toInstant();
        await read('noted');
        expect(await statementsOf(driver, () => read('noted'))).toHaveLength(1);
      });
    });
  });
}

declareDialectCell(PG_CELL, 'instant order bounded page', measureBounded);
