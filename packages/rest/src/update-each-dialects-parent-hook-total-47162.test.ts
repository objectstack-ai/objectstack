// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47162] What a `beforeUpdate` hook of the parent sets on a roll-up is not
 * stored, whatever writes the parent. Each write runs on the real engine and the
 * SQL driver with a hook that sets nothing and with one that sets the total: the
 * same rows, by the same number of statements. A total that application code
 * sends with a system context (an action, a job, a hook, a flow) is not stored
 * either, and an update that carries one sends the statements of one without.
 *
 * The PostgreSQL and MySQL cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` are set and are a named skip otherwise. The live step of
 * CI selects files by the name `update-each-dialects`, which is why this one starts with it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appAuthoredSystemContext } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

type Any = any;
const [SHELF, LINE] = ['rest_hook47162_shelf', 'rest_hook47162_line'];
const OBJECTS = [
  { name: SHELF, fields: { note: { type: 'text' }, total: { type: 'summary', summaryOperations: { object: LINE, field: 'amount', function: 'sum', relationshipField: 'shelf' } } } },
  { name: LINE, fields: { shelf: { type: 'lookup', reference: SHELF }, amount: { type: 'number' } } },
];
const SYS = { context: { isSystem: true } };
const USER = { context: { userId: 'u1' } };
/** The contexts application code writes with. */
const APP: Array<[title: string, context: Any]> = [
  ...(['hook', 'action', 'job'] as const).map((source): [string, Any] => [source, appAuthoredSystemContext(source, { userId: 'u1' })]),
  ['flow', { isSystem: true, flowRunId: 'run_1' }],
];
const QUIET = { debug() {}, info() {}, warn() {}, error() {} };
const CELLS = [
  { id: 'sqlite', run: true, config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { id: 'live postgres', run: !!process.env.OS_TEST_POSTGRES_URL, config: { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } },
  { id: 'live mysql', run: !!process.env.OS_TEST_MYSQL_URL, config: { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } },
];

/**
 * Not part of a write: on MySQL the SQL driver asks each connection once, in the first
 * transaction it opens there at `read committed`, how the server logs writes
 * (`refuseStatementBinlog`). `updateEach` opens one, so only its first run would send it.
 */
const ONCE_PER_CONNECTION = /^show session variables where variable_name in \('binlog_format'/;

/** Each write, and the totals of the two parents after it. The lines sum to 30 and 10. */
const WRITES: Array<[title: string, totals: [number, number], write: (engine: Any) => Promise<unknown>]> = [
  ['an edit by a person', [30, 10], (e) => e.update(SHELF, { id: 's1', note: 'x' }, USER)],
  ['an edit by the system', [30, 10], (e) => e.update(SHELF, { id: 's1', note: 'x' }, SYS)],
  ['an update by condition', [30, 10], (e) => e.update(SHELF, { note: 'x' }, { ...USER, where: { note: 'old' }, multi: true })],
  ['`updateEach`', [30, 10], (e) => e.updateEach(SHELF, ['s1', 's2'].map((id) => ({ where: { id }, data: { note: id } })), USER)],
  ['a batch in one transaction', [32, 10], (e) => e.transaction((context: Any) => e.deferSummaryRecompute(async () => {
    await e.update(SHELF, { id: 's1', note: 'x' }, { context });
    await e.update(LINE, { id: 'l1', amount: 12 }, { context });
    await e.update(SHELF, { id: 's2', note: 'y' }, { context });
  }), USER.context)],
  ['a change of a line', [31, 10], (e) => e.update(LINE, { id: 'l1', amount: 11 }, USER)],
  ['a total that system code sends', [7, 10], (e) => e.update(SHELF, { id: 's1', total: 7 }, SYS)],
  ['a total that system code sends to many', [7, 7], (e) => e.update(SHELF, { total: 7 }, { ...SYS, where: { note: 'old' }, multi: true })],
];

for (const cell of CELLS) {
  describe.skipIf(!cell.run)(`[#47162] a hook of the parent sets its roll-up: ${cell.id}`, () => {
    let driver: Any;
    let engine: Any;
    let sets = false;
    let ran = 0;
    let sent: string[] = [];

    beforeAll(async () => {
      driver = new SqlDriver(cell.config as Any);
      for (const { name } of OBJECTS) await driver.execute(`drop table if exists ${name}`);
      engine = new ObjectQL({ logger: QUIET } as Any);
      engine.registerDriver(driver, true);
      await engine.init();
      for (const object of OBJECTS) engine.registry.registerObject({ label: object.name, tenancy: { enabled: false }, ...structuredClone(object) }, 'com.objectstack.test.e47162');
      await engine.syncSchemas();
      const hook = (event: string, handler: (ctx: Any) => void) =>
        engine.registerHook(event, async (ctx: Any) => handler(ctx), { object: SHELF, packageId: 'com.objectstack.test.e47162' });
      hook('beforeUpdate', (ctx) => { ran += 1; if (sets) ctx.input.data.total = 999; });
      hook('beforeInsert', (ctx) => { if (sets) ctx.input.data.total = 99; });
      driver.knex.on('query', (q: { sql: string }) => sent.push(q.sql));
    }, 60_000);

    afterAll(async () => {
      for (const { name } of OBJECTS) await driver.execute(`drop table if exists ${name}`).catch(() => {});
      await driver.disconnect();
    });

    const stored = async () => (await driver.knex(SHELF).select('id', 'note', 'total').orderBy('id')).map((row: Any) => ({ ...row, total: Number(row.total) }));
    const run = async (write: (engine: Any) => Promise<unknown>, hookSets: boolean) => {
      for (const { name } of OBJECTS) await driver.knex(name).del();
      await driver.knex(SHELF).insert([{ id: 's1', note: 'old', total: 30 }, { id: 's2', note: 'old', total: 10 }]);
      await driver.knex(LINE).insert([{ id: 'l1', shelf: 's1', amount: 10 }, { id: 'l2', shelf: 's1', amount: 20 }, { id: 'l3', shelf: 's2', amount: 10 }]);
      sent = []; ran = 0; sets = hookSets;
      try { await write(engine); } finally { sets = false; }
      const statements = sent.filter((sql) => !ONCE_PER_CONNECTION.test(sql)).length;
      expect(ran).toBeGreaterThan(0);
      return { statements, rows: await stored() };
    };

    it.each(WRITES)('%s', async (title, totals, write) => {
      const without = await run(write, false);
      const withHook = await run(write, true);
      if (process.env.SHOW) process.stdout.write(`${cell.id} | ${title} | statements ${without.statements} -> ${withHook.statements} | totals ${withHook.rows.map((row: Any) => row.total)}\n`);
      expect(withHook).toEqual(without);
      expect(withHook.rows.map((row: Any) => row.total)).toEqual(totals);
    });

    it.each(APP)('a total that application code sends (%s) is not stored, by the statements of a write without one', async (writer, context) => {
      const doors: Array<[string, (carried: Any) => (e: Any) => Promise<unknown>]> = [
        ['by id', (carried) => (e) => e.update(SHELF, { id: 's1', note: 'x', ...carried }, { context })],
        ['by condition', (carried) => (e) => e.update(SHELF, { note: 'x', ...carried }, { where: { note: 'old' }, multi: true, context })],
        ['`updateEach`', (carried) => (e) => e.updateEach(SHELF, ['s1', 's2'].map((id) => ({ where: { id }, data: { note: id, ...carried } })), { context })],
        ['a batch in one transaction', (carried) => (e) => e.transaction((tx: Any) => e.deferSummaryRecompute(async () => {
          await e.update(SHELF, { id: 's1', note: 'x', ...carried }, { context: tx });
          await e.update(SHELF, { id: 's2', note: 'y', ...carried }, { context: tx });
        }), context)],
      ];
      for (const [door, write] of doors) {
        const without = await run(write({}), false);
        const carrying = await run(write({ total: 999 }), false);
        if (process.env.SHOW) process.stdout.write(`${cell.id} | ${writer}, ${door} | statements ${without.statements} -> ${carrying.statements} | totals ${carrying.rows.map((row: Any) => row.total)}\n`);
        expect(carrying).toEqual(without);
        expect(carrying.rows.map((row: Any) => row.total)).toEqual([30, 10]);
      }
    });

    it('a beforeInsert hook still sets the total a parent is created with', async () => {
      sets = true;
      try { await engine.insert(SHELF, { id: 's9', note: 'new' }, USER); } finally { sets = false; }
      expect((await stored()).find((row: Any) => row.id === 's9').total).toBe(99);
    });
  });
}
