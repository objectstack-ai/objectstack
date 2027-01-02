// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44793] After a predicate (`multi: true`) update a stored expression agrees
 * with every row as it is stored, also when another update of one of them
 * committed while this one waited or ran (ADR-0058 Amendment II.4). Through a
 * real `ObjectQL` on real databases, at the engine and at a hook's `ctx.api`;
 * no REST route passes a predicate update through. The by-id half is
 * `stored-expression-fresh-row-dialects.test.ts`.
 *
 * ## The dialect axis of THIS file
 *
 * The SQLite cell always runs. The PostgreSQL and MySQL cells run where
 * `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and are a named skip
 * otherwise. CI sets both. Each live cell owns its table, dropped before and
 * after.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { installDefaultOrganization } from './default-organization.testkit.js';

const LINE = 'rest_fresh_rows_line_44793';
const PACKAGE = 'com.objectstack.qa.stored-expression-fresh-rows';
const SYS = { context: { isSystem: true } };
const cel = (source: string) => ({ dialect: 'cel' as const, source });

const OBJECT = {
  name: LINE, label: 'Count line',
  fields: {
    title: { name: 'title', type: 'text' as const },
    counted: { name: 'counted', type: 'number' as const },
    system: { name: 'system', type: 'number' as const },
    difference: { name: 'difference', type: 'number' as const, expression: cel('record.counted - record.system') },
  },
  // Refuses a fresh result beside an old input: what the rules read has to be one row.
  validations: [{
    name: 'one_row', type: 'script' as const, severity: 'error' as const, events: ['update'] as const,
    message: 'The difference does not belong to its inputs.',
    condition: 'record.difference != record.counted - record.system',
  }],
};

type Data = Record<string, unknown>;

/** Holds one update inside its `beforeUpdate` hook until it is let go. */
function gate() {
  let arrived!: () => void;
  let open!: () => void;
  const at = new Promise<void>((resolve) => { arrived = resolve; });
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return { at, open, pass: async () => { arrived(); await opened; } };
}

const numbers = (row: any) => [row.counted, row.system, row.difference].map(Number);

interface Cell { label: string; env: string | null; server: boolean; config: () => Record<string, unknown> | null }
const SQLITE = () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
const CELLS: readonly Cell[] = [
  { label: 'sqlite', env: null, server: false, config: SQLITE },
  { label: 'live postgres', env: 'OS_TEST_POSTGRES_URL', server: true, config: () => (process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } : null) },
  { label: 'live mysql', env: 'OS_TEST_MYSQL_URL', server: true, config: () => (process.env.OS_TEST_MYSQL_URL ? { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } : null) },
];

for (const cell of CELLS) {
  const config = cell.config();
  describe.skipIf(!config)(
    `[#44793] a predicate update keeps its stored expression with its stored inputs — ${cell.label}${config ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let engine: ObjectQL;
      let driver: SqlDriver;
      /** The update running in this scope waits at its gate; every other one passes. */
      const held = new AsyncLocalStorage<ReturnType<typeof gate>>();
      const statements: string[] = [];

      const dropTable = async () => {
        if (cell.server) await driver.execute(`drop table if exists ${LINE}`).catch(() => {});
      };
      const stored = async (id = 'l1') => numbers(await engine.findOne(LINE, { where: { id } } as never));
      const doors: Record<string, (data: Data, where: Data) => Promise<unknown>> = {
        engine: (data, where) => engine.update(LINE, data, { where, multi: true, ...SYS } as never),
        'ctx.api': (data, where) => (engine as any).buildHookApi(SYS.context).object(LINE).update(data, { where, multi: true }),
      };
      const ONE = { title: 'Bolt', id: { $in: ['l1'] } };
      const byId = (id: string, data: Data) => engine.update(LINE, { id, ...data }, SYS as never);

      beforeAll(async () => {
        driver = new SqlDriver(config as any);
        await dropTable();
        engine = new ObjectQL();
        engine.registerDriver(driver as never, true);
        await engine.init();
        engine.registry.registerObject(OBJECT as any);
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        (driver as any).knex.on('query', (q: { sql: string }) => { statements.push(q.sql); });
      });

      beforeEach(async () => {
        engine.unregisterHooksByPackage(PACKAGE);
        await engine.delete(LINE, { where: { id: { $ne: '' } }, multi: true, ...SYS } as never);
        for (const id of ['l1', 'l2', 'l3']) {
          await engine.insert(LINE, { id, title: 'Bolt', counted: 97, system: 100 } as never, SYS as never);
        }
      });

      afterAll(async () => {
        await dropTable();
        try { await engine?.destroy(); } catch { /* noop */ }
      });

      const waitInHook = () => engine.registerHook('beforeUpdate', async () => { await held.getStore()?.pass(); }, { object: LINE, packageId: PACKAGE });

      /** Start `waiting`, let `other` commit while it waits in its hook, then let it go on. */
      const overtaken = async (waiting: () => Promise<unknown>, other: () => Promise<unknown>) => {
        const g = gate();
        const first = held.run(g, waiting);
        await Promise.race([g.at, first]);
        try { await other(); } finally { g.open(); }
        return first;
      };

      describe.each(Object.keys(doors))('through %s', (door) => {
        const update = (data: Data, where: Data = ONE) => doors[door]!(data, where);

        it.each([['with no hook on the object', false], ['with a hook on the object', true]])('two updates of different inputs at the same moment, %s', async (_label, hook) => {
          if (hook) waitInHook();
          for (let round = 0; round < 15; round += 1) {
            await update({ counted: 97, system: 100 });
            await Promise.all([update({ counted: 98 }), update({ system: 101 })]);
            expect(await stored()).toEqual([98, 101, -3]);
          }
        });

        it.each([
          ['one input waits, the other commits', { counted: 98 }, { system: 105 }, [98, 105, -7]],
          ['the other order', { system: 105 }, { counted: 98 }, [98, 105, -7]],
          ['the waiting one resends the value it read', { counted: 97 }, { counted: 98 }, [97, 100, -3]],
          ['the waiting one touches no input', { title: 'Nut' }, { counted: 98 }, [98, 100, -2]],
        ])('one matched row: %s', async (_label, waiting, other, expected) => {
          waitInHook();
          await overtaken(() => update(waiting), () => update(other));
          expect(await stored()).toEqual(expected);
        });

        it('several matched rows, every one moved the same way', async () => {
          waitInHook();
          const all = { title: 'Bolt' };
          await expect(overtaken(() => update({ counted: 98 }, all), () => update({ system: 105 }, all))).resolves.toBe(3);
          expect([await stored('l1'), await stored('l2'), await stored('l3')]).toEqual([[98, 105, -7], [98, 105, -7], [98, 105, -7]]);
        });
      });

      it('several matched rows, one moved: refused by the rows as they are, and nothing is written', async () => {
        waitInHook();
        const answer = overtaken(
          () => doors.engine!({ counted: 98 }, { title: 'Bolt' }),
          () => byId('l2', { system: 105 }),
        ).then(() => 'stored', (e: any) => e.code);
        expect(await answer).toBe('VALIDATION_FAILED');
        expect([await stored('l1'), await stored('l2'), await stored('l3')]).toEqual([[97, 100, -3], [97, 105, -8], [97, 100, -3]]);
      });

      it('writes the rows that still match, and hands `afterUpdate` those as they were replaced', async () => {
        const seen: unknown[][] = [];
        waitInHook();
        engine.registerHook('afterUpdate', async (ctx: any) => {
          if (held.getStore()) seen.push([ctx.previous.id, numbers(ctx.previous), numbers(ctx.result)]);
        }, { object: LINE, packageId: PACKAGE });
        const count = await overtaken(
          () => doors.engine!({ counted: 98 }, { title: 'Bolt' }),
          async () => {
            await doors.engine!({ system: 105 }, { title: 'Bolt' });
            await byId('l2', { title: 'Nut' });
            await engine.insert(LINE, { id: 'l4', title: 'Bolt', counted: 1, system: 1 } as never, SYS as never);
          },
        );
        expect(count).toBe(2);
        // The update names no order, so the database may hand its rows over in any.
        seen.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
        expect(seen).toEqual([
          ['l1', [97, 105, -8], [98, 105, -7]],
          ['l3', [97, 105, -8], [98, 105, -7]],
        ]);
        // l2 left the condition, and l4 came to match only after the first read.
        expect([await stored('l2'), await stored('l4')]).toEqual([[97, 105, -8], [1, 1, 0]]);
      });

      it('writes nothing and runs no `afterUpdate` when no row matches any more', async () => {
        let after = 0;
        waitInHook();
        engine.registerHook('afterUpdate', async () => { if (held.getStore()) after += 1; }, { object: LINE, packageId: PACKAGE });
        const count = await overtaken(
          () => doors.engine!({ counted: 98 }, ONE),
          () => byId('l1', { title: 'Nut' }),
        );
        expect([count, after, await stored()]).toEqual([0, 0, [97, 100, -3]]);
      });

      it("in a caller's own transaction the change is rolled back with it", async () => {
        await expect(engine.transaction(async (trx: any) => {
          await engine.update(LINE, { counted: 50 }, { where: { title: 'Bolt' }, multi: true, context: { ...SYS.context, ...trx } } as never);
          throw new Error('caller gave up');
        })).rejects.toThrow('caller gave up');
        expect(await stored()).toEqual([97, 100, -3]);
      });

      it('reads its rows once more for the batch, and only when it stores an expression', async () => {
        const reads = async (data: Data, where: Data = { title: 'Bolt' }) => {
          statements.length = 0;
          await doors.engine!(data, where);
          return statements.filter((sql) => /^\s*select/i.test(sql)).length;
        };
        // The rule above reads the matched rows, so the first read is there without a hook.
        const plain = await reads({ system: 100, title: 'Bolt' }, { title: 'Bolt', id: { $in: [] } });
        expect(plain, 'a first read that matched nothing is not repeated').toBe(1);
        expect(await reads({ title: 'Bolt' })).toBe(1);
        expect(await reads({ counted: 90 })).toBe(2);
        expect(statements.filter((sql) => /for (no key )?update/i.test(sql)).length).toBe(cell.server ? 1 : 0);
        // With `afterUpdate` hooks the ids are read again under the lock already (#44389): that read carries the rows.
        engine.registerHook('afterUpdate', async () => {}, { object: LINE, packageId: PACKAGE });
        const withHook = await reads({ title: 'Bolt' });
        expect(await reads({ counted: 91 })).toBe(withHook);
      });
    },
  );
}

/**
 * [#47876] `afterUpdate` is handed the row its statement replaced, by a condition
 * too (ADR-0058 Amendment II.6). That the flow then starts once is in
 * trigger-record-change (`concurrent-predicate-write.test.ts`); here is what it costs.
 */
const PLAIN = 'fresh_plain_47876';
/** Refers to itself, so `updateEach` runs its entries one by one. */
const TREE = 'fresh_tree_47876';
for (const cell of CELLS) {
  const config = cell.config();
  describe.skipIf(!config)(`[#47876] what \`previous\` costs an update by condition — ${cell.label}${config ? '' : ` (skipped: set ${cell.env} to run this cell)`}`, () => {
    let engine: ObjectQL;
    let driver: SqlDriver;
    const statements: string[] = [];
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `r${i}`);
    const dropTables = async () => { if (cell.server) for (const name of [PLAIN, TREE]) await driver.execute(`drop table if exists ${name}`).catch(() => {}); };
    /** The statements of `work`, the ones that open and close its transaction among them, but for MySQL's isolation level. */
    const count = async (work: () => Promise<unknown>) => {
      statements.length = 0;
      await work();
      return statements.filter((sql) => !/^set transaction/i.test(sql)).length;
    };
    const byCondition = (n: number, context: object = SYS.context) => engine.update(PLAIN, { title: 'b' }, { where: { id: { $in: ids(n) } }, multi: true, context } as never);
    const each = (object: string, n: number) => engine.updateEach(object, ids(n).map((id, i) => ({ where: { id }, data: { title: `c${i}` } })), SYS as never);
    const inTransaction = async (n: number) => {
      let cost = 0;
      await engine.transaction(async (context: any) => { cost = await count(() => byCondition(n, context)); }, SYS.context as never);
      return cost;
    };

    beforeAll(async () => {
      driver = new SqlDriver(config as any);
      await dropTables();
      engine = new ObjectQL();
      engine.registerDriver(driver as never, true);
      await engine.init();
      const fields = { title: { type: 'text', label: 'Title' } };
      engine.registry.registerObject({ name: PLAIN, label: 'Plain', tenancy: { enabled: false }, fields } as any);
      engine.registry.registerObject({ name: TREE, label: 'Tree', tenancy: { enabled: false }, fields: { ...fields, up: { type: 'lookup', label: 'Up', reference: TREE } } } as any);
      await engine.syncSchemas();
      (driver as any).knex.on('query', (q: { sql: string }) => { statements.push(q.sql); });
      for (const object of [PLAIN, TREE]) await engine.insert(object, ids(20).map((id) => ({ id, title: id })) as never, SYS as never);
    });
    afterEach(() => { engine.unregisterHooksByPackage(PACKAGE); });
    afterAll(async () => {
      await dropTables();
      try { await engine?.destroy(); } catch { /* noop */ }
    });
    const listen = (handler: (ctx: any) => unknown = () => {}) => { for (const object of [PLAIN, TREE]) engine.registerHook('afterUpdate', async (ctx: any) => { await handler(ctx); }, { object, packageId: PACKAGE }); };

    it('nothing listens: one statement, and a transaction around the entries of `updateEach`', async () => {
      expect([await count(() => byCondition(1)), await count(() => byCondition(20)), await inTransaction(1)]).toEqual([1, 1, 1]);
      expect([await count(() => each(TREE, 1)), await count(() => each(TREE, 20))]).toEqual([3, 22]);
    });

    it('a listener, several rows: what #44389 sends already, however many they are', async () => {
      listen();
      expect([await count(() => byCondition(2)), await count(() => byCondition(20))]).toEqual([5, 5]);
      expect([await inTransaction(2), await inTransaction(20)]).toEqual([3, 3]);
    });

    it('a listener, one row: one read more, and a transaction where none is open', async () => {
      listen();
      expect([await count(() => byCondition(1)), await inTransaction(1)]).toEqual([5, 3]);
    });

    it('a listener, `updateEach`: one read more for an entry that runs alone, none for entries that run together', async () => {
      const together = await count(() => each(PLAIN, 20));
      listen();
      expect([await count(() => each(TREE, 1)), await count(() => each(TREE, 20))]).toEqual([5, 62]);
      expect(await count(() => each(PLAIN, 20))).toBe(together);
    });

    // The transaction opened for one write asks for no isolation level, and at MySQL's own a read
    // by a condition without an index locks every row it looks at.
    it.runIf(cell.server)('one row found by a column without an index: no other row is locked between the read and the statement', async () => {
      listen();
      await engine.update(PLAIN, { id: 'r0', title: 'the one' }, SYS as never);
      const other = new SqlDriver(config as any);
      const updateMany = driver.updateMany.bind(driver);
      let beside: Promise<unknown> = Promise.resolve();
      let first: unknown;
      (driver as any).updateMany = async (...args: Parameters<typeof updateMany>) => {
        beside = other.update(PLAIN, 'r1', { title: 'free' }, {} as never).then(() => 'stored');
        first = await Promise.race([beside, new Promise((resolve) => { setTimeout(() => resolve('waits'), 2_000); })]);
        return updateMany(...args);
      };
      try {
        expect(await engine.update(PLAIN, { title: 'taken' }, { where: { title: 'the one' }, multi: true, ...SYS } as never)).toBe(1);
        expect(first).toBe('stored');
      } finally {
        (driver as any).updateMany = updateMany;
        await beside;
        await other.disconnect();
      }
    });
  });
}

describe('[#44793] a driver that holds no row', () => {
  it('reads the rows again unlocked, so the time the hooks take is closed', async () => {
    const engine = new ObjectQL();
    try {
      const driver = new SqlDriver(SQLITE() as any);
      Object.defineProperty(driver, 'supports', { value: { ...driver.supports, lockRows: false } });
      const opened: string[] = [];
      const begin = driver.beginTransaction.bind(driver);
      (driver as any).beginTransaction = async (...a: []) => { opened.push('begin'); return begin(...a); };
      engine.registerDriver(driver as never, true);
      await engine.init();
      engine.registry.registerObject(OBJECT as any);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      for (const id of ['l1', 'l2']) await engine.insert(LINE, { id, title: 'Bolt', counted: 97, system: 100 } as never, SYS as never);
      const held = new AsyncLocalStorage<ReturnType<typeof gate>>();
      engine.registerHook('beforeUpdate', async () => { await held.getStore()?.pass(); }, { object: LINE, packageId: PACKAGE });
      const update = (data: Data) => engine.update(LINE, data, { where: { title: 'Bolt' }, multi: true, ...SYS } as never);
      opened.length = 0;
      const g = gate();
      const first = held.run(g, () => update({ counted: 98 }));
      await g.at;
      await update({ system: 105 });
      g.open();
      expect(await first).toBe(2);
      expect(opened, 'no transaction is opened for a read that holds nothing').toEqual([]);
      for (const id of ['l1', 'l2']) {
        expect(numbers(await engine.findOne(LINE, { where: { id } } as never))).toEqual([98, 105, -7]);
      }
    } finally {
      await engine.destroy().catch(() => {});
    }
  });
});

describe('[#44793] what runs beside the write', () => {
  it('the parent roll-up moves by the row that was replaced, for a line that moved to another sheet meanwhile', async () => {
    const engine = new ObjectQL();
    try {
      engine.registerDriver(new SqlDriver(SQLITE() as any) as never, true);
      await engine.init();
      const SHEET = 'rest_fresh_rows_sheet_44793';
      engine.registry.registerObject({
        name: SHEET, label: 'Count sheet',
        fields: {
          name: { name: 'name', type: 'text' },
          off: { name: 'off', type: 'summary', summaryOperations: { object: LINE, field: 'difference', function: 'sum' } },
        },
      } as any);
      engine.registry.registerObject({ ...OBJECT, fields: { ...OBJECT.fields, sheet: { name: 'sheet', type: 'master_detail', reference: SHEET } } } as any);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      for (const id of ['s1', 's2']) await engine.insert(SHEET, { id, name: id } as never, SYS as never);
      for (const id of ['l1', 'l2']) await engine.insert(LINE, { id, title: 'Bolt', sheet: 's1', counted: 97, system: 100 } as never, SYS as never);
      const held = new AsyncLocalStorage<ReturnType<typeof gate>>();
      engine.registerHook('beforeUpdate', async () => { await held.getStore()?.pass(); }, { object: LINE, packageId: PACKAGE });
      const g = gate();
      const first = held.run(g, () => engine.update(LINE, { counted: 98 }, { where: { title: 'Bolt' }, multi: true, ...SYS } as never));
      await g.at;
      await engine.update(LINE, { id: 'l2', sheet: 's2' }, SYS as never);
      g.open();
      await first;
      const off = async (id: string) => Number(((await engine.findOne(SHEET, { where: { id } } as never)) as Data).off);
      expect([await off('s1'), await off('s2')]).toEqual([-2, -2]);
    } finally {
      await engine.destroy().catch(() => {});
    }
  });
});
