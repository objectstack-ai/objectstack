// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45071] A rollback to a savepoint undoes the savepoint's own work, and no
 * write that other code made in the same transaction at the same moment.
 *
 * Each case runs beside a savepoint whose second insert the unique key refuses.
 * The live cells need real servers (`OS_TEST_POSTGRES_URL`,
 * `OS_TEST_MYSQL_URL`); see `live-dialect-matrix.testkit.ts`.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import { DIALECT_CELLS, LIVE_CELL_TIMEOUT_MS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os45071_rows';

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'a savepoint holds its own work only (#45071)', (c: DialectCell) => {
    describe(`a savepoint on ${c.label} holds its own work only (#45071)`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      let driver: SqlDriver;
      let trx: Knex.Transaction;

      const insert = (id: string, on: Knex.Transaction = trx) =>
        driver.create(T, { id, code: id === 'taken again' ? 'taken' : id }, { transaction: on } as never);
      const ids = async () => (await driver.find(T, {} as never)).map((r) => r.id as string).filter((id) => id !== 'taken').sort();
      const caught = (work: Promise<unknown>) => work.then(() => undefined, (e: unknown) => e as { code?: string; status?: number });

      beforeAll(async () => {
        driver = new SqlDriver(c.config());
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

      it('two writers beside a savepoint that fails keep every row they were told is stored', async () => {
        const writer = async (name: string) => { for (const n of [1, 2, 3]) await insert(`${name}${n}`); };
        const [refused] = await Promise.all([
          caught(trx.transaction(async (sp) => { await insert('mine', sp); await insert('taken again', sp); })),
          writer('a'),
          writer('b'),
        ]);
        expect(refused).toBeDefined();
        await driver.commit(trx);
        expect(await ids()).toEqual(['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
      });

      it('what the savepoint runs goes on under any handle, and is undone with it', async () => {
        await caught(trx.transaction(async (sp) => {
          await insert('by the outer handle', trx);
          await sp.transaction((inner) => insert('deeper', inner));
          await insert('taken again', sp);
        }));
        await insert('after');
        await driver.commit(trx);
        expect(await ids()).toEqual(['after']);
      });

      it('a savepoint inside another holds apart from the one around it', async () => {
        await trx.transaction(async (sp) => {
          await Promise.all([
            caught(sp.transaction(async (inner) => { await insert('mine', inner); await insert('taken again', inner); })),
            insert('beside', sp),
          ]);
        });
        await driver.commit(trx);
        expect(await ids()).toEqual(['beside']);
      });

      it('savepoints asked for together, and the writes between them, each keep their own outcome', async () => {
        await Promise.all([
          caught(trx.transaction(async (sp) => { await insert('x', sp); await insert('taken again', sp); })),
          insert('p'),
          trx.transaction((sp) => insert('kept', sp)),
          insert('q'),
          caught(trx.transaction(async (sp) => { await insert('y', sp); await insert('taken again', sp); })),
          insert('r'),
        ]);
        await driver.commit(trx);
        expect(await ids()).toEqual(['kept', 'p', 'q', 'r']);
      });

      it('a savepoint that waits for a waiting write does not wait for ever, and keeps both when it succeeds', async () => {
        let beside!: Promise<unknown>;
        await trx.transaction(async (sp) => {
          await insert('mine', sp);
          beside = outside(() => insert('beside'));
          await beside;
        });
        await driver.commit(trx);
        expect(await ids()).toEqual(['beside', 'mine']);
      });

      it('and when it fails after letting a write in, the commit is refused and nothing is stored', async () => {
        await insert('before');
        await caught(trx.transaction(async (sp) => {
          await outside(() => insert('beside'));
          await insert('taken again', sp);
        }));
        expect(await caught(driver.commit(trx))).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
        expect(await ids()).toEqual([]);
      });

      it('but not after letting in a read alone', async () => {
        await insert('before');
        await caught(trx.transaction(async (sp) => {
          await outside(() => driver.find(T, {} as never, { transaction: trx } as never));
          await insert('taken again', sp);
        }));
        await driver.commit(trx);
        expect(await ids()).toEqual(['before']);
      });

      it.runIf(c.id === 'pg')('nor after an advisory lock by one number, but after one by two, the lock of an object', async () => {
        for (const [lock, answer] of [['select pg_advisory_xact_lock(45071::bigint)', undefined], ['select pg_advisory_xact_lock(45071::int, 1::int)', 'LOCK_CONFLICT']] as const) {
          await caught(trx.transaction(async (sp) => {
            await outside(async () => { await trx.raw(lock); });
            await insert('taken again', sp);
          }));
          expect((await caught(driver.commit(trx)))?.code).toBe(answer);
          trx = await driver.beginTransaction();
        }
        await driver.rollback(trx);
      });

      it('a savepoint inside one that let others in lets nobody in itself', async () => {
        let beside!: Promise<unknown>;
        await trx.transaction(async (sp) => {
          await insert('mine', sp);
          await outside(() => insert('let in'));
          await caught(sp.transaction(async (inner) => {
            await insert('undone', inner);
            beside = outside(() => insert('beside'));
            await insert('taken again', inner);
          }));
        });
        await beside;
        await driver.commit(trx);
        expect(await ids()).toEqual(['beside', 'let in', 'mine']);
      });

      it('code of a savepoint that names the outer handle waits for a savepoint inside it', async () => {
        await trx.transaction(async (sp) => {
          await insert('mine', sp);
          await Promise.all([
            caught(sp.transaction(async (inner) => { await insert('undone', inner); await insert('taken again', inner); })),
            insert('by the outer handle', trx),
          ]);
        });
        await driver.commit(trx);
        expect(await ids()).toEqual(['by the outer handle', 'mine']);
      });

      it('a write let in while a savepoint is open inside another is missed when the inner one fails', async () => {
        await caught(trx.transaction(async (sp) => {
          await caught(sp.transaction(async (inner) => {
            await outside(() => insert('beside'));
            await insert('taken again', inner);
          }));
        }));
        expect(await caught(driver.commit(trx))).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
        expect(await ids()).toEqual([]);
      });

      it.runIf(c.id !== 'sqlite')('the time a savepoint waits to be opened does not count as quiet', async () => {
        const slow = trx.raw(c.id === 'pg' ? 'select pg_sleep(1.5)' : 'select sleep(1.5)').then(() => {});
        // Until it is on its way: asked for at once, the savepoint would go first and hold it back.
        await new Promise((resolve) => setTimeout(resolve, 100));
        const failing = caught(trx.transaction(async (sp) => { await insert('mine', sp); await insert('taken again', sp); }));
        await Promise.all([slow, failing, insert('beside')]);
        await driver.commit(trx);
        expect(await ids()).toEqual(['beside']);
      });

      it('a call on the open savepoint\'s own handle goes on while others wait, savepoints it opens itself included', async () => {
        const order: string[] = [];
        let beside!: Promise<unknown>;
        await trx.transaction(async (sp) => {
          await insert('mine', sp);
          beside = outside(() => insert('beside')).then(() => order.push('beside'));
          await driver.bulkUpdate(T, [{ id: 'mine', data: { code: 'm2' } }], { transaction: sp } as never);
          await driver.upsert(T, { id: 'mine', code: 'm3' }, ['id'], { transaction: sp } as never);
          order.push('savepoint');
        });
        await beside;
        expect(order).toEqual(['savepoint', 'beside']);
        await driver.commit(trx);
        expect(await ids()).toEqual(['beside', 'mine']);
      });

      it('a wait ends when the transaction is rolled back under it, also when the savepoint never does', async () => {
        let started!: () => void;
        const opened = new Promise<void>((resolve) => { started = resolve; });
        void caught(trx.transaction(async (sp) => {
          await insert('mine', sp);
          started();
          await new Promise(() => {});
        }));
        await opened;
        const beside = caught(insert('beside'));
        await driver.rollback(trx);
        expect(await beside).toBeDefined();
        expect(await ids()).toEqual([]);
      });

      it.runIf(c.id === 'pg')('a wait ends when the connection is lost', async () => {
        const pid = (await trx.raw('select pg_backend_pid() as pid')).rows[0].pid as number;
        let beside!: Promise<unknown>;
        const lost = await caught(trx.transaction(async (sp) => {
          beside = outside(() => caught(insert('beside')));
          await Promise.all([sp.raw('select pg_sleep(30)'), driver.execute(`select pg_terminate_backend(${pid})`)]);
        }));
        expect(lost).toBeDefined();
        expect(await beside).toBeDefined();
        await caught(driver.rollback(trx));
        expect(await ids()).toEqual([]);
      });

      /** Run `work` as code that is not the savepoint's: from the context this case started in. */
      let outside: <R>(work: () => R) => R;
      beforeEach(() => { outside = AsyncLocalStorage.snapshot(); });
    });
  });
}
