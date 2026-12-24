// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44246] A by-id update's `increment` (`UpdateIncrementOptions`,
 * `@objectstack/spec/contracts`) through a real `ObjectQL` on real databases:
 * "take 3 if there are 3" in one write.
 *
 * What it holds, on every dialect:
 *  - many buyers of one row: exactly as many succeed as there is stock, the
 *    others get 409 `INCREMENT_OUT_OF_BOUNDS`, and no change is lost;
 *  - the validation rules, the hooks and the parent's roll-up read the number
 *    that is stored, with buyers racing: a rule that reads an old number would
 *    let the stock pass it;
 *  - a hook that changes the number itself refuses the write;
 *  - in a caller's own transaction the change is rolled back with it.
 *
 * Each dialect runs twice. On the default datasource the engine holds a row
 * lock. On a second datasource it opens no transaction, so the statement
 * compares and the buyers of one row wait in line (`increment-line.ts` in
 * objectql), which is also how a remote Turso database is served.
 *
 * ## The dialect axis of THIS file
 *
 * The SQLite cell always runs. The PostgreSQL and MySQL cells run where
 * `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and are a named skip
 * otherwise. ⚠️ No CI job provisions those variables for this package, so the
 * live cells are red-capable and un-run in CI; the PR that landed this file
 * carries their local run. Each live cell owns its tables, dropped before and
 * after.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SHELF = 'rest_increment_shelf_44246';
const ITEM = 'rest_increment_item_44246';
/** A log object: the engine may write it from inside another datasource's transaction, outside that transaction. */
const LOG = 'rest_increment_log_44246';
const PACKAGE = 'com.objectstack.qa.update-increment';

const OBJECTS = [
  {
    name: SHELF, label: 'Shelf',
    fields: {
      name: { name: 'name', type: 'text' as const },
      visits: { name: 'visits', type: 'number' as const },
      on_hand: { name: 'on_hand', type: 'summary' as const, summaryOperations: { object: ITEM, function: 'sum', field: 'qty' } },
    },
  },
  {
    name: ITEM, label: 'Item',
    fields: {
      name: { name: 'name', type: 'text' as const },
      shelf: { name: 'shelf', type: 'master_detail' as const, reference: SHELF },
      qty: { name: 'qty', type: 'number' as const, label: 'In stock', min: 0 },
      price: { name: 'price', type: 'number' as const, scale: 2 },
      reserve: { name: 'reserve', type: 'number' as const },
      frozen: { name: 'frozen', type: 'boolean' as const },
      old: { name: 'old', type: 'number' as const },
      counted: { name: 'counted', type: 'number' as const, readonlyWhen: 'record.frozen == true' },
    },
    validations: [{
      name: 'keep_reserve', type: 'script' as const, severity: 'error' as const, events: ['update'] as const,
      message: 'The reserve must stay in stock.', condition: 'record.reserve != null && record.qty < record.reserve',
    }],
  },
];

describe('[#44246] by-id update `increment` inside a transaction of another datasource', () => {
  it('refuses a business object as every write there is, and writes a log object outside that transaction, by the compare', async () => {
    const sqlite = () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const first = new SqlDriver(sqlite() as any);
    const second = new SqlDriver(sqlite() as any);
    Object.defineProperty(second, 'name', { value: 'second' });
    const engine = new ObjectQL();
    try {
      engine.registerDriver(first as never, true);
      engine.registerDriver(second as never);
      await engine.init();
      const number = (name: string) => ({ [name]: { name, type: 'number' as const } });
      engine.registry.registerObject({ name: ITEM, label: 'Item', datasource: 'second', fields: number('qty') } as any);
      engine.registry.registerObject({ name: LOG, label: 'Log', datasource: 'second', lifecycle: { class: 'audit' }, fields: number('hits') } as any);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      await engine.insert(ITEM, { id: 'i1', qty: 10 } as never);
      await engine.insert(LOG, { id: 'l1', hits: 1 } as never);
      expect(engine.getDriverForObject(LOG), 'the control: the log lives on the second datasource').toBe(second);
      await engine.transaction(async (context: any) => {
        await expect(engine.update(ITEM, { id: 'i1' }, { context, increment: { qty: { by: -1 } } } as never))
          .rejects.toMatchObject({ name: 'CrossDatasourceTransactionWriteError' });
        // As a plain update of the log is let through there.
        await engine.update(LOG, { id: 'l1', hits: 5 }, { context } as never);
        await expect(engine.update(LOG, { id: 'l1' }, { context, increment: { hits: { by: 1, max: 6 } } } as never)).resolves.toMatchObject({ hits: 6 });
        await expect(engine.update(LOG, { id: 'l1' }, { context, increment: { hits: { by: 1, max: 6 } } } as never))
          .rejects.toMatchObject({ code: 'INCREMENT_OUT_OF_BOUNDS', status: 409 });
        // Another writer moves the number between the read and the statement: the compare refuses.
        const statement = second.incrementById.bind(second);
        second.incrementById = async (...args) => {
          await second.update(LOG, 'l1', { hits: 3 }, { bypassTenantAudit: true } as never);
          return statement(...args);
        };
        await expect(engine.update(LOG, { id: 'l1' }, { context, increment: { hits: { by: 1 } } } as never))
          .rejects.toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
      });
      // Undone: the increment's own number is the last one written, and it stays.
      await expect(engine.transaction(async (context: any) => {
        delete (second as { incrementById?: unknown }).incrementById;
        await expect(engine.update(LOG, { id: 'l1' }, { context, increment: { hits: { by: 1 } } } as never)).resolves.toMatchObject({ hits: 4 });
        throw new Error('undo');
      })).rejects.toThrow('undo');
      expect(Number((await engine.findOne(ITEM, { where: { id: 'i1' } } as never) as any).qty)).toBe(10);
      expect(Number((await engine.findOne(LOG, { where: { id: 'l1' } } as never) as any).hits), 'written outside the transaction, so it stays').toBe(4);
    } finally {
      await engine.destroy().catch(() => {});
    }
  });
});

interface Cell { id: 'sqlite' | 'pg' | 'mysql'; label: string; env: string | null; config: () => Record<string, unknown> | null }
const CELLS: readonly Cell[] = [
  { id: 'sqlite', label: 'sqlite', env: null, config: () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) },
  { id: 'pg', label: 'live postgres', env: 'OS_TEST_POSTGRES_URL', config: () => (process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } : null) },
  { id: 'mysql', label: 'live mysql', env: 'OS_TEST_MYSQL_URL', config: () => (process.env.OS_TEST_MYSQL_URL ? { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } : null) },
];

for (const cell of CELLS) for (const locked of [true, false]) {
  const config = cell.config();
  describe.skipIf(!config)(
    `[#44246] by-id update \`increment\` — ${cell.label}, ${locked ? 'row lock' : 'second datasource, compare'}${config ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let engine: ObjectQL;
      let driver: SqlDriver;
      let onBefore: ((ctx: any) => unknown) | undefined;
      let onAfter: ((ctx: any) => unknown) | undefined;

      const dropTables = async () => {
        if (cell.id === 'sqlite') return;
        for (const table of [ITEM, SHELF]) await driver.execute(`drop table if exists ${table}`).catch(() => {});
      };
      const stored = async (id = 'i1') => (await engine.findOne(ITEM, { where: { id } } as never)) as Record<string, any>;
      const change = (increment: object, data: object = {}, options: object = {}) =>
        engine.update(ITEM, { id: 'i1', ...data }, { increment, ...options } as never) as Promise<Record<string, any>>;
      const codes = (results: PromiseSettledResult<unknown>[]) => results.map((r) => (r.status === 'fulfilled' ? 'ok' : (r.reason as any).code ?? String(r.reason)));

      beforeAll(async () => {
        driver = new SqlDriver(config as any);
        await dropTables();
        engine = new ObjectQL();
        if (locked) {
          engine.registerDriver(driver as never, true);
        } else {
          engine.registerDriver(new SqlDriver(CELLS[0]!.config() as any) as never, true);
          Object.defineProperty(driver, 'name', { value: 'stock_db' });
          engine.registerDriver(driver as never);
        }
        await engine.init();
        for (const object of OBJECTS) engine.registry.registerObject({ ...object, ...(locked ? {} : { datasource: 'stock_db' }) } as any);
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        // A table built before number columns were decimal: one 4-byte float beside the others.
        if (cell.id === 'pg') await driver.execute(`alter table ${ITEM} alter column old type real`);
        if (cell.id === 'mysql') await driver.execute(`alter table ${ITEM} modify old float`);
        engine.registerHook('beforeUpdate', async (ctx: any) => { await onBefore?.(ctx); }, { object: ITEM, packageId: PACKAGE });
        engine.registerHook('afterUpdate', async (ctx: any) => { await onAfter?.(ctx); }, { object: ITEM, packageId: PACKAGE });
      });

      beforeEach(async () => {
        onBefore = onAfter = undefined;
        for (const object of [ITEM, SHELF]) await engine.delete(object, { where: { id: { $ne: '' } }, multi: true } as never);
        await engine.insert(SHELF, { id: 's1', name: 'A', visits: 1 } as never);
        await engine.insert(ITEM, { id: 'i1', name: 'Bolt', shelf: 's1', qty: 10, price: 0.1, old: 20000000, counted: 1 } as never);
      });

      afterAll(async () => {
        await dropTables();
        try { await engine?.destroy(); } catch { /* noop */ }
      });

      it('changes the number by the amount, writes the other fields, and answers the stored row', async () => {
        const row = await change({ qty: { by: -3, min: 0 }, price: { by: 0.2 } }, { name: 'Bolt M4' });
        expect(row).toMatchObject({ id: 'i1', name: 'Bolt M4' });
        expect([Number(row.qty), Number(row.price)]).toEqual([7, 0.3]);
        const after = await stored();
        expect([after.name, Number(after.qty), Number(after.price)]).toEqual(['Bolt M4', 7, 0.3]);
      });

      it('takes exactly the last ones, and refuses one more with 409, changing nothing', async () => {
        await change({ qty: { by: -10, min: 0 } });
        await expect(change({ qty: { by: -1, min: 0 } }, { name: 'gone' }))
          .rejects.toMatchObject({ code: 'INCREMENT_OUT_OF_BOUNDS', status: 409, field: 'qty', bound: 'min' });
        expect(await stored()).toMatchObject({ name: 'Bolt', qty: expect.toSatisfy((n: unknown) => Number(n) === 0) });
      });

      it("where the call's bound and the field's own are equal, the call's answers; without one, the field's does", async () => {
        await expect(change({ qty: { by: -11, min: 0 } })).rejects.toMatchObject({ code: 'INCREMENT_OUT_OF_BOUNDS', field: 'qty' });
        await expect(change({ qty: { by: -11 } })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
        expect(Number((await stored()).qty)).toBe(10);
      });

      it('moves the roll-up over its field once, and leaves one over another field alone, in a deferral scope too', async () => {
        const writes: string[] = [];
        const update = driver.update.bind(driver);
        driver.update = (object, ...rest) => { writes.push(object); return update(object, ...rest); };
        const shelf = async () => Number(((await engine.findOne(SHELF, { where: { id: 's1' } } as never)) as any).on_hand);
        // The second datasource is outside `engine.transaction()`, so there the scope stands alone.
        const inOne = (body: (context: any) => Promise<unknown>) => (locked ? engine.transaction(body) : body(undefined));
        const shelfWrites = () => writes.splice(0).filter((object) => object === SHELF).length;
        try {
          await change({ qty: { by: -3 } });
          expect([await shelf(), shelfWrites()]).toEqual([7, 1]);
          await change({ price: { by: 0.2 } });
          expect([await shelf(), shelfWrites()], 'no roll-up reads the price').toEqual([7, 0]);
          // The scope records both and recomputes once, over the stored rows.
          await inOne((context) => engine.deferSummaryRecompute(async () => {
            await change({ qty: { by: -2 } }, {}, { context });
            await change({ qty: { by: -1 } }, {}, { context });
          }));
          expect([await shelf(), shelfWrites()]).toEqual([4, 1]);
          // A write that opens its own transaction for the lock recomputes inside it, each its own.
          await engine.deferSummaryRecompute(async () => {
            await change({ qty: { by: -1 } });
            await change({ qty: { by: -1 } });
          });
          expect([await shelf(), shelfWrites()]).toEqual([2, locked ? 2 : 1]);
          // A scope whose reads are current: a read between the two sees the first.
          await inOne((context) => engine.deferSummaryRecompute(async () => {
            await change({ qty: { by: -1 } }, {}, { context });
            expect(Number(((await engine.findOne(SHELF, { where: { id: 's1' }, context } as never)) as any).on_hand)).toBe(1);
            await change({ qty: { by: -1, min: 0 } }, {}, { context });
          }, { readsCurrent: true }));
          expect(await shelf()).toBe(0);
        } finally {
          driver.update = update;
        }
      });

      it('40 buyers of 10: ten succeed, thirty get the 409, none is lost, and the roll-up agrees', async () => {
        const results = codes(await Promise.allSettled(Array.from({ length: 40 }, () => change({ qty: { by: -1, min: 0 } }))));
        expect(results.filter((c) => c === 'ok')).toHaveLength(10);
        expect(results.filter((c) => c === 'INCREMENT_OUT_OF_BOUNDS')).toHaveLength(30);
        expect(Number((await stored()).qty)).toBe(0);
        const shelf = (await engine.findOne(SHELF, { where: { id: 's1' } } as never)) as Record<string, any>;
        expect(Number(shelf.on_hand)).toBe(0);
      });

      it('40 buyers of 3 with 50 in stock: sixteen succeed and two are left', async () => {
        await engine.update(ITEM, { id: 'i1', qty: 50 } as never);
        const results = codes(await Promise.allSettled(Array.from({ length: 40 }, () => change({ qty: { by: -3, min: 0 } }))));
        expect(results.filter((c) => c === 'ok')).toHaveLength(16);
        expect(results.filter((c) => c === 'INCREMENT_OUT_OF_BOUNDS')).toHaveLength(24);
        expect(Number((await stored()).qty)).toBe(2);
      });

      it('racing buyers never pass a validation rule that reads the number', async () => {
        await engine.update(ITEM, { id: 'i1', reserve: 4 } as never);
        const results = await Promise.allSettled(Array.from({ length: 20 }, () => change({ qty: { by: -1, min: 0 } })));
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(6);
        expect(Number((await stored()).qty)).toBe(4);
      });

      it('hooks read the number before and the number stored, each buyer their own', async () => {
        const seen: Array<[number, number, number]> = [];
        let given: number[] = [];
        onBefore = (ctx) => { given.push(Number(ctx.input.data.qty)); };
        onAfter = (ctx) => { seen.push([Number(ctx.previous.qty), Number(ctx.input.data.qty), Number(ctx.result.qty)]); };
        await Promise.all(Array.from({ length: 5 }, () => change({ qty: { by: -2, min: 0 } })));
        expect(seen.sort((a, b) => b[0] - a[0])).toEqual([[10, 8, 8], [8, 6, 6], [6, 4, 4], [4, 2, 2], [2, 0, 0]]);
        given = given.sort((a, b) => b - a);
        expect(given).toEqual([8, 6, 4, 2, 0]);
      });

      it('a hook that changes the number itself refuses the write, in the payload or in the row', async () => {
        onBefore = (ctx) => { ctx.input.data.qty = 99; };
        await expect(change({ qty: { by: -1 } })).rejects.toThrow(/'beforeUpdate' hook changed 'qty'/);
        onBefore = async (ctx) => {
          onBefore = undefined;
          await ctx.api.object(ITEM).update({ id: 'i1', qty: 50 });
        };
        if (locked) {
          await expect(change({ qty: { by: -1 } })).rejects.toThrow(/'beforeUpdate' hook changed 'qty'/);
          expect(Number((await stored()).qty)).toBe(10);
        } else {
          // No transaction to take the hook's own write back, and no way to tell it from another caller's.
          await expect(change({ qty: { by: -1 } })).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
          expect(Number((await stored()).qty)).toBe(50);
        }
      });

      it.runIf(locked)('a hook that moves the write to another transaction refuses it', async () => {
        onBefore = (ctx) => { ctx.input.options = { ...ctx.input.options, transaction: {} }; };
        await expect(change({ qty: { by: -1 } })).rejects.toThrow(/moved the write to another transaction/);
        onBefore = undefined;
        expect(Number((await stored()).qty)).toBe(10);
      });

      it('a hook may set another field beside it', async () => {
        onBefore = (ctx) => { ctx.input.data.name = 'set by hook'; };
        await change({ qty: { by: -1 } });
        const after = await stored();
        expect([after.name, Number(after.qty)]).toEqual(['set by hook', 9]);
      });

      it('a field locked by readonlyWhen refuses the write, where an ordinary update drops the field', async () => {
        await change({ counted: { by: 1 } });
        await engine.update(ITEM, { id: 'i1', frozen: true } as never);
        await expect(change({ counted: { by: 1 } }, { name: 'x' })).rejects.toMatchObject({ name: 'ReadonlyFieldRejectedError' });
        const after = await stored();
        expect([after.name, Number(after.counted)]).toEqual(['Bolt', 2]);
      });

      it('an empty field is refused and is never read as 0', async () => {
        await expect(change({ reserve: { by: 1 } })).rejects.toMatchObject({ name: 'ValidationError' });
        expect((await stored()).reserve ?? null).toBeNull();
      });

      it('beside `expect`: written when it matches, 409 CONCURRENT_UPDATE when it does not', async () => {
        await expect(change({ qty: { by: -1 } }, {}, { expect: { name: 'Nut' } })).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
        await change({ qty: { by: -1 } }, {}, { expect: { name: 'Bolt' } });
        expect(Number((await stored()).qty)).toBe(9);
      });

      it('an id that names no row is not found', async () => {
        await expect(engine.update(ITEM, { id: 'nope' }, { increment: { qty: { by: 1 } } } as never)).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND' });
      });

      it.runIf(locked)('in a caller\'s transaction it is rolled back with the rest, and two in one transaction add up', async () => {
        await expect(engine.transaction(async (context: any) => {
          await change({ qty: { by: -3, min: 0 } }, {}, { context });
          await change({ qty: { by: -3, min: 0 } }, {}, { context });
          expect(Number(((await engine.findOne(ITEM, { where: { id: 'i1' }, context } as never)) as any).qty)).toBe(4);
          await change({ qty: { by: -5, min: 0 } }, {}, { context });
        })).rejects.toMatchObject({ code: 'INCREMENT_OUT_OF_BOUNDS' });
        expect(Number((await stored()).qty)).toBe(10);
      });

      it("a driver transaction passed as the call's own option is the one it runs in, and no second one is opened", async () => {
        const beginTransaction = driver.beginTransaction.bind(driver);
        const transaction = await beginTransaction();
        let opened = 0;
        driver.beginTransaction = (...args) => { opened += 1; return beginTransaction(...args); };
        try {
          // The shelf has no parent to roll up to: a roll-up runs on another connection than this option's.
          await engine.update(SHELF, { id: 's1' }, { increment: { visits: { by: 1 } }, transaction } as never);
        } finally {
          driver.beginTransaction = beginTransaction;
          await driver.rollback(transaction);
        }
        expect(opened).toBe(0);
        expect(Number(((await engine.findOne(SHELF, { where: { id: 's1' } } as never)) as any).visits)).toBe(1);
      });

      it.skipIf(cell.id === 'sqlite')('a 4-byte float column of an old table answers 501 and changes nothing', async () => {
        await expect(change({ old: { by: 1 } }, { name: 'x' })).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
        expect(await stored()).toMatchObject({ name: 'Bolt', old: 20000000 });
      });

      it("the driver's 501 reaches the caller: the engine never reads the number and writes the sum itself", async () => {
        const { incrementById, update, updateMany } = driver;
        const other: string[] = [];
        driver.incrementById = async () => { throw Object.assign(new Error('not here'), { code: 'NOT_IMPLEMENTED', status: 501 }); };
        driver.update = (object, ...rest) => { if (object === ITEM) other.push('update'); return update.call(driver, object, ...rest); };
        driver.updateMany = (object, ...rest) => { if (object === ITEM) other.push('updateMany'); return updateMany.call(driver, object, ...rest); };
        try {
          await expect(change({ qty: { by: -3, min: 0 } }, { name: 'x' })).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501, message: 'not here' });
        } finally {
          Object.assign(driver, { incrementById, update, updateMany });
        }
        expect(other).toEqual([]);
        const after = await stored();
        expect([after.name, Number(after.qty)]).toEqual(['Bolt', 10]);
      });

      it.runIf(locked)('holds the row from the read to the end of the write, and sends the bound with the statement', async () => {
        const calls: string[] = [];
        const handles = new Set<unknown>();
        const findOne = driver.findOne.bind(driver);
        const incrementById = driver.incrementById.bind(driver);
        driver.findOne = (object, query, options) => {
          if (object === ITEM && options?.lockRows) {
            handles.add(options.transaction);
            calls.push(`lock ${options.transaction ? 'in transaction' : 'without'}`);
          }
          return findOne(object, query, options);
        };
        driver.incrementById = (object, id, asked, options) => {
          handles.add(options?.transaction);
          calls.push(`write ${JSON.stringify(asked.increment)} ${options?.transaction ? 'in transaction' : 'without'}`);
          return incrementById(object, id, asked, options);
        };
        try {
          await change({ qty: { by: -3, min: 0 } });
        } finally {
          driver.findOne = findOne;
          driver.incrementById = incrementById;
        }
        expect(calls).toEqual(['lock in transaction', 'write {"qty":{"by":-3,"min":0}} in transaction']);
        expect(handles.size, 'one transaction for both').toBe(1);
      });

      // Declared only where it applies: a skipped block inside a skipped cell gets
      // no outcome from vitest, and check-test-completeness counts it as missing.
      if (!locked) describe('with no lock to hold', () => {
        it('a number another process moved after the read refuses the write: 409 CONCURRENT_UPDATE, nothing written', async () => {
          // Past the engine, as a second server process writes.
          onBefore = async () => { await driver.update(ITEM, 'i1', { qty: 8 }); };
          await expect(change({ qty: { by: -3, min: 0 } }, { name: 'x' })).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
          onBefore = undefined;
          const after = await stored();
          expect([after.name, Number(after.qty)]).toEqual(['Bolt', 8]);
          await change({ qty: { by: -3, min: 0 } });
          expect(Number((await stored()).qty)).toBe(5);
        });

        it('a hook that throws gives its place free: the buyers behind it are served', async () => {
          let calls = 0;
          onBefore = () => { if (calls++ % 2 === 0) throw new Error('not today'); };
          const started = performance.now();
          const results = codes(await Promise.allSettled(Array.from({ length: 6 }, () => change({ qty: { by: -1, min: 0 } }))));
          expect(results.filter((c) => c === 'ok')).toHaveLength(3);
          expect(Number((await stored()).qty)).toBe(7);
          expect(performance.now() - started).toBeLessThan(5_000);
        });

        it('a hook that changes the same row by an amount does not wait for its own caller', async () => {
          onBefore = async (ctx) => {
            onBefore = undefined;
            await ctx.api.object(ITEM).update({ id: 'i1' }, { increment: { qty: { by: -1, min: 0 } } });
          };
          const started = performance.now();
          await expect(change({ qty: { by: -3, min: 0 } })).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
          expect(Number((await stored()).qty)).toBe(9);
          expect(performance.now() - started).toBeLessThan(5_000);
        });

        it('two rows changed crosswise from two hooks do not block each other', async () => {
          await engine.insert(ITEM, { id: 'i2', name: 'Nut', shelf: 's1', qty: 10 } as never);
          const other: Record<string, string> = { i1: 'i2', i2: 'i1' };
          let waiting = 0;
          let bothIn: () => void = () => {};
          const both = new Promise<void>((resolve) => { bothIn = resolve; });
          onBefore = async (ctx) => {
            // Only the two outer writes: each has its turn on its own row before either goes for the other's.
            if (ctx.input.data.name !== 'outer') return;
            if (++waiting === 2) bothIn();
            await both;
            await ctx.api.object(ITEM).update({ id: other[ctx.input.id] }, { increment: { price: { by: 1 } } }).catch(() => {});
          };
          for (const id of ['i1', 'i2']) await engine.update(ITEM, { id, price: 1 } as never);
          const started = performance.now();
          const results = codes(await Promise.allSettled(['i1', 'i2'].map((id) =>
            engine.update(ITEM, { id, name: 'outer' }, { increment: { qty: { by: -1, min: 0 } } } as never))));
          expect(performance.now() - started).toBeLessThan(5_000);
          expect(results).toEqual(['ok', 'ok']);
          for (const id of ['i1', 'i2']) expect([Number((await stored(id)).qty), Number((await stored(id)).price)]).toEqual([9, 2]);
        });

        it("in a transaction of the object's own datasource the row is locked after all, and rolled back with it", async () => {
          const transaction = await driver.beginTransaction();
          await change({ qty: { by: -3, min: 0 } }, {}, { context: { transaction } });
          await driver.rollback(transaction);
          expect(Number((await stored()).qty)).toBe(10);
        });
      });
    },
  );
}
