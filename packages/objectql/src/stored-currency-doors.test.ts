// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46822, the doors around the rounding of a stored computed amount: a writer
 * who may not read the parent that says the currency, what a write reads, the
 * validate preview, and the fill a published change of the currency owes.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';
import { captureStoredExpressions } from './stored-expression-backfill.js';

const INVOICE = { name: 'sd_invoice', fields: { title: { type: 'text' }, code: { type: 'text', valueDomain: 'iso_4217_currency' } } };
const LINE = {
  name: 'sd_line',
  fields: {
    title: { type: 'text' },
    invoice: { type: 'master_detail', reference: 'sd_invoice' },
    qty: { type: 'number' },
    taxed: { type: 'boolean' },
    // Declared before the amount it reads.
    twice: { type: 'number', expression: 'record.amount * 2.0' },
    amount: { type: 'currency', expression: 'record.qty * (record.taxed == true ? 1.1 : 1.05)', currencyConfig: { currencyMode: 'record', currencyField: 'invoice.code' } },
  },
};
const PLAIN = {
  name: 'sd_plain',
  fields: { raw: { type: 'number' }, amount: { type: 'currency', expression: 'record.raw * 1.0' } },
};

function boot() {
  const stores = new Map<string, Map<string, any>>();
  const storeFor = (o: string) => stores.get(o) ?? stores.set(o, new Map()).get(o)!;
  const matches = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([k, v]: [string, any]) => {
    if (k === '$and') return v.every((w: any) => matches(row, w));
    if (k === '$or') return v.some((w: any) => matches(row, w));
    if (k.startsWith('$')) throw new Error(`the test's driver does not implement ${k}`);
    if (v !== null && typeof v === 'object' && '$in' in v) return v.$in.includes(row[k]);
    return row[k] === (v !== null && typeof v === 'object' && '$eq' in v ? v.$eq : v);
  });
  let n = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) { return [...storeFor(o).values()].filter((r) => matches(r, ast?.where)).slice(0, ast?.limit).map((r) => ({ ...r })); },
    async findOne(o: string, ast: any) { return (await driver.find(o, ast))[0] ?? null; },
    async create(o: string, data: any) { const row = { ...data, id: data.id ?? `r${n += 1}` }; storeFor(o).set(row.id, row); return row; },
    async update(o: string, id: string, data: any) { const row = { ...storeFor(o).get(id), ...data, id }; storeFor(o).set(id, row); return row; },
    async bulkCreate(o: string, rows: any[]) { return Promise.all(rows.map((r) => driver.create(o, r))); },
    async updateMany() { return 0; }, async delete() { return true; }, async deleteMany() { return 0; }, async count() { return 0; },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; }, async commit() {}, async rollback() {},
  };
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  return { engine, storeFor };
}

const SYSTEM = { context: { isSystem: true } } as const;
/** A writer whose read of the invoices returns none. */
const BOB = { context: { userId: 'bob' } } as const;

describe('a stored computed amount and what a write may read (#46822)', () => {
  let t: ReturnType<typeof boot>;
  let settingsReads = 0;
  beforeEach(async () => {
    t = boot();
    await t.engine.init();
    for (const object of [INVOICE, LINE, PLAIN]) t.engine.registry.registerObject(object as any);
    settingsReads = 0;
    t.engine.setHomeLocalizationResolver(async () => { settingsReads += 1; return { currency: 'USD' }; });
    t.engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      if (ctx.object === 'sd_invoice' && ['find', 'findOne'].includes(ctx.operation) && ctx.context?.isSystem !== true) {
        const none = { id: 'none' };
        ctx.ast = { ...(ctx.ast ?? { object: ctx.object }), where: ctx.ast?.where ? { $and: [ctx.ast.where, none] } : none };
      }
      await next();
    });
    t.storeFor('sd_invoice').set('i1', { id: 'i1', title: 'one', code: 'USD' });
    await t.engine.insert('sd_line', { id: 'l1', title: 'a', invoice: 'i1', qty: 1.05 }, SYSTEM as any);
  });
  const stored = () => { const { title, amount, twice, qty } = t.storeFor('sd_line').get('l1'); return { title, amount, twice, qty }; };

  it('an edit of another field by a writer who may not read the parent leaves the amount, and what reads it, as stored', async () => {
    expect(stored()).toEqual({ title: 'a', amount: 1.1, twice: 2.2, qty: 1.05 });
    // The driver returns the row without `taxed`, which nobody wrote.
    expect('taxed' in t.storeFor('sd_line').get('l1')).toBe(false);
    await t.engine.update('sd_line', { id: 'l1', title: 'b' }, BOB as any);
    expect(stored()).toEqual({ title: 'b', amount: 1.1, twice: 2.2, qty: 1.05 });
  });

  it('that writer\'s edit of an input is refused on the parent, as before, and stores nothing', async () => {
    const err: any = await t.engine.update('sd_line', { id: 'l1', qty: 3.05 }, BOB as any).then(() => null, (e) => e);
    expect(err?.fields?.map((f: any) => [f.field, f.code])).toEqual([['invoice', 'reference_not_found']]);
    expect(stored()).toEqual({ title: 'a', amount: 1.1, twice: 2.2, qty: 1.05 });
  });

  it('one write reads the organization\'s currency once, for the passes before and after the hooks together', async () => {
    const row = await t.engine.insert('sd_plain', { raw: 1.005 }, SYSTEM as any);
    expect([row.amount, settingsReads]).toEqual([1.01, 1]);
    await t.engine.update('sd_plain', { id: row.id, raw: 2.005 }, SYSTEM as any);
    expect([t.storeFor('sd_plain').get(row.id).amount, settingsReads]).toEqual([2.01, 2]);
  });

  it('the currency is asked for alone where the host can answer it alone', async () => {
    const asked: unknown[] = [];
    t.engine.setHomeLocalizationResolver(Object.assign(
      async () => { asked.push('both'); return { currency: 'USD' }; },
      { currencyAlone: async (organizationId: string | undefined) => { asked.push(organizationId); return 'JPY'; } },
    ));
    const row = await t.engine.insert('sd_plain', { raw: 1.6 }, SYSTEM as any);
    expect([row.amount, asked]).toEqual([2, [undefined]]);
  });

  it('a code a hook writes on the parent before the row lands is the one the amount is rounded to', async () => {
    t.engine.registerHook('beforeInsert', async () => { t.storeFor('sd_invoice').get('i2').code = 'JPY'; }, { object: 'sd_line' } as any);
    t.storeFor('sd_invoice').set('i2', { id: 'i2', code: 'KWD' });
    const row = await t.engine.insert('sd_line', { title: 'c', invoice: 'i2', qty: 2.345 }, SYSTEM as any);
    expect(row.amount).toBe(2);
  });

  it('the validate preview judges the rounded amount', async () => {
    t.engine.registry.registerObject({
      ...PLAIN, name: 'sd_ruled',
      validations: [{ name: 'cap', type: 'script', severity: 'error', message: 'over the cap', condition: 'record.amount > 1.1' }],
    } as any);
    const preview = async (raw: number) => ((await t.engine.validate('sd_ruled', { raw }, { mode: 'insert', ...SYSTEM } as any)) as any).results[0].valid;
    expect([await preview(1.1025), await preview(1.106)]).toEqual([true, false]);
  });

  it('`max` judges the rounded amount on every write, a value a hook moved included', async () => {
    t.engine.registry.registerObject({ ...PLAIN, name: 'sd_capped', fields: { ...PLAIN.fields, note: { type: 'text' }, amount: { ...PLAIN.fields.amount, max: 1.1 } } } as any);
    const said = (write: Promise<any>) => write.then(() => 'ok', (e: any) => e?.fields?.map((f: any) => [f.field, f.code]));
    const over = [['amount', 'max_value']];
    const amount = () => t.storeFor('sd_capped').get('c1').amount;
    expect(await said(t.engine.insert('sd_capped', { id: 'c0', raw: 1.106 }, SYSTEM as any))).toEqual(over);
    expect(await said(t.engine.insert('sd_capped', { id: 'c1', raw: 1 }, SYSTEM as any))).toBe('ok');
    // 1.1025 is over 1.1, and 1.1 is what is stored.
    expect([await said(t.engine.update('sd_capped', { id: 'c1', raw: 1.1025 }, SYSTEM as any)), amount()]).toEqual(['ok', 1.1]);
    expect([await said(t.engine.update('sd_capped', { id: 'c1', raw: 1.106 }, SYSTEM as any)), amount()]).toEqual([over, 1.1]);
    const byCondition = (raw: number) => said(t.engine.update('sd_capped', { raw }, { where: { note: null }, multi: true, ...SYSTEM } as any));
    t.storeFor('sd_capped').get('c1').note = null;
    expect([await byCondition(1.1025), await byCondition(1.104), await byCondition(1.106)]).toEqual(['ok', 'ok', over]);
    let hooked = 1.104;
    t.engine.registerHook('beforeUpdate', async (ctx: any) => { ctx.input.data.raw = hooked; }, { object: 'sd_capped' } as any);
    expect([await said(t.engine.update('sd_capped', { id: 'c1', note: 'x' }, SYSTEM as any)), amount()]).toEqual(['ok', 1.1]);
    hooked = 1.106;
    expect([await said(t.engine.update('sd_capped', { id: 'c1', note: 'y' }, SYSTEM as any)), amount()]).toEqual([over, 1.1]);
  });

  it('a record that holds a long value from before is judged on its next save by id, over the limit or not', async () => {
    t.engine.registry.registerObject({ ...PLAIN, name: 'sd_old', fields: { ...PLAIN.fields, note: { type: 'text' }, amount: { ...PLAIN.fields.amount, max: 1.1 } } } as any);
    const row = (id: string) => t.storeFor('sd_old').get(id);
    const save = (data: any) => t.engine.update('sd_old', data, SYSTEM as any).then(() => 'ok', (e: any) => e?.fields?.map((f: any) => [f.field, f.code]));
    for (const [id, raw, amount] of [['over', 1.2345, 1.2345], ['within', 1.0321, 1.0321], ['settled', 1.23, 1.23]] as const) {
      t.storeFor('sd_old').set(id, { id, raw, amount, note: 'a' });
    }
    expect([await save({ id: 'over', note: 'b' }), row('over')]).toEqual([[['amount', 'max_value']], { id: 'over', raw: 1.2345, amount: 1.2345, note: 'a' }]);
    // The way out: the input corrected in the same save.
    expect([await save({ id: 'over', note: 'b', raw: 1.0987 }), row('over').amount]).toEqual(['ok', 1.1]);
    expect([await save({ id: 'within', note: 'b' }), row('within').amount]).toEqual(['ok', 1.03]);
    // Over its limit, but its amount does not change.
    expect([await save({ id: 'settled', note: 'b' }), row('settled').amount]).toEqual(['ok', 1.23]);
  });

  it('a published change of the currency fills the stored rows', async () => {
    const quiet = { info() {}, warn() {}, error() {}, debug() {} } as never;
    const { id } = await t.engine.insert('sd_plain', { raw: 1.2345 }, SYSTEM as any);
    const publish = async (currencyConfig: object) => {
      const capture = captureStoredExpressions(t.engine as never, quiet, 'sd_plain');
      t.engine.registry.registerObject({ ...PLAIN, fields: { ...PLAIN.fields, amount: { ...PLAIN.fields.amount, currencyConfig } } } as any);
      const report = await capture.fillChanged();
      return [report?.fields.map((f) => f.field), t.storeFor('sd_plain').get(id).amount];
    };
    expect(t.storeFor('sd_plain').get(id).amount).toBe(1.23);
    expect(await publish({ currencyMode: 'fixed', defaultCurrency: 'KWD' })).toEqual([['amount'], 1.235]);
    expect(await publish({ currencyMode: 'fixed', defaultCurrency: 'JPY' })).toEqual([['amount'], 1]);
    // The same currency declared again fills nothing.
    expect(await publish({ currencyMode: 'fixed', defaultCurrency: 'JPY' })).toEqual([undefined, 1]);
  });
});
