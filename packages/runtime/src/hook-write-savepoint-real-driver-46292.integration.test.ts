// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] `requireTransaction: 'savepoint'`: inside a transaction that is
 * already open, a write and all its hooks are undone together, and the caller
 * goes on. A real `ObjectQL` over a real `SqlDriver`; the PostgreSQL and MySQL
 * cells run where `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and are
 * named skips otherwise. What `true` gives is in
 * `hook-write-unit-real-driver-44854.integration.test.ts`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';

const ITEM = 'os46292_item';
const NOTE = 'os46292_note';
const PARENT = 'os46292_parent';
const TABLES = [ITEM, NOTE, PARENT];
const PACKAGE = 'com.objectstack.test.os46292';
/** Its own package: binding a package's hooks first drops the ones it registered. */
const METADATA = `${PACKAGE}.metadata`;
const QUIET = { debug() {}, info() {}, warn() {}, error() {} };
const REFUSED = 'refused by the hook';

type Config = ConstructorParameters<typeof SqlDriver>[0];

const CELLS: Array<{ label: string; env?: string; config: (dir: string) => Config }> = [
  {
    label: 'SQLite',
    config: (dir) => ({ client: 'better-sqlite3', connection: { filename: path.join(dir, 'unit.db') }, useNullAsDefault: true }),
  },
  { label: 'PostgreSQL', env: 'OS_TEST_POSTGRES_URL', config: () => ({ client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL }) },
  { label: 'MySQL', env: 'OS_TEST_MYSQL_URL', config: () => ({ client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL }) },
];

for (const cell of CELLS) {
  describe.skipIf(cell.env !== undefined && !process.env[cell.env])(
    `[ADR-0172] a hook that asks for a savepoint around its write, ${cell.label}${cell.env ? ` (${cell.env})` : ''}`,
    { timeout: 60_000 },
    () => {
      let dir: string;
      let driver: SqlDriver;
      /** What work left for the commit saw, in order. */
      let ran: string[] = [];

      /** An engine whose hooks on `ITEM` note every write, and refuse one that asks to be refused. */
      const boot = async (requireTransaction: boolean | 'savepoint' = 'savepoint', events = ['afterInsert', 'afterUpdate', 'afterDelete'], fields?: string[]) => {
        ran = [];
        const engine = new ObjectQL({ logger: QUIET } as never);
        engine.registerDriver(driver as never, true);
        await engine.init();
        const register = (name: string, fields: Record<string, unknown>) =>
          engine.registry.registerObject({ name, label: name, tenancy: { enabled: false }, fields: { title: { type: 'text' }, ...fields } } as never, PACKAGE);
        register(PARENT, { total: { type: 'summary', summaryOperations: { object: ITEM, field: 'amount', function: 'sum', relationshipField: 'parent' } } });
        register(ITEM, { amount: { type: 'number' }, counted: { type: 'number' }, parent: { type: 'lookup', reference: PARENT } });
        register(NOTE, {});
        bindHooksToEngine(engine, [{
          name: 'os46292_async', object: ITEM, events, async: true,
          handler: async (ctx: any) => { ran.push(`${ctx.event} ${titleOf(ctx)}`); },
        }] as never, { packageId: METADATA, logger: QUIET } as never);
        for (const event of events) {
          engine.registerHook(event, (async (ctx: any) => {
            await ctx.api.object(NOTE).insert({ title: titleOf(ctx) });
            if (titleOf(ctx).startsWith('bad')) throw new Error(REFUSED);
          }) as never, { object: ITEM, packageId: PACKAGE, requireTransaction, transactionFields: fields } as never);
        }
        return engine;
      };
      /** Work left for the commit is started after it and not awaited: give it the time, also to run where it must not. */
      const ranAtLast = async () => { await new Promise((resolve) => setTimeout(resolve, 50)); return ran; };
      const titleOf = (ctx: any): string => String(ctx.result?.title ?? ctx.previous?.title ?? ctx.input?.data?.title ?? '');
      const titles = async (table: string) => (await driver.find(table, {} as never)).map((row) => String(row.title)).sort();
      const stored = async () => [await titles(ITEM), await titles(NOTE)];
      const update = (engine: ObjectQL, id: string, title: string, context?: unknown) =>
        engine.update(ITEM, { title }, { where: { id }, ...(context ? { context } : {}) } as never);
      const seed = async (...names: string[]) => {
        for (const title of names) await driver.create(ITEM, { id: title, title });
      };

      beforeAll(async () => {
        dir = mkdtempSync(path.join(tmpdir(), 'os46292-'));
        driver = new SqlDriver(cell.config(dir));
        for (const table of TABLES) await driver.execute(`drop table if exists ${table}`);
        await (await boot()).syncSchemas();
      });
      beforeEach(async () => {
        await ranAtLast(); // What the case before left must not count here.
        for (const table of TABLES) await driver.deleteMany(table, { where: {} } as never);
      });
      afterAll(async () => {
        for (const table of TABLES) await driver.execute(`drop table if exists ${table}`).catch(() => {});
        await driver.disconnect();
        rmSync(dir, { recursive: true, force: true });
      });

      it.each([true, false])('each verb is undone with its hooks when the caller commits all the same (context passed: %s)', async (passed) => {
        await seed('kept', 'bad to delete');
        const engine = await boot();
        await engine.transaction(async (context: any) => {
          const options = passed ? { context } : {};
          await update(engine, 'kept', 'first', passed ? context : undefined);
          await expect(engine.insert(ITEM, { title: 'bad new' }, options as never)).rejects.toThrow(REFUSED);
          await expect(update(engine, 'kept', 'bad change', passed ? context : undefined)).rejects.toThrow(REFUSED);
          await expect(engine.delete(ITEM, { where: { id: 'bad to delete' }, ...options } as never)).rejects.toThrow(REFUSED);
          await engine.insert(ITEM, { title: 'last' }, options as never);
          expect(await ranAtLast(), 'nothing left for the commit runs before it').toEqual([]);
        });
        expect(await stored()).toEqual([['bad to delete', 'first', 'last'], ['first', 'last']]);
        expect(await ranAtLast()).toEqual(['afterUpdate first', 'afterInsert last']);
      });

      it('a caller that rolls back keeps nothing, and nothing left for the commit runs', async () => {
        await seed('kept');
        const engine = await boot();
        await expect(engine.transaction(async () => {
          await update(engine, 'kept', 'changed');
          throw new Error('the caller\'s own');
        })).rejects.toThrow('the caller\'s own');
        expect(await stored()).toEqual([['kept'], []]);
        expect(await ranAtLast()).toEqual([]);
      });

      it('`true` gets no such savepoint: the caller that commits stores the refused write', async () => {
        await seed('kept');
        const engine = await boot(true);
        await engine.transaction(async () => { await expect(update(engine, 'kept', 'bad change')).rejects.toThrow(REFUSED); });
        expect(await stored()).toEqual([['bad change'], ['bad change']]);
      });

      it('with no transaction open the write has its own, as with `true`', async () => {
        await seed('kept');
        const engine = await boot();
        await expect(update(engine, 'kept', 'bad change')).rejects.toThrow(REFUSED);
        expect(await stored()).toEqual([['kept'], []]);
        await update(engine, 'kept', 'good');
        expect(await stored()).toEqual([['good'], ['good']]);
        expect(await ranAtLast()).toEqual(['afterUpdate good']);
      });

      it('a transaction this engine did not open: undone the same, and what a stored write left runs at once', async () => {
        await seed('kept');
        const engine = await boot();
        const transaction = await driver.beginTransaction();
        try {
          await expect(update(engine, 'kept', 'bad change', { transaction })).rejects.toThrow(REFUSED);
          await update(engine, 'kept', 'good', { transaction });
          expect(await ranAtLast()).toEqual(['afterUpdate good']);
          await driver.commit(transaction);
        } finally {
          if (!(transaction as any).isCompleted()) await driver.rollback(transaction);
        }
        expect(await stored()).toEqual([['good'], ['good']]);
      });

      it('beside another transaction of this engine, the one the context names is the one written to', async () => {
        if (cell.label === 'SQLite') return; // One connection: no two transactions at once.
        await seed('kept');
        const engine = await boot();
        const named = await driver.beginTransaction();
        try {
          await engine.transaction(async () => {
            await engine.insert(ITEM, { title: 'ambient' });
            await expect(update(engine, 'kept', 'bad change', { transaction: named })).rejects.toThrow(REFUSED);
            await update(engine, 'kept', 'named', { transaction: named });
          });
          expect(await titles(ITEM)).toEqual(['ambient', 'kept']);
          await driver.commit(named);
        } finally {
          if (!(named as any).isCompleted()) await driver.rollback(named);
        }
        expect(await stored()).toEqual([['ambient', 'named'], ['ambient', 'named']]);
      });

      it('an update that a hook of another write makes: undone alone when that hook goes on', async () => {
        await seed('kept', 'bad');
        const engine = await boot();
        engine.registerHook('afterInsert', (async (ctx: any) => {
          await ctx.api.object(ITEM).update({ title: 'bad change' }, { where: { id: 'kept' } }).catch(() => {});
          await ctx.api.object(ITEM).update({ title: 'good change' }, { where: { id: 'bad' } });
        }) as never, { object: PARENT, packageId: PACKAGE });
        await engine.transaction(async () => { await engine.insert(PARENT, { title: 'p' }); });
        expect(await stored()).toEqual([['good change', 'kept'], ['good change']]);
        expect(await ranAtLast()).toEqual(['afterUpdate good change']);
      });

      it('writes made at once in one transaction do not take each other\'s savepoint', async () => {
        await seed('a', 'b', 'c', 'd');
        const engine = await boot();
        await engine.transaction(async () => {
          const ends = await Promise.allSettled(['a', 'b', 'c', 'd'].map((id, i) => update(engine, id, `${i % 2 ? 'bad' : 'good'} ${id}`)));
          expect(ends.map((end) => end.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'rejected']);
        });
        expect(await stored()).toEqual([['b', 'd', 'good a', 'good c'], ['good a', 'good c']]);
        expect((await ranAtLast()).sort()).toEqual(['afterUpdate good a', 'afterUpdate good c']);
      });

      it('a multi-record update is one write', async () => {
        await seed('a', 'b');
        const engine = await boot();
        await engine.transaction(async () => {
          await expect(engine.update(ITEM, { title: 'bad' }, { where: { id: { $in: ['a', 'b'] } }, multi: true } as never)).rejects.toThrow(REFUSED);
        });
        expect(await stored()).toEqual([['a', 'b'], []]);
      });

      describe('a list of updates', () => {
        const list = (engine: ObjectQL, ...pairs: Array<[string, string]>) =>
          engine.updateEach(ITEM, pairs.map(([id, title]) => ({ where: { id }, data: { title } })) as never);

        it('is undone as one inside a transaction, the entries before the refused one too', async () => {
          await seed('a', 'b', 'c');
          const engine = await boot();
          await engine.transaction(async () => {
            await update(engine, 'c', 'before');
            await expect(list(engine, ['a', 'good'], ['b', 'bad'])).rejects.toThrow(REFUSED);
            await update(engine, 'c', 'after');
          });
          expect(await stored()).toEqual([['a', 'after', 'b'], ['after', 'before']]);
          expect(await ranAtLast()).toEqual(['afterUpdate before', 'afterUpdate after']);
        });

        it('answers as before with no transaction open', async () => {
          await seed('a', 'b');
          const engine = await boot();
          await expect(list(engine, ['a', 'good'], ['b', 'bad'])).rejects.toThrow(REFUSED);
          expect(await stored()).toEqual([['a', 'b'], []]);
          expect(await list(engine, ['a', 'x'], ['b', 'y'])).toMatchObject({ changed: 2 });
          expect(await stored()).toEqual([['x', 'y'], ['x', 'y']]);
        });

        it.each([[true, true], [true, false], [false, true], [false, false]])('is undone as one also where a middleware catches the error of an entry (transaction open: %s, more than one entry: %s)', async (open, several) => {
          await seed('a', 'b', 'c');
          const engine = await boot(open ? 'savepoint' : false);
          let caught = 0;
          engine.registerMiddleware((async (_op: unknown, next: () => Promise<void>) => {
            await next().catch((error: Error) => { if (error.message !== REFUSED) throw error; caught += 1; });
          }) as never, { object: ITEM });
          const entries: Array<[string, string]> = several ? [['a', 'good'], ['b', 'bad'], ['c', 'later']] : [['b', 'bad']];
          const call = () => expect(list(engine, ...entries)).rejects.toThrow(REFUSED);
          await (open ? engine.transaction(call) : call());
          expect(caught).toBe(1);
          expect(await stored()).toEqual([['a', 'b', 'c'], []]);
          expect(await list(engine, ['a', 'x'], ['b', 'y'])).toMatchObject({ changed: 2 });
          expect(await stored()).toEqual([['c', 'x', 'y'], ['x', 'y']]);
        });

        it('opens one savepoint for the call and none for an entry', async () => {
          await seed('a', 'b', 'c');
          /** How many savepoints a list of three opens: the driver has one of its own around the statement. */
          const opened = async (engine: ObjectQL) => {
            // By name: knex reports a statement of a savepoint more than once.
            const names = new Set<string>();
            const count = ({ sql }: { sql: string }) => { if (/^savepoint/i.test(sql)) names.add(sql); };
            const { knex } = driver as any;
            knex.on('query', count);
            try {
              await engine.transaction(async () => { await list(engine, ['a', 'x'], ['b', 'y'], ['c', 'z']); });
            } finally { knex.off('query', count); }
            return names.size;
          };
          const before = await opened(await boot(true));
          expect(await opened(await boot())).toBe(before + 1);
        });
      });

      it('a roll-up of the undone write is undone with it', async () => {
        const engine = await boot();
        const parent: any = await engine.insert(PARENT, { title: 'p' });
        await engine.insert(ITEM, { title: 'one', amount: 1, parent: parent.id });
        await engine.transaction(async () => {
          await expect(engine.insert(ITEM, { title: 'bad', amount: 10, parent: parent.id })).rejects.toThrow(REFUSED);
          await engine.insert(ITEM, { title: 'two', amount: 2, parent: parent.id });
        });
        const [row] = await driver.find(PARENT, {} as never);
        expect(Number(row!.total)).toBe(3);
      });

      describe('in a batch that recomputes each total once', () => {
        /** What each update of the parent stored as its total, in order. */
        let totals: number[] = [];
        let parentId: unknown;
        const total = async () => Number((await driver.find(PARENT, {} as never))[0]!.total);

        /** One parent with the lines `a`, `b` and `c`, 1 each. An update of a line runs in a savepoint; one to `read …` reads the total first, one to `… bad` is refused. */
        const bootLines = async () => {
          const engine = await boot('savepoint', []);
          const parent: any = await engine.insert(PARENT, { title: 'p' });
          for (const id of ['a', 'b', 'c']) await engine.insert(ITEM, { id, title: id, amount: 1, parent: parent.id });
          parentId = parent.id;
          totals = [];
          engine.registerHook('afterUpdate', (async (ctx: any) => { totals.push(Number(ctx.result.total)); }) as never, { object: PARENT, packageId: PACKAGE });
          engine.registerHook('afterUpdate', (async (ctx: any) => {
            const title = String(ctx.input.data.title);
            if (title.startsWith('read')) await ctx.api.object(PARENT).findOne({ where: { id: parent.id } });
            if (title.startsWith('nest')) await expect(ctx.api.object(ITEM).update({ title: 'read bad' }, { where: { id: 'c' } })).rejects.toThrow(REFUSED);
            if (title.startsWith('pass')) await ctx.api.object(ITEM).update({ title: 'read' }, { where: { id: 'c' } });
            if (title.endsWith('bad')) throw new Error(REFUSED);
          }) as never, { object: ITEM, packageId: PACKAGE, requireTransaction: 'savepoint' });
          return engine;
        };
        const batch = (engine: ObjectQL, work: () => Promise<unknown>, readsCurrent = true) =>
          engine.transaction(async () => { await engine.deferSummaryRecompute(work, { readsCurrent }); });
        const line = (engine: ObjectQL, id: string, data: Record<string, unknown>) => engine.update(ITEM, data, { where: { id } } as never);

        it.each(['read bad', 'nest bad', 'pass bad', 'nest'])('a savepoint that is undone after a read of the total takes no other write\'s total with it (%s)', async (title) => {
          const engine = await bootLines();
          await batch(engine, async () => {
            await engine.insert(ITEM, { title: 'd', amount: 5, parent: parentId }); // In no savepoint: its total is owed.
            const next = line(engine, 'b', { title, amount: 7 });
            await (title.endsWith('bad') ? expect(next).rejects.toThrow(REFUSED) : next);
          });
          expect(await total()).toBe(title.endsWith('bad') ? 8 : 14);
        });

        it.each([false, true])('the total is written once for all the lines, and not for a refused one (reads are current: %s)', async (readsCurrent) => {
          const engine = await bootLines();
          await batch(engine, async () => {
            await line(engine, 'a', { title: 'a', amount: 5 });
            await expect(line(engine, 'b', { title: 'bad', amount: 7 })).rejects.toThrow(REFUSED);
            await line(engine, 'c', { title: 'c', amount: 9 });
          }, readsCurrent);
          expect(totals).toEqual([15]);
          expect(await total()).toBe(15);
        });

        it('only a refused line in it: no total is written', async () => {
          const engine = await bootLines();
          await batch(engine, () => expect(line(engine, 'a', { title: 'bad', amount: 7 })).rejects.toThrow(REFUSED));
          expect(totals).toEqual([]);
          expect(await total()).toBe(3);
        });

        it('a read after a line was saved in a savepoint finds the total with it', async () => {
          const engine = await bootLines();
          let read: unknown;
          await batch(engine, async () => {
            await line(engine, 'a', { title: 'a', amount: 5 });
            read = await engine.findOne(PARENT, { where: { id: parentId } } as never);
            await line(engine, 'b', { title: 'b', amount: 5 });
          });
          expect(Number((read as { total: unknown }).total)).toBe(7);
          expect(totals).toEqual([7, 11]);
        });

        it('lines saved at once, some refused', async () => {
          const engine = await bootLines();
          await batch(engine, () => Promise.all([
            line(engine, 'a', { title: 'read', amount: 5 }),
            expect(line(engine, 'b', { title: 'read bad', amount: 7 })).rejects.toThrow(REFUSED),
            line(engine, 'c', { title: 'c', amount: 9 }),
          ]));
          expect(await total()).toBe(15);
        });
      });

      it('is refused, with nothing written, where the open transaction takes no savepoint, on each verb', async () => {
        await seed('kept');
        const engine = await boot();
        const begin = driver.beginTransaction;
        driver.beginTransaction = (async (...args: Parameters<typeof begin>) => {
          const trx: any = await begin.apply(driver, args);
          Object.defineProperty(trx, 'transaction', { value: undefined });
          return trx;
        }) as typeof begin;
        try {
          await engine.transaction(async () => {
            for (const write of [
              () => engine.insert(ITEM, { title: 'new' }),
              () => update(engine, 'kept', 'changed'),
              () => engine.delete(ITEM, { where: { id: 'kept' } } as never),
              () => engine.updateEach(ITEM, [{ where: { id: 'kept' }, data: { title: 'changed' } }] as never),
            ]) await expect(write()).rejects.toMatchObject({ code: 'ERR_TRANSACTION_UNSUPPORTED', message: expect.stringContaining('savepoint') });
          });
        } finally { driver.beginTransaction = begin; }
        expect(await stored()).toEqual([['kept'], []]);
        expect(await ranAtLast()).toEqual([]);
      });

      describe('a hook that names fields asks for the updates that carry one', () => {
        const FIELD = 'amount';
        const bootFor = () => boot('savepoint', ['afterUpdate'], [FIELD]);
        /** How many transactions and savepoints `work` opens. */
        const opened = async (work: () => Promise<unknown>) => {
          const names = new Set<string>();
          const count = ({ sql, __knexUid: uid }: { sql: string; __knexUid: string }) => { if (/^(begin|savepoint)/i.test(sql)) names.add(`${uid} ${sql}`); };
          const { knex } = driver as any;
          knex.on('query', count);
          try { await work(); } finally { knex.off('query', count); }
          return names.size;
        };
        const change = (engine: ObjectQL, id: string, data: Record<string, unknown>, context?: unknown) =>
          engine.update(ITEM, data, { where: { id }, ...(context ? { context } : {}) } as never);

        it('an update that carries none opens no unit around the hook, and the hook runs all the same', async () => {
          await seed('a');
          const engine = await bootFor();
          // [#47837] The one is the engine's own: the record read again with its statement, committed before the hook runs.
          expect(await opened(() => change(engine, 'a', { title: 'b' }))).toBe(1);
          expect(await stored()).toEqual([['b'], ['b']]);
          await expect(change(engine, 'a', { title: 'bad' })).rejects.toThrow(REFUSED);
          expect(await titles(ITEM), 'stored before the hook ran').toEqual(['bad']);
        });

        it('one that carries it is undone alone, with a transaction open and with none, also where the value is the same', async () => {
          await seed('a');
          const engine = await bootFor();
          await expect(change(engine, 'a', { title: 'bad', [FIELD]: null })).rejects.toThrow(REFUSED);
          await engine.transaction(async () => {
            await expect(change(engine, 'a', { title: 'bad', [FIELD]: 1 })).rejects.toThrow(REFUSED);
            await expect(engine.update(ITEM, { title: 'bad', [FIELD]: 1 }, { where: { title: 'a' }, multi: true } as never)).rejects.toThrow(REFUSED);
          });
          expect(await stored()).toEqual([['a'], []]);
        });

        it('one entry of a list that carries it covers the list', async () => {
          await seed('a', 'b');
          const engine = await bootFor();
          await engine.transaction(async () => {
            await expect(engine.updateEach(ITEM, [
              { where: { id: 'a' }, data: { title: 'good', [FIELD]: 1 } }, { where: { id: 'b' }, data: { title: 'bad' } },
            ] as never)).rejects.toThrow(REFUSED);
          });
          expect(await stored()).toEqual([['a', 'b'], []]);
        });

        it('in a transaction that is not the ambient one every update asks', async () => {
          await seed('a');
          const engine = await bootFor();
          const transaction = await driver.beginTransaction();
          try {
            await expect(change(engine, 'a', { title: 'bad' }, { transaction })).rejects.toThrow(REFUSED);
            await driver.commit(transaction);
          } finally { if (!(transaction as any).isCompleted()) await driver.rollback(transaction); }
          expect(await stored()).toEqual([['a'], []]);
        });

        it('and so does every update that a hook of one there makes', async () => {
          await seed('a', 'b');
          const engine = await bootFor();
          const caught: unknown[] = [];
          engine.registerHook('afterUpdate', (async (ctx: any) => {
            if (titleOf(ctx) !== 'first') return;
            await ctx.api.object(ITEM).update({ id: 'b', title: 'bad' }).catch((error: unknown) => { caught.push(error); });
          }) as never, { object: ITEM, packageId: PACKAGE, priority: 900 } as never);
          const transaction = await driver.beginTransaction();
          try {
            await change(engine, 'a', { title: 'first' }, { transaction });
            await driver.commit(transaction);
          } finally { if (!(transaction as any).isCompleted()) await driver.rollback(transaction); }
          expect(caught).toEqual([expect.objectContaining({ message: REFUSED })]);
          expect(await stored()).toEqual([['b', 'first'], ['first']]);
        });

        it.each([3, 501])('an update by predicate that carries it leaves a row alone that came to match since it was read, beside %i others', async (count) => {
          await driver.bulkCreate(ITEM, Array.from({ length: count }, (_, i) => ({ id: `r${i}`, title: 'a' })) as never);
          const engine = await bootFor();
          let added = false;
          engine.registerHook('beforeUpdate', (async (ctx: any) => {
            if (added) return;
            added = true;
            await ctx.api.object(ITEM).insert({ id: 'late', title: 'a' });
          }) as never, { object: ITEM, packageId: PACKAGE } as never);
          await engine.update(ITEM, { title: 'moved', [FIELD]: 1 }, { where: { title: 'a' }, multi: true } as never);
          // One written without its hooks would be one that nothing followed.
          const [items, notes] = await stored();
          expect(items).toEqual(['a', ...Array.from({ length: count }, () => 'moved')]);
          expect(notes).toHaveLength(count);
        });

        /** A `beforeUpdate` hook that adds the field to an update. */
        const adds = (async (ctx: any) => { ctx.input.data[FIELD] = 7; }) as never;

        /** The exits of an update: how `work` on the record `a` leaves the engine. */
        const EXITS: Array<[string, (engine: ObjectQL, data: Record<string, unknown>) => Promise<unknown>]> = [
          ['by id', (engine, data) => change(engine, 'a', data)],
          ['by predicate', (engine, data) => engine.update(ITEM, data, { where: { title: 'a' }, multi: true } as never)],
          ['entries of a list, written together', (engine, data) => engine.updateEach(ITEM,
            [{ where: { id: 'b' }, data: { title: 'b2' } }, { where: { id: 'a' }, data }] as never)],
          ['an entry of a list, on its own', (engine, data) => engine.updateEach(ITEM, [{ where: { id: 'a' }, data }] as never)],
        ];
        const ADDERS: Array<[string, (engine: ObjectQL) => void]> = [
          ['a hook in code', (engine) => engine.registerHook('beforeUpdate', adds, { object: ITEM, packageId: `${PACKAGE}.adds` })],
          ['a middleware', (engine) => engine.registerMiddleware((async (op: any, next: () => Promise<void>) => {
            if (op.operation === 'update') op.data = { ...op.data, [FIELD]: 7 };
            await next();
          }) as never, { object: ITEM })],
        ];
        const refused = {
          code: 'ERR_TRANSACTION_UNSUPPORTED',
          message: expect.stringContaining(`was refused before the record was written: its data carries '${FIELD}'`),
        };

        describe.each(ADDERS)('%s that adds the field', (_who, add) => {
          it.each(EXITS)('%s: refused with the record unchanged, served once a hook asks for every update', async (_exit, work) => {
            await seed('a', 'b');
            const engine = await bootFor();
            add(engine);
            // A list with no transaction open has one of its own, and is undone in it as a whole.
            const ownTransaction = _exit.includes('list');
            if (!ownTransaction) await expect(work(engine, { title: 'x' })).rejects.toMatchObject(refused);
            await engine.transaction(async () => { await expect(work(engine, { title: 'x' })).rejects.toMatchObject(refused); });
            // An entry that went alone is stored before the next one is judged, as any refusal in a caller's transaction finds it.
            expect(await titles(ITEM)).toContain('a');

            engine.registerHook('beforeUpdate', (async () => {}) as never, { object: ITEM, packageId: PACKAGE, requireTransaction: 'savepoint' } as never);
            await engine.transaction(async () => { await expect(work(engine, { title: 'bad' })).rejects.toThrow(REFUSED); });
            expect(await titles(ITEM)).toContain('a');
            await work(engine, { title: 'x' });
            const [row] = await driver.find(ITEM, { where: { id: 'a' } } as never);
            expect([row!.title, Number(row!.amount)]).toEqual(['x', 7]);
          });
        });

        it('is judged on what the driver would get: a field taken out again is not refused', async () => {
          await seed('a');
          const engine = await bootFor();
          engine.registerHook('beforeUpdate', adds, { object: ITEM, packageId: PACKAGE, priority: 1 });
          engine.registerHook('beforeUpdate', (async (ctx: any) => { delete ctx.input.data[FIELD]; }) as never, { object: ITEM, packageId: PACKAGE, priority: 2 });
          await change(engine, 'a', { title: 'x' });
          expect(await stored()).toEqual([['x'], ['x']]);
        });

        it('a list with a transaction of its own takes the field that a hook adds', async () => {
          await seed('a', 'b');
          const engine = await bootFor();
          ADDERS[0]![1](engine);
          await engine.updateEach(ITEM, [{ where: { id: 'a' }, data: { title: 'x' } }, { where: { id: 'b' }, data: { title: 'y' } }] as never);
          expect(await stored()).toEqual([['x', 'y'], ['x', 'y']]);
        });

        it('a stored expression on the field is refused as late, and served by a hook that names no field', async () => {
          await seed('a');
          const computed = async (fields?: string[]) => {
            const engine = await boot('savepoint', ['afterUpdate'], fields);
            engine.registry.registerObject({ name: ITEM, label: ITEM, tenancy: { enabled: false }, fields: {
              title: { type: 'text' }, parent: { type: 'text' },
              amount: { type: 'number', expression: { dialect: 'cel', source: 'size(record.title)' } },
            } } as never, PACKAGE);
            return engine;
          };
          await expect(change(await computed([FIELD]), 'a', { title: 'xy' })).rejects.toMatchObject(refused);
          expect(await stored()).toEqual([['a'], []]);
          const engine = await computed();
          await expect(change(engine, 'a', { title: 'bad' })).rejects.toThrow(REFUSED);
          await change(engine, 'a', { title: 'xy' });
          const [row] = await driver.find(ITEM, {} as never);
          expect([row!.title, Number(row!.amount)]).toEqual(['xy', 2]);
        });

        /** Every update of the object in a transaction that a middleware opens, and commits also after a refused update. */
        const updatesInTransactionOfMiddleware = (engine: any, caught: unknown[]) => engine.registerMiddleware((async (op: any, next: () => Promise<void>) => {
          if (op.operation !== 'update') return next();
          await engine.transaction(async () => { await next().catch((error: unknown) => { caught.push(error); }); });
        }) as never, { object: ITEM });

        it.each(['by id', 'by predicate'])('an update runs in a savepoint of a transaction that a middleware opened after the update began, %s', async (how) => {
          await seed('a');
          const engine = await bootFor();
          bindHooksToEngine(engine, [{ name: 'os46292_adds', object: ITEM, events: ['beforeUpdate'], handler: adds }] as never,
            { packageId: `${PACKAGE}.adds`, logger: QUIET } as never);
          const caught: unknown[] = [];
          updatesInTransactionOfMiddleware(engine, caught);
          const save = (title: string) => engine.update(ITEM, { title }, (how === 'by predicate' ? { where: { title: 'a' }, multi: true } : { where: { id: 'a' } }) as never);
          await save('bad');
          expect(caught).toEqual([expect.objectContaining({ message: REFUSED })]);
          expect(await stored()).toEqual([['a'], []]);
          await save('good');
          expect(caught).toHaveLength(1);
          expect(await stored()).toEqual([['good'], ['good']]);
        });

        it('a field added by a hook in code is refused in such a transaction, also where an increment opens a unit of its own without one', async () => {
          await driver.create(ITEM, { id: 'a', title: 'a', counted: 1 });
          const engine = await bootFor();
          engine.registerHook('beforeUpdate', adds, { object: ITEM, packageId: `${PACKAGE}.adds` });
          const save = (title: string) => engine.update(ITEM, { title }, { where: { id: 'a' }, increment: { counted: { by: 1 } } } as never);
          await save('good');
          expect(await stored()).toEqual([['good'], ['good']]);
          const caught: unknown[] = [];
          updatesInTransactionOfMiddleware(engine, caught);
          await save('late');
          expect(caught).toEqual([expect.objectContaining({ code: 'ERR_TRANSACTION_UNSUPPORTED' })]);
          expect(await stored()).toEqual([['good'], ['good']]);
        });

        it('a hook from metadata that adds the field is covered, with a transaction open and with none', async () => {
          await seed('a');
          const engine = await bootFor();
          bindHooksToEngine(engine, [{ name: 'os46292_adds', object: ITEM, events: ['beforeUpdate'], handler: adds }] as never,
            { packageId: `${PACKAGE}.adds`, logger: QUIET } as never);
          await expect(change(engine, 'a', { title: 'bad' })).rejects.toThrow(REFUSED);
          await engine.transaction(async () => {
            await expect(change(engine, 'a', { title: 'bad' })).rejects.toThrow(REFUSED);
            await change(engine, 'a', { title: 'good' });
          });
          expect(await stored()).toEqual([['good'], ['good']]);
          const [row] = await driver.find(ITEM, {} as never);
          expect(Number(row!.amount)).toBe(7);
        });
      });
    },
  );
}
