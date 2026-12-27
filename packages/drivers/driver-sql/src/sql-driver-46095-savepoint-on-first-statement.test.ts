// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46095] A savepoint that is opened by the first statement of its body: a body
 * that sends none sends no savepoint either, and one that does is as safe as in
 * a savepoint opened before it (#44854, #45071).
 *
 * The live cells need real servers (`OS_TEST_POSTGRES_URL`,
 * `OS_TEST_MYSQL_URL`); see `live-dialect-matrix.testkit.ts`.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import { SAVEPOINT_ON_FIRST_STATEMENT, type LateSavepoint } from './savepoint-on-first-statement.js';
import { SAVEPOINT_UNDONE } from './sql-driver-savepoint-turns.js';
import { DIALECT_CELLS, LIVE_CELL_TIMEOUT_MS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os46095_rows';

/** Run `body` as the engine runs a hook body (`hook-write-unit.ts` in `@objectstack/objectql`). */
async function late(on: Knex.Transaction, body: (sp: Knex.Transaction) => unknown): Promise<void> {
  const ask = (on as unknown as Record<symbol, () => LateSavepoint | Promise<void> | undefined>)[SAVEPOINT_ON_FIRST_STATEMENT];
  let savepoint = ask();
  while (savepoint instanceof Promise) {
    await savepoint;
    savepoint = ask();
  }
  if (!savepoint) throw new Error('no savepoint to be had on this handle');
  const mine = savepoint;
  let failed: { error: unknown } | undefined;
  try {
    await mine.run(() => body(mine.handle));
  } catch (error) {
    failed = { error };
  }
  await mine.end(failed);
  if (failed) throw failed.error;
}

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'a savepoint opened by its first statement (#46095)', (c: DialectCell) => {
    describe(`a savepoint on ${c.label} opened by its first statement (#46095)`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      let driver: SqlDriver;
      let trx: Knex.Transaction;
      let abortsOnRefusal = false;
      /** What was sent since the transaction began, by its first word. */
      let sent: string[] = [];
      /** Run `work` as code that is not the savepoint's: from the context this case started in. */
      let outside: <R>(work: () => R) => R;

      const insert = (id: string, on: Knex.Transaction = trx) =>
        driver.create(T, { id, code: id === 'taken again' ? 'taken' : id }, { transaction: on } as never);
      const ids = async () => (await driver.find(T, {} as never)).map((r) => r.id as string).filter((id) => id !== 'taken').sort();
      const caught = (work: Promise<unknown>) => work.then(() => undefined, (e: unknown) => e as { code?: string });
      const steps = () => sent.filter((word) => /^(savepoint|release|rollback)$/.test(word));

      beforeAll(async () => {
        driver = new SqlDriver(c.config());
        const { knex } = driver as unknown as { knex: Knex };
        abortsOnRefusal = knex.client.dialect === 'postgresql';
        knex.on('query', ({ sql }: { sql: string }) => { sent.push(/^\s*(\w+)/.exec(sql)![1]!.toLowerCase()); });
        await driver.execute(`drop table if exists ${T}`);
        await driver.initObjects([{ name: T, fields: { code: { type: 'text', maxLength: 40, unique: true } } }] as never);
      });

      beforeEach(async () => {
        outside = AsyncLocalStorage.snapshot();
        await driver.deleteMany(T, { where: {} } as never);
        await driver.create(T, { id: 'taken', code: 'taken' });
        trx = await driver.beginTransaction();
        sent = [];
      });

      // A case that failed leaves its transaction open, and its locks would hold up the next one.
      afterEach(async () => { if (!trx.isCompleted()) await driver.rollback(trx).catch(() => {}); });

      afterAll(async () => {
        await driver.execute(`drop table if exists ${T}`).catch(() => {});
        await driver.disconnect();
      });

      it('a body that sends nothing sends no savepoint, whether it returns or throws', async () => {
        await late(trx, async () => {});
        await late(trx, () => {});
        await late(trx, (sp) => late(sp, async () => {}));
        expect(await caught(late(trx, async () => { throw new Error('the body\'s own'); }))).toMatchObject({ message: 'the body\'s own' });
        expect(sent).toEqual([]);
        await insert('after');
        await driver.commit(trx);
        expect(await ids()).toEqual(['after']);
      });

      const doors: Record<string, (sp: Knex.Transaction) => Promise<unknown>> = {
        'the driver on its handle': (sp) => insert('mine', sp),
        'the driver on the outer handle': () => insert('mine', trx),
        'its handle called with a table': (sp) => sp(T).insert({ id: 'mine', code: 'mine' }).then(() => {}),
        'raw on its handle': (sp) => sp.raw(`insert into ${T} (id, code) values (?, ?)`, ['mine', 'mine']).then(() => {}),
        'a savepoint of its own': (sp) => sp.transaction((inner) => insert('mine', inner)),
      };
      for (const [door, write] of Object.entries(doors)) {
        it(`the first statement goes into the savepoint, and is undone with it: ${door}`, async () => {
          await insert('before');
          sent = [];
          expect(await caught(late(trx, async (sp) => { await write(sp); throw new Error('the body\'s own'); }))).toMatchObject({ message: 'the body\'s own' });
          expect(sent[0]).toBe('savepoint');
          expect(sent[sent.length - 1]).toBe('rollback');
          await late(trx, write);
          expect(sent[sent.length - 1]).toBe('release');
          await insert('after');
          await driver.commit(trx);
          expect(await ids()).toEqual(['after', 'before', 'mine']);
        });
      }

      it('statements the body makes together open one savepoint', async () => {
        await late(trx, (sp) => Promise.all([insert('a', sp), insert('b', trx), insert('c', sp), sp.raw('select 1')]));
        expect(steps()).toEqual(['savepoint', 'release']);
        expect(sent[0]).toBe('savepoint');
        await driver.commit(trx);
        expect(await ids()).toEqual(['a', 'b', 'c']);
      });

      it('a statement made while the savepoint is being opened goes into it, and is undone with it', async () => {
        // The opening takes several turns of the promise queue, so the second statement is made after each number of them.
        for (let turns = 0; turns < 40; turns += 1) {
          expect(await caught(late(trx, async (sp) => {
            const first = insert(`first ${turns}`, sp);
            for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
            await Promise.all([first, insert(`second ${turns}`, trx)]);
            throw new Error('the body\'s own');
          }))).toMatchObject({ message: 'the body\'s own' });
        }
        await insert('after');
        await driver.commit(trx);
        expect(await ids()).toEqual(['after']);
      });

      it('a first statement the database refuses costs neither what earlier bodies wrote nor the transaction', async () => {
        await late(trx, (sp) => insert('earlier', sp));
        const thrown = await caught(late(trx, (sp) => insert('taken again', sp)));
        expect(thrown).toBeDefined();
        const swallowed = await caught(late(trx, async (sp) => { await caught(insert('taken again', sp)); }));
        expect((swallowed as { [SAVEPOINT_UNDONE]?: unknown } | undefined)?.[SAVEPOINT_UNDONE]).toBe(abortsOnRefusal ? true : undefined);
        await late(trx, (sp) => insert('later', sp));
        await driver.commit(trx);
        expect(await ids()).toEqual(['earlier', 'later']);
      });

      it('one inside another opens both, the outer first, and only when it sends', async () => {
        await late(trx, async (outer) => {
          await late(outer, async () => {});
          expect(sent).toEqual([]);
          await caught(late(outer, async (inner) => { await insert('undone', inner); throw new Error('the inner\'s own'); }));
          expect(steps()).toEqual(['savepoint', 'savepoint', 'rollback']);
          await insert('kept', outer);
        });
        expect(steps()).toEqual(['savepoint', 'savepoint', 'rollback', 'release']);
        await driver.commit(trx);
        expect(await ids()).toEqual(['kept']);
      });

      it('until it is open others write beside it and are not undone with it; from then on they wait', async () => {
        let whileUnopened: string[] | undefined;
        let later!: Promise<unknown>;
        await caught(late(trx, async (sp) => {
          await outside(() => insert('before it opened'));
          whileUnopened = steps();
          await insert('mine', sp);
          later = outside(() => insert('while it was open'));
          await insert('taken again', sp);
        }));
        await later;
        expect(whileUnopened).toEqual([]);
        await driver.commit(trx);
        expect(await ids()).toEqual(['before it opened', 'while it was open']);
      });

      it('a refusal met by the one around it while it is not open is that one\'s', async () => {
        const outcome = await caught(late(trx, async (outer) => {
          await insert('mine', outer);
          const inOuter = AsyncLocalStorage.snapshot();
          await late(outer, async () => { await caught(inOuter(() => insert('taken again', outer))); });
        }));
        expect((outcome as { [SAVEPOINT_UNDONE]?: unknown } | undefined)?.[SAVEPOINT_UNDONE]).toBe(abortsOnRefusal ? true : undefined);
        await insert('after');
        await driver.commit(trx);
        expect(await ids()).toEqual(abortsOnRefusal ? ['after'] : ['after', 'mine']);
      });

      it('bodies asked for together run one at a time, also when none sends', async () => {
        const order: string[] = [];
        const body = (name: string) => async () => {
          order.push(`${name} in`);
          await new Promise((resolve) => setTimeout(resolve, 5));
          order.push(`${name} out`);
        };
        await Promise.all([late(trx, body('a')), late(trx, body('b')), trx.transaction(body('c')), late(trx, body('d'))]);
        expect(order).toHaveLength(8);
        for (let i = 0; i < order.length; i += 2) expect(order[i + 1]).toBe(order[i]!.replace('in', 'out'));
        await driver.rollback(trx);
      });

      it('its handle takes nothing more when it has ended, sent or not', async () => {
        for (const first of [async () => {}, (sp: Knex.Transaction) => insert('mine', sp)]) {
          let handle!: Knex.Transaction;
          await late(trx, async (sp) => { handle = sp; expect(sp.isCompleted()).toBe(false); await first(sp); });
          expect(handle.isCompleted()).toBe(true);
          expect(await caught(insert('too late', handle))).toBeDefined();
        }
        await driver.commit(trx);
        expect(await ids()).toEqual(['mine']);
      });

      it('a savepoint the database would not open ends the write in that error', async () => {
        await driver.rollback(trx);
        let inBody: unknown;
        const outcome = await caught(late(trx, async (sp) => { inBody = await caught(insert('mine', sp)); }));
        expect(inBody).toBeDefined();
        expect(outcome).toBeDefined();
        expect(await ids()).toEqual([]);
      });
    });
  });
}
