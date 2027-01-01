// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47837] A start condition that asks for a CHANGE (`record.status ==
 * "submitted" && previous.status != "submitted"`) holds for the one write that
 * made it. Of two overlapping updates of a record the later one read its
 * `previous` before the earlier one was stored, so it saw `previous` = draft
 * beside `record` = submitted and started the flow again, although it changed
 * no status.
 *
 * The real kernel, trigger, flow engine and SQL driver. Two ways to overlap:
 * the later update waits in its own `beforeUpdate` hook while the earlier one
 * is stored (every database), or both wait for a third transaction that holds
 * the row (the databases that lock rows). The PostgreSQL and MySQL cells run
 * where `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and are named
 * skips otherwise; CI sets both.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ObjectKernel, storedHookRow } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import type { HookContext } from '@objectstack/spec/data';
import { RecordChangeTriggerPlugin } from './plugin.js';

const ORDER = 'os47837_order';
const LINE = 'os47837_line';
const TASK = 'os47837_task';
const TABLES = [TASK, LINE, ORDER];
const PACKAGE = 'com.objectstack.qa.os47837';
const SYS = { context: { isSystem: true } } as const;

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

/** Holds one write inside its `beforeUpdate` hook until it is let go. */
function gate() {
  let arrived!: () => void;
  let open!: () => void;
  const at = new Promise<void>((resolve) => { arrived = resolve; });
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return { at, open, pass: async () => { arrived(); await opened; } };
}

for (const cell of CELLS) {
  const config = cell.config();
  describe(`[#47837] a change starts its flow once — ${cell.label}`, { timeout: 60_000 }, () => {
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

    const order = (data: Record<string, unknown>) => ql.update(ORDER, { id: 'o1', ...data }, SYS as never);
    const submit = () => order({ status: 'submitted' });
    const OTHERS: Array<[string, () => Promise<unknown>]> = [
      ['a line is added and the sum is written', () => ql.insert(LINE, { id: 'l1', parent: 'o1', amount: 5 }, SYS as never)],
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
        const row = storedHookRow(ctx);
        seen.push([ctx.previous, ctx.result, row.previous, row.result].map((r) => String((r as { status?: unknown }).status)));
      }, { object: ORDER, packageId: PACKAGE });
      kernel.getService<AutomationEngine>('automation').registerFlow(FLOW.name, FLOW as never);
    });
    beforeEach(async () => {
      for (const table of TABLES) await knex(table).del();
      await knex(ORDER).insert({ id: 'o1', name: 'First', status: 'draft' });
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

    it.each(OTHERS)('the later one waits in its hook: %s', async (_label, other) => {
      const g = gate();
      const late = held.run(g, other);
      await g.at;
      try { await submit(); } finally { g.open(); }
      await late;
      expect(seen).toEqual([['draft', 'submitted', 'draft', 'submitted'], ['submitted', 'submitted', 'submitted', 'submitted']]);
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
