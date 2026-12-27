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
        register(ITEM, { amount: { type: 'number' }, parent: { type: 'lookup', reference: PARENT } });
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

        it('an update that carries none opens nothing, and the hook runs all the same', async () => {
          await seed('a');
          const engine = await bootFor();
          expect(await opened(() => change(engine, 'a', { title: 'b' }))).toBe(0);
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

        /** A `beforeUpdate` hook that adds the field to an update. */
        const adds = (async (ctx: any) => { ctx.input.data[FIELD] = 7; }) as never;

        it('a hook in code that adds the field: refused with the record unchanged, served where it asks itself', async () => {
          await seed('a', 'b');
          const engine = await bootFor();
          engine.registerHook('beforeUpdate', adds, { object: ITEM, packageId: `${PACKAGE}.adds` });
          const refused = { code: 'ERR_TRANSACTION_UNSUPPORTED', message: expect.stringContaining(`set '${FIELD}' during the save`) };
          await expect(change(engine, 'a', { title: 'x' })).rejects.toMatchObject(refused);
          await expect(engine.update(ITEM, { title: 'x' }, { where: { title: 'a' }, multi: true } as never)).rejects.toMatchObject(refused);
          await engine.transaction(async () => { await expect(change(engine, 'a', { title: 'x' })).rejects.toMatchObject(refused); });
          expect(await stored()).toEqual([['a', 'b'], []]);
          // A list in a transaction of its own is undone as a whole, so nothing is refused there.
          await engine.updateEach(ITEM, [{ where: { id: 'b' }, data: { title: 'c' } }] as never);
          engine.unregisterHooksByPackage(`${PACKAGE}.adds`);
          engine.registerHook('beforeUpdate', adds, { object: ITEM, packageId: `${PACKAGE}.adds`, requireTransaction: 'savepoint' } as never);
          await change(engine, 'a', { title: 'x' });
          await engine.transaction(async () => { await expect(change(engine, 'a', { title: 'bad' })).rejects.toThrow(REFUSED); });
          expect(await stored()).toEqual([['c', 'x'], ['c', 'x']]);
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
