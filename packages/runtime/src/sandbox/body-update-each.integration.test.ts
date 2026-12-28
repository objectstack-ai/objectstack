// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44290] An action body posts a document of many lines with one
 * `updateEach`: it reads the rows, takes the quantities, and refuses the
 * document when a row was changed in between.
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

const STOCK = 'bue_stock_44290';
const OBJECT = { name: STOCK, fields: { name: { type: 'text', name: 'name' }, qty: { type: 'number', name: 'qty', label: 'In stock', min: 0 } } };
const SYS = { context: { isSystem: true } } as const;

const CELLS = [
  { label: 'sqlite', env: null, config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', env: 'OS_TEST_POSTGRES_URL', config: { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } },
  { label: 'live mysql', env: 'OS_TEST_MYSQL_URL', config: { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } },
] as const;

/** Take one from every row, having read `b` as `readAsB`. */
const post = (readAsB: number, tail = '') => `
  return await ctx.api.transaction(async () => {
    const rows = (await ctx.api.object('${STOCK}').find({ orderBy: [{ field: 'id', order: 'asc' }] })).map((r) => ({ id: r.id, qty: Number(r.qty) }));
    rows[1].qty = ${readAsB};
    const answer = await ctx.api.object('${STOCK}').updateEach(rows.map((r) => ({ where: { id: r.id, qty: r.qty }, data: { qty: r.qty - 1 } })));
    ${tail}
    return answer;
  });`;

/** The entries a body's `updateEach` hands to the host. */
async function seen(source: string): Promise<unknown> {
  let entries: unknown;
  const api = { object: () => ({ updateEach: async (list: unknown) => { entries = list; return { changed: 0, unchanged: [] }; } }) };
  await actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: {} as any, appId: 'bue' })({
    name: 'bue_seen', objectName: STOCK, type: 'script', body: { language: 'js', source, capabilities: ['api.write'] },
  })!({ recordId: 'a', record: {}, executionContext: { isSystem: true }, api } as any);
  return entries;
}

for (const cell of CELLS) {
  describe.skipIf(cell.env !== null && !process.env[cell.env])(
    `[#44290] an action body changes many rows in one call — ${cell.label}${cell.env ? ` (needs ${cell.env})` : ''}`,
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
        const context = { userId: 'u_bue', isSystem: true };
        const run = (source: string, capabilities = ['api.read', 'api.write', 'api.transaction']) =>
          actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: e, appId: 'bue' })({
            name: 'bue_post', objectName: STOCK, type: 'script', body: { language: 'js', source, capabilities },
          })!({ recordId: 'a', record: {}, executionContext: context, api: e.createContext(context as any) } as any);
        const stock = async () => Object.fromEntries(((await e.find(STOCK, SYS)) as any[]).map((r) => [r.id, Number(r.qty)]));
        return { run, stock };
      }

      it('answers how many rows changed and which entries did not', async () => {
        const { run, stock } = await boot();
        await expect(run(post(5))).resolves.toEqual({ changed: 3, unchanged: [] });
        await expect(run(post(9))).resolves.toEqual({ changed: 2, unchanged: [1] });
        expect(await stock()).toEqual({ a: 3, b: 4, c: 3 });
      }, 30_000);

      it('a body that then refuses the document takes every row back', async () => {
        const { run, stock } = await boot();
        await expect(run(post(9, "if (answer.unchanged.length > 0) throw new Error('Changed: ' + rows[answer.unchanged[0]].id);"))).rejects.toThrow(/Changed: b/);
        expect(await stock()).toEqual({ a: 5, b: 5, c: 5 });
      }, 30_000);

      it('an unset key in `where` is refused, and in `data` it is left out, under any field name', async () => {
        const { run, stock } = await boot();
        await expect(run(`return await ctx.api.object('${STOCK}').updateEach([{ where: { id: 'a', qty: undefined }, data: { qty: 1 } }]);`)).rejects.toThrow(/qty/);
        const sent = await seen(`return await ctx.api.object('${STOCK}').updateEach([{ where: { id: 'a' }, data: { qty: 1, name: undefined, where: { lot: undefined, bin: 'b1' }, having: [undefined] } }]);`);
        expect(sent).toStrictEqual([{ where: { id: 'a' }, data: { qty: 1, where: { bin: 'b1' }, having: [null] } }]);
        expect(await stock()).toEqual({ a: 5, b: 5, c: 5 });
      }, 30_000);

      it('is a write: a body without `api.write` is refused', async () => {
        const { run, stock } = await boot();
        await expect(run(post(5), ['api.read', 'api.transaction'])).rejects.toThrow(/api\.write/);
        expect(await stock()).toEqual({ a: 5, b: 5, c: 5 });
      }, 30_000);
    },
  );
}
