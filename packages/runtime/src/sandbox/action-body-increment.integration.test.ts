// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44246] An action body posts a document of several lines with a by-id
 * update's `increment`: it collects every shortage before it refuses. So inside
 * `ctx.api.transaction` the body catches the refusal, reads its code, and the
 * transaction still takes the next change, on PostgreSQL too, where a statement
 * that fails ends the transaction. A shortage is therefore answered without one.
 *
 * A real `ObjectQL` on a real `SqlDriver`, and the real `QuickJSScriptRunner`
 * behind the real action body factory. SQLite always runs; PostgreSQL and MySQL
 * run where `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set, in CI by the
 * `Temporal Conformance (live PG + MySQL)` job.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { actionBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const STOCK = 'abi_stock_44246';
const OBJECT = { name: STOCK, fields: { name: { type: 'text', name: 'name' }, qty: { type: 'number', name: 'qty', label: 'In stock', min: 0 } } };
const SYS = { context: { isSystem: true } } as const;

const CELLS = [
  { label: 'sqlite', env: null, config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', env: 'OS_TEST_POSTGRES_URL', config: { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } },
  { label: 'live mysql', env: 'OS_TEST_MYSQL_URL', config: { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } },
] as const;

/** Post three lines in one transaction: b is short, a and c are not. */
const post = (tail: string) => `
  return await ctx.api.transaction(async () => {
    const short = []; const left = {};
    for (const [id, take] of [['a', 3], ['b', 9], ['c', 2]]) {
      try {
        const row = await ctx.api.object('${STOCK}').update({ id }, { increment: { qty: { by: -take, min: 0 } } });
        left[id] = Number(row.qty);
      } catch (e) {
        if (e.code !== 'INCREMENT_OUT_OF_BOUNDS') throw e;
        short.push({ id, code: e.code, status: e.status });
      }
    }
    ${tail}
    return { short, left };
  });`;

for (const cell of CELLS) {
  describe.skipIf(cell.env !== null && !process.env[cell.env])(
    `[#44246] an action body takes stock in a transaction — ${cell.label}${cell.env ? ` (needs ${cell.env})` : ''}`,
    () => {
      let engine: ObjectQL | null = null;
      let driver: SqlDriver;

      afterEach(async () => {
        await driver.execute(`drop table if exists ${STOCK}`).catch(() => {});
        try { await engine?.destroy(); } catch { /* noop */ }
        engine = null;
      });

      async function boot() {
        driver = new SqlDriver(cell.config as any);
        await driver.execute(`drop table if exists ${STOCK}`);
        await driver.initObjects([OBJECT]);
        const e = new ObjectQL();
        engine = e;
        e.registerDriver(driver as any, true);
        await e.init();
        e.registry.registerObject(OBJECT as any);
        for (const id of ['a', 'b', 'c']) await e.insert(STOCK, { id, name: id, qty: 5 }, SYS);
        let begun = 0;
        const begin = driver.beginTransaction.bind(driver);
        driver.beginTransaction = (...args) => { begun += 1; return begin(...args); };
        const context = { userId: 'u_abi', isSystem: true };
        // `api` as the /actions door builds it: without it `ctx.api.transaction` opens none.
        const run = (source: string) => actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: e, appId: 'abi' })({
          name: 'abi_post', objectName: STOCK, type: 'script', body: { language: 'js', source, capabilities: ['api.write', 'api.transaction'] },
        })!({ recordId: 'a', record: {}, executionContext: context, api: e.createContext(context as any) } as any);
        const stock = async () => Object.fromEntries(((await e.find(STOCK, SYS)) as any[]).map((r) => [r.id, Number(r.qty)]));
        return { run, stock, begun: () => begun };
      }

      it('a caught shortage carries its code, and the lines after it are still written and committed', async () => {
        const { run, stock, begun } = await boot();
        await expect(run(post(''))).resolves.toEqual({
          short: [{ id: 'b', code: 'INCREMENT_OUT_OF_BOUNDS', status: 409 }],
          left: { a: 2, c: 3 },
        });
        expect(begun(), 'one transaction, the body\'s own').toBe(1);
        expect(await stock()).toEqual({ a: 2, b: 5, c: 3 });
      }, 30_000);

      it('a body that then refuses the document takes every line back', async () => {
        const { run, stock } = await boot();
        await expect(run(post("if (short.length > 0) throw new Error('Short of ' + short[0].id);"))).rejects.toThrow(/Short of b/);
        expect(await stock()).toEqual({ a: 5, b: 5, c: 5 });
      }, 30_000);
    },
  );
}
