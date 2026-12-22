// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42745] The data door's `expectedVersion` is decided by one statement: an
 * UPDATE (`updateMany`) or DELETE (`deleteMany`) whose WHERE is the row's id and
 * the millisecond of the `updated_at` the caller read. This file pins what the
 * door relies on, on every dialect: of N such statements issued at once on
 * separate connections, the database admits ONE.
 *
 * It is the statement half. The door over the whole engine is
 * `packages/runtime/src/data-expected-version-atomic.integration.test.ts`; this
 * package's suite is the one CI runs against live PostgreSQL and MySQL
 * (Temporal Conformance).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { QueryAST } from '@objectstack/spec/data';
import { SqlDriver } from './sql-driver.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const TABLE = 'os42745_note';
const WRITERS = 8;
const ROUNDS = 10;

const shape = {
  name: TABLE,
  fields: {
    subject: { type: 'text' },
    // Declared as the registry injects it: see `sql-driver-41708-instant-ms-range-compare.test.ts`.
    updated_at: { type: 'datetime', system: true, readonly: true },
  },
} as any;

const tick = () => new Promise((r) => setTimeout(r, 5));

function measure(cell: DialectCell): void {
  describe(`[#42745] a write conditional on the version read has one winner — ${cell.label}`, () => {
    let driver: SqlDriver;
    const read = (id: string) => driver.findOne(TABLE, { object: TABLE, where: { id } } as QueryAST);
    /** `{ id, updated_at }` as the engine lowers `expect: { updated_at: <as read> }`. */
    const seed = async (id: string): Promise<QueryAST> => {
      await driver.create(TABLE, { id, subject: 'as read' });
      const ms = new Date((await read(id))?.updated_at as string).getTime();
      await tick();
      return {
        object: TABLE,
        where: { id, updated_at: { $gte: new Date(ms).toISOString(), $lt: new Date(ms + 1).toISOString() } },
      } as QueryAST;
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

    it(`${WRITERS} updates at once: one matches, and the row holds its value`, async () => {
      for (let round = 0; round < ROUNDS; round++) {
        const id = `u${round}`;
        const query = await seed(id);
        const counts = (await Promise.all(
          Array.from({ length: WRITERS }, (_, i) => driver.updateMany(TABLE, query, { subject: `writer ${i}` })),
        )).map(Number);
        expect(counts.filter((n) => n === 1), `round ${round}: ${counts.join()}`).toHaveLength(1);
        expect(counts.filter((n) => n === 0)).toHaveLength(WRITERS - 1);
        expect((await read(id))?.subject).toBe(`writer ${counts.indexOf(1)}`);
      }
    });

    it('an update and a delete at once: one matches', async () => {
      for (let round = 0; round < ROUNDS; round++) {
        const id = `d${round}`;
        const query = await seed(id);
        const [updated, deleted] = (await Promise.all([
          driver.updateMany(TABLE, query, { subject: 'edited' }),
          driver.deleteMany(TABLE, query),
        ])).map(Number);
        expect(updated! + deleted!, `round ${round}: updated ${updated}, deleted ${deleted}`).toBe(1);
        expect((await read(id))?.subject ?? null).toBe(updated === 1 ? 'edited' : null);
      }
    });
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'conditional write one winner', measure);
