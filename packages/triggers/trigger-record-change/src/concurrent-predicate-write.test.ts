// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44389] A conditional write is the lock an app has: of several callers that
 * run `update({ is_low: true }, { where: { …, is_low: false }, multi: true })`,
 * one changes the row. The record-change flow started for the losers too, once
 * per row they had READ, so two servers sent every notice twice.
 *
 * Two engines on one database, the real trigger, the real SQL driver. SQLite
 * runs everywhere, both engines over the one connection. The PostgreSQL and
 * MySQL cells run where `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and
 * are named skips otherwise; CI sets both. The lock itself is measured on both
 * servers in driver-sql's `sql-driver-34373-lock-rows.test.ts`.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ObjectKernel, storedHookRow } from '@objectstack/core';
import type { AutomationContext } from '@objectstack/spec/contracts';
import type { HookContext } from '@objectstack/spec/data';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { RecordChangeTriggerPlugin } from './plugin.js';
import { RecordChangeTrigger, type RecordChangeDataEngine } from './record-change-trigger.js';

const STOCK = 'os44389_stock';
/** A record with cascade-deleted lines: its predicate delete walks them first and deletes by id. */
const BATCH = 'os44389_batch';
const BATCH_LINE = 'os44389_batch_line';
const silent = { info() {}, warn() {}, debug() {}, error() {} };
const SYS = { isSystem: true } as const;

type Config = ConstructorParameters<typeof SqlDriver>[0];
const CELLS: Array<{ label: string; env?: string; config: () => Config | null }> = [
  { label: 'SQLite', config: () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) },
  {
    label: 'PostgreSQL', env: 'OS_TEST_POSTGRES_URL',
    config: () => (process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL, pool: { min: 0, max: 10 } } : null),
  },
  {
    label: 'MySQL', env: 'OS_TEST_MYSQL_URL',
    config: () => (process.env.OS_TEST_MYSQL_URL ? { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL, pool: { min: 0, max: 10 } } : null),
  },
];

for (const cell of CELLS) {
  const config = cell.config();
  describe(`[#44389] one change starts the flow once — ${cell.label}`, { timeout: 60_000 }, () => {
    if (!config) {
      it.skip(`set ${cell.env} to run this cell`, () => {});
      return;
    }
    const drivers: SqlDriver[] = [];
    const servers: ObjectQL[] = [];
    /** Every flow start, as `event:id`, from both servers. */
    const starts: string[] = [];
    /** Runs once, between a server's read of the rows and its statement. */
    let between: (() => Promise<unknown>) | undefined;

    const connect = async () => {
      const driver = new SqlDriver(config);
      await driver.connect();
      drivers.push(driver);
      return driver;
    };
    const server = async (driver: SqlDriver) => {
      const engine = new ObjectQL({ logger: silent } as never);
      engine.registerDriver(driver as never, true);
      engine.registry.registerObject({
        name: STOCK, label: 'Stock', tenancy: { enabled: false },
        fields: { bin: { type: 'number', label: 'Bin' }, is_low: { type: 'boolean', label: 'Low' } },
      } as never, 'com.objectstack.qa.os44389');
      engine.registry.registerObject({
        name: BATCH, label: 'Batch', tenancy: { enabled: false }, fields: { is_low: { type: 'boolean', label: 'Low' } },
      } as never, 'com.objectstack.qa.os44389');
      engine.registry.registerObject({
        name: BATCH_LINE, label: 'Batch Line', tenancy: { enabled: false },
        fields: { batch: { type: 'lookup', label: 'Batch', reference: BATCH, deleteBehavior: 'cascade' } },
      } as never, 'com.objectstack.qa.os44389');
      await engine.syncSchemas();
      const pause = async () => { const run = between; between = undefined; await run?.(); };
      engine.registerHook('beforeUpdate', pause, { object: STOCK });
      engine.registerHook('beforeDelete', pause, { object: [STOCK, BATCH] });
      const trigger = new RecordChangeTrigger(engine as unknown as RecordChangeDataEngine, silent);
      for (const event of ['record-after-update', 'record-after-delete']) {
        trigger.start({ flowName: event, object: STOCK, event }, async (ctx: AutomationContext) => {
          starts.push(`${event}:${String((ctx.record as { id?: unknown } | undefined)?.id)}`);
        });
      }
      trigger.start({ flowName: 'batch', object: BATCH, event: 'record-after-delete' }, async (ctx: AutomationContext) => {
        starts.push(`batch:${String((ctx.record as { id?: unknown } | undefined)?.id)}`);
      });
      trigger.start({ flowName: 'line', object: BATCH_LINE, event: 'record-after-delete' }, async (ctx: AutomationContext) => {
        starts.push(`line:${String((ctx.record as { id?: unknown } | undefined)?.id)}`);
      });
      servers.push(engine);
    };
    const seed = async (count: number) => {
      const knex = (drivers[0] as unknown as { knex: any }).knex;
      await knex(STOCK).del();
      for (let i = 0; i < count; i += 200) {
        await knex(STOCK).insert(Array.from({ length: Math.min(200, count - i) }, (_, j) => ({ id: id(i + j), bin: i + j, is_low: false })));
      }
      starts.length = 0;
    };
    const id = (n: number) => `s${String(n).padStart(4, '0')}`;
    const write = async (engine: ObjectQL, verb: 'update' | 'delete', where: Record<string, unknown>, context: object = SYS) => Number(
      verb === 'update'
        ? await engine.update(STOCK, { is_low: true }, { where, multi: true, context } as never)
        : await engine.delete(STOCK, { where, multi: true, context } as never),
    );
    const total = (counts: number[]) => counts.reduce((a, b) => a + b, 0);
    const once = (verb: string, count: number) => Array.from({ length: count }, (_, i) => `record-after-${verb}:${id(i)}`);

    beforeAll(async () => {
      const first = await connect();
      for (const table of [BATCH_LINE, BATCH, STOCK]) await (first as unknown as { knex: any }).knex.schema.dropTableIfExists(table);
      await server(first);
      await server(cell.env ? await connect() : first);
    });
    beforeEach(() => { between = undefined; });
    afterAll(async () => {
      for (const table of [BATCH_LINE, BATCH, STOCK]) await (drivers[0] as unknown as { knex: any }).knex.schema.dropTableIfExists(table);
      for (const driver of drivers) await driver.disconnect();
    });

    for (const verb of ['update', 'delete'] as const) {
      it(`${verb}: two servers, one row per call`, async () => {
        await seed(60);
        const counts = await Promise.all(Array.from({ length: 60 }, (_, i) => servers.map((s) => write(s, verb, { id: id(i), is_low: false }))).flat());
        expect(total(counts)).toBe(60);
        expect([...starts].sort()).toEqual(once(verb, 60));
      });

      it(`${verb}: two servers, half-overlapping sets`, async () => {
        for (let round = 0; round < 5; round++) {
          await seed(90);
          const counts = await Promise.all([
            write(servers[0]!, verb, { is_low: false, bin: { $lt: 60 } }),
            write(servers[1]!, verb, { is_low: false, bin: { $gte: 30 } }),
          ]);
          expect(total(counts)).toBe(90);
          expect([...starts].sort()).toEqual(once(verb, 90));
        }
      });

      it(`${verb}: rows another writer took after the read start nothing, past the id limit too`, async () => {
        for (const count of [1, 3, 620]) {
          await seed(count);
          between = () => drivers[drivers.length - 1]!.updateMany(STOCK, { object: STOCK, where: { bin: { $lt: 1 } } } as never, { is_low: true });
          expect(await write(servers[0]!, verb, { is_low: false })).toBe(count - 1);
          expect([...starts].sort()).toEqual(once(verb, count).slice(1));
        }
      });

      it(`${verb}: the caller that got 0 starts nothing`, async () => {
        await seed(3);
        between = () => drivers[drivers.length - 1]!.updateMany(STOCK, { object: STOCK } as never, { is_low: true });
        expect(await write(servers[0]!, verb, { is_low: false })).toBe(0);
        expect(starts).toEqual([]);
      });

      it(`${verb}: inside the caller's own transaction`, async () => {
        await seed(3);
        const counts = await Promise.all(servers.map((s) => s.transaction((trx: object) => write(s, verb, { is_low: false }, trx), SYS)));
        expect(total(counts)).toBe(3);
        expect([...starts].sort()).toEqual(once(verb, 3));
      });
    }

    // [#44872] The lines are deleted by a set of ids, inside the unit the parent's
    // delete opens. MySQL must not wait there for the lines of the other parent.
    it.each([40, 200, 450])('two servers delete different records with %i lines each: both are deleted', async (lines) => {
      const knex = (drivers[0] as unknown as { knex: any }).knex;
      for (let round = 0; round < 6; round++) {
        await knex(BATCH_LINE).del();
        await knex(BATCH).del();
        const batches = Array.from({ length: servers.length * 2 }, (_, i) => `p${i}`);
        await knex(BATCH).insert(batches.map((b) => ({ id: b, is_low: false })));
        const rows = Array.from({ length: lines * batches.length }, (_, i) => ({ id: `l${String(i).padStart(5, '0')}`, batch: batches[i % batches.length] }));
        for (let i = 0; i < rows.length; i += 300) await knex(BATCH_LINE).insert(rows.slice(i, i + 300));
        starts.length = 0;
        const answers = await Promise.allSettled(batches.map((b, i) => servers[i % servers.length]!.delete(BATCH, { where: { id: b }, context: SYS } as never)));
        expect(answers.filter((answer) => answer.status === 'rejected')).toEqual([]);
        expect(await knex(BATCH_LINE).select('id')).toEqual([]);
        expect(starts.filter((start) => start.startsWith('line:')).sort()).toEqual(rows.map((row) => `line:${row.id}`));
      }
    });

    it('a delete that walks a cascade starts nothing for a batch another writer took after the read', async () => {
      const knex = (drivers[0] as unknown as { knex: any }).knex;
      await knex(BATCH).insert(['b1', 'b2', 'b3'].map((b) => ({ id: b, is_low: false })));
      await knex(BATCH_LINE).insert(['b1', 'b2', 'b3'].map((b) => ({ id: `l_${b}`, batch: b })));
      starts.length = 0;
      between = () => drivers[drivers.length - 1]!.updateMany(BATCH, { object: BATCH, where: { id: 'b2' } } as never, { is_low: true });
      expect(Number(await servers[0]!.delete(BATCH, { where: { is_low: false }, multi: true, context: SYS } as never))).toBe(2);
      expect([...starts].sort()).toEqual(['batch:b1', 'batch:b3', 'line:l_b1', 'line:l_b3']);
      expect((await knex(BATCH_LINE).select('id')).map((r: { id: string }) => r.id)).toEqual(['l_b2']);
    });
  });
}

/**
 * [#47837] A start condition that asks for a CHANGE (`record.status ==
 * "submitted" && previous.status != "submitted"`) holds for the one write that
 * made it. Of two overlapping updates by id the later one read its `previous`
 * before the earlier one was stored, so it saw `previous` = draft beside
 * `record` = submitted and started the flow again, although it changed no
 * status.
 *
 * The real kernel, trigger and flow engine. Two ways to overlap: the later
 * update waits in its own `beforeUpdate` hook while the earlier one is stored
 * (every database), or both wait for a third transaction that holds the row.
 *
 * [#47876] The same for the two other ways to update, {@link WAYS}. `updateEach`
 * runs in one transaction, which on SQLite holds the only connection, and a list
 * of two reads its rows under the lock before any hook: there no other write gets
 * in between. So its own hook makes the change, in that transaction.
 */
const ORDER = 'os47837_order';
const LINE = 'os47837_line';
const TASK = 'os47837_task';
const TABLES = [TASK, LINE, ORDER];
const PACKAGE = 'com.objectstack.qa.os47837';

const OBJECTS = [
  {
    name: ORDER, label: 'Order', tenancy: { enabled: false },
    fields: {
      name: { type: 'text', label: 'Name' },
      status: { type: 'text', label: 'Status' },
      total: { type: 'summary', label: 'Total', summaryOperations: { object: LINE, field: 'amount', function: 'sum' } },
    },
  },
  {
    name: LINE, label: 'Line', tenancy: { enabled: false },
    fields: { parent: { type: 'lookup', label: 'Order', reference: ORDER }, amount: { type: 'number', label: 'Amount' } },
  },
  { name: TASK, label: 'Task', tenancy: { enabled: false }, fields: { title: { type: 'text', label: 'Title' } } },
];

const FLOW = {
  name: 'os47837_submitted', label: 'Order submitted', type: 'record_change', runAs: 'system',
  nodes: [
    {
      id: 'start', type: 'start', label: 'Start',
      config: {
        objectName: ORDER, triggerType: 'record-after-update',
        condition: { dialect: 'cel', source: 'record.status == "submitted" && previous.status != "submitted"' },
      },
    },
    { id: 'make', type: 'create_record', label: 'Create task', config: { objectName: TASK, fields: { title: 'Check the order' } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'make' }, { id: 'e2', source: 'make', target: 'end' }],
};

/** Holds one write inside its `beforeUpdate` hook until it is let go. */
function gate() {
  let arrived!: () => void;
  let open!: () => void;
  const at = new Promise<void>((resolve) => { arrived = resolve; });
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return { at, open, pass: async () => { arrived(); await opened; } };
}

/** How an update of `o1` is sent. `o2` was submitted long ago. */
const WAYS: ReadonlyArray<{ name: string; send: (ql: ObjectQL, data: Record<string, unknown>) => Promise<unknown>; each?: true; rows?: 2 }> = [
  { name: 'by id', send: (ql, data) => ql.update(ORDER, { id: 'o1', ...data }, { context: SYS } as never) },
  { name: 'by condition, one row', send: (ql, data) => ql.update(ORDER, data, { where: { id: { $in: ['o1'] } }, multi: true, context: SYS } as never) },
  { name: 'by condition, two rows', rows: 2, send: (ql, data) => ql.update(ORDER, data, { where: { id: { $in: ['o1', 'o2'] } }, multi: true, context: SYS } as never) },
  { name: 'updateEach, one entry', each: true, send: (ql, data) => ql.updateEach(ORDER, [{ where: { id: 'o1' }, data }], { context: SYS } as never) },
  { name: 'updateEach, two entries', each: true, rows: 2, send: (ql, data) => ql.updateEach(ORDER, ['o1', 'o2'].map((id) => ({ where: { id }, data })), { context: SYS } as never) },
];

for (const cell of CELLS) for (const way of WAYS) {
  const config = cell.config();
  describe(`[#47837][#47876] a change starts its flow once — ${cell.label}, ${way.name}`, { timeout: 60_000 }, () => {
    if (!config) {
      it.skip(`set ${cell.env} to run this cell`, () => {});
      return;
    }
    let driver: SqlDriver;
    let knex: any;
    let ql: ObjectQL;
    let kernel: ObjectKernel;
    /** The write running in this scope waits at its gate; every other one passes. */
    const held = new AsyncLocalStorage<ReturnType<typeof gate>>();
    /** Per `afterUpdate` of the order: the statuses as an app's hook and as the platform's own readers see them. */
    const seen: string[][] = [];

    const order = (data: Record<string, unknown>) => way.send(ql, data);
    const submit = () => order({ status: 'submitted' });
    const OTHERS: Array<[string, () => Promise<unknown>]> = [
      ['a line is added and the sum is written', () => ql.insert(LINE, { id: 'l1', parent: 'o1', amount: 5 }, { context: SYS } as never)],
      ['the same status once more', () => order({ status: 'submitted' })],
      ['the name is changed', () => order({ name: 'Renamed' })],
    ];
    const runs = async () => Number((await knex(TASK).count({ n: '*' }))[0].n);

    beforeAll(async () => {
      driver = new SqlDriver(config);
      await driver.connect();
      knex = (driver as unknown as { knex: unknown }).knex;
      for (const table of TABLES) await knex.schema.dropTableIfExists(table);
      kernel = new ObjectKernel({ logger: { level: 'silent' } });
      await kernel.use(new ObjectQLPlugin());
      await kernel.use(new AutomationServicePlugin());
      await kernel.use(new RecordChangeTriggerPlugin());
      await kernel.bootstrap();
      ql = kernel.getService<ObjectQL>('objectql');
      ql.registerDriver(driver as never, true);
      for (const object of OBJECTS) ql.registry.registerObject(object as never, PACKAGE);
      await ql.syncSchemas();
      ql.registerHook('beforeUpdate', async () => { await held.getStore()?.pass(); }, { object: ORDER, packageId: PACKAGE });
      ql.registerHook('afterUpdate', async (ctx: HookContext) => {
        if (String(ctx.input.id) !== 'o1') return;
        const row = storedHookRow(ctx);
        seen.push([ctx.previous, ctx.result, row.previous, row.result].map((r) => String((r as { status?: unknown }).status)));
      }, { object: ORDER, packageId: PACKAGE });
      kernel.getService<AutomationEngine>('automation').registerFlow(FLOW.name, FLOW as never);
    });
    beforeEach(async () => {
      for (const table of TABLES) await knex(table).del();
      await knex(ORDER).insert({ id: 'o1', name: 'First', status: 'draft' });
      if (way.rows === 2) await knex(ORDER).insert({ id: 'o2', name: 'Second', status: 'submitted' });
      seen.length = 0;
    });
    afterAll(async () => {
      for (const table of TABLES) await knex.schema.dropTableIfExists(table);
      await kernel.shutdown();
      await driver.disconnect();
    });

    it.each(OTHERS)('one after the other: %s', async (_label, other) => {
      await submit();
      await other();
      expect(await runs()).toBe(1);
    });

    // See the note at the top on `updateEach`.
    it.skipIf(way.each && (!cell.env || way.rows === 2)).each(OTHERS)('the later one waits in its hook: %s', async (_label, other) => {
      const g = gate();
      const late = held.run(g, other);
      await g.at;
      try { await submit(); } finally { g.open(); }
      await late;
      expect(seen).toEqual([['draft', 'submitted', 'draft', 'submitted'], ['submitted', 'submitted', 'submitted', 'submitted']]);
      expect(await runs()).toBe(1);
    });

    it.runIf(way.each).each(OTHERS.slice(1))('its own hook makes the change first: %s', async (_label, other) => {
      await held.run({ ...gate(), pass: () => held.exit(() => ql.update(ORDER, { id: 'o1', status: 'submitted' }, { context: SYS } as never)) as never }, other);
      expect(seen[0]).toEqual(['draft', 'submitted', 'draft', 'submitted']);
      expect(seen[seen.length - 1]).toEqual(['submitted', 'submitted', 'submitted', 'submitted']);
      expect(await runs()).toBe(1);
    });

    it.skipIf(!cell.env).each(OTHERS)('both wait for the row: %s', async (_label, other) => {
      // Released once each has sent the statement the held row makes it wait on.
      const waiting = () => new Promise<void>((resolve) => {
        const onQuery = (q: { sql: string }) => {
          if (!q.sql.includes(ORDER) || !/^\s*update\b|\bfor (no key )?update\b|\bfor (key )?share\b/i.test(q.sql)) return;
          knex.removeListener('query', onQuery);
          setTimeout(resolve, 100);
        };
        knex.on('query', onQuery);
      });
      const holder = await knex.transaction();
      let writes: Promise<unknown>[] = [];
      try {
        await holder(ORDER).where({ id: 'o1' }).forUpdate().select('id');
        for (const write of [submit, other]) {
          const blocked = waiting();
          writes = [...writes, write()];
          await blocked;
        }
      } finally { await holder.commit(); }
      await Promise.all(writes);
      expect(await runs()).toBe(1);
    });
  });
}
