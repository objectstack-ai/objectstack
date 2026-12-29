// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46908] `updateEach` sums the lines of a parent once.
 *
 * Every case runs twice on the real engine and the SQL driver: as shipped, and
 * with a raw command after each line's hooks. The engine cannot tell what a raw
 * command wrote, so each entry then recomputes by itself, as it did before. The
 * two leave the same trace: the same hooks in the same order with the same
 * input, the same rows, answers and errors. Only the statements sent differ,
 * and where the parent does not store the sum it is handed, how often it is written.
 *
 * The PostgreSQL and MySQL cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` are set and are a named skip otherwise. The live step of
 * CI selects files by the name `update-each-dialects`, which is why this one starts with it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

type Any = any;
const [GRP, CUSTOMER, PRODUCT, LINE, LOG] = ['rest_once46908_grp', 'rest_once46908_customer', 'rest_once46908_product', 'rest_once46908_line', 'rest_once46908_log'];
const sum = (object: string, field: string, relationshipField: string, filter?: unknown) =>
  ({ type: 'summary', summaryOperations: { object, field, function: 'sum', relationshipField, ...(filter ? { filter } : {}) } });
const OBJECTS = [
  { name: GRP, fields: { total: sum(CUSTOMER, 'total', 'grp') } },
  { name: CUSTOMER, fields: { grp: { type: 'lookup', reference: GRP }, total: sum(LINE, 'amount', 'customer', { status: { $ne: 'cancelled' } }), peak: { type: 'summary', summaryOperations: { object: LINE, field: 'amount', function: 'max', relationshipField: 'customer' } } } },
  { name: PRODUCT, fields: { kept: { type: 'text' }, sold: sum(LINE, 'amount', 'product') } },
  { name: LINE, fields: { customer: { type: 'lookup', reference: CUSTOMER }, product: { type: 'lookup', reference: PRODUCT }, amount: { type: 'number' }, status: { type: 'text' }, customer_total: { type: 'formula', returnType: 'number', expression: 'record.customer.total' } } },
  { name: LOG, fields: { note: { type: 'text' } } },
];
const TABLES = OBJECTS.map((object) => object.name);
const SYS = { context: { isSystem: true } };
const QUIET = { debug() {}, info() {}, warn() {}, error() {} };
const CELLS = [
  { id: 'sqlite', run: true, config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { id: 'live postgres', run: !!process.env.OS_TEST_POSTGRES_URL, config: { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } },
  { id: 'live mysql', run: !!process.env.OS_TEST_MYSQL_URL, config: { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } },
];
const ids = Array.from({ length: 6 }, (_, i) => `l${i + 1}`);
type Entry = { where: Any; data: Any };
const cancel = (): Entry[] => ids.map((id) => ({ where: { id }, data: { status: 'cancelled' } }));
/** Reads what a hook may read of the totals. */
const totals = async (ctx: Any) => (await ctx.api.object(CUSTOMER).find({ orderBy: [{ field: 'id', order: 'asc' }] })).map((c: Any) => Number(c.total));

interface Case { title: string; entries?: () => Entry[]; after?: (ctx: Any, engine: Any, say: (v: unknown) => void) => Promise<void>; before?: Case['after']; above?: Case['after']; beforeAbove?: Case['after']; /** The customer is written again for each line without the change, and once with it. */ fewer?: true; outer?: 'transaction' | 'batch' }
const CASES: Case[] = [
  { title: 'no hook but the ones that watch' },
  { title: 'an after hook of the line reads the totals', after: async (ctx, _e, say) => say(await totals(ctx)) },
  { title: 'an after hook sums the lines itself, by a filter on the total and through a formula', after: async (ctx, _e, say) => {
    say(await ctx.api.object(LINE).aggregate({ aggregations: [{ function: 'sum', field: 'amount', alias: 's' }], where: { customer: 'c1', status: { $ne: 'cancelled' } } }));
    say(await ctx.api.object(CUSTOMER).count({ where: { total: { $gt: 10 } } }));
    say((await ctx.api.object(LINE).findOne({ where: { id: 'l6' } })).customer_total);
  } },
  { title: 'an after hook writes another object', after: async (ctx) => { await ctx.api.object(LOG).insert({ note: String(ctx.previous.id) }); } },
  { title: 'an after hook moves the amount of another line', after: async (ctx) => { if (ctx.previous.id === 'l2') await ctx.api.object(LINE).update({ id: 'x1', amount: 500 }); } },
  { title: 'an after hook writes a line that the list has written', after: async (ctx) => { if (ctx.previous.id === 'l3') await ctx.api.object(LINE).update({ id: 'l1', status: 'open', amount: 7 }); } },
  { title: 'an after hook deletes a line', after: async (ctx) => { if (ctx.previous.id === 'l2') await ctx.api.object(LINE).delete({ where: { id: 'x1' } }); } },
  { title: 'an after hook changes a total by hand', after: async (_ctx, engine) => { if (_ctx.previous.id === 'l2') await engine.update(CUSTOMER, { id: 'c1', total: 1 }, { context: _ctx.api.context ?? SYS.context }); } },
  { title: 'a hook of the customer writes a line under the other customer', above: async (ctx) => { if (ctx.previous.id === 'c1' && Number(ctx.result.total) < 50) await ctx.api.object(LINE).update({ id: 'l4', amount: 33 }); } },
  { title: 'a hook of one customer changes the total of the other by hand', entries: () => ['l4', 'l1', 'l5'].map((id) => ({ where: { id }, data: { status: 'cancelled' } })), above: async (ctx, engine) => { if (ctx.previous.id === 'c1') await engine.update(CUSTOMER, { id: 'c2', total: 1 }, { context: ctx.api.context ?? SYS.context }); } },
  { title: 'a hook of the customer changes its own total by hand', above: async (ctx, engine) => { if (ctx.previous.id === 'c1' && Number(ctx.previous.total) === 50) await engine.update(CUSTOMER, { id: 'c1', total: 1 }, { context: ctx.api.context ?? SYS.context }); } },
  { title: 'a before hook of the customer changes the total it is handed', fewer: true, beforeAbove: async (ctx) => { if (ctx.input.data.total !== undefined) ctx.input.data.total = Number(ctx.input.data.total) + 1000; } },
  { title: 'a before hook moves a line', before: async (ctx) => { if (ctx.previous.id === 'l2') await ctx.api.object(LINE).update({ id: 'x1', amount: 500 }); } },
  { title: 'lines that move to another customer and product', entries: () => ids.map((id, i) => ({ where: { id }, data: { customer: i % 2 ? 'c1' : 'c2', product: 'p2', amount: 100 + i } })) },
  { title: 'a list that names a row twice', entries: () => [...cancel(), { where: { id: 'l1' }, data: { status: 'open', amount: 3 } }, { where: { id: 'l4' }, data: { amount: 9 } }] },
  { title: 'entries whose condition does not hold', entries: () => ids.map((id, i) => ({ where: { id, amount: i < 3 ? 10 : -1 }, data: { status: 'cancelled' } })) },
  { title: 'an after hook that throws in the middle', after: async (ctx) => { if (ctx.previous.id === 'l4') throw new Error('stop'); } },
  { title: 'the same in a transaction of the caller, who keeps the rest', outer: 'transaction', after: async (ctx) => { if (ctx.previous.id === 'l4') throw new Error('stop'); } },
  { title: 'a customer that refuses its total', above: async (ctx) => { if (ctx.previous.id === 'c1') throw new Error('credit'); } },
  { title: 'inside the batch of `POST /batch`', outer: 'batch', after: async (ctx, _e, say) => say(await totals(ctx)) },
];

for (const cell of CELLS) {
  describe.skipIf(!cell.run)(`[#46908] updateEach, one sum per parent: ${cell.id}`, () => {
    let driver: Any;
    let engine: Any;
    let current: Case | undefined;
    let trace: unknown[] = [];
    let sent: string[] = [];
    /** Has every entry recompute by itself: the engine cannot tell what this command wrote. */
    let raw = false;
    const plain = (v: unknown) => JSON.parse(JSON.stringify(v ?? null, (key, value) => (/_at$/.test(key) ? !!value : typeof value === 'string' && /^\d+(\.0+)?$/.test(value) ? Number(value) : value)));

    beforeAll(async () => {
      driver = new SqlDriver(cell.config as Any);
      for (const table of TABLES) await driver.execute(`drop table if exists ${table}`);
      engine = new ObjectQL({ logger: QUIET } as Any);
      engine.registerDriver(driver, true);
      await engine.init();
      for (const object of OBJECTS) engine.registry.registerObject({ label: object.name, tenancy: { enabled: false }, ...structuredClone(object) }, 'com.objectstack.test.e46908');
      await engine.syncSchemas();
      for (const [event, object] of [['beforeUpdate', LINE], ['afterUpdate', LINE], ['beforeUpdate', CUSTOMER], ['afterUpdate', CUSTOMER], ['afterUpdate', GRP], ['afterUpdate', PRODUCT]] as const) {
        engine.registerHook(event, async (ctx: Any) => {
          trace.push(plain([event, object, { previous: ctx.previous, data: ctx.input.data, result: ctx.result }]));
          const act = object === LINE ? (event === 'afterUpdate' ? current?.after : current?.before) : object === CUSTOMER ? (event === 'afterUpdate' ? current?.above : current?.beforeAbove) : undefined;
          await act?.(ctx, engine, (v) => trace.push(plain(['read', v])));
          if (raw && object === LINE && event === 'afterUpdate') await engine.execute('select 1', { transaction: ctx.api.context?.transaction ?? ctx.transaction });
        }, { object, packageId: 'com.objectstack.test.e46908' });
      }
      driver.knex.on('query', (q: { sql: string }) => sent.push(q.sql));
    }, 60_000);

    afterAll(async () => {
      for (const table of TABLES) await driver.execute(`drop table if exists ${table}`).catch(() => {});
      await driver.disconnect();
    });

    const run = async (c: Case) => {
      for (const table of TABLES) await driver.knex(table).del();
      await driver.knex(GRP).insert({ id: 'g1', total: 80 });
      await driver.knex(CUSTOMER).insert([{ id: 'c1', grp: 'g1', total: 50, peak: 20 }, { id: 'c2', grp: 'g1', total: 30, peak: 10 }]);
      await driver.knex(PRODUCT).insert([{ id: 'p1', sold: 80 }, { id: 'p2', sold: 0 }]);
      await driver.knex(LINE).insert([...ids.map((id, i) => ({ id, customer: i < 3 ? 'c1' : 'c2', product: 'p1', amount: 10, status: 'open' })), { id: 'x1', customer: 'c1', product: 'p1', amount: 20, status: 'open' }]);
      const entries = (c.entries ?? cancel)();
      const each = (options: Any) => engine.updateEach(LINE, entries, options);
      trace = []; sent = []; current = c;
      let answer: unknown;
      try {
        if (c.outer === undefined) answer = await each(SYS);
        else await engine.transaction(async (context: Any) => {
          const call = async () => { try { answer = await each({ context }); } catch (error) { answer = ['refused', (error as Any).message]; } };
          await (c.outer === 'batch' ? engine.deferSummaryRecompute(call, { readsCurrent: true }) : call());
        }, SYS.context);
      } catch (error) {
        const e = error as Any;
        answer = plain({ name: e.name, message: e.message, code: e.code, status: e.status, written: e.written, failures: e.failures?.map((f: Any) => [f.parentObject, f.parentId, f.field, f.error?.message]) });
      }
      current = undefined;
      const stored: Any = {};
      const statements = sent.filter((q) => q !== 'select 1');
      for (const table of TABLES) stored[table] = plain(await driver.knex(table).select().orderBy('id')).map((row: Any) => (table === LOG ? { note: row.note } : row));
      stored[LOG].sort((a: Any, b: Any) => a.note.localeCompare(b.note));
      return { answer, trace, stored, sums: statements.filter((q) => /^select.*(sum|max)\(/i.test(q) && q.includes(LINE)).length, statements: statements.length };
    };

    it.each(CASES)('$title', async (c) => {
      raw = true;
      let before: Awaited<ReturnType<typeof run>>;
      try { before = await run(c); } finally { raw = false; }
      const after = await run(c);
      if (process.env.SHOW) process.stdout.write(`${cell.id} | ${c.title} | sums ${before.sums} -> ${after.sums} | statements ${before.statements} -> ${after.statements} | ${JSON.stringify(after.answer).slice(0, 90)}\n`);
      expect(after.answer).toEqual(before.answer);
      if (c.fewer) {
        const written = (trace: unknown[]) => (trace as unknown[][]).filter(([event, object]) => event === 'afterUpdate' && object === CUSTOMER).length;
        expect([written(before.trace), written(after.trace)]).toEqual([6, 2]);
      } else expect(after.trace).toEqual(before.trace);
      expect(after.stored).toEqual(before.stored);
      expect(after.sums).toBeLessThanOrEqual(before.sums);
      expect(before.trace.length).toBeGreaterThan(0);
    });

    it('sums each parent as often as a save of one of its lines does, however many lines', async () => {
      const one = await run({ title: '', entries: () => [...cancel()].filter((e) => ['l1', 'l4'].includes(e.where.id)) });
      const all = await run({ title: '' });
      // Two customers and one product. The product's total does not move, so only its first line asks.
      expect(all.sums).toBe(one.sums);
    });
  });
}
