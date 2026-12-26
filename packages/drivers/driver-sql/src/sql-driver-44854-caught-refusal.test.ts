// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44854] A savepoint whose body catches a statement the database refused, and
 * returns, leaves the transaction around it usable.
 *
 * PostgreSQL refuses every statement after the refused one, the savepoint's
 * RELEASE included, so before this the COMMIT stored nothing although no caller
 * had been told. Now the savepoint is rolled back and its caller gets the
 * refusal. MySQL and SQLite undo the refused statement alone, so there the
 * savepoint is released as it was.
 *
 * The live cells need real servers (`OS_TEST_POSTGRES_URL`,
 * `OS_TEST_MYSQL_URL`); see `live-dialect-matrix.testkit.ts`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import { SAVEPOINT_UNDONE } from './sql-driver-savepoint-turns.js';
import { DIALECT_CELLS, LIVE_CELL_TIMEOUT_MS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os44854_rows';

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'a savepoint whose body caught a refused statement (#44854)', (c: DialectCell) => {
    describe(`a savepoint on ${c.label} whose body caught a refused statement (#44854)`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      let driver: SqlDriver;
      let trx: Knex.Transaction;
      let abortsOnRefusal = false;

      const insert = (id: string, on: Knex.Transaction = trx) =>
        driver.create(T, { id, code: id === 'taken again' ? 'taken' : id }, { transaction: on } as never);
      const ids = async () => (await driver.find(T, {} as never)).map((r) => r.id as string).filter((id) => id !== 'taken').sort();
      const caught = (work: Promise<unknown>) => work.then(() => undefined, (e: unknown) => e as { code?: string });

      beforeAll(async () => {
        driver = new SqlDriver(c.config());
        abortsOnRefusal = (driver as unknown as { knex: Knex }).knex.client.dialect === 'postgresql';
        await driver.execute(`drop table if exists ${T}`);
        await driver.initObjects([{ name: T, fields: { code: { type: 'text', maxLength: 40, unique: true } } }] as never);
      });

      beforeEach(async () => {
        await driver.deleteMany(T, { where: {} } as never);
        await driver.create(T, { id: 'taken', code: 'taken' });
        trx = await driver.beginTransaction();
      });

      afterAll(async () => {
        await driver.execute(`drop table if exists ${T}`).catch(() => {});
        await driver.disconnect();
      });

      it('the transaction commits what was written before and after it', async () => {
        await insert('before');
        let inBody: unknown;
        const outcome = await caught(trx.transaction(async (sp) => {
          await insert('mine', sp);
          inBody = await caught(insert('taken again', sp));
        }));
        await insert('after');
        await driver.commit(trx);
        expect(inBody).toBeDefined();
        if (abortsOnRefusal) expect(outcome).toMatchObject({ code: '23505', [SAVEPOINT_UNDONE]: true });
        else expect(outcome).toBeUndefined();
        expect(await ids()).toEqual(abortsOnRefusal ? ['after', 'before'] : ['after', 'before', 'mine']);
      });

      it('a statement the body ran on the outer handle counts as its own', async () => {
        await insert('before');
        const outcome = await caught(trx.transaction(async () => { await caught(insert('taken again', trx)); }));
        await driver.commit(trx);
        expect(outcome !== undefined).toBe(abortsOnRefusal);
        expect(await ids()).toEqual(['before']);
      });

      it('one inside another is undone alone', async () => {
        await trx.transaction(async (sp) => {
          await insert('around', sp);
          await caught(sp.transaction(async (inner) => {
            await insert('inside', inner);
            await caught(insert('taken again', inner));
          }));
          await insert('around, later', sp);
        });
        await driver.commit(trx);
        expect(await ids()).toEqual(abortsOnRefusal ? ['around', 'around, later'] : ['around', 'around, later', 'inside']);
      });

      it('CONTROL an error that never reached the database undoes nothing', async () => {
        await trx.transaction(async (sp) => {
          await insert('mine', sp);
          await caught(Promise.reject(new Error('the body\'s own')));
        });
        await driver.commit(trx);
        expect(await ids()).toEqual(['mine']);
      });

      it('CONTROL a body that throws ends in its own error, without the mark', async () => {
        const outcome = await caught(trx.transaction(async (sp) => { await insert('taken again', sp); }));
        await driver.rollback(trx);
        expect(outcome).toBeDefined();
        expect((outcome as { [SAVEPOINT_UNDONE]?: unknown })[SAVEPOINT_UNDONE]).toBeUndefined();
      });

      /** Let `answer` stand between the database and knex for the ROLLBACK TO of `sp`. */
      const answerRollbackTo = (sp: Knex.Transaction, answer: (given: Promise<unknown>) => Promise<unknown>) => {
        const client = sp.client as unknown as { _query: (connection: unknown, query: { sql?: string }) => Promise<unknown> };
        const send = client._query;
        client._query = (connection, query) => {
          const given = send.call(client, connection, query);
          return /^rollback to/i.test(String(query.sql)) ? answer(given) : given;
        };
      };
      /** Only PostgreSQL rolls such a savepoint back. */
      const onPostgres = it.skipIf(c.id !== 'pg');
      const markOn = (error: unknown) => (error as { [SAVEPOINT_UNDONE]?: unknown })[SAVEPOINT_UNDONE];

      // [#45836] knex waits 5 s for the answer and then rejects as if it had come.
      onPostgres('without the answer to its ROLLBACK there is no mark, and nothing of the transaction is stored', async () => {
        await insert('before');
        let inBody: unknown;
        let giveAnswer!: () => void;
        const late = new Promise<void>((resolve) => { giveAnswer = resolve; });
        const wait = globalThis.setTimeout;
        const timers = vi.spyOn(globalThis, 'setTimeout')
          .mockImplementation(((run: () => void, ms?: number) => wait(run, ms === 5_000 ? 20 : ms)) as never);
        try {
          const outcome = await caught(trx.transaction(async (sp) => {
            answerRollbackTo(sp, async (given) => { const answer = await given; await late; return answer; });
            await insert('mine', sp);
            inBody = await caught(insert('taken again', sp));
          }));
          expect(outcome).toBe(inBody);
          expect(outcome).toMatchObject({ code: '23505' });
          expect(markOn(outcome)).toBeUndefined();
          await driver.rollback(trx);
          expect(await ids()).toEqual([]);
          giveAnswer();
          await late;
          expect(markOn(outcome)).toBeUndefined();
        } finally {
          giveAnswer();
          timers.mockRestore();
        }
      });

      onPostgres('CONTROL a ROLLBACK that failed ends in its own error, and nothing carries the mark', async () => {
        const failed = new Error('the connection failed');
        let inBody: unknown;
        const outcome = await caught(trx.transaction(async (sp) => {
          answerRollbackTo(sp, (given) => given.then(() => { throw failed; }));
          inBody = await caught(insert('taken again', sp));
        }));
        await driver.rollback(trx);
        expect(outcome).toBe(failed);
        expect([markOn(outcome), markOn(inBody)]).toEqual([undefined, undefined]);
      });

      // `EPIPE` has the five characters of an SQLSTATE. A failed socket undoes nothing.
      it('CONTROL a statement the connection failed under is no refusal', async () => {
        const failed = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
        await trx.transaction(async (sp) => {
          await insert('mine', sp);
          const client = sp.client as unknown as { _query: (...args: unknown[]) => Promise<unknown> };
          const send = client._query;
          client._query = () => Promise.reject(failed);
          expect(await caught(insert('never sent', sp))).toBeDefined();
          client._query = send;
        });
        await driver.commit(trx);
        expect(await ids()).toEqual(['mine']);
      });
    });
  });
}
