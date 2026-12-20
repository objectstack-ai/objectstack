// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41708] The conditional write `update(..., { expect })` sends is
 * `updateMany(where: { ...expect, id })`. On a `datetime` column (the audit
 * timestamps included) the engine lowers the instant a caller read to the
 * half-open range of its millisecond, `{ $gte: t, $lt: t + 1 ms }`
 * (`judgeCallerUpdatePrecondition` in `@objectstack/objectql`). This file pins,
 * on every dialect this driver speaks, the property that lowering relies on:
 * the instant a read presents, as that range, matches the stored row — and
 * matches nothing once the row was written again.
 *
 * Why a range and not equality: PostgreSQL stores `timestamptz` at
 * microsecond grain and this driver presents it at the millisecond, floored
 * (measured on PostgreSQL 16, 200 of 200 stamps: the presented string is the
 * stored one cut at the millisecond). An equality on the presented string
 * therefore never matched the stored `updated_at` there (#41708 contract
 * review M1). MySQL's `DATETIME(3)` and SQLite's text store the millisecond the
 * read presents, so the range and the equality agree on those two.
 *
 * The MySQL cell runs in CI's Temporal Conformance job (live PostgreSQL +
 * MySQL, `OS_EXPECT_LIVE_DIALECT_MATRIX=1`), which runs this package's suite.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FilterCondition, QueryAST } from '@objectstack/spec/data';
import { SqlDriver } from './sql-driver.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const TABLE = 'os41708_note';

/**
 * `updated_at` is declared as the registry injects it on every object that
 * keeps its audit fields (`applySystemFields`: `type: 'datetime'`), which is the
 * shape the engine hands this driver. The declaration is what makes the driver
 * bind an ISO comparand as its dialect's datetime literal: undeclared, MySQL
 * refuses the raw `…Z` string (`Incorrect datetime value`, measured in the
 * merge-queue Temporal Conformance run of PR #41713).
 */
const shape = {
  name: TABLE,
  fields: {
    subject: { type: 'text' },
    due_at: { type: 'datetime' },
    updated_at: { type: 'datetime', system: true, readonly: true },
  },
} as any;

/** The lowering `judgeCallerUpdatePrecondition` applies to an instant, restated: the range of its millisecond. */
const msRange = (presented: unknown) => {
  const ms = presented instanceof Date ? presented.getTime() : Date.parse(String(presented));
  expect(Number.isFinite(ms), `an instant was presented: ${String(presented)}`).toBe(true);
  return { $gte: new Date(ms).toISOString(), $lt: new Date(ms + 1).toISOString() };
};

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function measure(cell: DialectCell): void {
  describe(`[#41708] an instant compared at the millisecond the read presents — ${cell.label}`, () => {
    let driver: SqlDriver;
    const read = async (id: string) => {
      const query: QueryAST = { object: TABLE, where: { id } };
      return driver.findOne(TABLE, query);
    };
    const writeIf = async (id: string, cond: Record<string, unknown>, data: Record<string, unknown>) => {
      const query: QueryAST = { object: TABLE, where: { ...cond, id } as FilterCondition };
      return Number(await driver.updateMany(TABLE, query, data));
    };

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      await driver.execute(`drop table if exists ${TABLE}`).catch(() => {});
      await driver.initObjects([shape]);
    });

    afterAll(async () => {
      await driver.execute(`drop table if exists ${TABLE}`).catch(() => {});
      await driver.disconnect();
    });

    it('updated_at as read, as its millisecond range: matches the row, and no longer once it was written again', async () => {
      await driver.create(TABLE, { id: 'n1', subject: 'first' });
      await tick();
      await driver.update(TABLE, 'n1', { subject: 'second' });
      const asRead = (await read('n1'))?.updated_at;
      await tick();
      expect(await writeIf('n1', { updated_at: msRange(asRead) }, { subject: 'third' }), 'fresh read').toBe(1);
      expect((await read('n1'))?.subject).toBe('third');
      // The write above moved `updated_at`: the same read is now stale.
      await tick();
      expect(await writeIf('n1', { updated_at: msRange(asRead) }, { subject: 'lost' }), 'stale read').toBe(0);
      expect((await read('n1'))?.subject).toBe('third');
    });

    it('a declared datetime field written from an ISO string matches its own millisecond range', async () => {
      await driver.create(TABLE, { id: 'n2', subject: 'a', due_at: '2026-02-01T10:00:00.123Z' });
      const asRead = (await read('n2'))?.due_at;
      expect(await writeIf('n2', { due_at: msRange(asRead) }, { subject: 'b' })).toBe(1);
      expect(await writeIf('n2', { due_at: msRange('2026-02-01T10:00:00.124Z') }, { subject: 'c' })).toBe(0);
      expect((await read('n2'))?.subject).toBe('b');
    });
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'instant ms-range compare', measure);

// ─────────────────────────────────────────────────────────────────────────────
// [#41733] The same property for an ORDINARY filter, with no range spelled by
// the caller: an equality-family comparison on a `datetime` column compares at
// the millisecond a read presents. `$eq` (and the bare `{ field: value }`
// spelling, top level or nested) on an instant is that millisecond's half-open
// range; `$in` is the union of its members' ranges; `$ne` / `$nin` are the
// complements, NULL-safe as every negative operator of this driver is. The
// lowering is `sql-driver-instant-grain.ts`; the invariant is the one
// `driver-memory` answers by construction — the row set a filter on the value
// a read presented gives is the row that read it.
//
// The `os41733_stamp` table is written by raw SQL on the live cells with a
// sub-millisecond instant, the shape a database-side `NOW()` stamp takes: on
// PostgreSQL the raw equality is asserted to MISS first, so the cell cannot
// pass vacuously; MySQL's `DATETIME(3)` rounds the literal to the millisecond
// it stores, so equality and range agree there by storage, as on SQLite.
// ─────────────────────────────────────────────────────────────────────────────

const GRAIN_TABLE = 'os41733_stamp';

const grainShape = {
  name: GRAIN_TABLE,
  fields: {
    subject: { type: 'text' },
    due_at: { type: 'datetime' },
    updated_at: { type: 'datetime', system: true, readonly: true },
  },
} as any;

function measureEqualityGrain(cell: DialectCell): void {
  describe(`[#41733] an equality-family filter on an instant compares at the millisecond a read presents — ${cell.label}`, () => {
    let driver: SqlDriver;
    const ids = async (where: Record<string, unknown>) => {
      const rows = await driver.find(GRAIN_TABLE, { object: GRAIN_TABLE, where: where as FilterCondition, orderBy: [{ field: 'id', order: 'asc' }] } as QueryAST);
      return rows.map((r: any) => r.id);
    };

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      await driver.execute(`drop table if exists ${GRAIN_TABLE}`).catch(() => {});
      await driver.initObjects([grainShape]);
      await driver.create(GRAIN_TABLE, { id: 'g1', subject: 'first' });
      await driver.create(GRAIN_TABLE, { id: 'g2', subject: 'second', due_at: '2026-02-01T10:00:00.124Z' });
      await driver.create(GRAIN_TABLE, { id: 'g3', subject: 'third' });
      if (cell.live) {
        // A sub-millisecond instant, written the way a database-side stamp is.
        // MySQL takes no zone suffix; its session is pinned to UTC (#3942).
        const literal = cell.id === 'mysql' ? '2026-02-01 10:00:00.123456' : '2026-02-01 10:00:00.123456+00';
        await driver.execute(`update ${GRAIN_TABLE} set due_at = '${literal}' where id = 'g1'`);
      } else {
        await driver.update(GRAIN_TABLE, 'g1', { due_at: '2026-02-01T10:00:00.123Z' });
      }
      await tick();
      // An update stamps `updated_at` with the database's own clock on every dialect.
      await driver.update(GRAIN_TABLE, 'g1', { subject: 'first, again' });
    });

    afterAll(async () => {
      await driver.execute(`drop table if exists ${GRAIN_TABLE}`).catch(() => {});
      await driver.disconnect();
    });

    it('a read presents the millisecond; on PostgreSQL the raw stored value is finer, so a plain `=` would miss', async () => {
      const row = await driver.findOne(GRAIN_TABLE, { object: GRAIN_TABLE, where: { id: 'g1' } } as QueryAST);
      expect(new Date(row?.due_at as any).toISOString()).toBe('2026-02-01T10:00:00.123Z');
      if (cell.id === 'pg') {
        const raw: any = await driver.execute(`select count(*) as n from ${GRAIN_TABLE} where due_at = '2026-02-01T10:00:00.123Z'`);
        const n = Number((raw.rows ?? raw)[0].n);
        expect(n, 'non-vacuity: PostgreSQL stores the microsecond, so equality on the presented ms matches nothing').toBe(0);
      }
    });

    it('`where: { updated_at: <as read> }` matches the row — bare, `$eq`, nested, `$in`', async () => {
      const asRead = (await driver.findOne(GRAIN_TABLE, { object: GRAIN_TABLE, where: { id: 'g1' } } as QueryAST))?.updated_at;
      expect(asRead, 'an instant was read').toBeTruthy();
      expect(await ids({ updated_at: asRead }), 'bare, top level').toEqual(['g1']);
      expect(await ids({ updated_at: { $eq: asRead } }), '$eq').toEqual(['g1']);
      expect(await ids({ $and: [{ updated_at: asRead }, { subject: { $ne: 'x' } }] }), 'bare, nested').toEqual(['g1']);
      expect(await ids({ $or: [{ updated_at: { $eq: asRead } }, { id: 'g3' }] }), '$eq under $or').toEqual(['g1', 'g3']);
      expect(await ids({ updated_at: { $in: [asRead, '2001-01-01T00:00:00.000Z'] } }), '$in').toEqual(['g1']);
      expect(Number(await driver.count(GRAIN_TABLE, { object: GRAIN_TABLE, where: { updated_at: asRead } } as QueryAST)), 'count').toBe(1);
    });

    it('a declared datetime field read back at the millisecond: equality family matches exactly that row', async () => {
      const asRead = (await driver.findOne(GRAIN_TABLE, { object: GRAIN_TABLE, where: { id: 'g1' } } as QueryAST))?.due_at;
      expect(await ids({ due_at: asRead }), 'bare').toEqual(['g1']);
      expect(await ids({ due_at: { $eq: '2026-02-01T10:00:00.123Z' } }), '$eq').toEqual(['g1']);
      expect(await ids({ due_at: { $in: ['2026-02-01T10:00:00.123Z', '2026-02-01T10:00:00.124Z'] } }), '$in, two members').toEqual(['g1', 'g2']);
      // The complements: NULL-safe (`g3` has no value, so it is not equal to one).
      expect(await ids({ due_at: { $ne: '2026-02-01T10:00:00.123Z' } }), '$ne').toEqual(['g2', 'g3']);
      expect(await ids({ due_at: { $nin: ['2026-02-01T10:00:00.123Z'] } }), '$nin').toEqual(['g2', 'g3']);
      expect(await ids({ due_at: { $nin: ['2026-02-01T10:00:00.123Z', '2026-02-01T10:00:00.124Z'] } }), '$nin, two members').toEqual(['g3']);
      // The neighbouring milliseconds stay distinct: the range is one millisecond wide.
      expect(await ids({ due_at: { $eq: '2026-02-01T10:00:00.122Z' } }), 'the millisecond before').toEqual([]);
      expect(await ids({ due_at: { $eq: '2026-02-01T10:00:00.124Z' } }), 'the millisecond after').toEqual(['g2']);
      // A null comparand keeps its meaning.
      expect(await ids({ due_at: { $eq: null } }), '$eq null').toEqual(['g3']);
      expect(await ids({ due_at: { $ne: null } }), '$ne null').toEqual(['g1', 'g2']);
    });

    it('a conditional write on the presented stamp lands, and a by-id update finds the row', async () => {
      const asRead = (await driver.findOne(GRAIN_TABLE, { object: GRAIN_TABLE, where: { id: 'g1' } } as QueryAST))?.due_at;
      const n = Number(await driver.updateMany(GRAIN_TABLE, { object: GRAIN_TABLE, where: { due_at: asRead, id: 'g1' } } as QueryAST, { subject: 'matched' }));
      expect(n).toBe(1);
      expect((await driver.findOne(GRAIN_TABLE, { object: GRAIN_TABLE, where: { id: 'g1' } } as QueryAST))?.subject).toBe('matched');
    });
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'instant equality grain', measureEqualityGrain);

// ─────────────────────────────────────────────────────────────────────────────
// [#41995] The ORDERING half: `$gt` / `$gte` / `$lt` / `$lte` / `$between` on a
// `datetime` column compare at the millisecond a read presents, on every
// dialect (ruling 7838010433 on #41733: 「都按显示的毫秒比」). A stored value
// is the millisecond it presents as, so a value stored at
// `10:00:00.123456` IS `10:00:00.123` for an ordering too: `$gt` that
// millisecond excludes it, `$lte` and `$between [t, t]` include it. The
// lowering is `applyInstantGrainOrdering` in `sql-driver-instant-grain.ts`.
//
// The consequence the ruling accepted is pinned too: a delta read "later than
// the last row I read" (`updated_at > <as read>`) no longer re-delivers that
// row on PostgreSQL, as it never did on SQLite and MySQL.
// ─────────────────────────────────────────────────────────────────────────────

const ORDER_TABLE = 'os41995_order';

const orderShape = {
  name: ORDER_TABLE,
  fields: {
    subject: { type: 'text' },
    due_at: { type: 'datetime' },
    updated_at: { type: 'datetime', system: true, readonly: true },
  },
} as any;

/** The last millisecond a `datetime` can name (ADR-0053's supported years). */
const LAST_MS = '9999-12-31T23:59:59.999Z';

function measureOrderingGrain(cell: DialectCell): void {
  describe(`[#41995] an ordering filter on an instant compares at the millisecond a read presents — ${cell.label}`, () => {
    let driver: SqlDriver;
    const ids = async (where: Record<string, unknown>) => {
      const rows = await driver.find(ORDER_TABLE, { object: ORDER_TABLE, where: where as FilterCondition, orderBy: [{ field: 'id', order: 'asc' }] } as QueryAST);
      return rows.map((r: any) => r.id);
    };
    const dueAt = async (id: string) =>
      (await driver.findOne(ORDER_TABLE, { object: ORDER_TABLE, where: { id } } as QueryAST))?.due_at;

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      await driver.execute(`drop table if exists ${ORDER_TABLE}`).catch(() => {});
      await driver.initObjects([orderShape]);
      await driver.create(ORDER_TABLE, { id: 'o0', subject: 'before', due_at: '2026-02-01T10:00:00.122Z' });
      await driver.create(ORDER_TABLE, { id: 'o1', subject: 'the read row' });
      await driver.create(ORDER_TABLE, { id: 'o2', subject: 'after', due_at: '2026-02-01T10:00:00.124Z' });
      await driver.create(ORDER_TABLE, { id: 'o3', subject: 'no value' });
      if (cell.live) {
        // A sub-millisecond instant, written the way a database-side stamp is.
        // MySQL takes no zone suffix; its session is pinned to UTC (#3942).
        const literal = cell.id === 'mysql' ? '2026-02-01 10:00:00.123456' : '2026-02-01 10:00:00.123456+00';
        await driver.execute(`update ${ORDER_TABLE} set due_at = '${literal}' where id = 'o1'`);
      } else {
        await driver.update(ORDER_TABLE, 'o1', { due_at: '2026-02-01T10:00:00.123Z' });
      }
    });

    afterAll(async () => {
      await driver.execute(`drop table if exists ${ORDER_TABLE}`).catch(() => {});
      await driver.disconnect();
    });

    it('the row reads as 10:00:00.123; on PostgreSQL its stored value is finer, so a raw `>` on the read value still matches it', async () => {
      expect(new Date((await dueAt('o1')) as any).toISOString()).toBe('2026-02-01T10:00:00.123Z');
      if (cell.id === 'pg') {
        const raw: any = await driver.execute(`select count(*) as n from ${ORDER_TABLE} where id = 'o1' and due_at > '2026-02-01T10:00:00.123Z'`);
        const n = Number((raw.rows ?? raw)[0].n);
        expect(n, 'non-vacuity: at storage grain the row is later than the value it reads as').toBe(1);
      }
    });

    it('`$gt` / `$gte` / `$lt` / `$lte` / `$between` on the value as read agree with the read', async () => {
      const t = await dueAt('o1');
      expect(t, 'an instant was read').toBeTruthy();
      expect(await ids({ due_at: { $gt: t } }), '$gt').toEqual(['o2']);
      expect(await ids({ due_at: { $gte: t } }), '$gte').toEqual(['o1', 'o2']);
      expect(await ids({ due_at: { $lt: t } }), '$lt').toEqual(['o0']);
      expect(await ids({ due_at: { $lte: t } }), '$lte').toEqual(['o0', 'o1']);
      expect(await ids({ due_at: { $between: [t, t] } }), '$between [t, t]').toEqual(['o1']);
      expect(await ids({ due_at: { $between: ['2026-02-01T10:00:00.122Z', t] } }), '$between [t - 1 ms, t]').toEqual(['o0', 'o1']);
      expect(await ids({ due_at: { $gt: '2026-02-01T10:00:00.122Z', $lte: t } }), '$gt and $lte on one field').toEqual(['o1']);
    });

    it('nested under `$and` / `$or` and in a `count`, the same answers', async () => {
      const t = await dueAt('o1');
      expect(await ids({ $and: [{ due_at: { $lte: t } }, { subject: { $ne: 'x' } }] }), '$lte under $and').toEqual(['o0', 'o1']);
      expect(await ids({ $or: [{ due_at: { $gt: t } }, { id: 'o3' }] }), '$gt under $or').toEqual(['o2', 'o3']);
      expect(Number(await driver.count(ORDER_TABLE, { object: ORDER_TABLE, where: { due_at: { $between: [t, t] } } } as QueryAST)), 'count').toBe(1);
    });

    it('a comparand finer than the millisecond names the millisecond it falls in', async () => {
      expect(await ids({ due_at: { $gt: '2026-02-01T10:00:00.123999Z' } }), '$gt').toEqual(['o2']);
      expect(await ids({ due_at: { $gte: '2026-02-01T10:00:00.123999Z' } }), '$gte').toEqual(['o1', 'o2']);
      expect(await ids({ due_at: { $lt: '2026-02-01T10:00:00.123999Z' } }), '$lt').toEqual(['o0']);
      expect(await ids({ due_at: { $lte: '2026-02-01T10:00:00.123001Z' } }), '$lte').toEqual(['o0', 'o1']);
    });

    it('on the last representable millisecond nothing is later, and everything is at or before it', async () => {
      expect(await ids({ due_at: { $gt: LAST_MS } }), '$gt').toEqual([]);
      expect(await ids({ due_at: { $lte: LAST_MS } }), '$lte').toEqual(['o0', 'o1', 'o2']);
      expect(await ids({ due_at: { $between: [await dueAt('o1'), LAST_MS] } }), '$between').toEqual(['o1', 'o2']);
    });

    it('a delta read "later than the row I read" does not deliver that row again', async () => {
      await tick();
      await driver.update(ORDER_TABLE, 'o1', { subject: 'stamped by the database' });
      const stamp = (await driver.findOne(ORDER_TABLE, { object: ORDER_TABLE, where: { id: 'o1' } } as QueryAST))?.updated_at;
      expect(stamp, 'an instant was read').toBeTruthy();
      expect(await ids({ id: 'o1', updated_at: { $gt: stamp } }), '$gt the stamp as read').toEqual([]);
      expect(await ids({ id: 'o1', updated_at: { $lte: stamp } }), '$lte the stamp as read').toEqual(['o1']);
      expect(await ids({ id: 'o1', updated_at: { $between: [stamp, stamp] } }), '$between [stamp, stamp]').toEqual(['o1']);
    });
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'instant ordering grain', measureOrderingGrain);
