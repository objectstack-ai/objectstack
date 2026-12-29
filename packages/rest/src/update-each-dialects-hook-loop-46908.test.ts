// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46908] A hook's loop writes each parent once, where nothing above the lines
 * has a hook on its update.
 *
 * Every case runs twice. In the first run the customer has a hook in code that
 * does nothing, and that alone keeps one recompute for each line, as before the
 * change. Compared are the answer or the error, every stored row, and what every
 * hook read and was handed, in order: all of it is the same. The runs of the
 * hooks on the customer and the group are not compared but counted. The watchers
 * listen to every object and say `settledRollUps`, as the platform's own do.
 *
 * The PostgreSQL and MySQL cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` are set and are a named skip otherwise. The live step of
 * CI selects files by the name `update-each-dialects`, which is why this one starts with it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RECYCLE_BIN_ENTRY_FIELDS } from '@objectstack/spec/data';

type Any = any;
const P = 'rest_loop46908_';
const [GRP, CUSTOMER, DOC, LINE, NOTE, MEMO, LOG] = ['grp', 'customer', 'doc', 'line', 'note', 'memo', 'log'].map((n) => P + n) as [string, string, string, string, string, string, string];
const sum = (object: string, field: string, relationshipField: string, filter?: unknown) => ({ type: 'summary', summaryOperations: { object, field, function: 'sum', relationshipField, ...(filter ? { filter } : {}) } });
const formula = (expression: string) => ({ type: 'formula', returnType: 'number', expression });
const text = { type: 'text' };
const OBJECTS = [
  { name: GRP, fields: { title: text, total: sum(CUSTOMER, 'total', 'grp') } },
  { name: CUSTOMER, fields: { title: text, flag: text, grp: { type: 'lookup', reference: GRP }, total: sum(LINE, 'amount', 'customer', { status: { $ne: 'cancelled' } }), twice: formula('record.total * 2') } },
  { name: DOC, fields: { title: text, status: text, next: { type: 'lookup', reference: DOC } } },
  { name: LINE, fields: { doc: { type: 'lookup', reference: DOC }, customer: { type: 'lookup', reference: CUSTOMER }, amount: { type: 'number' }, status: text, seen: { type: 'number' }, pic: { type: 'image' } } },
  { name: NOTE, fields: { customer: { type: 'lookup', reference: CUSTOMER }, body: text, ctotal: formula('record.customer.total') } },
  { name: MEMO, fields: { note: { type: 'lookup', reference: NOTE }, deep: formula('record.note.ctotal') } },
  { name: LOG, fields: { note: text } },
];
const TABLES = OBJECTS.map((o) => o.name);
const SYS = { context: { isSystem: true } };
const QUIET = { debug() {}, info() {}, warn() {}, error() {} };
const CELLS = [
  { id: 'sqlite', run: true, config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { id: 'live postgres', run: !!process.env.OS_TEST_POSTGRES_URL, config: { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } },
  { id: 'live mysql', run: !!process.env.OS_TEST_MYSQL_URL, config: { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } },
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
  /** The amount of a line is computed and stored, rounded to the currency its customer names in `flag`. */
  amountInCustomersCurrency?: true;
  /** The other lines are lines of the document d2, and this is done to them when it is deleted. */
  below?: 'cascade' | 'set_null';
  /** The customer refuses an update while this holds of the row. */
  customerRule?: string;
  /** The customer needs a flag while this holds of the row. */
  flagRequiredWhen?: string;
  /** The customer has a second total, which the engine or the driver refuses to compute whatever the rows hold. */
  refusedTotal?: keyof typeof REFUSED;
  /** The customer's total has a longer filter with the same meaning. */
  plainFilter?: true;
  /** Something above the lines counts as a hook: as many writes in both runs. */
  hooked?: true;
  /** Changes the engine once the hooks are bound. */
  arrange?: (engine: Any, io: Io) => void;
  /** Writes of the customers and the group, with the hook that keeps one for each line and without it. */
  writes?: [number, number];
}
/** Totals of the customer that are refused at every line, by a door of `aggregate`, by the filter compiler of the driver, or as a name. */
const REFUSED = {
  'sums a text field': sum(LINE, 'status', 'customer'),
  'names a function there is not': { ...sum(LINE, 'amount', 'customer'), summaryOperations: { ...sum(LINE, 'amount', 'customer').summaryOperations, function: 'median' } },
  'sums a field of a related record': sum(LINE, 'doc.id', 'customer'),
  'compares a number with a word': sum(LINE, 'amount', 'customer', { amount: { $gt: 'abc' } }),
  'filters by an operator there is not': sum(LINE, 'amount', 'customer', { status: { $bogus: 1 } }),
  'filters by an operator that is retired': sum(LINE, 'amount', 'customer', { status: { $regex: 'a' } }),
  'compares a number with a text field': sum(LINE, 'amount', 'customer', { amount: { $gt: { $field: 'status' } } }),
  'asks which lines have a picture': sum(LINE, 'amount', 'customer', { pic: { $ne: null } }),
};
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
  { title: 'a line computes its amount in the currency of its customer', amountInCustomersCurrency: true, hooks: [onDoc(loop(async (ctx, { say }, i, id) => { say(Number((await ctx.api.object(LINE).findOne({ where: { id }, fields: ['id', 'amount'] })).amount)); if (i === 2) say(await totals(ctx)); }))], writes: [12, 4] },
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
  { title: 'a hook in code on every object reads the total after a line is inserted', hooks: [onDoc(async (ctx) => { for (const i of [1, 2, 3]) await ctx.api.object(LINE).insert({ id: `n${i}`, doc: 'd1', customer: 'c1', amount: i, status: 'open' }); })], arrange: (engine, { say }) => engine.registerHook('afterInsert', async (ctx: Any) => { if (ctx.object === LINE) say(await totals(ctx)); }, { packageId: 'code' }), writes: [6, 6] },
  { title: 'a hook in code on every object reads the total after a line is deleted', hooks: [onDoc(async (ctx) => { for (const id of IDS.slice(0, 3)) await ctx.api.object(LINE).delete({ where: { id } }); })], arrange: (engine, { say }) => engine.registerHook('afterDelete', async (ctx: Any) => { if (ctx.object === LINE) say(await totals(ctx)); }, { packageId: 'code' }), writes: [6, 6] },
  { title: 'a hook in code on every object but those above reads the total after a line is updated', hooks: [onDoc(loop())], arrange: (engine, { say }) => engine.registerHook('afterUpdate', async (ctx: Any) => { if (ctx.object === LINE) say(await totals(ctx)); }, { excludeObjects: [CUSTOMER, GRP], packageId: 'code' }), writes: [12, 12] },
  // The document d2 has the lines x1 and x2 below it here, and the engine deletes or clears them itself.
  { title: 'a hook in code on every object reads the total after a line deleted with its document', below: 'cascade', hooks: [onDoc(async (ctx) => { for (const id of ['l1', 'l2']) await cancel(ctx, id); await ctx.api.object(DOC).delete({ where: { id: 'd2' } }); })], arrange: (engine, { say }) => engine.registerHook('afterDelete', async (ctx: Any) => { if (ctx.object === LINE) say(await totals(ctx)); }, { packageId: 'code' }) },
  { title: 'a hook in code on the line reads the total after a line deleted with its document', below: 'cascade', hooks: [onDoc(async (ctx) => { for (const id of ['l1', 'l2']) await cancel(ctx, id); await ctx.api.object(DOC).delete({ where: { id: 'd2' } }); })], code: [{ event: 'afterDelete', object: LINE, run: async (ctx, { say }) => say(await totals(ctx)) }] },
  { title: 'a hook in code on the line reads the total after a line loses its deleted document', below: 'set_null', hooks: [onDoc(async (ctx) => { for (const id of ['l1', 'l2']) await cancel(ctx, id); await ctx.api.object(DOC).delete({ where: { id: 'd2' } }); })], code: [{ event: 'afterUpdate', object: LINE, run: async (ctx, { say }) => say(await totals(ctx)) }] },
  { title: 'a record of another object is inserted beside each line, under a hook in code on every object', hooks: [onDoc(loop(async (ctx, _io, i) => { await ctx.api.object(LOG).insert({ note: `line ${i}` }); }))], arrange: (engine, { say }) => engine.registerHook('afterInsert', async (ctx: Any) => { if (ctx.object === LOG) say('stored'); }, { packageId: 'code' }), writes: [12, 4] },
  { title: 'such a hook reads the total after a record of another object', hooks: [onDoc(loop(async (ctx, _io, i) => { await ctx.api.object(LOG).insert({ note: `line ${i}` }); }))], arrange: (engine, { say }) => engine.registerHook('afterInsert', async (ctx: Any) => { if (ctx.object === LOG) say(await totals(ctx)); }, { packageId: 'code' }), writes: [12, 12] },
  { title: 'an app\'s hook on the line reads the total after a line deleted with its document', below: 'cascade', hooks: [onDoc(async (ctx) => { for (const id of ['l1', 'l2']) await cancel(ctx, id); await ctx.api.object(DOC).delete({ where: { id: 'd2' } }); }), { object: LINE, events: ['afterDelete'], run: async (ctx, { say }) => say(await totals(ctx)) }] },
  { title: 'an app\'s hook on the line reads the total after a line loses its deleted document', below: 'set_null', hooks: [onDoc(async (ctx) => { for (const id of ['l1', 'l2']) await cancel(ctx, id); await ctx.api.object(DOC).delete({ where: { id: 'd2' } }); }), { object: LINE, run: async (ctx, { say }) => say(await totals(ctx)) }] },
  { title: 'a hook in code before a line is saved reads the total', hooks: [onDoc(loop())], code: [{ event: 'beforeUpdate', object: LINE, run: async (ctx, { say }) => say(await totals(ctx)) }] },
  { title: 'a hook in code on the line reads the total under an update by condition', hooks: [onDoc(async (ctx) => { await cancel(ctx, 'l1'); await ctx.api.object(LINE).update({ status: 'cancelled' }, { where: { id: { $in: ['l2', 'l3', 'l4'] } }, multi: true }); await cancel(ctx, 'l5'); })], code: [{ event: 'afterUpdate', object: LINE, run: async (ctx, { say }) => say(await totals(ctx)) }] },
  { title: 'a hook in code on the line reads the total under `updateEach`', hooks: [onDoc(async (ctx) => { await cancel(ctx, 'l1'); await ctx.api.object(LINE).updateEach(['l2', 'l3', 'l4'].map((id, i) => ({ where: { id }, data: { amount: i } }))); await cancel(ctx, 'l5'); })], code: [{ event: 'afterUpdate', object: LINE, run: async (ctx, { say }) => say(await totals(ctx)) }] },
  { title: 'a hook in code on the line reads the total under an insert of many', hooks: [onDoc(async (ctx) => { await cancel(ctx, 'l1'); await ctx.api.object(LINE).insert([1, 2, 3].map((i) => ({ id: `n${i}`, doc: 'd1', customer: 'c1', amount: i, status: 'open' }))); await cancel(ctx, 'l5'); })], code: [{ event: 'afterInsert', object: LINE, run: async (ctx, { say }) => say(await totals(ctx)) }] },
  { title: 'a middleware of the line reads the total before and after each write', hooks: [onDoc(loop())], arrange: (engine, { say }) => engine.registerMiddleware(async (op: Any, next: () => Promise<void>) => { const read = async () => { if (op.operation === 'update') say((await engine.find(CUSTOMER, { ...byId, context: op.context })).map((c: Any) => Number(c.total))); }; await read(); await next(); await read(); }, { object: LINE }) },
  { title: 'a hook in code on a read of the lines reads the total', hooks: [onDoc(loop(async (ctx) => { await ctx.api.object(LINE).findOne({ where: { id: 'l1' } }); }))], code: [{ event: 'afterFind', object: LINE, run: async (ctx, { say }) => say(await totals(ctx)) }] },
  { title: 'a raw command reads the total', hooks: [onDoc(loop(async (_ctx, { engine, say }) => { const rows = await engine.execute(`select total from ${CUSTOMER} order by id`, { transaction: engine['txStore'].getStore()?.transaction }); say((rows.rows ?? (Array.isArray(rows[0]) ? rows[0] : rows)).map((row: Any) => Number(row.total))); }))] },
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
  // ── What sits above the lines counts, so each line recomputes at once ──
  { title: 'ABOVE: the customer has a hook that writes a log', hooked: true, hooks: [onDoc(loop()), { object: CUSTOMER, run: audit((ctx) => `${ctx.previous.total}->${ctx.result.total}`) }] },
  { title: 'ABOVE: the customer has a hook that writes a log, which the loop reads', hooked: true, hooks: [onDoc(loop(async (ctx, { say }) => say(await ctx.api.object(LOG).count({})))), { object: CUSTOMER, run: audit((ctx) => `${ctx.previous.total}->${ctx.result.total}`) }] },
  { title: 'ABOVE: a hook sets a flag of the customer from its total', hooked: true, hooks: [onDoc(loop()), { object: CUSTOMER, events: ['beforeUpdate'], run: async (ctx) => { if (ctx.input.data.total !== undefined) ctx.input.data.flag = Number(ctx.input.data.total) < 25 ? 'low' : 'high'; } }] },
  { title: 'ABOVE: a flag that is set when the total passes a value and stays', hooked: true, hooks: [onDoc(async (ctx) => { await ctx.api.object(LINE).update({ id: 'l1', amount: 900 }); await ctx.api.object(LINE).update({ id: 'l1', amount: 10 }); }), { object: CUSTOMER, events: ['beforeUpdate'], run: async (ctx) => { if (Number(ctx.input.data.total) > 500) ctx.input.data.flag = 'was high'; } }] },
  { title: 'ABOVE: the customer refuses a total between two lines', hooked: true, hooks: [onDoc(async (ctx) => { await ctx.api.object(LINE).update({ id: 'l1', amount: 900 }); await ctx.api.object(LINE).update({ id: 'l2', amount: -900 }); }), { object: CUSTOMER, events: ['beforeUpdate'], run: async (ctx) => { if (Number(ctx.input.data.total) > 500) throw new Error('over the limit'); } }] },
  { title: 'ABOVE: a validation rule of the customer refuses a total between two lines', customerRule: 'record.total > 500', hooks: [onDoc(async (ctx) => { await ctx.api.object(LINE).update({ id: 'l1', amount: 900 }); await ctx.api.object(LINE).update({ id: 'l2', amount: -900 }); })], writes: [0, 0] },
  // `title` is empty on every customer, so the rule refuses each update and reads no total.
  { title: 'ABOVE: a rule of the customer that reads no total refuses every update', customerRule: 'record.title == null', hooks: [onDoc(loop())], writes: [0, 0] },
  { title: 'ABOVE: such a rule, and the hook catches the refusal of each line', customerRule: 'record.title == null', hooks: [onDoc(async (ctx, { say }) => { for (const id of IDS) await cancel(ctx, id).catch((e: Any) => say(`refused ${id} ${e.code}`)); })], writes: [0, 0] },
  { title: 'ABOVE: such a rule, and the hook\'s error is only logged', customerRule: 'record.title == null', outer: 'transaction', hooks: [onDoc(loop(), { onError: 'log' })], writes: [0, 0] },
  { title: 'ABOVE: a rule of the customer that no row fails', customerRule: 'record.title == "closed"', hooks: [onDoc(loop())], writes: [12, 12] },
  { title: 'ABOVE: a field of the customer that is required on a condition no one can judge', flagRequiredWhen: 'record.title > 3', hooks: [onDoc(async (ctx, { say }) => { for (const id of IDS) await cancel(ctx, id).catch((e: Any) => say(`refused ${id} ${e.code}`)); })], writes: [0, 0] },
  ...(Object.keys(REFUSED) as Array<keyof typeof REFUSED>).map((refusedTotal): Case => ({ title: `ABOVE: a total that ${refusedTotal}, and the hook catches the refusal of each line`, refusedTotal, hooks: [onDoc(async (ctx, { say }) => { for (const id of IDS) await cancel(ctx, id).catch((e: Any) => say(`refused ${id} ${e.code}`)); })], writes: [12, 12] })),
  { title: 'ABOVE: such a total, and the hook throws an error of its own', refusedTotal: 'sums a text field', hooks: [onDoc(async (ctx) => { await cancel(ctx, 'l1').catch(() => { throw new Error('the line stays'); }); })], writes: [2, 2] },
  { title: 'a total with a filter of plain comparisons, written each way', plainFilter: true, hooks: [onDoc(loop())], writes: [12, 4] },
  { title: 'ABOVE: the customer refuses the last total', hooked: true, hooks: [onDoc(loop()), { object: CUSTOMER, events: ['beforeUpdate'], run: async (ctx) => { if (ctx.previous?.id === 'c1' && Number(ctx.input.data.total) < 25) throw new Error('too low'); } }] },
  { title: 'ABOVE: the hook catches the refusal of one line and goes on', hooked: true, hooks: [onDoc(async (ctx, { say }) => { for (const id of IDS) await cancel(ctx, id).catch(() => say(`refused ${id}`)); }), { object: CUSTOMER, events: ['beforeUpdate'], run: async (ctx) => { if (ctx.previous?.id === 'c1' && Number(ctx.input.data.total) < 25) throw new Error('too low'); } }] },
  { title: 'ABOVE: the customer refuses, and the hook\'s error is only logged, in a transaction of the caller', hooked: true, outer: 'transaction', hooks: [onDoc(loop(), { onError: 'log' }), { object: CUSTOMER, events: ['beforeUpdate'], run: async (ctx) => { if (ctx.previous?.id === 'c1' && Number(ctx.input.data.total) < 25) throw new Error('too low'); } }] },
  { title: 'ABOVE: the customer\'s hook writes its lines from the total', hooked: true, hooks: [onDoc(loop()), { object: CUSTOMER, run: async (ctx) => { if (ctx.previous.id === 'c2' && ctx.previous.total !== ctx.result.total) await ctx.api.object(LINE).update({ id: 'x2', seen: Number((await ctx.api.object(LINE).findOne({ where: { id: 'x2' } })).seen ?? 0) + 1 }); } }] },
  { title: 'ABOVE: the customer\'s hook writes a line the loop reads', hooked: true, hooks: [onDoc(loop(async (ctx, { say }) => say((await ctx.api.object(LINE).findOne({ where: { id: 'x1' }, fields: ['id', 'seen'] })).seen))), { object: CUSTOMER, run: async (ctx) => { if (ctx.previous.id === 'c1' && ctx.previous.total !== ctx.result.total) await ctx.api.object(LINE).update({ id: 'x1', seen: Number(ctx.result.total) }); } }] },
  { title: 'ABOVE: a hook in code on the customer', hooked: true, hooks: [onDoc(loop())], code: [{ event: 'afterUpdate', object: CUSTOMER, run: async (ctx) => { await ctx.api.object(LOG).insert({ note: `${ctx.previous.total}->${ctx.result.total}` }); } }], writes: [12, 12] },
  { title: 'ABOVE: a hook in code on the group alone', hooked: true, hooks: [onDoc(loop())], code: [{ event: 'beforeUpdate', object: GRP, run: async (ctx, { say }) => say(Number(ctx.input.data.total)) }], writes: [12, 12] },
  { title: 'ABOVE: a hook in code on every object, which does not say it needs no run', hooked: true, hooks: [onDoc(loop())], arrange: (engine, { say }) => engine.registerHook('afterUpdate', async (ctx: Any) => { if (ctx.object === CUSTOMER) say(Number(ctx.result.total)); }, { packageId: 'code' }), writes: [12, 12] },
  { title: 'ABOVE: a middleware of the customer', hooked: true, hooks: [onDoc(loop())], arrange: (engine, { say }) => engine.registerMiddleware(async (op: Any, next: () => Promise<void>) => { if (op.operation === 'update') say(Number(op.data?.total)); await next(); }, { object: CUSTOMER }), writes: [12, 12] },
  { title: 'ABOVE: a hook on the customer that is gone by the time of the save', hooks: [onDoc(loop()), { object: CUSTOMER, run: async () => { throw new Error('gone'); } }], arrange: (engine) => { const gone = engine.hooks.get('afterUpdate'); engine.hooks.set('afterUpdate', gone.filter((entry: Any) => !(entry.meta && entry.object === CUSTOMER))); }, writes: [12, 4] },
  // Two lines are pending when the hook arrives, so they are summed in one update: 2 of c1 and the group, then 2 for each of 4 lines.
  { title: 'ABOVE: a hook on the customer registered after the second line', hooks: [onDoc(loop(async (_ctx, { engine }, i) => { if (i === 1) engine.registerHook('afterUpdate', async () => {}, { object: CUSTOMER, packageId: 'late' }); }))], writes: [12, 10] },
];

for (const cell of CELLS) {
  describe.skipIf(!cell.run)(`[#46908] a hook's loop writes each parent once: ${cell.id}`, () => {
    let driver: Any;
    let sent: string[] = [];
    const plain = (v: unknown) => JSON.parse(JSON.stringify(v ?? null, (key, value) => (/_at$/.test(key) ? !!value : typeof value === 'string' && /^-?\d+(\.0+)?$/.test(value) ? Number(value) : value)));
    const setUp = async ({ lineFormula, amountInCustomersCurrency, below, customerRule, flagRequiredWhen, refusedTotal, plainFilter }: Partial<Case> = {}) => {
      const engine: Any = new ObjectQL({ logger: QUIET } as Any);
      engine.registerDriver(driver, true);
      await engine.init();
      for (const object of OBJECTS) engine.registry.registerObject({ label: object.name, tenancy: { enabled: false }, ...structuredClone(object), ...(lineFormula && object.name === LINE ? { fields: { ...object.fields, customer_total: formula('record.customer.total') } } : {}), ...(amountInCustomersCurrency && object.name === LINE ? { fields: { ...object.fields, customer: { type: 'master_detail', reference: CUSTOMER }, amount: { type: 'currency', expression: 'record.seen * 1.005 + 0.004', currencyConfig: { currencyMode: 'record', currencyField: 'customer.flag' } } } } : {}), ...(below && object.name === LINE ? { fields: { ...object.fields, doc: { type: 'lookup', reference: DOC, deleteBehavior: below } } } : {}), ...(customerRule && object.name === CUSTOMER ? { validations: [{ name: 'limit', type: 'script', severity: 'error', events: ['update'], message: 'over the limit', condition: customerRule }] } : {}), ...(plainFilter && object.name === CUSTOMER ? { fields: { ...object.fields, total: sum(LINE, 'amount', 'customer', { $and: [{ status: { $nin: ['cancelled', 'void'] } }, { $or: [{ amount: { $gte: 0.5, $lt: 1000 } }, { doc: null }] }, { customer: { $ne: null } }] }) } } : {}), ...(refusedTotal && object.name === CUSTOMER ? { fields: { ...object.fields, flag: REFUSED[refusedTotal] } } : {}), ...(flagRequiredWhen && object.name === CUSTOMER ? { fields: { ...object.fields, flag: { type: 'text', requiredWhen: flagRequiredWhen } } } : {}) }, 'com.objectstack.test.h46908');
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

    const run = async (c: Case, eachLine: boolean) => {
      // Emptied to its first page: the live PostgreSQL gives rows in the order of the space they took.
      for (const table of TABLES) await (cell.id === 'live postgres' ? driver.knex(table).truncate() : driver.knex(table).del());
      await driver.knex(GRP).insert({ id: 'g1', total: 85 });
      await driver.knex(CUSTOMER).insert([{ id: 'c1', grp: 'g1', total: 50 }, { id: 'c2', grp: 'g1', total: 35 }]);
      await driver.knex(DOC).insert([{ id: 'd1', status: 'open' }, { id: 'd2', status: 'open' }]);
      await driver.knex(LINE).insert([...IDS.map((id, i) => ({ id, doc: 'd1', customer: i < 3 ? 'c1' : 'c2', amount: 10, status: 'open' })), { id: 'x1', customer: 'c1', amount: 20, status: 'open' }, { id: 'x2', customer: 'c2', amount: 5, status: 'open' }]);
      await driver.knex(NOTE).insert({ id: 'n1', customer: 'c1' });
      await driver.knex(MEMO).insert({ id: 'm1', note: 'n1' });
      if (c.amountInCustomersCurrency) await driver.knex(CUSTOMER).update({ flag: 'EUR' });
      if (c.below) await driver.knex(LINE).whereIn('id', ['x1', 'x2', 'l6']).update({ doc: 'd2' });
      const engine = await setUp(c);
      const trace: unknown[] = [];
      const above: unknown[] = [];
      const io: Io = { engine, say: (v) => trace.push(plain(['read', v])) };
      const bound = bindHooksToEngine(engine, c.hooks.map((h, i) => ({ name: `hook_${i}`, object: h.object, events: h.events ?? ['afterUpdate'], ...h.more, handler: (ctx: Any) => h.run(ctx, io) })) as Any, { packageId: 'com.objectstack.test.h46908.app', logger: QUIET } as Any);
      expect(bound.errors).toEqual([]);
      for (const h of c.code ?? []) engine.registerHook(h.event, (ctx: Any) => h.run(ctx, io), { object: h.object, priority: 300, packageId: 'code' });
      for (const event of ['beforeInsert', 'afterInsert', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete']) {
        engine.registerHook(event, async (ctx: Any) => {
          // A log entry gets an id of its own, another one in each run.
          const row = plain([event, ctx.object.replace(P, ''), ctx.object === LOG ? ctx.input?.data?.note : { previous: ctx.previous, data: ctx.input?.data, result: ctx.result }]);
          (ctx.object === CUSTOMER || ctx.object === GRP || ctx.object === LOG ? above : trace).push(row);
        }, { priority: 1, packageId: 'watch', settledRollUps: true });
      }
      if (eachLine) engine.registerHook('afterUpdate', () => {}, { object: CUSTOMER, packageId: 'each-line', accessReads: () => [] });
      c.arrange?.(engine, io);
      const save = c.save ?? (({ engine: e }: Io, context: Any) => e.update(DOC, { id: 'd1', status: 'cancelled' }, { context }));
      sent = [];
      let answer: unknown;
      const caught = async (work: () => Promise<unknown>) => {
        try { return plain(await work()); } catch (error) {
          const e = error as Any;
          return plain({ name: e.name, message: e.message, code: e.code, failures: e.failures?.map((f: Any) => [f.parentObject, f.parentId, f.field, f.error?.message]) });
        }
      };
      {
        if (c.outer === undefined) answer = await caught(() => save(io, SYS.context));
        else if (c.outer === 'defer') answer = await caught(() => engine.deferSummaryRecompute(() => save(io, SYS.context)));
        else await engine.transaction(async (context: Any) => {
          answer = await caught(() => (c.outer === 'batch' ? engine.deferSummaryRecompute(() => save(io, context), { readsCurrent: true }) : save(io, context)));
        }, SYS.context);
      }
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
      const before = await run(c, true);
      const after = await run(c, false);
      expect({ answer: after.answer, trace: after.trace, stored: after.stored }).toEqual({ answer: before.answer, trace: before.trace, stored: before.stored });
      expect(after.writes).toBeLessThanOrEqual(before.writes);
      if (c.hooked) expect(after.above).toEqual(before.above);
      if (c.writes) expect([before.writes, after.writes]).toEqual(c.writes);
      // Only a refused total is left wrong, and the same one in both runs.
      expect(after.wrong).toEqual(before.wrong);
    });

    // The save goes on when such a hook fails, so its totals are stored at each line, where the next line repairs one.
    it.each([[false, 1], [true, 0]] as const)("a hook with onError 'log' in a caller's transaction, one failure to store a total, caught at each line: %s: the same as with one recompute for each line", async (catches, wrong) => {
      const body: Body = async (ctx) => { for (const id of IDS) await cancel(ctx, id).catch((error: unknown) => { if (!catches) throw error; }); };
      const update = driver.update;
      const failing = async (eachLine: boolean) => {
        let faults = 0;
        driver.update = function (this: Any, object: string, ...rest: Any[]) {
          return object === CUSTOMER && faults++ === 0 ? Promise.reject(new Error('the disk is full')) : update.call(this, object, ...rest);
        };
        try { return await run({ title: '', outer: 'transaction', hooks: [onDoc(body, { onError: 'log' })] }, eachLine); } finally { driver.update = update; }
      };
      const before = await failing(true);
      const after = await failing(false);
      expect(after).toMatchObject({ answer: before.answer, trace: before.trace, stored: before.stored });
      expect(after.wrong).toHaveLength(wrong);
    });

    // A fault no one can tell in advance. It comes when the hook ends, so a `catch` around a line's write does not see it.
    it.each([
      ['the hook only writes', loop()],
      ['the hook catches what each write throws', async (ctx, { say }) => { for (const id of IDS) await cancel(ctx, id).catch(() => say(`caught ${id}`)); }],
    ] as Array<[string, Body]>)('the database fails while the total is stored, %s: the save is refused and nothing is stored', async (_title, body) => {
      const update = driver.update;
      let faults = 0;
      driver.update = function (this: Any, object: string, ...rest: Any[]) {
        if (object !== CUSTOMER) return update.call(this, object, ...rest);
        faults += 1;
        return Promise.reject(new Error('the disk is full'));
      };
      let after: Any;
      try { after = await run({ title: '', hooks: [onDoc(body)] }, false); } finally { driver.update = update; }
      expect(faults).toBeGreaterThan(0);
      expect(after.answer).toMatchObject({ code: 'INTERNAL_ERROR', message: expect.stringContaining('its afterUpdate hook "hook_0" stopped') });
      expect(after.trace.filter(([what]: [string]) => what === 'read')).toEqual([]);
      expect(after.stored[DOC].map((d: Any) => d.status)).toEqual(['open', 'open']);
      expect(after.stored[LINE].map((l: Any) => l.status)).toEqual(Array(8).fill('open'));
      expect([...after.stored[CUSTOMER], ...after.stored[GRP]].map((row: Any) => Number(row.total))).toEqual([50, 35, 85]);
      expect(after.wrong).toEqual([]);
    });
  });
}

// The bin reads a cascade's rows from the driver. The region holds no total, the customer it takes along does.
// SQLite alone: the bin's table has one name, and the live databases are shared.
describe("[#46908] what the recycle bin keeps of a customer that goes with its region, after its lines moved away", () => {
  const [REGION, HELD, ITEM, SAVED] = ['region', 'held', 'item', 'saved'].map((n) => P + n) as [string, string, string, string];
  const { organization_id: _organization, ...binFields } = RECYCLE_BIN_ENTRY_FIELDS as Any;
  const objects: Any[] = [
    { name: SAVED, fields: { title: text } },
    { name: REGION, fields: { title: text } },
    { name: HELD, fields: { region: { type: 'lookup', reference: REGION, deleteBehavior: 'cascade' }, total: sum(ITEM, 'amount', 'held') } },
    { name: ITEM, fields: { held: { type: 'lookup', reference: HELD }, amount: { type: 'number' } } },
    { name: 'sys_recycle_bin', managedBy: 'engine-owned', fields: { ...binFields, organization_id: text } },
  ];

  async function kept(how: 'hook' | 'batch', eachLine: boolean) {
    const driver: Any = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as Any);
    const engine: Any = new ObjectQL({ logger: QUIET } as Any);
    engine.registerDriver(driver, true);
    await engine.init();
    for (const object of objects) engine.registry.registerObject({ label: object.name, tenancy: { enabled: false }, ...structuredClone(object) }, 'com.objectstack.test.h46908');
    await engine.syncSchemas();
    try {
      await engine.insert(SAVED, { id: 's1' }, SYS);
      await engine.insert(REGION, { id: 'r1' }, SYS);
      for (const row of [{ id: 'h1', region: 'r1' }, { id: 'h2' }]) await engine.insert(HELD, row, SYS);
      for (const id of ['i1', 'i2', 'i3']) await engine.insert(ITEM, { id, held: 'h1', amount: 10 }, SYS);
      const work = async (update: (id: string) => Promise<unknown>, remove: () => Promise<unknown>) => { for (const id of ['i1', 'i2', 'i3']) await update(id); await remove(); };
      if (how === 'hook') {
        if (eachLine) engine.registerHook('afterUpdate', () => {}, { object: HELD, packageId: 'each-line' });
        const bound = bindHooksToEngine(engine, [{ name: 'moves', object: SAVED, events: ['afterUpdate'], handler: (ctx: Any) => work((id) => ctx.api.object(ITEM).update({ id, held: 'h2' }), () => ctx.api.object(REGION).delete({ where: { id: 'r1' } })) }] as Any, { packageId: 'com.objectstack.test.h46908.app', logger: QUIET } as Any);
        expect(bound.errors).toEqual([]);
        await engine.update(SAVED, { id: 's1', title: 'go' }, SYS);
      } else {
        await engine.transaction(async (context: Any) => {
          const steps = () => work((id) => engine.update(ITEM, { id, held: 'h2' }, { context }), () => engine.delete(REGION, { where: { id: 'r1' }, context }));
          await (eachLine ? steps() : engine.deferSummaryRecompute(steps, { readsCurrent: true }));
        }, SYS.context);
      }
      const [entry] = await driver.knex('sys_recycle_bin').select();
      const { rows } = typeof entry.snapshot === 'string' ? JSON.parse(entry.snapshot) : entry.snapshot;
      await engine.restore(entry.id, SYS);
      const total = async (id: string) => Number((await driver.knex(HELD).where({ id }).first()).total);
      return { inTheBin: Number(rows.find((row: Any) => row.object === HELD).values.total), restored: await total('h1'), other: await total('h2') };
    } finally { await driver.disconnect(); }
  }

  it.each(['hook', 'batch'] as const)('in a %s: the total it had without them', async (how) => {
    const each = await kept(how, true);
    expect(each).toEqual({ inTheBin: 0, restored: 0, other: 30 });
    expect(await kept(how, false)).toEqual(each);
  });
});
