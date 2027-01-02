// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #48129 (record 8296609929): an amount with more decimals than its currency
 * has is refused on a field declaring `currencyConfig.maxDecimals: 'currency'`,
 * at every engine write, and nowhere else. The doors above the engine are in
 * `packages/qa/dogfood/test/currency-max-decimals-48129.dogfood.test.ts`.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '../engine.js';

const limited = (config: object = {}, more: object = {}) => ({ type: 'currency', currencyConfig: { ...config, maxDecimals: 'currency' }, ...more });
const fixed = (defaultCurrency: string) => ({ currencyMode: 'fixed', defaultCurrency });
const INVOICE = { name: 'cd_invoice', fields: { title: { type: 'text' }, code: { type: 'text', valueDomain: 'iso_4217_currency' } } };
const DOC = {
  name: 'cd_doc',
  fields: {
    note: { type: 'text' },
    code: { type: 'text', valueDomain: 'iso_4217_currency' },
    own: limited({ currencyMode: 'record', currencyField: 'code' }, { label: 'Own amount' }),
    home: limited(),
    usd: limited(fixed('USD')),
    btc: limited(fixed('BTC')),
    held: limited(fixed('USD'), { readonly: true }),
    open: { type: 'currency', currencyConfig: fixed('USD') },
    any: { type: 'currency', currencyConfig: { ...fixed('USD'), maxDecimals: 'any' } },
  },
};
const LINE = {
  name: 'cd_line',
  fields: {
    note: { type: 'text' },
    invoice: { type: 'master_detail', reference: 'cd_invoice' },
    amount: limited({ currencyMode: 'record', currencyField: 'invoice.code' }),
  },
};

function boot() {
  const stores = new Map<string, Map<string, any>>();
  const storeFor = (o: string) => stores.get(o) ?? stores.set(o, new Map()).get(o)!;
  const matches = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([k, v]: [string, any]) => {
    if (k === '$and') return v.every((w: any) => matches(row, w));
    if (k.startsWith('$')) throw new Error(`the test's driver does not implement ${k}`);
    if (v !== null && typeof v === 'object' && '$in' in v) return v.$in.includes(row[k]);
    return row[k] === (v !== null && typeof v === 'object' && '$eq' in v ? v.$eq : v);
  });
  const reads: string[] = [];
  let n = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) { reads.push(o); return [...storeFor(o).values()].filter((r) => matches(r, ast?.where)).slice(0, ast?.limit).map((r) => ({ ...r })); },
    async findOne(o: string, ast: any) { return (await driver.find(o, ast))[0] ?? null; },
    async create(o: string, data: any) { const row = { ...data, id: data.id ?? `r${n += 1}` }; storeFor(o).set(row.id, row); return row; },
    async update(o: string, id: string, data: any) { const row = { ...storeFor(o).get(id), ...data, id }; storeFor(o).set(id, row); return row; },
    async bulkCreate(o: string, rows: any[]) { return Promise.all(rows.map((r) => driver.create(o, r))); },
    async updateMany(o: string, ast: any, data: any) { const hit = [...storeFor(o).values()].filter((r) => matches(r, ast?.where)); hit.forEach((r) => Object.assign(r, data)); return hit.length; },
    async delete() { return true; }, async deleteMany() { return 0; }, async count() { return 0; },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; }, async commit() {}, async rollback() {},
  };
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  return { engine, storeFor, reads };
}

const SYSTEM = { context: { isSystem: true } } as any;
const USER = { context: { userId: 'ann' } } as any;

describe('an amount with more decimals than its currency has (#48129)', () => {
  let t: ReturnType<typeof boot>;
  let settingsReads = 0;
  beforeEach(async () => {
    t = boot();
    await t.engine.init();
    for (const object of [INVOICE, DOC, LINE]) t.engine.registry.registerObject(object as any);
    settingsReads = 0;
    t.engine.setHomeLocalizationResolver(async () => { settingsReads += 1; return { currency: 'JPY' }; });
  });
  /** `ok`, or the findings as `field:scale:actual`. */
  const said = (write: Promise<unknown>) => write.then(() => 'ok', (e: any) => {
    if (!e?.fields) throw e;
    expect([e.code, ...e.fields.map((f: any) => f.code)]).toEqual(['VALIDATION_FAILED', ...e.fields.map(() => 'max_scale')]);
    return e.fields.map((f: any) => `${f.field}:${f.constraint.scale}:${f.constraint.actual}`).join(' ');
  });
  const insert = (data: object, as = USER, object = 'cd_doc') => said(t.engine.insert(object, data, as));
  const update = (data: object, as = USER, object = 'cd_doc') => said(t.engine.update(object, data, as));
  const put = (row: any, object = 'cd_doc') => t.storeFor(object).set(row.id, row);

  it('is refused on an insert, by the field\'s own currency: fixed, the record\'s, the organization\'s', async () => {
    expect(await insert({ usd: 10.005, code: 'KWD', own: 1.2345, home: 10.5 })).toBe('own:3:4 home:0:1 usd:2:3');
    expect(t.storeFor('cd_doc').size).toBe(0);
    expect(await insert({ usd: 10.05, code: 'KWD', own: 1.234, home: 10 })).toBe('ok');
    expect(await insert({ usd: -10.005 }, SYSTEM)).toBe('usd:2:3');
    expect(await insert({ usd: 0.1 + 0.2 })).toBe('usd:2:17');
    expect(await insert({ usd: 1e-7 })).toBe('usd:2:7');
    expect(await insert({ usd: '10.005' })).toBe('usd:2:3');
    expect(await insert({ usd: 0, own: null, home: null })).toBe('ok');
  });

  it('names the field as a person reads it, and the currency', async () => {
    const e: any = await t.engine.insert('cd_doc', { code: 'JPY', own: 10.5 }, USER).then(() => null, (err) => err);
    expect(e.status ?? e.statusCode ?? 400).toBe(400);
    expect(e.fields).toEqual([expect.objectContaining({
      field: 'own', code: 'max_scale', label: 'Own amount', constraint: { scale: 0, actual: 1, currency: 'JPY' },
      message: 'Own amount must have at most 0 decimal places (got 1)',
    })]);
  });

  it('is stored as sent without the key, under `any`, with no currency known, and on a readonly field', async () => {
    const row = { open: 1.2345, any: 1.2345, btc: 0.00012345 };
    expect(await insert({ id: 'a', ...row })).toBe('ok');
    expect(t.storeFor('cd_doc').get('a')).toMatchObject(row);
    expect(await insert({ held: 1.2345 }, SYSTEM)).toBe('ok');
    t.engine.setHomeLocalizationResolver(async () => ({}));
    expect(await insert({ home: 1.2345 })).toBe('ok');
  });

  it('a batch that goes on past a refused row refuses that row alone, and reads the currency once', async () => {
    const out: any[] = await (t.engine as any).insertMany('cd_doc', [{ home: 10 }, { home: 10.5 }, { home: 11.5 }, { home: 12 }], USER);
    expect(out.map((r) => r.ok)).toEqual([true, false, false, true]);
    expect(settingsReads).toBe(1);
  });

  it('nothing is read for amounts without decimals', async () => {
    expect(await insert({ home: 10, code: 'JPY', own: 5 })).toBe('ok');
    expect(settingsReads).toBe(0);
  });

  it('an update by id judges what it writes, and lets an amount stay as it is stored', async () => {
    put({ id: 'd', usd: 1.2345, code: 'USD', own: 1.2345, home: 1.5, note: 'a' });
    expect(await update({ id: 'd', usd: 1.23456 })).toBe('usd:2:5');
    expect(await update({ id: 'd', note: 'b' })).toBe('ok');
    // The whole record sent back, as a form or an import does.
    expect(await update({ id: 'd', usd: 1.2345, code: 'USD', own: 1.2345, home: 1.5, note: 'c' })).toBe('ok');
    expect(await update({ id: 'd', usd: 1.23 })).toBe('ok');
    expect(await update({ id: 'd', usd: 1.2345 })).toBe('usd:2:4');
  });

  it('a save that changes only the currency is refused where the stored amount does not fit the new one', async () => {
    put({ id: 'd', code: 'KWD', own: 10.125 });
    expect(await update({ id: 'd', code: 'JPY' })).toBe('own:0:3');
    expect(t.storeFor('cd_doc').get('d').code).toBe('KWD');
    expect(await update({ id: 'd', code: 'JPY', own: 10.125 })).toBe('own:0:3');
    expect(await update({ id: 'd', code: 'JPY', own: 10 })).toBe('ok');
    expect(await update({ id: 'd', code: 'USD' })).toBe('ok');
  });

  it('what a hook writes is judged, and what it repairs passes', async () => {
    let write: (data: any) => void = (data) => { data.usd = 1.005; };
    for (const event of ['beforeInsert', 'beforeUpdate']) t.engine.registerHook(event, async (ctx: any) => { write(ctx.input.data); }, { object: 'cd_doc' } as any);
    put({ id: 'd', usd: 1 });
    expect([await insert({ note: 'a' }), await update({ id: 'd', note: 'a' })]).toEqual(['usd:2:3', 'usd:2:3']);
    write = (data) => { data.usd = Math.round(data.usd * 100) / 100; };
    expect([await insert({ usd: 1.2345 }), await update({ id: 'd', usd: 1.2345 })]).toEqual(['ok', 'ok']);
  });

  it('an update by condition is refused whole for one matched row whose currency cannot hold it', async () => {
    const where = (data: object) => said(t.engine.update('cd_doc', data, { where: { note: 'x' }, multi: true, ...SYSTEM } as any));
    put({ id: 'a', note: 'x', code: 'KWD', own: 1.125, usd: 1.2345 });
    put({ id: 'b', note: 'x', code: 'JPY', own: 1, usd: 1.2345 });
    expect(await where({ own: 2.5 })).toBe('own:0:1');
    expect([t.storeFor('cd_doc').get('a').own, t.storeFor('cd_doc').get('b').own]).toEqual([1.125, 1]);
    expect(await where({ code: 'USD' })).toBe('own:2:3');
    // Every matched row holds it already.
    expect(await where({ usd: 1.2345 })).toBe('ok');
    expect(await where({ own: 2 })).toBe('ok');
  });

  it('a child amount is judged by its parent\'s currency, and again when it moves to another parent', async () => {
    put({ id: 'kw', code: 'KWD' }, 'cd_invoice'); put({ id: 'jp', code: 'JPY' }, 'cd_invoice'); put({ id: 'kw2', code: 'KWD' }, 'cd_invoice');
    expect(await insert({ invoice: 'jp', amount: 1.5 }, SYSTEM, 'cd_line')).toBe('amount:0:1');
    expect(await insert({ id: 'l', invoice: 'kw', amount: 1.125 }, SYSTEM, 'cd_line')).toBe('ok');
    expect(await update({ id: 'l', invoice: 'jp' }, SYSTEM, 'cd_line')).toBe('amount:0:3');
    put({ id: 'old', invoice: 'kw', amount: 1.23456 }, 'cd_line');
    // Another parent in the same currency: the amount and its currency stay as they are.
    expect(await update({ id: 'old', invoice: 'kw2' }, SYSTEM, 'cd_line')).toBe('ok');
  });

  it('the preview answers as the write does', async () => {
    const preview = async (data: Record<string, unknown>, mode: 'insert' | 'update') => ((await t.engine.validate('cd_doc', data, { mode, ...SYSTEM } as any)) as any).results[0]
      .errors.map((e: any) => `${e.field}:${e.code}`);
    put({ id: 'd', code: 'KWD', own: 10.125, usd: 1.2345 });
    expect([await preview({ usd: 1.005 }, 'insert'), await preview({ usd: 1.05 }, 'insert')]).toEqual([['usd:max_scale'], []]);
    expect([await preview({ id: 'd', code: 'JPY' }, 'update'), await preview({ id: 'd', usd: 1.2345 }, 'update')]).toEqual([['own:max_scale'], []]);
  });
});
