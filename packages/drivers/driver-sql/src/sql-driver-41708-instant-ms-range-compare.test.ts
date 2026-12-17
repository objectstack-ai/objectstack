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
