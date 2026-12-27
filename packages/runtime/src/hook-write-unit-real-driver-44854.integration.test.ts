// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44854] A hook registered in code asks for the transaction of its write
 * (`requireTransaction`): a real `ObjectQL` over a real `SqlDriver`.
 *
 * The SQLite cell is a file, so two connections exist there too. The PostgreSQL
 * and MySQL cells run where `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set
 * and are named skips otherwise. CI runs the PostgreSQL rule the savepoint rests
 * on in driver-sql's `sql-driver-44854-caught-refusal.test.ts`.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';

const ITEM = 'os44854_item';
const NOTE = 'os44854_note';
const PLAIN = 'os44854_plain';
const TABLES = [ITEM, NOTE, PLAIN];
const PACKAGE = 'com.objectstack.test.os44854';
/** Its own package: binding a package's hooks first drops the ones it registered. */
const METADATA = `${PACKAGE}.metadata`;
const EVENTS = ['afterInsert', 'afterUpdate', 'afterDelete'] as const;

type Config = ConstructorParameters<typeof SqlDriver>[0];
type Hook = (ctx: any) => unknown;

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
    `[#44854] a hook that asks for its write's transaction, ${cell.label}${cell.env ? ` (${cell.env})` : ''}`,
    { timeout: 60_000 },
    () => {
      let dir: string;
      let driver: SqlDriver;
      /** Another server: its own connection, no hooks. */
      let other: SqlDriver;
      let begun = 0;
      let errors: string[] = [];
      const engines: ObjectQL[] = [];

      const newEngine = async () => {
        errors = [];
        const logger = { debug() {}, info() {}, warn() {}, error: (message: string) => void errors.push(message) };
        const engine = new ObjectQL({ logger } as never);
        engine.registerDriver(driver as never, true);
        await engine.init();
        for (const name of TABLES) {
          engine.registry.registerObject({
            name, label: name, tenancy: { enabled: false },
            fields: { title: { type: 'text' }, slug: { type: 'text', maxLength: 60, unique: true } },
          } as never, PACKAGE);
        }
        engines.push(engine);
        return engine;
      };
      const ask = (engine: ObjectQL, event: string, hook: Hook) =>
        engine.registerHook(event, hook as never, { object: ITEM, packageId: PACKAGE, requireTransaction: true });
      const titles = async (on: SqlDriver, table: string) =>
        (await on.find(table, {} as never)).map((row) => String(row.title)).sort();
      const note = (ctx: any, title: string, slug?: string) => ctx.api.object(NOTE).insert({ title, ...(slug ? { slug } : {}) });
      const seed = async (...names: string[]) => {
        for (const title of names) await driver.create(ITEM, { id: title, title });
      };

      beforeAll(async () => {
        dir = mkdtempSync(path.join(tmpdir(), 'os44854-'));
        driver = new SqlDriver(cell.config(dir));
        other = new SqlDriver(cell.config(dir));
        for (const table of TABLES) await driver.execute(`drop table if exists ${table}`);
        const engine = await newEngine();
        await engine.syncSchemas();
        const begin = driver.beginTransaction.bind(driver);
        driver.beginTransaction = ((...args: Parameters<typeof begin>) => { begun++; return begin(...args); }) as typeof begin;
      });
      beforeEach(async () => {
        for (const table of TABLES) await driver.deleteMany(table, { where: {} } as never);
        begun = 0;
      });
      afterEach(() => { engines.length = 0; });
      afterAll(async () => {
        for (const table of TABLES) await driver.execute(`drop table if exists ${table}`).catch(() => {});
        await driver.disconnect();
        await other.disconnect();
        rmSync(dir, { recursive: true, force: true });
      });

      it('a hook that throws leaves neither the write nor what a hook wrote, on every verb', async () => {
        await seed('kept');
        const engine = await newEngine();
        for (const event of EVENTS) ask(engine, event, async (ctx) => { await note(ctx, event); throw new Error('refused by the hook'); });
        await expect(engine.insert(ITEM, { title: 'new' })).rejects.toThrow('refused by the hook');
        await expect(engine.update(ITEM, { title: 'changed' }, { where: { id: 'kept' } } as never)).rejects.toThrow('refused by the hook');
        await expect(engine.delete(ITEM, { where: { id: 'kept' } } as never)).rejects.toThrow('refused by the hook');
        expect(await titles(driver, ITEM)).toEqual(['kept']);
        expect(await titles(driver, NOTE)).toEqual([]);
        expect(begun).toBe(3);
      });

      it('another connection sees neither the write nor the hook\'s before the hook returned, and both after', async () => {
        await seed('old', 'gone');
        const engine = await newEngine();
        let reached!: () => void;
        let go!: () => void;
        const pause = () => {
          const at = new Promise<void>((resolve) => { reached = resolve; });
          const until = new Promise<void>((resolve) => { go = resolve; });
          return { at, until };
        };
        let gate = pause();
        for (const event of EVENTS) {
          ask(engine, event, async (ctx) => { await note(ctx, event); reached(); await gate.until; });
        }
        const steps: Array<{ write: () => Promise<unknown>; before: string[]; after: string[]; event: string }> = [
          { event: 'afterInsert', write: () => engine.insert(ITEM, { title: 'new' }), before: ['gone', 'old'], after: ['gone', 'new', 'old'] },
          { event: 'afterUpdate', write: () => engine.update(ITEM, { title: 'older' }, { where: { id: 'old' } } as never), before: ['gone', 'new', 'old'], after: ['gone', 'new', 'older'] },
          { event: 'afterDelete', write: () => engine.delete(ITEM, { where: { id: 'gone' } } as never), before: ['gone', 'new', 'older'], after: ['new', 'older'] },
        ];
        for (const { event, write, before, after } of steps) {
          gate = pause();
          const writing = write();
          await gate.at;
          const seen = [await titles(other, ITEM), (await titles(other, NOTE)).includes(event)];
          go();
          await writing;
          expect(seen).toEqual([before, false]);
          expect(await titles(other, ITEM)).toEqual(after);
          expect(await titles(other, NOTE)).toContain(event);
        }
      });

      it('lists, conditions and cascading verbs: one transaction for the call, undone as a whole', async () => {
        await seed('a', 'b');
        const engine = await newEngine();
        let calls = 0;
        let refuseAt = 2;
        for (const event of EVENTS) {
          ask(engine, event, async (ctx) => { await note(ctx, `${event} ${++calls}`); if (calls === refuseAt) throw new Error('refused by the hook'); });
        }
        const doors: Record<string, () => Promise<unknown>> = {
          'insert of a list': () => engine.insert(ITEM, [{ title: 'x' }, { title: 'y' }]),
          insertMany: () => engine.insertMany(ITEM, [{ title: 'x' }, { title: 'y' }]),
          'update by condition': () => engine.update(ITEM, { title: 'z' }, { where: { id: { $in: ['a', 'b'] } }, multi: true } as never),
          'delete by condition': () => engine.delete(ITEM, { where: { id: { $in: ['a', 'b'] } }, multi: true } as never),
        };
        for (const [door, write] of Object.entries(doors)) {
          calls = 0;
          begun = 0;
          await expect(write(), door).rejects.toThrow('refused by the hook');
          expect([begun, await titles(driver, ITEM), await titles(driver, NOTE)], door).toEqual([1, ['a', 'b'], []]);
        }
        refuseAt = -1;
        for (const [door, write] of Object.entries(doors)) {
          begun = 0;
          await write();
          expect(begun, door).toBe(1);
        }
        expect(await titles(driver, NOTE)).toHaveLength(2 + 2 + 2 + 2);
      });

      it('joins the transaction the caller opened, and is undone with it', async () => {
        const engine = await newEngine();
        ask(engine, 'afterInsert', (ctx) => note(ctx, 'from the hook'));
        await expect(engine.transaction(async (context: any) => {
          await engine.insert(ITEM, { title: 'threaded' }, { context } as never);
          await engine.insert(ITEM, { title: 'ambient' });
          throw new Error('the caller\'s own');
        })).rejects.toThrow('the caller\'s own');
        expect(begun).toBe(1);
        expect([await titles(driver, ITEM), await titles(driver, NOTE)]).toEqual([[], []]);
        await engine.transaction((context: any) => engine.insert(ITEM, { title: 'kept' }, { context } as never));
        expect(begun).toBe(2);
        expect([await titles(driver, ITEM), await titles(driver, NOTE)]).toEqual([['kept'], ['from the hook']]);
      });

      it('a write that does not ask opens none: another object, another verb, a hook without the option', async () => {
        const engine = await newEngine();
        ask(engine, 'afterInsert', () => {});
        engine.registerHook('afterInsert', async () => {}, { object: PLAIN, packageId: PACKAGE });
        const plain: any = await engine.insert(PLAIN, { title: 'p' });
        await engine.update(PLAIN, { title: 'q' }, { where: { id: plain.id } } as never);
        expect(begun).toBe(0);
        const item: any = await engine.insert(ITEM, { title: 'i' });
        expect(begun).toBe(1);
        await engine.update(ITEM, { title: 'j' }, { where: { id: item.id } } as never);
        expect(begun).toBe(1);
      });

      it('holds under skipAutomations, which leaves code hooks running', async () => {
        const engine = await newEngine();
        ask(engine, 'afterInsert', async (ctx) => { await note(ctx, 'n'); throw new Error('refused by the hook'); });
        await expect(engine.insert(ITEM, { title: 'x' }, { context: { isSystem: true, skipAutomations: true } } as never)).rejects.toThrow('refused by the hook');
        expect([begun, await titles(driver, ITEM), await titles(driver, NOTE)]).toEqual([1, [], []]);
      });

      // On PostgreSQL a refused statement ends the transaction, so without a
      // savepoint per hook the COMMIT stores nothing.
      it('a hook that catches a refused statement does not cost the write', async () => {
        const engine = await newEngine();
        await driver.create(NOTE, { id: 'taken', title: 'taken', slug: 'taken' });
        const careless = async (ctx: any, title: string) => {
          await note(ctx, title);
          await note(ctx, 'refused', 'taken').catch(() => {});
        };
        const logger = { debug() {}, info() {}, warn() {}, error() {} };
        engine.registerHook('beforeInsert', (ctx) => careless(ctx, 'code, before'), { object: ITEM, packageId: PACKAGE });
        engine.registerHook('afterInsert', (ctx) => careless(ctx, 'code, after'), { object: ITEM, packageId: PACKAGE });
        bindHooksToEngine(engine, [{
          name: 'os44854_logs', object: ITEM, events: ['afterInsert'], onError: 'log',
          handler: (ctx: any) => note(ctx, 'metadata', 'taken'),
        }] as never, { packageId: METADATA, logger } as never);
        ask(engine, 'afterInsert', (ctx) => note(ctx, 'asked'));
        await engine.insert(ITEM, { title: 'kept' });
        expect(begun).toBe(1);
        expect(await titles(other, ITEM)).toEqual(['kept']);
        const undone = cell.label === 'PostgreSQL';
        expect(await titles(other, NOTE)).toEqual(undone ? ['asked', 'taken'] : ['asked', 'code, after', 'code, before', 'taken']);
        expect(errors.filter((line) => line.includes('is NOT stored'))).toHaveLength(undone ? 3 : 0);
      });

      // [#45836] knex stops waiting for the answer to a ROLLBACK TO after 5 s.
      it.skipIf(cell.label !== 'PostgreSQL')('when the undoing of a hook\'s part is not confirmed, nothing of the write is stored', async () => {
        const engine = await newEngine();
        await driver.create(NOTE, { id: 'taken', title: 'taken', slug: 'taken' });
        ask(engine, 'afterInsert', async (ctx) => {
          await note(ctx, 'the hook\'s part');
          await note(ctx, 'refused', 'taken').catch(() => {});
        });
        let giveAnswer!: () => void;
        const late = new Promise<void>((resolve) => { giveAnswer = resolve; });
        const dialect = (driver as any).knex.client.constructor.prototype;
        const send = dialect._query;
        const answers = vi.spyOn(dialect, '_query').mockImplementation(async function (this: unknown, connection: unknown, query: any) {
          const answer = await send.call(this, connection, query);
          if (/^rollback to/i.test(query.sql)) await late;
          return answer;
        });
        const wait = globalThis.setTimeout;
        const timers = vi.spyOn(globalThis, 'setTimeout')
          .mockImplementation(((run: () => void, ms?: number) => wait(run, ms === 5_000 ? 20 : ms)) as never);
        try {
          await expect(engine.insert(ITEM, { title: 'x' })).rejects.toThrow();
        } finally {
          giveAnswer();
          timers.mockRestore();
          answers.mockRestore();
        }
        expect([await titles(other, ITEM), await titles(other, NOTE)]).toEqual([[], ['taken']]);
        expect(errors.filter((line) => line.includes('is NOT stored'))).toEqual([]);
        await engine.insert(ITEM, { title: 'y' });
        expect(await titles(other, ITEM)).toEqual(['y']);
      });

      // MySQL undoes the whole transaction of a deadlock's victim, savepoints
      // included, so a hook that catches the deadlock cannot save the write.
      it.skipIf(cell.label !== 'MySQL')('a hook that catches a deadlock does cost the write, and nothing of it is stored', async () => {
        const engine = await newEngine();
        for (const id of ['one', 'two']) await driver.create(NOTE, { id, title: id });
        const touch = (ctx: any, id: string) => ctx.api.object(NOTE).update({ title: `${id} by the hook` }, { where: { id } });
        engine.registerHook('beforeInsert', (ctx: any) => note(ctx, 'before the deadlock'), { object: ITEM, packageId: PACKAGE });
        let met: unknown;
        ask(engine, 'afterInsert', async (ctx) => {
          await touch(ctx, 'one');
          // The other side writes more rows, so MySQL picks this one as the victim.
          const side = await other.beginTransaction();
          for (let i = 0; i < 40; i++) await other.create(PLAIN, { title: `heavy ${i}` }, { transaction: side } as never);
          await other.update(NOTE, 'two', { title: 'two by the other' }, { transaction: side } as never);
          const waits = other.update(NOTE, 'one', { title: 'one by the other' }, { transaction: side } as never);
          await new Promise((resolve) => setTimeout(resolve, 300));
          met = await touch(ctx, 'two').then(() => undefined, (error: unknown) => error);
          await waits;
          await other.commit(side);
          await note(ctx, 'after the deadlock').catch(() => {});
        });
        await expect(engine.insert(ITEM, { title: 'x' })).rejects.toThrow();
        expect(met).toBeDefined();
        expect(await titles(driver, ITEM)).toEqual([]);
        expect(await titles(driver, NOTE)).toEqual(['one by the other', 'two by the other']);
        expect(errors.filter((line) => line.includes('is NOT stored'))).toEqual([]);
      });

      // [#46095] The hook's first statement opens its savepoint.
      describe('the savepoints of a list of 200 with five hooks', () => {
        const rows = Array.from({ length: 200 }, (_, i) => ({ title: `t${i}` }));
        /** How many savepoint steps `work` sent, by their first word. */
        const steps = async (work: () => Promise<unknown>) => {
          const sent: Record<string, number> = {};
          const count = ({ sql }: { sql: string }) => {
            const word = /^(savepoint|release|rollback to)\b/i.exec(sql)?.[1]?.toLowerCase();
            if (word) sent[word] = (sent[word] ?? 0) + 1;
          };
          const { knex } = driver as any;
          knex.on('query', count);
          try { await work(); } finally { knex.off('query', count); }
          return sent;
        };
        const withHooks = async (last: Hook) => {
          const engine = await newEngine();
          for (let i = 0; i < 4; i++) ask(engine, 'afterInsert', async () => {});
          ask(engine, 'afterInsert', last);
          return engine;
        };

        it('none when no hook sends anything', async () => {
          const engine = await withHooks(async () => {});
          expect(await steps(() => engine.insert(ITEM, rows))).toEqual({});
          expect(begun).toBe(1);
          expect(await titles(other, ITEM)).toHaveLength(200);
        });

        it('one per record when one hook writes a row, or two at once', async () => {
          const one = await withHooks((ctx) => note(ctx, ctx.result.title));
          expect(await steps(() => one.insert(ITEM, rows))).toEqual({ savepoint: 200, release: 200 });
          expect(await titles(other, NOTE)).toHaveLength(200);
          const two = await withHooks((ctx) => Promise.all([note(ctx, 'a'), note(ctx, 'b')]));
          expect(await steps(() => two.insert(ITEM, rows))).toEqual({ savepoint: 200, release: 200 });
          expect(await titles(other, NOTE)).toHaveLength(600);
        });

        it('a hook whose first statement is refused leaves what earlier hooks wrote, and the write', async () => {
          await driver.create(NOTE, { id: 'taken', title: 'taken', slug: 'taken' });
          const engine = await newEngine();
          ask(engine, 'afterInsert', (ctx) => note(ctx, 'earlier'));
          ask(engine, 'afterInsert', (ctx) => note(ctx, 'refused', 'taken').catch(() => {}));
          ask(engine, 'afterInsert', (ctx) => note(ctx, 'later'));
          const undone = cell.label === 'PostgreSQL';
          expect(await steps(() => engine.insert(ITEM, { title: 'kept' }))).toEqual(undone ? { savepoint: 3, release: 2, 'rollback to': 1 } : { savepoint: 3, release: 3 });
          expect([await titles(other, ITEM), await titles(other, NOTE)]).toEqual([['kept'], ['earlier', 'later', 'taken']]);
        });
      });

      it('writes a hook makes at once, each with hooks of its own, all belong to the transaction', async () => {
        const engine = await newEngine();
        let fail = false;
        engine.registerHook('afterInsert', async (ctx: any) => {
          await ctx.api.object(PLAIN).insert({ title: `for ${ctx.result.title}` });
        }, { object: NOTE, packageId: PACKAGE });
        ask(engine, 'afterInsert', async (ctx) => {
          await Promise.all(['1', '2', '3', '4'].map((n) => note(ctx, n)));
          if (fail) throw new Error('refused by the hook');
        });
        await engine.insert(ITEM, { title: 'x' });
        expect(begun).toBe(1);
        expect([await titles(driver, NOTE), await titles(driver, PLAIN)]).toEqual([['1', '2', '3', '4'], ['for 1', 'for 2', 'for 3', 'for 4']]);
        fail = true;
        await expect(engine.insert(ITEM, { title: 'y' })).rejects.toThrow('refused by the hook');
        expect([await titles(driver, ITEM), (await titles(driver, NOTE)).length, (await titles(driver, PLAIN)).length]).toEqual([['x'], 4, 4]);
      });

      it('an async hook runs after the commit, and not after a rollback', async () => {
        const engine = await newEngine();
        const seen: string[][] = [];
        let ran!: () => void;
        const done = new Promise<void>((resolve) => { ran = resolve; });
        const logger = { debug() {}, info() {}, warn() {}, error() {} };
        bindHooksToEngine(engine, [{
          name: 'os44854_async', object: ITEM, events: ['afterInsert'], async: true,
          handler: async () => { seen.push(await titles(other, ITEM)); ran(); },
        }] as never, { packageId: METADATA, logger } as never);
        let fail = true;
        ask(engine, 'afterInsert', () => { if (fail) throw new Error('refused by the hook'); });
        await expect(engine.insert(ITEM, { title: 'undone' })).rejects.toThrow('refused by the hook');
        fail = false;
        await engine.insert(ITEM, { title: 'kept' });
        await done;
        expect(seen).toEqual([['kept']]);
      });
    },
  );
}

describe('[#44854] where no transaction can cover the write', () => {
  const sqlite = (name?: string) => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    if (name) Object.defineProperty(driver, 'name', { value: name });
    return driver;
  };
  const drivers: SqlDriver[] = [];
  afterEach(async () => { for (const driver of drivers.splice(0)) await driver.disconnect(); });

  const rig = async (opts: { transactions: boolean; datasource?: string }) => {
    const main = sqlite();
    const side = sqlite('side');
    drivers.push(main, side);
    if (!opts.transactions) Object.defineProperty(main, 'beginTransaction', { value: undefined });
    const engine = new ObjectQL({ logger: { debug() {}, info() {}, warn() {}, error() {} } } as never);
    engine.registerDriver(main as never, true);
    engine.registerDriver(side as never);
    await engine.init();
    engine.registry.registerObject({
      name: ITEM, label: ITEM, tenancy: { enabled: false }, fields: { title: { type: 'text' } },
      ...(opts.datasource ? { datasource: opts.datasource } : {}),
    } as never, PACKAGE);
    await engine.syncSchemas();
    const before: string[] = [];
    engine.registerHook('beforeInsert', () => { before.push('ran'); }, { object: ITEM, packageId: PACKAGE });
    engine.registerHook('afterInsert', () => {}, { object: ITEM, packageId: PACKAGE, requireTransaction: true });
    return { engine, before, stored: () => (opts.datasource ? side : main).count(ITEM) };
  };

  it('the engine says so before a hook is registered', async () => {
    expect((await rig({ transactions: true })).engine.canRequireTransaction(ITEM)).toBe(true);
    expect((await rig({ transactions: false })).engine.canRequireTransaction(ITEM)).toBe(false);
    expect((await rig({ transactions: true, datasource: 'side' })).engine.canRequireTransaction(ITEM)).toBe(false);
  });

  for (const [label, opts] of [
    ['a driver without transactions', { transactions: false }],
    ['an object off the default datasource', { transactions: true, datasource: 'side' }],
  ] as const) {
    it(`${label}: the write is refused before a hook or the driver runs`, async () => {
      const { engine, before, stored } = await rig(opts);
      await expect(engine.insert(ITEM, { title: 'x' })).rejects.toMatchObject({ code: 'ERR_TRANSACTION_UNSUPPORTED' });
      expect([before, await stored()]).toEqual([[], 0]);
    });
  }

  it('also inside a caller\'s transaction, which covers the default datasource alone', async () => {
    const { engine, stored } = await rig({ transactions: true, datasource: 'side' });
    await engine.transaction(async (context: any) => {
      await expect(engine.insert(ITEM, { title: 'x' }, { context } as never)).rejects.toMatchObject({ code: 'ERR_TRANSACTION_UNSUPPORTED' });
    });
    expect(await stored()).toBe(0);
  });
});
