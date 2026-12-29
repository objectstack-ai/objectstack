// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46908] PROTOTYPE, part 1: a hook's loop writes each parent once.
 *
 * Every case runs twice: as on main (`off`) and with the prototype. Compared are
 * the answer or the error, every stored row, and what every hook read and was
 * handed, in order. The runs of the hooks ABOVE the lines are compared apart:
 * `above` says what moves there, and each case that names a move holds both runs
 * to it. Watchers are registered for every object, so that they are not
 * themselves a hook of the customer.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';
import { bindHooksToEngine } from './hook-binder.js';
import { hookScope, type HookScopeMode } from './summary-hook-scope.js';

type Any = any;
const { SqlDriver } = (await import(new URL('../../drivers/driver-sql/src/index.ts', import.meta.url).href)) as { SqlDriver: new (config: unknown) => Any };
const P = 'h46908_';
const [GRP, CUSTOMER, DOC, LINE, NOTE, MEMO, LOG] = ['grp', 'customer', 'doc', 'line', 'note', 'memo', 'log'].map((n) => P + n) as [string, string, string, string, string, string, string];
const sum = (object: string, field: string, relationshipField: string, filter?: unknown) => ({ type: 'summary', summaryOperations: { object, field, function: 'sum', relationshipField, ...(filter ? { filter } : {}) } });
const formula = (expression: string) => ({ type: 'formula', returnType: 'number', expression });
const text = { type: 'text' };
const OBJECTS = [
  { name: GRP, fields: { title: text, total: sum(CUSTOMER, 'total', 'grp') } },
  { name: CUSTOMER, fields: { title: text, flag: text, grp: { type: 'lookup', reference: GRP }, total: sum(LINE, 'amount', 'customer', { status: { $ne: 'cancelled' } }), twice: formula('record.total * 2') } },
  { name: DOC, fields: { title: text, status: text, next: { type: 'lookup', reference: DOC } } },
  { name: LINE, fields: { doc: { type: 'lookup', reference: DOC }, customer: { type: 'lookup', reference: CUSTOMER }, amount: { type: 'number' }, status: text, seen: { type: 'number' } } },
  { name: NOTE, fields: { customer: { type: 'lookup', reference: CUSTOMER }, body: text, ctotal: formula('record.customer.total') } },
  { name: MEMO, fields: { note: { type: 'lookup', reference: NOTE }, deep: formula('record.note.ctotal') } },
  { name: LOG, fields: { note: text } },
];
const TABLES = OBJECTS.map((o) => o.name);
const SYS = { context: { isSystem: true } };
const QUIET = { debug() {}, info() {}, warn() {}, error() {} };
const CELLS = [
  { id: 'sqlite', run: true, config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { id: 'postgres', run: !!process.env.OS_TEST_POSTGRES_URL, config: { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } },
];
const IDS = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6'];

type Say = (value: unknown) => void;
interface Io { engine: Any; say: Say }
type Body = (ctx: Any, io: Io) => Promise<unknown>;
interface AppHook { object: string; events?: string[]; run: Body; more?: Record<string, unknown> }
interface Case {
  title: string;
  hooks: AppHook[];
  /** Registered in code, for the object by name. */
  code?: Array<{ event: string; object: string; run: Body }>;
  save?: (io: Io, context: Any) => Promise<unknown>;
  outer?: 'transaction' | 'batch' | 'defer';
  /** The line has a formula that reads its customer's total. */
  lineFormula?: true;
  /** The customer has a validation rule on its total. */
  customerRule?: true;
  /** What the prototype changes for this case, where anything but the runs above the lines does. */
  moves?: string;
  /** Writes of the customers and the group, on main and with the prototype. */
  writes?: [number, number];
}
const cancel = (ctx: Any, id: string, more: Any = {}) => ctx.api.object(LINE).update({ id, status: 'cancelled', ...more });
/** Cancels the document's lines one by one; `mid` runs after each. */
const loop = (mid?: (ctx: Any, io: Io, i: number, id: string) => Promise<unknown>): Body => async (ctx, io) => {
  for (const [i, id] of IDS.entries()) { await cancel(ctx, id, { seen: i }); await mid?.(ctx, io, i, id); }
};
const byId = { orderBy: [{ field: 'id', order: 'asc' }] };
const totals = async (ctx: Any) => (await ctx.api.object(CUSTOMER).find(byId)).map((c: Any) => Number(c.total));
const onDoc = (run: Body, more?: Any): AppHook => ({ object: DOC, run, ...(more ? { more } : {}) });
const audit = (note: (ctx: Any) => string): Body => async (ctx) => { await ctx.api.object(LOG).insert({ note: note(ctx) }); };

const CASES: Case[] = [
  { title: 'a loop that reads nothing', hooks: [onDoc(loop())], writes: [12, 4] },
  { title: 'reads the total by find, after every line', hooks: [onDoc(loop(async (ctx, { say }) => say(await totals(ctx))))], writes: [12, 12] },
  { title: 'reads the total once, after line 3', hooks: [onDoc(loop(async (ctx, { say }, i) => { if (i === 2) say(await totals(ctx)); }))], writes: [12, 4] },
  { title: 'reads the customer without its total', hooks: [onDoc(loop(async (ctx, { say }) => say(await ctx.api.object(CUSTOMER).find({ fields: ['id', 'title'], ...byId }))))] },
  { title: 'filters customers by the total', hooks: [onDoc(loop(async (ctx, { say }) => say(await ctx.api.object(CUSTOMER).count({ where: { total: { $gt: 25 } } }))))] },
  { title: 'filters lines by the customer\'s total', hooks: [onDoc(loop(async (ctx, { say }) => say((await ctx.api.object(LINE).find({ where: { customer: { total: { $gt: 25 } } }, fields: ['id'], ...byId })).length)))] },
  { title: 'sorts customers by the total', hooks: [onDoc(loop(async (ctx, { say }) => say((await ctx.api.object(CUSTOMER).find({ fields: ['id'], orderBy: [{ field: 'total', order: 'asc' }, { field: 'id', order: 'asc' }] })).map((c: Any) => c.id))))] },
  { title: 'aggregates the totals', hooks: [onDoc(loop(async (ctx, { say }) => say(await ctx.api.object(CUSTOMER).aggregate({ aggregations: [{ function: 'sum', field: 'total', alias: 's' }] }))))] },
  { title: 'reads the total through a formula of the line, and of the customer', lineFormula: true, hooks: [onDoc(loop(async (ctx, { say }, _i, id) => { say((await ctx.api.object(LINE).findOne({ where: { id } })).customer_total); say((await ctx.api.object(CUSTOMER).findOne({ where: { id: 'c1' } })).twice); }))] },
  { title: 'reads the total through a formula of a formula', hooks: [onDoc(loop(async (ctx, { say }) => { say((await ctx.api.object(NOTE).findOne({ where: { id: 'n1' } }))?.ctotal); say((await ctx.api.object(MEMO).findOne({ where: { id: 'm1' } }))?.deep); }))] },
  { title: 'reads the group\'s total', hooks: [onDoc(loop(async (ctx, { say }) => say(Number((await ctx.api.object(GRP).findOne({ where: { id: 'g1' } })).total))))] },
  { title: 'reads the total by expanding the line', hooks: [onDoc(loop(async (ctx, { say }) => say(Number((await ctx.api.object(LINE).findOne({ where: { id: 'l1' }, expand: { customer: { object: CUSTOMER } } }))?.customer?.total))))] },
  { title: 'reads the lines alone', hooks: [onDoc(loop(async (ctx, { say }) => say(await ctx.api.object(LINE).aggregate({ where: { customer: 'c1', status: { $ne: 'cancelled' } }, aggregations: [{ function: 'sum', field: 'amount', alias: 's' }] }))))] },
  { title: 'what each write answers', hooks: [onDoc(async (ctx, { say }) => { for (const id of IDS) say(await cancel(ctx, id)); })] },
  { title: 'writes the customer beside the lines', hooks: [onDoc(loop(async (ctx, { say }, i) => { const row = await ctx.api.object(CUSTOMER).update({ id: 'c1', flag: `f${i}` }); say([row.total, row.twice]); }))] },
  { title: 'writes a note whose formula reads the total', hooks: [onDoc(loop(async (ctx, { say }, i) => say((await ctx.api.object(NOTE).update({ id: 'n1', body: `b${i}` })).ctotal)))] },
  { title: 'a second hook of the same save reads the total', hooks: [onDoc(loop()), onDoc(async (ctx, { say }) => say(await totals(ctx)), { priority: 200 })] },
  { title: 'a second hook in code reads the total', hooks: [onDoc(loop())], code: [{ event: 'afterUpdate', object: DOC, run: async (ctx, { say }) => say(await totals(ctx)) }] },
  { title: 'a hook before the save', hooks: [{ object: DOC, events: ['beforeUpdate'], run: loop() }, onDoc(async (ctx, { say }) => say(await totals(ctx)))] },
  { title: 'the row the save answers with is the customer', hooks: [{ object: CUSTOMER, run: async (ctx, io) => { if (ctx.input.data.flag === 'go') await loop()(ctx, io); } }], save: ({ engine }, context) => engine.update(CUSTOMER, { id: 'c1', flag: 'go' }, { context }) },
  { title: 'the row the save answers with is the customer, lines written before it', hooks: [{ object: CUSTOMER, events: ['beforeUpdate'], run: async (ctx, io) => { if (ctx.input.data.flag === 'go') await loop()(ctx, io); } }], save: ({ engine }, context) => engine.update(CUSTOMER, { id: 'c1', flag: 'go' }, { context }) },
  { title: 'a nested hook writes lines and reads', hooks: [onDoc(async (ctx, { say }) => { if (ctx.input.id === 'd1' || ctx.input.data.id === 'd1') { await cancel(ctx, 'l1'); await cancel(ctx, 'l2'); await ctx.api.object(DOC).update({ id: 'd2', status: 'cancelled' }); await cancel(ctx, 'l5'); say(await totals(ctx)); await cancel(ctx, 'l6'); } else { await cancel(ctx, 'l3'); say(await totals(ctx)); await cancel(ctx, 'l4'); } })] },
  { title: 'a nested hook that only writes', hooks: [onDoc(async (ctx) => { if (ctx.input.id === 'd1' || ctx.input.data.id === 'd1') { await cancel(ctx, 'l1'); await ctx.api.object(DOC).update({ id: 'd2', status: 'cancelled' }); await cancel(ctx, 'l2'); } else { await cancel(ctx, 'l3'); await cancel(ctx, 'l4'); } })] },
  { title: 'the line has a hook of its own that reads the total', hooks: [onDoc(loop()), { object: LINE, run: async (ctx, { say }) => say(await totals(ctx)) }] },
  { title: 'the line has a hook before its save that reads the total', hooks: [onDoc(loop()), { object: LINE, events: ['beforeUpdate'], run: async (ctx, { say }) => say(await totals(ctx)) }] },
  { title: 'the line has a hook in code that reads the total', hooks: [onDoc(loop())], code: [{ event: 'afterUpdate', object: LINE, run: async (ctx, { say }) => say(await totals(ctx)) }] },
  { title: 'the line has a hook in code that writes another line', hooks: [onDoc(loop())], code: [{ event: 'afterUpdate', object: LINE, run: async (ctx, { say }) => { if (ctx.previous?.id === 'l2') { await ctx.api.object(LINE).update({ id: 'x1', amount: 500 }); say(await totals(ctx)); } } }] },
  { title: 'a raw command reads the total', hooks: [onDoc(loop(async (ctx, { engine, say }) => say(await engine.execute(`select total from ${CUSTOMER} order by id`, { transaction: engine['txStore'].getStore()?.transaction }))))] },
  { title: 'lines that move to the other customer', hooks: [onDoc(async (ctx, { say }) => { for (const [i, id] of IDS.entries()) { await ctx.api.object(LINE).update({ id, customer: i < 3 ? 'c2' : 'c1', amount: 100 + i }); if (i === 3) say(await totals(ctx)); } })] },
  { title: 'inserts and deletes lines', hooks: [onDoc(async (ctx, { say }) => { for (const i of [1, 2, 3]) await ctx.api.object(LINE).insert({ id: `n${i}`, doc: 'd1', customer: 'c2', amount: i, status: 'open' }); await ctx.api.object(LINE).delete({ where: { id: 'l1' } }); await ctx.api.object(LINE).delete({ where: { id: 'l2' } }); say(await totals(ctx)); await ctx.api.object(LINE).delete({ where: { id: 'x1' } }); })] },
  { title: 'inserts a customer and its lines', hooks: [onDoc(async (ctx) => { for (const c of ['c8', 'c9']) { await ctx.api.object(CUSTOMER).insert({ id: c, grp: 'g1' }); for (const i of [1, 2]) await ctx.api.object(LINE).insert({ id: `${c}_${i}`, customer: c, amount: i, status: 'open' }); } })] },
  { title: 'updateEach and an update by condition', hooks: [onDoc(async (ctx, { say }) => { say(await ctx.api.object(LINE).updateEach(IDS.slice(0, 3).map((id, i) => ({ where: { id }, data: { amount: i } })))); await ctx.api.object(LINE).update({ status: 'cancelled' }, { where: { customer: 'c2' }, multi: true }); })] },
  { title: 'throws in the middle', hooks: [onDoc(loop(async (_c, _io, i) => { if (i === 3) throw new Error('stop'); }))] },
  { title: 'throws in the middle, and its error is only logged', hooks: [onDoc(loop(async (_c, _io, i) => { if (i === 3) throw new Error('stop'); }), { onError: 'log' })] },
  { title: 'throws in the middle, in a transaction of the caller', outer: 'transaction', hooks: [onDoc(loop(async (_c, _io, i) => { if (i === 3) throw new Error('stop'); }))] },
  { title: 'throws once and is tried again', hooks: [onDoc((() => { let run = 0; return loop(async (_c, _io, i) => { if (i === 3 && (run += 1) % 2 === 1) throw new Error('again'); }); })(), { retryPolicy: { maxRetries: 1, backoffMs: 0 } })] },
  { title: 'opens a transaction itself', hooks: [onDoc(async (ctx, { say }) => { await cancel(ctx, 'l1'); await ctx.api.transaction(async () => { for (const id of ['l2', 'l3', 'l4']) await cancel(ctx, id); say(await totals(ctx)); }); await cancel(ctx, 'l5'); })] },
  { title: 'in a transaction of the caller', outer: 'transaction', hooks: [onDoc(loop())] },
  { title: 'in `POST /batch`', outer: 'batch', hooks: [onDoc(loop(async (ctx, { say }, i) => { if (i === 2) say(await totals(ctx)); }))] },
  { title: 'in `POST /batch`, lines written before the document', outer: 'batch', hooks: [onDoc(async (ctx, { say }) => { await cancel(ctx, 'l1'); await cancel(ctx, 'l2'); say(await totals(ctx)); await cancel(ctx, 'l3'); })], save: async ({ engine }, context) => { await engine.update(LINE, { id: 'x1', amount: 7 }, { context }); await engine.update(DOC, { id: 'd1', status: 'cancelled' }, { context }); await engine.update(LINE, { id: 'x1', amount: 8 }, { context }); } },
  { title: 'in a bulk door that defers its totals', outer: 'defer', hooks: [onDoc(loop(async (ctx, { say }, i) => { if (i === 2) say(await totals(ctx)); }))] },
  { title: 'with a savepoint of its own', outer: 'transaction', hooks: [onDoc(loop(async (ctx, { say }, i) => { if (i === 2) say(await totals(ctx)); }), { requireTransaction: 'savepoint' })] },
  { title: 'a hook on lines asks for a savepoint, and one line is refused and caught', hooks: [onDoc(async (ctx, { say }) => { for (const id of IDS) await cancel(ctx, id).catch((e: Any) => say(e.message)); say(await totals(ctx)); }), { object: LINE, run: async (ctx) => { if (ctx.previous?.id === 'l2') throw new Error('no l2'); }, more: { requireTransaction: 'savepoint' } }] },
  // ── What sits above the lines ──
  { title: 'ABOVE: the customer has a hook that writes a log', hooks: [onDoc(loop()), { object: CUSTOMER, run: audit((ctx) => `${ctx.previous.total}->${ctx.result.total}`) }], moves: 'one entry for each customer, first to last value, where main has one for each line' },
  { title: 'ABOVE: the customer has a hook that writes a log, which the loop reads', hooks: [onDoc(loop(async (ctx, { say }) => say(await ctx.api.object(LOG).count({})))), { object: CUSTOMER, run: audit((ctx) => `${ctx.previous.total}->${ctx.result.total}`) }] },
  { title: 'ABOVE: a hook sets a flag of the customer from its total', hooks: [onDoc(loop()), { object: CUSTOMER, events: ['beforeUpdate'], run: async (ctx) => { if (ctx.input.data.total !== undefined) ctx.input.data.flag = Number(ctx.input.data.total) < 25 ? 'low' : 'high'; } }] },
  { title: 'ABOVE: a flag that is set when the total passes a value and stays', hooks: [onDoc(async (ctx) => { await ctx.api.object(LINE).update({ id: 'l1', amount: 900 }); await ctx.api.object(LINE).update({ id: 'l1', amount: 10 }); }), { object: CUSTOMER, events: ['beforeUpdate'], run: async (ctx) => { if (Number(ctx.input.data.total) > 500) ctx.input.data.flag = 'was high'; } }], moves: 'a total between two lines is never seen by the customer\'s hook, so the flag stays unset' },
  { title: 'ABOVE: the customer refuses a total between two lines', hooks: [onDoc(async (ctx) => { await ctx.api.object(LINE).update({ id: 'l1', amount: 900 }); await ctx.api.object(LINE).update({ id: 'l2', amount: -900 }); }), { object: CUSTOMER, events: ['beforeUpdate'], run: async (ctx) => { if (Number(ctx.input.data.total) > 500) throw new Error('over the limit'); } }], moves: 'the save goes through: only the last total is judged' },
  { title: 'ABOVE: a validation rule of the customer refuses a total between two lines', customerRule: true, hooks: [onDoc(async (ctx) => { await ctx.api.object(LINE).update({ id: 'l1', amount: 900 }); await ctx.api.object(LINE).update({ id: 'l2', amount: -900 }); })], writes: [0, 0] },
  { title: 'ABOVE: the customer refuses the last total', hooks: [onDoc(loop()), { object: CUSTOMER, events: ['beforeUpdate'], run: async (ctx) => { if (ctx.previous?.id === 'c1' && Number(ctx.input.data.total) < 25) throw new Error('too low'); } }], moves: 'the same refusal and nothing stored, but the lines after the refused one ran first' },
  { title: 'ABOVE: the hook catches the refusal of one line and goes on', hooks: [onDoc(async (ctx, { say }) => { for (const id of IDS) await cancel(ctx, id).catch(() => say(`refused ${id}`)); }), { object: CUSTOMER, events: ['beforeUpdate'], run: async (ctx) => { if (ctx.previous?.id === 'c1' && Number(ctx.input.data.total) < 25) throw new Error('too low'); } }], moves: 'the hook is refused at its end, where main lets it answer each line' },
  { title: 'ABOVE: the customer refuses, and the hook\'s error is only logged, in a transaction of the caller', outer: 'transaction', hooks: [onDoc(loop(), { onError: 'log' }), { object: CUSTOMER, events: ['beforeUpdate'], run: async (ctx) => { if (ctx.previous?.id === 'c1' && Number(ctx.input.data.total) < 25) throw new Error('too low'); } }], moves: 'all lines are written, where main stops at the refused one' },
  { title: 'ABOVE: the customer\'s hook writes its lines from the total', hooks: [onDoc(loop()), { object: CUSTOMER, run: async (ctx) => { if (ctx.previous.id === 'c2' && ctx.previous.total !== ctx.result.total) await ctx.api.object(LINE).update({ id: 'x2', seen: Number((await ctx.api.object(LINE).findOne({ where: { id: 'x2' } })).seen ?? 0) + 1 }); } }], moves: 'a hook that adds on each run adds once, not once for each line' },
  { title: 'ABOVE: the customer\'s hook writes a line the loop reads', hooks: [onDoc(loop(async (ctx, { say }) => say((await ctx.api.object(LINE).findOne({ where: { id: 'x1' }, fields: ['id', 'seen'] })).seen))), { object: CUSTOMER, run: async (ctx) => { if (ctx.previous.id === 'c1' && ctx.previous.total !== ctx.result.total) await ctx.api.object(LINE).update({ id: 'x1', seen: Number(ctx.result.total) }); } }] },
];

for (const cell of CELLS) {
  describe.skipIf(!cell.run)(`[#46908] a hook's loop writes each parent once: ${cell.id}`, () => {
    let driver: Any;
    let sent: string[] = [];
    const plain = (v: unknown) => JSON.parse(JSON.stringify(v ?? null, (key, value) => (/_at$/.test(key) ? !!value : typeof value === 'string' && /^-?\d+(\.0+)?$/.test(value) ? Number(value) : value)));
    const setUp = async ({ lineFormula, customerRule }: Partial<Case> = {}) => {
      const engine: Any = new ObjectQL({ logger: QUIET } as Any);
      engine.registerDriver(driver, true);
      await engine.init();
      for (const object of OBJECTS) engine.registry.registerObject({ label: object.name, tenancy: { enabled: false }, ...structuredClone(object), ...(lineFormula && object.name === LINE ? { fields: { ...object.fields, customer_total: formula('record.customer.total') } } : {}), ...(customerRule && object.name === CUSTOMER ? { validations: [{ name: 'limit', type: 'script', severity: 'error', events: ['update'], message: 'over the limit', condition: 'record.total > 500' }] } : {}) }, 'com.objectstack.test.h46908');
      return engine;
    };

    beforeAll(async () => {
      driver = new SqlDriver(cell.config as Any);
      for (const table of TABLES) await driver.execute(`drop table if exists ${table}`);
      await (await setUp()).syncSchemas();
      driver.knex.on('query', (q: { sql: string }) => sent.push(q.sql));
    }, 60_000);
    afterAll(async () => {
      for (const table of TABLES) await driver.execute(`drop table if exists ${table}`).catch(() => {});
      await driver.disconnect();
    });

    const run = async (c: Case, mode: HookScopeMode) => {
      for (const table of TABLES) await driver.knex(table).del();
      await driver.knex(GRP).insert({ id: 'g1', total: 85 });
      await driver.knex(CUSTOMER).insert([{ id: 'c1', grp: 'g1', total: 50 }, { id: 'c2', grp: 'g1', total: 35 }]);
      await driver.knex(DOC).insert([{ id: 'd1', status: 'open' }, { id: 'd2', status: 'open' }]);
      await driver.knex(LINE).insert([...IDS.map((id, i) => ({ id, doc: 'd1', customer: i < 3 ? 'c1' : 'c2', amount: 10, status: 'open' })), { id: 'x1', customer: 'c1', amount: 20, status: 'open' }, { id: 'x2', customer: 'c2', amount: 5, status: 'open' }]);
      await driver.knex(NOTE).insert({ id: 'n1', customer: 'c1' });
      await driver.knex(MEMO).insert({ id: 'm1', note: 'n1' });
      const engine = await setUp(c);
      const trace: unknown[] = [];
      const above: unknown[] = [];
      const io: Io = { engine, say: (v) => trace.push(plain(['read', v])) };
      const bound = bindHooksToEngine(engine, c.hooks.map((h, i) => ({ name: `hook_${i}`, object: h.object, events: h.events ?? ['afterUpdate'], ...h.more, handler: (ctx: Any) => h.run(ctx, io) })) as Any, { packageId: 'com.objectstack.test.h46908.app', logger: QUIET } as Any);
      expect(bound.errors).toEqual([]);
      for (const h of c.code ?? []) engine.registerHook(h.event, (ctx: Any) => h.run(ctx, io), { object: h.object, priority: 300, packageId: 'code' });
      for (const event of ['beforeInsert', 'afterInsert', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete']) {
        engine.registerHook(event, async (ctx: Any) => {
          const row = plain([event, ctx.object.replace(P, ''), { previous: ctx.previous, data: ctx.input?.data, result: ctx.result }]);
          (ctx.object === CUSTOMER || ctx.object === GRP || ctx.object === LOG ? above : trace).push(row);
        }, { priority: 1, packageId: 'watch' });
      }
      const save = c.save ?? (({ engine: e }: Io, context: Any) => e.update(DOC, { id: 'd1', status: 'cancelled' }, { context }));
      sent = [];
      let answer: unknown;
      hookScope.mode = mode;
      const caught = async (work: () => Promise<unknown>) => {
        try { return plain(await work()); } catch (error) {
          const e = error as Any;
          return plain({ name: e.name, message: e.message, code: e.code, failures: e.failures?.map((f: Any) => [f.parentObject, f.parentId, f.field, f.error?.message]) });
        }
      };
      try {
        if (c.outer === undefined) answer = await caught(() => save(io, SYS.context));
        else if (c.outer === 'defer') answer = await caught(() => engine.deferSummaryRecompute(() => save(io, SYS.context)));
        else await engine.transaction(async (context: Any) => {
          answer = await caught(() => (c.outer === 'batch' ? engine.deferSummaryRecompute(() => save(io, context), { readsCurrent: true }) : save(io, context)));
        }, SYS.context);
      } finally { hookScope.mode = 'on'; }
      const statements = sent;
      const stored: Any = {};
      for (const table of TABLES) stored[table] = plain(await driver.knex(table).select().orderBy('id')).map((row: Any) => (table === LOG ? { note: row.note } : row));
      stored[LOG].sort((a: Any, b: Any) => a.note.localeCompare(b.note));
      // Whatever a hook did, the totals are the sums of the stored lines.
      const live = (id: string) => stored[LINE].filter((l: Any) => l.customer === id && l.status !== 'cancelled').reduce((s: number, l: Any) => s + Number(l.amount ?? 0), 0);
      const wrong = stored[CUSTOMER].filter((x: Any) => Number(x.total ?? 0) !== live(x.id)).map((x: Any) => [x.id, x.total, live(x.id)]);
      const writes = above.filter((row: Any) => row[0] === 'afterUpdate' && row[1] !== 'log').length;
      return { answer, trace, above, stored, wrong, writes, statements: statements.length };
    };

    it.each(CASES)('$title', async (c) => {
      const before = await run(c, 'off');
      const after = await run(c, 'on');
      const short = (r: typeof before) => JSON.stringify({ answer: r.answer, trace: r.trace.filter((t: Any) => t[0] === 'read'), log: r.stored[LOG].map((l: Any) => l.note), customers: r.stored[CUSTOMER].map((x: Any) => [x.id, x.total, x.flag]), lines: r.stored[LINE].map((l: Any) => `${l.id}:${l.status}:${l.amount}:${l.seen}`), wrong: r.wrong });
      if (process.env.SHOW) process.stdout.write(`${cell.id} | ${c.title} | writes above ${before.writes} -> ${after.writes} | statements ${before.statements} -> ${after.statements}${c.moves ? `\n   main ${short(before)}\n   new  ${short(after)}` : ''}\n`);
      if (!c.moves) expect(after.writes).toBeLessThanOrEqual(before.writes);
      if (c.writes) expect([before.writes, after.writes]).toEqual(c.writes);
      if (c.moves) {
        expect({ answer: after.answer, stored: after.stored, trace: after.trace }).not.toEqual({ answer: before.answer, stored: before.stored, trace: before.trace });
        // Only what refuses a total leaves one wrong, as on main.
        if (before.wrong.length === 0) expect(after.wrong).toEqual([]);
      } else {
        expect(after.answer).toEqual(before.answer);
        expect(after.trace).toEqual(before.trace);
        expect(after.stored).toEqual(before.stored);
      }
      // Without a hook above the lines, or by leaving such lines alone, nothing moves at all.
      const strict = await run(c, 'no-parent-hooks');
      expect({ answer: strict.answer, stored: strict.stored, trace: strict.trace }).toEqual({ answer: before.answer, stored: before.stored, trace: before.trace });
    });
  });
}
