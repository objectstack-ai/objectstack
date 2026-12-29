// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0144 D5] The write-time home projection through the engine's write
// seams, on the in-memory face: a driver double whose `find` is the engine's
// own in-memory reading of a driver query (`applyDriverQueryInMemory`: where,
// orderBy, limit, fields), so the rate row the projection picks is chosen by
// the same `effective_date <= date ORDER BY effective_date DESC LIMIT 1` a
// SQL driver runs. ⛔ No driver-memory arm: its test consumers are a closed
// census (`check:driver-memory-census`). The double ignores `tenantId`, so
// organization isolation of the rate read is not pinned here: the same pins,
// and the two-organization one, on SQLite and Postgres are packages/qa/dogfood's
// `test/home-amount-projection.test.ts`.
//
// Pinned here, per seam (insert, insertMany, by-id update, predicate update,
// the validate() preview):
//
//  - the stored home amount is amount ÷ rate, rounded to the home currency's
//    CLDR fraction digits,
//    stored with the rate used; the same currency as home is rate 1, read-free;
//  - a missing rate refuses ERR_EXCHANGE_RATE_MISSING and an unset home
//    currency ERR_HOME_CURRENCY_UNSET, and nothing is written;
//  - the two projected fields: a caller's value is stripped (`readonly`) and
//    recomputed over, a system or `preserveAudit` writer's value is recomputed
//    over, a `defaultValue` never stands; a rate field declaring a `scale`
//    below the rate's decimals stores the full rate, never rounded and never
//    refused (a `readonly` value is checked for shape only, so the declared
//    scale reaches display only);
//  - a `datetime` document date is dated in the organization's
//    `localization.timezone` (UTC when unset); a `date` is its own day;
//  - an update projects when it moves the amount, its code or its document
//    date, and never otherwise (a corrected rate reaches stored rows only
//    through a recompute);
//  - [ADR-0144 D2, amended] a line whose amount follows its header's currency
//    (`currencyField: 'header.currency_code'`) is converted from the header's
//    code at every seam, the batch reads each header once, a line moved to
//    another header is converted from that header's code, and the recompute
//    reads the master_detail column, never the dotted pointer.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { EngineUpdateOptions } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';
import type { HomeCurrencyUnsetWording } from './home-amount-projection.js';
import { applyDriverQueryInMemory } from './driver-query-in-memory.js';
import {
  recomputeHomeAmounts,
  assertHomeAmountRecomputeSince,
  homeAmountRecomputeComplete,
  formatHomeAmountRecomputeReport,
  type HomeAmountRecomputeOptions,
} from './home-amount-recompute.js';
import { recomputeBaseQuantities } from './base-quantity-recompute.js';

function makeDriver() {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  const finds: Record<string, number> = {};
  let n = 0;
  const select = (object: string, ast: any) =>
    applyDriverQueryInMemory(Array.from(storeFor(object).values()), {
      where: ast?.where, orderBy: ast?.orderBy, limit: ast?.limit, offset: ast?.offset,
    });
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) {
      finds[object] = (finds[object] ?? 0) + 1;
      return select(object, ast).map((r) => ({ ...r }));
    },
    async findOne(object: string, ast: any) {
      const [hit] = select(object, { ...ast, limit: 1 });
      return hit ? { ...hit } : null;
    },
    async create(object: string, data: Record<string, unknown>) {
      n += 1;
      const id = (data.id as string) ?? `r_${n}`;
      const row = { ...data, id };
      storeFor(object).set(id, row);
      return { ...row };
    },
    async update(object: string, id: string, data: Record<string, unknown>) {
      const s = storeFor(object);
      const row = { ...s.get(id), ...data, id };
      s.set(id, row);
      return { ...row };
    },
    async updateMany(object: string, ast: any, data: Record<string, unknown>) {
      const s = storeFor(object);
      const hits = select(object, ast);
      for (const r of hits) s.set(r.id as string, { ...s.get(r.id as string), ...data });
      return hits.length;
    },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async deleteMany() { return 0; },
    async count(object: string, ast: any) { return select(object, ast).length; },
    async bulkCreate(object: string, rows: Record<string, unknown>[]) {
      return Promise.all(rows.map((r) => this.create(object, r)));
    },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, storeFor, finds };
}

/** The rate table's shape (`sys_exchange_rate`, owned by platform-objects; a stand-in here). */
const RATE_OBJECT = {
  name: 'sys_exchange_rate',
  fields: {
    currency: { type: 'text', valueDomain: 'iso_4217_currency' },
    rate: { type: 'number', scale: 12, precision: 24 },
    effective_date: { type: 'date' },
  },
};

const HOME_AMOUNT = { field: 'amount_home', rateDate: 'invoice_date', rateField: 'amount_rate' };
const invoice = (over: { home?: Record<string, unknown>; rate?: Record<string, unknown>; dateType?: 'date' | 'datetime' } = {}) => ({
  name: 'fx_invoice',
  fields: {
    title: { type: 'text' },
    currency_code: { type: 'text', valueDomain: 'iso_4217_currency' },
    invoice_date: { type: over.dateType ?? 'date' },
    amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: HOME_AMOUNT } },
    amount_home: { type: 'currency', readonly: true, ...over.home },
    amount_rate: { type: 'number', readonly: true, ...over.rate },
  },
});

type Thrown = (Error & { code?: string; status?: number; field?: string; fields?: Array<{ field: string; code: string }> }) | null;
const refusalOf = async (p: Promise<unknown>): Promise<Thrown> => p.then(() => null, (e) => e as Thrown);

const SYS = { context: { isSystem: true } } as const;
const BATCH: EngineUpdateOptions = { where: { title: 'batch' }, multi: true };

/** `home: null` composes no home-currency resolver at all (no settings service). */
async function boot(object = invoice(), home: string | null = 'CNY') {
  const engine = new ObjectQL();
  const d = makeDriver();
  engine.registerDriver(d.driver, true);
  await engine.init();
  engine.registry.registerObject(RATE_OBJECT as any);
  engine.registry.registerObject(object as any);
  if (home !== null) engine.setHomeLocalizationResolver(async () => ({ currency: home }));
  const rate = (currency: string, effective_date: string, value: number) =>
    d.storeFor('sys_exchange_rate').set(`${currency}_${effective_date}`, { id: `${currency}_${effective_date}`, currency, effective_date, rate: value });
  return { engine, ...d, rate };
}

describe('insert: the home amount is the amount divided by the rate in force on the document date', () => {
  let t: Awaited<ReturnType<typeof boot>>;
  beforeEach(async () => {
    t = await boot();
    t.rate('USD', '2026-01-01', 0.1389);
    t.rate('USD', '2026-04-01', 0.15);
    t.rate('EUR', '2026-01-01', 0.128);
  });

  it('USD 10,000 at 0.1389 into CNY stores ¥71,994.24 and the rate 0.1389', async () => {
    const row = await t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', invoice_date: '2026-03-15', amount: 10000 });
    expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: 71994.24, amount_rate: 0.1389 });
    expect(row).toMatchObject({ amount_home: 71994.24, amount_rate: 0.1389 });
  });

  it('a batch converts each row at its own currency and date, reading each (currency, date) rate once', async () => {
    const before = t.finds.sys_exchange_rate ?? 0;
    await t.engine.insert('fx_invoice', [
      { title: 'a', currency_code: 'USD', invoice_date: '2026-03-15', amount: 100 },
      { title: 'b', currency_code: 'USD', invoice_date: '2026-03-15', amount: 200 },
      { title: 'c', currency_code: 'USD', invoice_date: '2026-04-02', amount: 150 },
      { title: 'd', currency_code: 'EUR', invoice_date: '2026-03-15', amount: 64 },
    ]);
    const byTitle = Object.fromEntries([...t.storeFor('fx_invoice').values()].map((r) => [r.title, [r.amount_home, r.amount_rate]]));
    expect(byTitle).toEqual({ a: [719.94, 0.1389], b: [1439.88, 0.1389], c: [1000, 0.15], d: [500, 0.128] });
    expect((t.finds.sys_exchange_rate ?? 0) - before).toBe(3);
  });

  it('the same currency as home is rate 1 and reads no rate', async () => {
    const before = t.finds.sys_exchange_rate ?? 0;
    const row = await t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'CNY', amount: 12.345 });
    expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: 12.35, amount_rate: 1 });
    // 1.005 is 1.00499999… as a double: a float rounding stores 1.00, the decimal one 1.01.
    const half = await t.engine.insert('fx_invoice', { title: 'i2', currency_code: 'CNY', amount: 1.005 });
    expect(t.storeFor('fx_invoice').get(half.id)).toMatchObject({ amount_home: 1.01, amount_rate: 1 });
    expect(t.finds.sys_exchange_rate ?? 0).toBe(before);
  });

  it('a blank amount stores a blank home amount and rate', async () => {
    const row = await t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', invoice_date: '2026-03-15' });
    expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: null, amount_rate: null });
  });

  it('no rate on or before the document date refuses ERR_EXCHANGE_RATE_MISSING, and nothing is written', async () => {
    const err = await refusalOf(t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', invoice_date: '2025-12-31', amount: 1 }));
    expect({ code: err?.code, status: err?.status, field: err?.field }).toEqual({ code: 'ERR_EXCHANGE_RATE_MISSING', status: 400, field: 'amount' });
    expect(err?.message).toContain('no exchange rate for USD has an effective date on or before 2025-12-31');
    const noRow = await refusalOf(t.engine.insert('fx_invoice', { title: 'i2', currency_code: 'JPY', invoice_date: '2026-03-15', amount: 1 }));
    expect(noRow?.code).toBe('ERR_EXCHANGE_RATE_MISSING');
    expect(t.storeFor('fx_invoice').size).toBe(0);
  });

  it('a foreign amount with a blank document date is refused on the date', async () => {
    const err = await refusalOf(t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', amount: 1 }));
    expect(err?.code).toBe('VALIDATION_FAILED');
    expect(err?.fields?.map((f) => [f.field, f.code])).toEqual([['invoice_date', 'required']]);
    expect(t.storeFor('fx_invoice').size).toBe(0);
  });

  it('a blank code is the currency-code refusal, not a rate lookup', async () => {
    const err = await refusalOf(t.engine.insert('fx_invoice', { title: 'i1', invoice_date: '2026-03-15', amount: 1 }));
    expect(err?.code).toBe('ERR_CURRENCY_CODE_REQUIRED');
  });

  it('insertMany culls a refused row per row and stores the rest', async () => {
    const outcomes = await t.engine.insertMany('fx_invoice', [
      { title: 'ok', currency_code: 'USD', invoice_date: '2026-03-15', amount: 100 },
      { title: 'no-rate', currency_code: 'JPY', invoice_date: '2026-03-15', amount: 100 },
    ]);
    expect(outcomes.map((o: any) => [o.ok, o.error?.code])).toEqual([[true, undefined], [false, 'ERR_EXCHANGE_RATE_MISSING']]);
    expect([...t.storeFor('fx_invoice').values()].map((r) => r.title)).toEqual(['ok']);
  });
});

describe('the home currency is the organization\'s setting, never a default', () => {
  it('no resolver (no settings service) refuses ERR_HOME_CURRENCY_UNSET', async () => {
    const t = await boot(invoice(), null);
    const err = await refusalOf(t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', invoice_date: '2026-03-15', amount: 1 }));
    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'ERR_HOME_CURRENCY_UNSET', status: 400 });
    expect(err?.message).toContain('localization.currency');
    expect(t.storeFor('fx_invoice').size).toBe(0);
  });

  it('the resolver is asked for the row\'s organization', async () => {
    const t = await boot(invoice(), null);
    const asked: Array<string | undefined> = [];
    t.engine.setHomeLocalizationResolver(async (org) => { asked.push(org); return { currency: 'CNY' }; });
    await t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'CNY', amount: 1 }, { context: { isSystem: true, tenantId: 'org_a' } } as any);
    expect(asked).toEqual(['org_a']);
  });
});

describe('the unset refusal is worded by the host that owns the setting, and is the engine\'s own otherwise (objectstack#46460)', () => {
  /** Registers the reading of an unset currency with `wording` beside it, as a host does; `undefined` registers the reading alone. */
  const word = (engine: ObjectQL, wording: HomeCurrencyUnsetWording | undefined, held?: string) =>
    engine.setHomeLocalizationResolver(Object.assign(async () => ({ currency: held }), wording ? { unsetCurrencyWording: wording } : {}));
  const ROW = { title: 'i1', currency_code: 'USD', invoice_date: '2026-03-15', amount: 1 };
  const english = async () => {
    const t = await boot(invoice(), null);
    return (await refusalOf(t.engine.insert('fx_invoice', ROW)))!.message;
  };

  it('a registered wording gives the sentence; the code, status and fields stay the engine\'s', async () => {
    const t = await boot(invoice(), null);
    const asked: unknown[] = [];
    word(t.engine, (input) => { asked.push(input); return 'Kein Betrag ohne Standardwährung.'; });
    const err = await refusalOf(t.engine.insert('fx_invoice', ROW, { context: { tenantId: 'org_a', locale: 'de-DE', workspaceLocale: 'fr' } } as any)) as any;
    expect(err.message).toBe('Kein Betrag ohne Standardwährung.');
    expect({ code: err.code, status: err.status, httpStatus: err.httpStatus, object: err.object, field: err.field, setting: err.setting })
      .toEqual({ code: 'ERR_HOME_CURRENCY_UNSET', status: 400, httpStatus: 400, object: 'fx_invoice', field: 'amount', setting: 'localization.currency' });
    expect(asked).toEqual([{
      organizationId: 'org_a', object: 'fx_invoice', operation: 'insert', field: 'amount', held: undefined, locale: 'de-DE', workspaceLocale: 'fr',
    }]);
    expect(t.storeFor('fx_invoice').size).toBe(0);
  });

  it('a write that carries no language asks with none, and a setting that holds no currency code is handed over', async () => {
    const t = await boot(invoice(), 'dollars');
    const asked: any[] = [];
    word(t.engine, (input) => { asked.push(input); return 'worded'; }, 'dollars');
    const err = await refusalOf(t.engine.insert('fx_invoice', ROW));
    expect(err?.message).toBe('worded');
    expect(asked).toEqual([{
      organizationId: undefined, object: 'fx_invoice', operation: 'insert', field: 'amount', held: 'dollars', locale: undefined, workspaceLocale: undefined,
    }]);
  });

  it('a wording that throws or rejects never becomes the failure: the English sentence, the same code', async () => {
    const expected = await english();
    for (const wording of [
      () => { throw new Error('i18n is down'); },
      async () => { throw new Error('settings read failed'); },
    ]) {
      const t = await boot(invoice(), null);
      word(t.engine, wording);
      const err = await refusalOf(t.engine.insert('fx_invoice', ROW));
      expect({ code: err?.code, status: err?.status, message: err?.message }).toEqual({ code: 'ERR_HOME_CURRENCY_UNSET', status: 400, message: expected });
      expect(t.storeFor('fx_invoice').size).toBe(0);
    }
  });

  it('a wording that answers nothing, blank text or no text leaves the English sentence', async () => {
    const expected = await english();
    for (const answer of [undefined, '', '   ', 42, null]) {
      const t = await boot(invoice(), null);
      word(t.engine, () => answer as never);
      const err = await refusalOf(t.engine.insert('fx_invoice', ROW));
      expect({ code: err?.code, message: err?.message }).toEqual({ code: 'ERR_HOME_CURRENCY_UNSET', message: expected });
    }
  });

  it('taking the wording away brings the English sentence back', async () => {
    const expected = await english();
    const t = await boot(invoice(), null);
    word(t.engine, () => 'worded');
    word(t.engine, undefined);
    expect((await refusalOf(t.engine.insert('fx_invoice', ROW)))?.message).toBe(expected);
  });

  it('a record without an amount is stored while no currency is chosen, alone and in a batch, and the wording is never asked', async () => {
    const t = await boot(invoice(), null);
    let asked = 0;
    word(t.engine, () => { asked += 1; return 'worded'; });
    await t.engine.insert('fx_invoice', { title: 'plain' });
    await t.engine.insert('fx_invoice', [{ title: 'b1' }, { title: 'b2', currency_code: 'USD', invoice_date: '2026-03-15' }, { title: 'b3', amount: null }]);
    expect([...t.storeFor('fx_invoice').values()].map((r) => r.title).sort()).toEqual(['b1', 'b2', 'b3', 'plain']);
    expect(asked).toBe(0);
  });
});

describe('a datetime document date is dated in the organization\'s localization.timezone', () => {
  // 2026-03-15T17:00Z is 01:00 on 2026-03-16 in Shanghai, and still the 15th in UTC.
  const AT_0100_SHANGHAI = '2026-03-15T17:00:00Z';
  async function bootZoned(zones: Record<string, string | undefined>) {
    const t = await boot(invoice({ dateType: 'datetime' }), null);
    const asked: Array<string | undefined> = [];
    t.engine.setHomeLocalizationResolver(async (org) => { asked.push(org); return { currency: 'CNY', timezone: zones[org ?? ''] }; });
    t.rate('USD', '2026-03-15', 0.1389);
    t.rate('USD', '2026-03-16', 0.15);
    return { ...t, asked };
  }
  const as = (org: string) => ({ context: { isSystem: true, tenantId: org } }) as any;

  it('an Asia/Shanghai organization writing at 01:00 local time gets the rate of that local day', async () => {
    const t = await bootZoned({ org_sh: 'Asia/Shanghai' });
    const row = await t.engine.insert('fx_invoice', { title: 'sh', currency_code: 'USD', invoice_date: AT_0100_SHANGHAI, amount: 1500 }, as('org_sh'));
    expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: 10000, amount_rate: 0.15 });
    // One localization read per organization per write answers the currency and the timezone.
    expect(t.asked).toEqual(['org_sh']);
  });

  it('a UTC organization, or one with no timezone set, keeps the UTC day', async () => {
    const t = await bootZoned({ org_utc: 'UTC', org_unset: undefined });
    for (const org of ['org_utc', 'org_unset']) {
      const row = await t.engine.insert('fx_invoice', { title: org, currency_code: 'USD', invoice_date: AT_0100_SHANGHAI, amount: 1389 }, as(org));
      expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: 10000, amount_rate: 0.1389 });
    }
  });

  it('an update of the datetime re-dates it in the same timezone', async () => {
    const t = await bootZoned({ org_sh: 'Asia/Shanghai' });
    const row = await t.engine.insert('fx_invoice', { title: 'sh', currency_code: 'USD', invoice_date: '2026-03-15T03:00:00Z', amount: 1389 }, as('org_sh'));
    expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: 10000, amount_rate: 0.1389 });
    await t.engine.update('fx_invoice', { id: row.id, invoice_date: AT_0100_SHANGHAI }, as('org_sh'));
    expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: 9260, amount_rate: 0.15 });
  });

  it('a date document date is never moved by the timezone', async () => {
    const t = await boot(invoice(), null);
    t.engine.setHomeLocalizationResolver(async () => ({ currency: 'CNY', timezone: 'Asia/Shanghai' }));
    t.rate('USD', '2026-03-15', 0.1389);
    t.rate('USD', '2026-03-16', 0.15);
    const row = await t.engine.insert('fx_invoice', { title: 'd', currency_code: 'USD', invoice_date: '2026-03-15', amount: 1389 }, as('org_sh'));
    expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: 10000, amount_rate: 0.1389 });
  });
});

describe('only the engine writes the home and rate fields', () => {
  it('a caller\'s value is stripped as readonly and the projection is stored', async () => {
    const t = await boot();
    t.rate('USD', '2026-01-01', 0.1389);
    const events: any[] = [];
    const row = await t.engine.insert(
      'fx_invoice',
      { title: 'i1', currency_code: 'USD', invoice_date: '2026-03-15', amount: 10000, amount_home: 1, amount_rate: 2 },
      { onFieldsDropped: (e: any) => events.push(e) } as any,
    );
    expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: 71994.24, amount_rate: 0.1389 });
    expect(events.map((e) => [e.reason, e.fields])).toEqual([['readonly', ['amount_home', 'amount_rate']]]);
    const strict = await refusalOf(t.engine.insert(
      'fx_invoice', { title: 'i2', currency_code: 'USD', invoice_date: '2026-03-15', amount: 1, amount_home: 1 }, { strictReadonlyWrites: true } as any,
    ));
    expect(strict?.code).toBe('ERR_READONLY_FIELD_REJECTED');
  });

  it('a system writer\'s value is recomputed over, on insert and on update', async () => {
    const t = await boot();
    t.rate('USD', '2026-01-01', 0.1389);
    const row = await t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', invoice_date: '2026-03-15', amount: 10000, amount_home: 1, amount_rate: 2 }, SYS);
    expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: 71994.24, amount_rate: 0.1389 });
    await t.engine.update('fx_invoice', { id: row.id, amount_home: 5 }, SYS);
    expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: 71994.24, amount_rate: 0.1389 });
  });

  it('a preserveAudit (historical import) update of the home field is recomputed over, not kept', async () => {
    const t = await boot();
    t.rate('USD', '2026-01-01', 0.1389);
    const row = await t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', invoice_date: '2026-03-15', amount: 10000 });
    await t.engine.update('fx_invoice', { id: row.id, amount_home: 99999, amount_rate: 0.5 }, { context: { preserveAudit: true } } as any);
    expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: 71994.24, amount_rate: 0.1389 });
  });

  it('a defaultValue on the home or rate field never stands', async () => {
    const t = await boot(invoice({ home: { defaultValue: 0 }, rate: { defaultValue: 1 } }));
    t.rate('USD', '2026-01-01', 0.1389);
    const row = await t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', invoice_date: '2026-03-15', amount: 10000 });
    expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: 71994.24, amount_rate: 0.1389 });
    const blank = await t.engine.insert('fx_invoice', { title: 'i2', currency_code: 'USD', invoice_date: '2026-03-15' });
    expect(t.storeFor('fx_invoice').get(blank.id)).toMatchObject({ amount_home: null, amount_rate: null });
  });

  it('a rate field declaring a scale below the rate\'s decimals stores the rate unrounded, and converts with all of it', async () => {
    // `readonly` values are judged for SHAPE only (`ReadonlyValueScope`), so a
    // declared `scale` is no write constraint on the rate field, and every
    // numeric column is the same exact decimal: the stored rate is the rate
    // row's own value, and the stored home amount reproduces from it.
    const t = await boot(invoice({ rate: { scale: 4 } }));
    t.rate('USD', '2026-02-01', 0.138912345678);
    const row = await t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', invoice_date: '2026-02-15', amount: 10000 });
    // 10000 ÷ 0.138912345678 = 71987.84…; at the rounded 0.1389 it would be 71994.24.
    expect(t.storeFor('fx_invoice').get(row.id)).toMatchObject({ amount_home: 71987.84, amount_rate: 0.138912345678 });
  });
});

describe('update: the projection follows the amount, its code and its document date', () => {
  let t: Awaited<ReturnType<typeof boot>>;
  let id: string;
  beforeEach(async () => {
    t = await boot();
    t.rate('USD', '2026-01-01', 0.1389);
    t.rate('USD', '2026-04-01', 0.15);
    t.rate('EUR', '2026-01-01', 0.128);
    id = (await t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', invoice_date: '2026-03-15', amount: 10000 })).id;
  });
  const stored = () => t.storeFor('fx_invoice').get(id);

  it('an amount change converts again at the same rate', async () => {
    await t.engine.update('fx_invoice', { id, amount: 1389 });
    expect(stored()).toMatchObject({ amount_home: 10000, amount_rate: 0.1389 });
  });

  it('a code change converts at the new currency\'s rate', async () => {
    await t.engine.update('fx_invoice', { id, currency_code: 'EUR' });
    expect(stored()).toMatchObject({ amount_home: 78125, amount_rate: 0.128 });
    await t.engine.update('fx_invoice', { id, currency_code: 'CNY' });
    expect(stored()).toMatchObject({ amount_home: 10000, amount_rate: 1 });
  });

  it('a date change picks the rate in force on the new date', async () => {
    await t.engine.update('fx_invoice', { id, invoice_date: '2026-04-01' });
    expect(stored()).toMatchObject({ amount_home: 66666.67, amount_rate: 0.15 });
  });

  it('clearing the amount clears the home amount and rate', async () => {
    await t.engine.update('fx_invoice', { id, amount: null });
    expect(stored()).toMatchObject({ amount_home: null, amount_rate: null });
  });

  it('an unrelated edit after a rate correction leaves the stored conversion alone', async () => {
    t.rate('USD', '2026-01-01', 0.2);
    const before = t.finds.sys_exchange_rate ?? 0;
    await t.engine.update('fx_invoice', { id, title: 'renamed' });
    expect(stored()).toMatchObject({ title: 'renamed', amount_home: 71994.24, amount_rate: 0.1389 });
    expect(t.finds.sys_exchange_rate ?? 0).toBe(before);
  });

  it('a date change with no rate in force refuses, and the stored row is untouched', async () => {
    const err = await refusalOf(t.engine.update('fx_invoice', { id, invoice_date: '2025-06-30' }));
    expect(err?.code).toBe('ERR_EXCHANGE_RATE_MISSING');
    expect(err?.message).toContain(`(record ${id})`);
    expect(stored()).toMatchObject({ invoice_date: '2026-03-15', amount_home: 71994.24 });
  });
});

describe('predicate update: one patch for every matched row', () => {
  let t: Awaited<ReturnType<typeof boot>>;
  beforeEach(async () => {
    t = await boot();
    t.rate('USD', '2026-01-01', 0.1389);
    t.rate('EUR', '2026-01-01', 0.128);
    await t.engine.insert('fx_invoice', { title: 'batch', currency_code: 'USD', invoice_date: '2026-03-15', amount: 10000 });
    await t.engine.insert('fx_invoice', { title: 'batch', currency_code: 'USD', invoice_date: '2026-03-15', amount: 2000 });
  });

  it('a patch that converts every row to one value stores it', async () => {
    await t.engine.update('fx_invoice', { amount: 128, currency_code: 'EUR' }, BATCH);
    expect([...t.storeFor('fx_invoice').values()].map((r) => [r.amount_home, r.amount_rate])).toEqual([[1000, 0.128], [1000, 0.128]]);
  });

  it('a patch that converts rows to different values is refused before anything is written', async () => {
    const err = await refusalOf(t.engine.update('fx_invoice', { currency_code: 'EUR' }, BATCH));
    expect(err?.code).toBe('VALIDATION_FAILED');
    expect(err?.message).toContain('update those rows by id');
    expect([...t.storeFor('fx_invoice').values()].map((r) => r.currency_code)).toEqual(['USD', 'USD']);
  });
});

describe('validate(): the preview refuses what the write refuses', () => {
  it('insert and by-id update previews answer the projection\'s refusal as the row\'s finding', async () => {
    const t = await boot();
    t.rate('USD', '2026-01-01', 0.1389);
    const preview = await t.engine.validate('fx_invoice', [
      { title: 'p1', currency_code: 'JPY', invoice_date: '2026-03-15', amount: 1 },
      { title: 'p2', currency_code: 'USD', invoice_date: '2026-03-15', amount: 1 },
    ]);
    expect(preview.results?.map((r) => r.valid)).toEqual([false, true]);
    expect(preview.results?.[0]?.errors).toEqual([
      { field: 'amount', code: 'ERR_EXCHANGE_RATE_MISSING', message: expect.stringContaining('no exchange rate for JPY') },
    ]);
    const row = await t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', invoice_date: '2026-03-15', amount: 1 });
    const update = await t.engine.validate('fx_invoice', { id: row.id, invoice_date: '2025-01-01' }, { mode: 'update' });
    expect(update.results?.[0]?.errors?.map((e) => e.code)).toEqual(['ERR_EXCHANGE_RATE_MISSING']);
    expect((await t.engine.validate('fx_invoice', { id: row.id, title: 'x' }, { mode: 'update' })).valid).toBe(true);
  });
});

// ── The explicit recompute (`recomputeHomeAmounts`, `os migrate recompute-home-amounts`) ──
//
// [ADR-0144 D5, D7 parameter 1, Open item 8] A stored home amount moves only
// through this run. Pinned on the same harness, so every number it reports and
// writes is checked against what the write stores for the same row.

/** The audit ledger's shape (`sys_audit_log`, owned by plugin-audit; a stand-in here). */
const AUDIT_OBJECT = {
  name: 'sys_audit_log',
  fields: { action: { type: 'text' }, object_name: { type: 'text' }, record_id: { type: 'text' }, metadata: { type: 'textarea' } },
};

const noopLogger = { info: () => {}, warn: () => {} };
const recompute = (t: Awaited<ReturnType<typeof boot>>, options: Partial<HomeAmountRecomputeOptions> = {}) =>
  recomputeHomeAmounts(t.engine as never, noopLogger, { object: 'fx_invoice', ...options });
const auditRows = (t: Awaited<ReturnType<typeof boot>>) =>
  [...t.storeFor('sys_audit_log').values()].map((r) => ({ ...r, metadata: JSON.parse(String(r.metadata)) }));

describe('recompute: a corrected rate reaches stored rows through an explicit, reported run', () => {
  let t: Awaited<ReturnType<typeof boot>>;
  let id: string;
  const stored = () => t.storeFor('fx_invoice').get(id)!;
  beforeEach(async () => {
    t = await boot();
    t.engine.registry.registerObject(AUDIT_OBJECT as any);
    t.rate('USD', '2026-01-01', 0.1389);
    ({ id } = await t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', invoice_date: '2026-03-15', amount: 10000 }));
    t.rate('USD', '2026-01-01', 0.125); // the correction: 10,000 ÷ 0.125 = 80,000
  });

  it('the dry run lists the row with its stored and recomputed values, and writes nothing', async () => {
    const before = { ...stored() };
    const report = await recompute(t);
    expect(report).toMatchObject({ applied: false, amounts: 1, changed: 1, unchanged: 0, written: 0, skippedTotal: 0 });
    expect(report.changes).toEqual([
      { recordId: id, organizationId: null, field: 'amount', from: { home: 71994.24, rate: 0.1389 }, to: { home: 80000, rate: 0.125 } },
    ]);
    expect(stored()).toEqual(before);
    expect(t.storeFor('sys_audit_log').size).toBe(0);
    expect(homeAmountRecomputeComplete(report)).toBe(false);
  });

  it('the apply writes only the home and rate fields, and a second run finds nothing', async () => {
    const before = { ...stored() };
    const applied = await recompute(t, { apply: true });
    expect(applied).toMatchObject({ applied: true, changed: 1, written: 1, failures: [], audit: { written: true } });
    const after = stored();
    expect(after).toMatchObject({ amount_home: 80000, amount_rate: 0.125 });
    const moved = Object.keys(after).filter((k) => !Object.is(after[k], before[k])).sort();
    expect(moved).toEqual(['amount_home', 'amount_rate']);
    const again = await recompute(t, { apply: true });
    expect(again).toMatchObject({ changed: 0, unchanged: 1, written: 0 });
    expect(homeAmountRecomputeComplete(again)).toBe(true);
  });

  it('a recomputed row equals what a fresh write of the same row stores', async () => {
    await recompute(t, { apply: true });
    const fresh = await t.engine.insert('fx_invoice', { title: 'fresh', currency_code: 'USD', invoice_date: '2026-03-15', amount: 10000 });
    const pick = (r: Record<string, unknown>) => [r.amount_home, r.amount_rate];
    expect(pick(stored())).toEqual(pick(t.storeFor('fx_invoice').get(fresh.id)!));
  });

  it('one audit entry per applied run, carrying its counts per organization; none for a dry run', async () => {
    await recompute(t);
    await recompute(t, { apply: true, source: 'test' });
    const rows = auditRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'update', object_name: 'fx_invoice' });
    expect(rows[0]!.metadata).toMatchObject({
      event: 'home_amount.recompute', source: 'test', object: 'fx_invoice', fields: ['amount'], since: null,
      changed: 1, written: 1, skipped: [],
      organizations: [{ organizationId: null, homeCurrency: 'CNY', amounts: 1, changed: 1, written: 1 }],
    });
  });

  it('without the audit ledger in the composition the run says so instead of failing', async () => {
    const bare = await boot();
    bare.rate('CNY', '2026-01-01', 1);
    await bare.engine.insert('fx_invoice', { title: 'i', currency_code: 'CNY', amount: 5 });
    bare.storeFor('fx_invoice').forEach((r) => { r.amount_home = 4; });
    const report = await recompute(bare, { apply: true });
    expect(report).toMatchObject({ written: 1, audit: { written: false, reason: 'ledger_not_mounted' } });
  });

  it('a run an unclassified error stops partway still writes its run entry, marked aborted, then throws', async () => {
    t.rate('EUR', '2026-01-01', 0.128);
    const second = await t.engine.insert('fx_invoice', { title: 'i2', currency_code: 'EUR', invoice_date: '2026-03-15', amount: 128 });
    t.rate('EUR', '2026-01-01', 0.125); // both rows now differ from what a write stores
    // The EUR rate read fails outright: no class names it, so it must end the walk.
    const find = t.driver.find;
    t.driver.find = async (object: string, ast: any) => {
      if (object === 'sys_exchange_rate' && JSON.stringify(ast).includes('EUR')) throw new Error('rate store unreachable');
      return find.call(t.driver, object, ast);
    };
    const thrown = await refusalOf(recompute(t, { apply: true, source: 'test' }));
    expect(thrown?.message).toBe('rate store unreachable');
    // The row before the failure landed, the one at it did not…
    expect(stored()).toMatchObject({ amount_home: 80000, amount_rate: 0.125 });
    expect(t.storeFor('fx_invoice').get(second.id)).toMatchObject({ amount_home: 1000, amount_rate: 0.128 });
    // …and the ledger says so: one run entry, aborted, with the counts it reached.
    const rows = auditRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.metadata).toMatchObject({
      event: 'home_amount.recompute', source: 'test', written: 1, aborted: 'rate store unreachable',
      organizations: [{ organizationId: null, written: 1 }],
    });
  });

  it('a dry run an unclassified error stops writes nothing, the ledger included', async () => {
    const find = t.driver.find;
    t.driver.find = async (object: string, ast: any) => {
      if (object === 'sys_exchange_rate') throw new Error('rate store unreachable');
      return find.call(t.driver, object, ast);
    };
    expect((await refusalOf(recompute(t)))?.message).toBe('rate store unreachable');
    expect(t.storeFor('sys_audit_log').size).toBe(0);
  });
});

describe('recompute: rows that cannot be converted are listed, skipped and never written (parameter 1, Open item 8)', () => {
  let t: Awaited<ReturnType<typeof boot>>;
  beforeEach(async () => {
    t = await boot();
    t.engine.registry.registerObject(AUDIT_OBJECT as any);
    t.rate('USD', '2026-01-01', 0.1389);
  });

  it('a missing rate: listed with its currency and date, skipped, nothing written, the run stays incomplete', async () => {
    const { id } = await t.engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', invoice_date: '2026-03-15', amount: 10000 });
    const ok = await t.engine.insert('fx_invoice', { title: 'i2', currency_code: 'CNY', amount: 3 });
    t.storeFor('fx_invoice').get(ok.id)!.amount_home = 2; // stale, recomputable
    t.storeFor('sys_exchange_rate').clear(); // the USD rate row is gone
    const before = { ...t.storeFor('fx_invoice').get(id)! };
    const report = await recompute(t, { apply: true });
    expect(report.skipped).toEqual([{ recordId: id, organizationId: null, field: 'amount', reason: 'rate_missing', currency: 'USD', date: '2026-03-15' }]);
    expect(report).toMatchObject({ skippedTotal: 1, changed: 1, written: 1 });
    expect(report.skippedByReason).toMatchObject({ rate_missing: 1, code_blank: 0 });
    expect(t.storeFor('fx_invoice').get(id)).toEqual(before);
    expect(t.storeFor('fx_invoice').get(ok.id)).toMatchObject({ amount_home: 3, amount_rate: 1 });
    // The gap outlives the report: the run stays incomplete and its audit entry names the row.
    expect(homeAmountRecomputeComplete(report)).toBe(false);
    expect(auditRows(t)[0]!.metadata.skipped).toEqual(report.skipped);
    expect(auditRows(t)[0]!.metadata.skippedByReason).toMatchObject({ rate_missing: 1 });
    expect(formatHomeAmountRecomputeReport(report).join('\n')).toContain('no USD rate on or before 2026-03-15');
  });

  it('a home field added over stored rows: rows without a rate stay blank, never 0, the rest are filled', async () => {
    // Rows stored before the declaration: an amount, its code, a document date, no home amount.
    const legacy = (id: string, code: string, date: string) =>
      t.storeFor('fx_invoice').set(id, { id, title: id, currency_code: code, invoice_date: date, amount: 1389, amount_home: null, amount_rate: null });
    legacy('old_usd', 'USD', '2026-03-15');
    legacy('old_jpy', 'JPY', '2026-03-15');
    const report = await recompute(t, { apply: true });
    expect(report).toMatchObject({ changed: 1, written: 1, skippedTotal: 1 });
    expect(t.storeFor('fx_invoice').get('old_usd')).toMatchObject({ amount_home: 10000, amount_rate: 0.1389 });
    expect(t.storeFor('fx_invoice').get('old_jpy')).toMatchObject({ amount_home: null, amount_rate: null });
  });

  it('a blank code beside an amount is its own class, apart from a missing rate, with its own remedy', async () => {
    t.storeFor('fx_invoice').set('codeless', { id: 'codeless', title: 'c', invoice_date: '2026-03-15', amount: 50, amount_home: null, amount_rate: null });
    const report = await recompute(t, { apply: true });
    expect(report.skipped).toEqual([{ recordId: 'codeless', organizationId: null, field: 'amount', reason: 'code_blank' }]);
    expect(report.skippedByReason).toMatchObject({ code_blank: 1, rate_missing: 0 });
    expect(t.storeFor('fx_invoice').get('codeless')).toMatchObject({ amount_home: null, amount_rate: null });
    expect(formatHomeAmountRecomputeReport(report).join('\n')).toContain('os migrate record-currency-codes --object fx_invoice');
  });

  it('a blank document date and an unset home currency are their own classes', async () => {
    t.storeFor('fx_invoice').set('undated', { id: 'undated', title: 'u', currency_code: 'USD', amount: 50 });
    expect((await recompute(t)).skipped.map((s) => s.reason)).toEqual(['document_date_blank']);
    const unset = await boot(invoice(), null);
    unset.storeFor('fx_invoice').set('x', { id: 'x', title: 'x', currency_code: 'USD', invoice_date: '2026-03-15', amount: 50 });
    const report = await recompute(unset);
    expect(report.skipped.map((s) => s.reason)).toEqual(['home_currency_unset']);
    expect(report.organizations).toEqual([expect.objectContaining({ homeCurrency: null, amounts: 1 })]);
  });
});

describe('recompute: the write\'s own rules, per organization', () => {
  it('the same currency as home is rate 1 and reads no rate', async () => {
    const t = await boot();
    const { id } = await t.engine.insert('fx_invoice', { title: 'i', currency_code: 'CNY', amount: 1.005 });
    t.storeFor('fx_invoice').get(id)!.amount_home = 1; // a stale value
    const before = t.finds.sys_exchange_rate ?? 0;
    const report = await recompute(t, { apply: true });
    expect(report.changes[0]!.to).toEqual({ home: 1.01, rate: 1 });
    expect(t.storeFor('fx_invoice').get(id)).toMatchObject({ amount_home: 1.01, amount_rate: 1 });
    expect(t.finds.sys_exchange_rate ?? 0).toBe(before);
  });

  it('a datetime document date is dated in the organization\'s timezone, for the rate and for since', async () => {
    const t = await boot(invoice({ dateType: 'datetime' }));
    let timezone: string | undefined;
    t.engine.setHomeLocalizationResolver(async () => ({ currency: 'CNY', timezone }));
    t.rate('USD', '2026-01-01', 0.1389);
    t.rate('USD', '2026-04-01', 0.15);
    // 2026-03-31T17:00Z is 01:00 on 2026-04-01 in Shanghai.
    const { id } = await t.engine.insert('fx_invoice', { title: 'o', currency_code: 'USD', invoice_date: '2026-03-31T17:00:00Z', amount: 1500 });
    expect(t.storeFor('fx_invoice').get(id)).toMatchObject({ amount_rate: 0.1389 });
    expect(await recompute(t, { since: '2026-04-01' })).toMatchObject({ amounts: 0, outsideSince: 1 });
    timezone = 'Asia/Shanghai';
    const report = await recompute(t, { since: '2026-04-01', apply: true });
    expect(report).toMatchObject({ amounts: 1, outsideSince: 0, written: 1 });
    expect(t.storeFor('fx_invoice').get(id)).toMatchObject({ amount_home: 10000, amount_rate: 0.15 });
  });

  it('since filters on the document date; a row with none is outside every window', async () => {
    const t = await boot();
    t.rate('USD', '2026-01-01', 0.1389);
    await t.engine.insert('fx_invoice', { title: 'march', currency_code: 'USD', invoice_date: '2026-03-15', amount: 1 });
    await t.engine.insert('fx_invoice', { title: 'april', currency_code: 'USD', invoice_date: '2026-04-15', amount: 1 });
    await t.engine.insert('fx_invoice', { title: 'undated', currency_code: 'CNY', amount: 1 });
    t.rate('USD', '2026-01-01', 0.5);
    const report = await recompute(t, { since: '2026-04-01' });
    expect(report).toMatchObject({ since: '2026-04-01', amounts: 1, outsideSince: 2, changed: 1 });
    const april = [...t.storeFor('fx_invoice').values()].find((r) => r.title === 'april')!;
    expect(report.changes.map((c) => c.recordId)).toEqual([april.id]);
    expect((await recompute(t)).changed).toBe(2);
  });

  it('two organizations convert into their own home currencies and are counted apart', async () => {
    const t = await boot();
    const homes: Record<string, string> = { org_a: 'CNY', org_b: 'JPY' };
    t.engine.setHomeLocalizationResolver(async (org) => ({ currency: org ? homes[org] : undefined }));
    t.rate('USD', '2026-01-01', 0.1389); // org_a's rate for USD (home CNY)
    t.rate('CNY', '2026-01-01', 0.05); // org_b's rate for CNY (home JPY)
    const as = (org: string) => ({ context: { isSystem: true, tenantId: org } }) as any;
    const a = await t.engine.insert('fx_invoice', { title: 'a', currency_code: 'USD', invoice_date: '2026-03-15', amount: 1389, organization_id: 'org_a' }, as('org_a'));
    const b = await t.engine.insert('fx_invoice', { title: 'b', currency_code: 'CNY', invoice_date: '2026-03-15', amount: 721, organization_id: 'org_b' }, as('org_b'));
    expect(t.storeFor('fx_invoice').get(b.id)).toMatchObject({ amount_home: 14420, amount_rate: 0.05 });
    t.rate('CNY', '2026-01-01', 0.048); // a correction that only org_b's row reads
    const report = await recompute(t, { apply: true });
    expect(report.organizations).toEqual([
      expect.objectContaining({ organizationId: 'org_a', homeCurrency: 'CNY', amounts: 1, unchanged: 1, changed: 0 }),
      expect.objectContaining({ organizationId: 'org_b', homeCurrency: 'JPY', amounts: 1, unchanged: 0, changed: 1, written: 1 }),
    ]);
    expect(t.storeFor('fx_invoice').get(a.id)).toMatchObject({ amount_home: 10000, amount_rate: 0.1389 });
    // 721 ÷ 0.048 = 15020.83…, whole yen: JPY has no fraction digits — in the report and in the row.
    expect(report.changes.map((c) => c.to)).toEqual([{ home: 15021, rate: 0.048 }]);
    expect(t.storeFor('fx_invoice').get(b.id)).toMatchObject({ amount_home: 15021, amount_rate: 0.048 });
  });
});

// [ruling 6670707546 item 3] `os migrate recompute-home-amounts --org`: the
// same organization scope the code backfill takes, as the run's filter.
describe('recompute: an organization filter', () => {
  async function twoOrganizations() {
    const t = await boot();
    t.rate('USD', '2026-01-01', 0.1389);
    const as = (org: string) => ({ context: { isSystem: true, tenantId: org } }) as any;
    const a = await t.engine.insert('fx_invoice', { title: 'a', currency_code: 'USD', invoice_date: '2026-03-15', amount: 1389, organization_id: 'org_a' }, as('org_a'));
    const b = await t.engine.insert('fx_invoice', { title: 'b', currency_code: 'USD', invoice_date: '2026-03-15', amount: 1389, organization_id: 'org_b' }, as('org_b'));
    t.rate('USD', '2026-01-01', 0.125); // a correction both rows read
    return { t, a, b };
  }

  it('limits the run to that organization\'s rows: the other organization\'s stored amount is not touched', async () => {
    const { t, a, b } = await twoOrganizations();
    t.engine.registry.registerObject(AUDIT_OBJECT as any);
    const update = vi.spyOn(t.driver, 'update');
    const report = await recompute(t, { organizationId: 'org_b', apply: true });
    expect(report).toMatchObject({ organizationId: 'org_b', scannedRecords: 1, changed: 1, written: 1 });
    expect(report.organizations).toEqual([expect.objectContaining({ organizationId: 'org_b', written: 1 })]);
    expect(t.storeFor('fx_invoice').get(b.id)).toMatchObject({ amount_home: 11112, amount_rate: 0.125 });
    expect(t.storeFor('fx_invoice').get(a.id)).toMatchObject({ amount_home: 10000, amount_rate: 0.1389 });
    expect(update.mock.calls.filter((c) => c[0] === 'fx_invoice').map((c) => c[1])).toEqual([b.id]);
    expect(formatHomeAmountRecomputeReport(report)[0]).toContain('of fx_invoice in organization org_b (');
    expect(auditRows(t)[0]!.metadata).toMatchObject({ organizationId: 'org_b', written: 1 });
  });

  it('without it the run still covers every organization, never refused', async () => {
    const { t } = await twoOrganizations();
    const report = await recompute(t, { apply: true });
    expect(report).toMatchObject({ organizationId: null, changed: 2, written: 2 });
    expect(report.organizations.map((o) => o.organizationId)).toEqual(['org_a', 'org_b']);
  });

  it('a blank organization, or one on an object that stores none, is refused before any row is read', async () => {
    const t = await boot();
    t.engine.registry.registerObject({ ...invoice(), name: 'fx_shared', tenancy: { enabled: false } } as any);
    expect(t.engine.getObject('fx_shared')?.fields).not.toHaveProperty('organization_id');
    const before = (t.finds.fx_invoice ?? 0) + (t.finds.fx_shared ?? 0);
    const errs = await Promise.all([
      refusalOf(recompute(t, { organizationId: ' ' })),
      refusalOf(recompute(t, { object: 'fx_shared', organizationId: 'org_a', apply: true })),
    ]);
    expect(errs.map((e) => [e?.code, e?.status, e?.field])).toEqual([
      ['VALIDATION_FAILED', 400, 'organizationId'], ['INVALID_FIELD', 400, 'organization_id'],
    ]);
    expect((t.finds.fx_invoice ?? 0) + (t.finds.fx_shared ?? 0)).toBe(before);
  });
});

describe('recompute: refused before any row is read', () => {
  it('an unknown object, an object with no home amount, a field without one, and a malformed since', async () => {
    const t = await boot();
    t.engine.registry.registerObject({ name: 'plain', fields: { title: { type: 'text' } } } as any);
    const before = t.finds.fx_invoice ?? 0;
    const codes = await Promise.all([
      refusalOf(recompute(t, { object: 'nope' })),
      refusalOf(recompute(t, { object: 'plain' })),
      refusalOf(recompute(t, { field: 'title' })),
      refusalOf(recompute(t, { since: '2026-02-30' })),
      refusalOf(recompute(t, { since: '15/03/2026' })),
    ]);
    expect(codes.map((e) => [e?.code, e?.status])).toEqual([
      ['OBJECT_NOT_FOUND', 404], ['INVALID_FIELD', 400], ['INVALID_FIELD', 400], ['VALIDATION_FAILED', 400], ['VALIDATION_FAILED', 400],
    ]);
    expect(codes[2]?.message).toContain("'amount'");
    expect(t.finds.fx_invoice ?? 0).toBe(before);
  });
  it('the since check is one pure function the doors call before they open a database, with the run\'s own envelope', async () => {
    expect(() => assertHomeAmountRecomputeSince(undefined)).not.toThrow();
    expect(() => assertHomeAmountRecomputeSince('2026-01-01')).not.toThrow();
    const pure = (() => { try { assertHomeAmountRecomputeSince('2026-02-30'); return null; } catch (e) { return e as Thrown; } })();
    expect([pure?.code, pure?.status, (pure as { httpStatus?: number } | null)?.httpStatus]).toEqual(['VALIDATION_FAILED', 400, 400]);
    const t = await boot();
    const run = await refusalOf(recompute(t, { since: '2026-02-30' }));
    expect(run?.message).toBe(pure?.message);
  });
});

// ── [ADR-0144 D2, amended 2026-11-09 by #31743] A line that follows its header's currency ──

const FX_HEADER = {
  name: 'fx_header',
  fields: { title: { type: 'text' }, currency_code: { type: 'text', valueDomain: 'iso_4217_currency' } },
};
const FX_LINE = {
  name: 'fx_line',
  fields: {
    title: { type: 'text' },
    header: { type: 'master_detail', reference: 'fx_header' },
    line_date: { type: 'date' },
    amount: {
      type: 'currency',
      currencyConfig: { currencyMode: 'record', currencyField: 'header.currency_code', homeAmount: { field: 'amount_home', rateDate: 'line_date', rateField: 'amount_rate' } },
    },
    amount_home: { type: 'currency', readonly: true },
    amount_rate: { type: 'number', readonly: true },
  },
};

describe('a line whose amount follows its header\'s currency is converted from the header\'s code (ADR-0144 D2, amended)', () => {
  let t: Awaited<ReturnType<typeof boot>>;
  const line = (id: string) => t.storeFor('fx_line').get(id)!;
  beforeEach(async () => {
    t = await boot(FX_LINE as any);
    t.engine.registry.registerObject(FX_HEADER as any);
    t.engine.registry.registerObject(AUDIT_OBJECT as any);
    t.rate('USD', '2026-01-01', 0.1389);
    t.rate('EUR', '2026-01-01', 0.128);
    await t.engine.insert('fx_header', { id: 'h_usd', title: 'usd', currency_code: 'USD' });
    await t.engine.insert('fx_header', { id: 'h_eur', title: 'eur', currency_code: 'EUR' });
    await t.engine.insert('fx_header', { id: 'h_cny', title: 'cny', currency_code: 'CNY' });
  });

  it('insert: a USD header\'s line converts at the USD rate, a home-currency header\'s at 1', async () => {
    const usd = await t.engine.insert('fx_line', { title: 'u', header: 'h_usd', line_date: '2026-03-15', amount: 10000 });
    const cny = await t.engine.insert('fx_line', { title: 'c', header: 'h_cny', amount: 12.345 });
    expect(line(usd.id)).toMatchObject({ amount_home: 71994.24, amount_rate: 0.1389 });
    expect(line(cny.id)).toMatchObject({ amount_home: 12.35, amount_rate: 1 });
  });

  it('a batch under two headers reads their codes once, and converts each line from its own header', async () => {
    // The header reads that fetch the code; the reference check's own existence reads are not counted here.
    const codeReads: unknown[] = [];
    const find = t.driver.find.bind(t.driver);
    t.driver.find = async (object: string, ast: any, ...rest: unknown[]) => {
      if (object === 'fx_header' && Array.isArray(ast?.fields) && ast.fields.includes('currency_code')) codeReads.push(ast.where);
      return find(object, ast, ...rest);
    };
    await t.engine.insert('fx_line', [
      { title: 'a', header: 'h_usd', line_date: '2026-03-15', amount: 100 },
      { title: 'b', header: 'h_eur', line_date: '2026-03-15', amount: 64 },
      { title: 'c', header: 'h_usd', line_date: '2026-03-15', amount: 200 },
    ]);
    expect(codeReads).toHaveLength(1);
    const byTitle = Object.fromEntries([...t.storeFor('fx_line').values()].map((r) => [r.title, [r.amount_home, r.amount_rate]]));
    expect(byTitle).toEqual({ a: [719.94, 0.1389], b: [500, 0.128], c: [1439.88, 0.1389] });
  });

  it('by-id update: a line moved to another header converts from that header\'s code; a new amount converts from its header\'s', async () => {
    const { id } = await t.engine.insert('fx_line', { title: 'u', header: 'h_usd', line_date: '2026-03-15', amount: 64 });
    await t.engine.update('fx_line', { id, header: 'h_eur' });
    expect(line(id)).toMatchObject({ header: 'h_eur', amount_home: 500, amount_rate: 0.128 });
    await t.engine.update('fx_line', { id, amount: 128 });
    expect(line(id)).toMatchObject({ amount_home: 1000, amount_rate: 0.128 });
  });

  it('predicate update: each matched line converts from its own header', async () => {
    await t.engine.insert('fx_line', [
      { title: 'batch', header: 'h_usd', line_date: '2026-03-15', amount: 1 },
      { title: 'batch', header: 'h_usd', line_date: '2026-03-15', amount: 2 },
    ]);
    await t.engine.update('fx_line', { amount: 10000 }, { where: { title: 'batch' }, multi: true });
    expect([...t.storeFor('fx_line').values()].map((r) => [r.amount_home, r.amount_rate])).toEqual([[71994.24, 0.1389], [71994.24, 0.1389]]);
  });

  it('validate(): a line whose header\'s currency has no rate in force is refused as the write refuses it', async () => {
    await t.engine.insert('fx_header', { id: 'h_jpy', title: 'jpy', currency_code: 'JPY' });
    const preview = await t.engine.validate('fx_line', { title: 'j', header: 'h_jpy', line_date: '2026-03-15', amount: 1 });
    expect(preview.valid).toBe(false);
    expect(preview.results?.[0]?.errors?.[0]).toMatchObject({ code: 'ERR_EXCHANGE_RATE_MISSING' });
    const err = await refusalOf(t.engine.insert('fx_line', { title: 'j', header: 'h_jpy', line_date: '2026-03-15', amount: 1 }));
    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'ERR_EXCHANGE_RATE_MISSING', status: 400 });
  });

  it('recompute: reads the master_detail, converts each line from its header\'s code, and lists a line whose header holds none', async () => {
    const { id } = await t.engine.insert('fx_line', { title: 'u', header: 'h_usd', line_date: '2026-03-15', amount: 10000 });
    t.rate('USD', '2026-01-01', 0.125);
    t.storeFor('fx_header').set('h_blank', { id: 'h_blank', title: 'blank' });
    t.storeFor('fx_line').set('legacy', { id: 'legacy', title: 'legacy', header: 'h_blank', line_date: '2026-03-15', amount: 5 });
    const dry = await recomputeHomeAmounts(t.engine as never, noopLogger, { object: 'fx_line' });
    expect(dry.fields).toEqual([{ field: 'amount', codeField: 'header.currency_code', homeField: 'amount_home', rateField: 'amount_rate', rateDateField: 'line_date' }]);
    expect(dry.changes).toEqual([
      { recordId: id, organizationId: null, field: 'amount', from: { home: 71994.24, rate: 0.1389 }, to: { home: 80000, rate: 0.125 } },
    ]);
    expect(dry.skipped).toEqual([{ recordId: 'legacy', organizationId: null, field: 'amount', reason: 'code_blank' }]);
    const lines = formatHomeAmountRecomputeReport(dry).join('\n');
    expect(lines).toContain("the amount follows its parent's code 'header.currency_code'");
    expect(lines).not.toContain('os migrate record-currency-codes');

    const applied = await recomputeHomeAmounts(t.engine as never, noopLogger, { object: 'fx_line', apply: true });
    expect(applied).toMatchObject({ written: 1, failures: [] });
    expect(line(id)).toMatchObject({ amount_home: 80000, amount_rate: 0.125 });
    expect(Object.keys(line(id)).filter((k) => k.includes('.'))).toEqual([]);
  });
});

describe('an object extension stores a result in a field it adds itself', () => {
  const amount = (homeAmount?: object) => ({ type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', ...(homeAmount ? { homeAmount } : {}) } });
  const HOME = { type: 'currency', readonly: true };
  const RATE = { type: 'number', readonly: true };
  const FEE = { field: 'fee_home', rateDate: 'invoice_date', rateField: 'fee_rate' };
  const row = { title: 'i1', currency_code: 'USD', invoice_date: '2026-03-15' };
  let t: Awaited<ReturnType<typeof boot>>;
  let warn: ReturnType<typeof vi.spyOn>;
  const extend = (fields: object) => t.engine.registry.registerObject({ name: 'fx_invoice', fields } as any, 'com.example.freight', undefined, 'extend');
  const stored = (id: unknown) => t.storeFor('fx_invoice').get(id as string);
  const named = () => warn.mock.calls.map(([line]: unknown[]) => String(line)).filter((line: string) => line.includes('is refused.'));
  beforeEach(async () => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    t = await boot();
    t.rate('USD', '2026-01-01', 0.5);
    return () => warn.mockRestore();
  });

  it('with results of its own, both amounts convert', async () => {
    extend({ fee: amount(FEE), fee_home: HOME, fee_rate: RATE });
    const { id } = await t.engine.insert('fx_invoice', { ...row, amount: 10, fee: 3 });
    expect(stored(id)).toMatchObject({ amount_home: 20, amount_rate: 0.5, fee_home: 6, fee_rate: 0.5 });
    expect(named()).toEqual([]);
  });

  it.each([
    ['field', { fee: amount({ ...FEE, field: 'amount_home' }), fee_rate: RATE }, 'amount_home'],
    ['rateField', { fee: amount({ ...FEE, rateField: 'amount_rate' }), fee_home: HOME }, 'amount_rate'],
  ])('a `%s` the object declares itself: the write of that amount is refused on every path, and the object\'s own converts', async (key, fields, name) => {
    extend(fields);
    const { id } = await t.engine.insert('fx_invoice', { ...row, amount: 10 });
    expect(stored(id)).toMatchObject({ amount_home: 20, amount_rate: 0.5 });
    const says = `\`${key}\` names '${name}', which the object declares itself`;
    for (const write of [
      () => t.engine.insert('fx_invoice', { ...row, amount: 10, fee: 3 }),
      () => t.engine.update('fx_invoice', { id, fee: 3 }),
      () => t.engine.update('fx_invoice', { fee: 3 }, { where: { title: 'i1' }, multi: true } as EngineUpdateOptions),
    ]) {
      expect(await refusalOf(write())).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'fee', code: 'invalid_value' }], message: expect.stringContaining(says) });
    }
    const preview = await t.engine.validate('fx_invoice', { ...row, fee: 3 });
    expect(preview).toMatchObject({ valid: false, results: [{ valid: false, errors: [{ field: 'fee', code: 'invalid_value' }] }] });
    // A blank one has nothing to convert, by id and by filter, and the object's amount goes on converting.
    await t.engine.update('fx_invoice', { id, fee: null, amount: 20 });
    await t.engine.update('fx_invoice', { fee: null, amount: 30 }, { where: { title: 'i1' }, multi: true } as EngineUpdateOptions);
    expect(stored(id)).toMatchObject({ amount_home: 60, amount_rate: 0.5 });
    // The recompute refuses that amount and runs for the object's own.
    const run = (field: string) => recomputeHomeAmounts(t.engine as any, console as any, { object: 'fx_invoice', field } as HomeAmountRecomputeOptions);
    expect(await refusalOf(run('fee'))).toMatchObject({ code: 'INVALID_FIELD', message: expect.stringContaining(says) });
    expect(await refusalOf(run('amount'))).toBeNull();
    // Named once, and no reader of the metadata sees the note.
    expect(named()).toEqual([expect.stringMatching(/"fx_invoice" from package "com\.example\.freight" declares `homeAmount` on "fee"/)]);
    const served = t.engine.registry.getObject('fx_invoice') as any;
    expect(Object.keys(served).concat(JSON.stringify(served), Object.getOwnPropertySymbols({ ...served }).map(String)).join()).not.toMatch(/declares itself|ResultFaults/);
  });

  it('a `rateDate` in which the object stores a result refuses the write of that amount', async () => {
    extend({ fee: amount({ ...FEE, rateDate: 'amount_home' }), fee_home: HOME, fee_rate: RATE });
    expect(await refusalOf(t.engine.insert('fx_invoice', { ...row, fee: 3 }))).toMatchObject({
      code: 'VALIDATION_FAILED', fields: [{ field: 'fee' }], message: expect.stringContaining("`rateDate` names 'amount_home', in which the object stores a result"),
    });
  });

  it('while a declaration is refused, a change of the currency or the date alone, or a clear, is stored and leaves the home amount and the rate', async () => {
    t.rate('EUR', '2026-01-01', 0.25);
    t.rate('USD', '2026-06-01', 0.1);
    const { id } = await t.engine.insert('fx_invoice', { ...row, amount: 10 });
    const before = { amount_home: 20, amount_rate: 0.5 };
    expect(stored(id)).toMatchObject(before);
    extend({ amount: amount() });
    for (const write of [{ currency_code: 'EUR' }, { invoice_date: '2026-07-01' }, { amount: null }]) {
      await t.engine.update('fx_invoice', { id, ...write });
      expect(stored(id)).toMatchObject({ ...write, ...before });
    }
  });

  const FAULTED_FEE = { fee: amount({ ...FEE, field: 'amount_home' }), fee_rate: RATE };
  const quantity = (field: string) => ({ type: 'number', unitConfig: { unitMode: 'record', unitField: 'uom', baseQuantity: { field, factorUsedField: 'qty_factor' } } });
  const QTY = { uom: { type: 'text' }, qty_factor: RATE, qty_base: { type: 'number', readonly: true, unitConfig: { unitMode: 'fixed', unit: 'KGM' }, scale: 3 } };

  it('an amount and a quantity with a fault each: each write is refused in the words and with the remedy of its own declaration', async () => {
    extend({ ...FAULTED_FEE, ...QTY, qty: quantity('amount_rate') });
    const { id } = await t.engine.insert('fx_invoice', { ...row, amount: 10 });
    for (const [field, value, says, other] of [
      ['fee', { fee: 3 }, /'fee' of 'fx_invoice' cannot be converted into the home currency: `field` names 'amount_home'.*or delete its `homeAmount`/, 'baseQuantity'],
      ['qty', { qty: 3, uom: 'GRM' }, /'qty' of 'fx_invoice' cannot be converted to its base quantity: `field` names 'amount_rate'.*or delete its `baseQuantity`/, 'homeAmount'],
    ] as const) {
      for (const write of [
        () => t.engine.insert('fx_invoice', { ...row, ...value }),
        () => t.engine.update('fx_invoice', { id, ...value }),
        () => t.engine.update('fx_invoice', { ...value }, { where: { title: 'i1' }, multi: true } as EngineUpdateOptions),
      ]) {
        const e = await refusalOf(write());
        expect(e).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field, code: 'invalid_value' }], message: expect.stringMatching(says) });
        expect(e!.message).not.toContain(other);
      }
    }
    expect(named()).toHaveLength(2);
  });

  it('a recompute runs where only the other declaration has a fault, and is refused where its own has one', async () => {
    const run = {
      home: () => recomputeHomeAmounts(t.engine as any, console as any, { object: 'fx_invoice' } as HomeAmountRecomputeOptions),
      base: () => recomputeBaseQuantities(t.engine as any, console as any, { object: 'fx_invoice' }),
    };
    extend({ ...FAULTED_FEE, ...QTY, qty: quantity('qty_base') });
    await t.engine.insert('fx_invoice', { ...row, qty: 500, uom: 'GRM' });
    expect(await run.base()).toMatchObject({ scannedRecords: 1, fields: [{ field: 'qty' }] });
    expect(await refusalOf(run.home())).toMatchObject({ code: 'INVALID_FIELD', field: 'fee' });

    t = await boot();
    extend({ ...QTY, qty: quantity('amount_rate') });
    expect(await refusalOf(run.home())).toBeNull();
    expect(await refusalOf(run.base())).toMatchObject({ code: 'INVALID_FIELD', field: 'qty' });
  });

  it('the object\'s own amount, declared again with the same pointers, converts as before', async () => {
    extend({ amount: { ...amount(HOME_AMOUNT), label: 'Total' }, amount_home: HOME, amount_rate: RATE });
    const { id } = await t.engine.insert('fx_invoice', { ...row, amount: 10 });
    expect(stored(id)).toMatchObject({ amount_home: 20, amount_rate: 0.5 });
    expect(named()).toEqual([]);
  });

  it.each([
    ['results of its own', { amount: amount(FEE), fee_home: HOME, fee_rate: RATE }],
    ['no `homeAmount`', { amount: amount() }],
    ['another type', { amount: { type: 'number' } }],
  ])('declared again with %s, its write is refused, for nothing would write the object\'s result', async (_with, fields) => {
    extend(fields);
    const says = /nothing writes 'amount_home' of the object\..*declare its `homeAmount` and its two result fields in the extension as the object does/;
    const e = await refusalOf(t.engine.insert('fx_invoice', { ...row, amount: 10 }));
    expect(e).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'amount' }], message: expect.stringMatching(says) });
    expect(named()).toEqual([expect.stringMatching(says)]);
  });
});

// ── A record that takes over another's rate (`homeAmount.rateFrom`) ─────────

/** `fx_bill`: a bill and the bill that reverses it, one object, two amounts sharing one rate field. */
const FX_BILL = {
  name: 'fx_bill',
  fields: {
    title: { type: 'text' },
    currency_code: { type: 'text', valueDomain: 'iso_4217_currency' },
    bill_date: { type: 'date' },
    reverses: { type: 'lookup', label: 'Reverses', reference: 'fx_bill', deleteBehavior: 'restrict' },
    amount: {
      type: 'currency',
      currencyConfig: {
        currencyMode: 'record', currencyField: 'currency_code',
        homeAmount: { field: 'amount_home', rateDate: 'bill_date', rateField: 'amount_rate', rateFrom: 'reverses.amount' },
      },
    },
    amount_home: { type: 'currency', readonly: true },
    amount_rate: { type: 'number', readonly: true },
  },
};

/** `fx_credit`: a credit note of its own object, following a bill. */
const FX_CREDIT = {
  name: 'fx_credit',
  fields: {
    ...FX_BILL.fields,
    reverses: { type: 'lookup', reference: 'fx_bill', deleteBehavior: 'restrict' },
  },
};

describe('a record that names another takes over the rate that one stored (`homeAmount.rateFrom`)', () => {
  let t: Awaited<ReturnType<typeof boot>>;
  const stored = (id: string, object = 'fx_bill') => t.storeFor(object).get(id)!;
  const money = (id: string, object = 'fx_bill') => [stored(id, object).amount_home, stored(id, object).amount_rate];
  const run = (options: Partial<HomeAmountRecomputeOptions> = {}) =>
    recomputeHomeAmounts(t.engine as never, noopLogger, { object: 'fx_bill', ...options });
  const bill = (id: string, over: Record<string, unknown> = {}) =>
    t.engine.insert('fx_bill', { id, title: id, currency_code: 'EUR', bill_date: '2026-03-15', amount: 133.33, ...over });
  const reversal = (id: string, of: string, over: Record<string, unknown> = {}) =>
    bill(id, { bill_date: '2026-03-20', amount: -133.33, reverses: of, ...over });

  beforeEach(async () => {
    t = await boot(FX_BILL as any, 'USD');
    t.engine.registry.registerObject(FX_CREDIT as any);
    t.engine.registry.registerObject(AUDIT_OBJECT as any);
    t.rate('EUR', '2026-01-01', 0.8);
    await bill('b1');
    t.rate('EUR', '2026-01-01', 0.9); // the correction, after the bill was stored
  });

  it('the reversal stores the bill\'s rate and the opposite home amount, though the rate was corrected in between', async () => {
    expect(money('b1')).toEqual([166.66, 0.8]);
    await reversal('r1', 'b1');
    expect(money('r1')).toEqual([-166.66, 0.8]);
  });

  it('a record that names none converts at the rate of its own date, as before', async () => {
    await bill('b2', { amount: -133.33 });
    expect(money('b2')).toEqual([-148.14, 0.9]);
  });

  it('a part of the amount converts at the taken rate; the date is not read, and no rate has to exist', async () => {
    t.storeFor('sys_exchange_rate').clear();
    await reversal('r1', 'b1', { amount: -33.33, bill_date: null });
    expect(money('r1')).toEqual([-41.66, 0.8]);
  });

  it('an amount of the same size takes the stored home amount, where the rounding of the rate would miss it', async () => {
    Object.assign(stored('b1'), { amount_home: 166.67 }); // a home amount its stored rate does not reproduce
    await reversal('r1', 'b1');
    await reversal('r2', 'b1', { amount: 133.33 });
    expect([money('r1')[0], money('r2')[0]]).toEqual([-166.67, 166.67]);
  });

  it('in the home currency the taken rate is 1', async () => {
    await bill('h1', { currency_code: 'USD', bill_date: null, amount: 12.345 });
    await reversal('h2', 'h1', { currency_code: 'USD', amount: -12.345 });
    expect(money('h2')).toEqual([-12.35, 1]);
  });

  it('an update that fills, clears or re-points the lookup converts again', async () => {
    await bill('b2', { amount: 50 });
    await reversal('r1', '', { reverses: null });
    expect(money('r1')).toEqual([-148.14, 0.9]);
    await t.engine.update('fx_bill', { id: 'r1', reverses: 'b1' });
    expect(money('r1')).toEqual([-166.66, 0.8]);
    await t.engine.update('fx_bill', { id: 'r1', reverses: 'b2' });
    expect(money('r1')).toEqual([-148.14, 0.9]);
    await t.engine.update('fx_bill', { id: 'r1', reverses: 'b1' });
    await t.engine.update('fx_bill', { id: 'r1', title: 'renamed' });
    expect(money('r1')).toEqual([-166.66, 0.8]);
    await t.engine.update('fx_bill', { id: 'r1', reverses: null });
    expect(money('r1')).toEqual([-148.14, 0.9]);
  });

  it('a batch reads the records it follows once', async () => {
    const reads: unknown[] = [];
    const find = t.driver.find.bind(t.driver);
    t.driver.find = async (object: string, ast: any, ...rest: unknown[]) => {
      if (object === 'fx_bill' && Array.isArray(ast?.fields) && ast.fields.includes('amount_rate')) reads.push(ast.where);
      return find(object, ast, ...rest);
    };
    await bill('b2');
    await t.engine.insert('fx_bill', ['b1', 'b2', 'b1'].map((of, i) => (
      { id: `r${i}`, title: 'r', currency_code: 'EUR', bill_date: '2026-03-20', amount: -10, reverses: of })));
    expect(reads).toHaveLength(1);
    expect(['r0', 'r1', 'r2'].map((id) => money(id)[1])).toEqual([0.8, 0.9, 0.8]);
  });

  describe('a named record that gives no rate refuses the write on the lookup, and nothing is written', () => {
    const refused = async (write: Promise<unknown>, code: string, message: RegExp) => {
      const err = await refusalOf(write);
      expect(err?.code).toBe('VALIDATION_FAILED');
      expect(err?.fields).toEqual([expect.objectContaining({ field: 'reverses', code, message: expect.stringMatching(message) })]);
      return err!;
    };

    it('it does not exist, for a person and for a system write alike', async () => {
      await refused(reversal('r1', 'gone'), 'reference_not_found', /Reverses/);
      await refused(
        t.engine.insert('fx_bill', { id: 'r1', currency_code: 'EUR', bill_date: '2026-03-20', amount: -1, reverses: 'gone' }, SYS as any),
        'reference_not_found', /Reverses/,
      );
      expect(t.storeFor('fx_bill').has('r1')).toBe(false);
    });

    it('it is in another currency, and the answer does not name that currency', async () => {
      const err = await refused(reversal('r1', 'b1', { currency_code: 'GBP' }), 'invalid_value', /in another currency/);
      expect(JSON.stringify(err.fields)).not.toContain('EUR');
      await refused(reversal('r1', 'b1', { currency_code: 'USD' }), 'invalid_value', /in another currency/);
    });

    it('it stores no rate', async () => {
      await bill('empty', { amount: null });
      await refused(reversal('r1', 'empty'), 'invalid_value', /stores none/);
    });

    it('it is the record itself', async () => {
      await refused(t.engine.update('fx_bill', { id: 'b1', reverses: 'b1' }), 'invalid_value', /it names itself/);
      expect(money('b1')).toEqual([166.66, 0.8]);
    });

    it('it belongs to another organization', async () => {
      const own = { ...FX_BILL, name: 'fx_org_bill', fields: { ...FX_BILL.fields, organization_id: { type: 'text' }, reverses: { ...FX_BILL.fields.reverses, reference: 'fx_org_bill' } } };
      t.engine.registry.registerObject(own as any);
      const row = { currency_code: 'EUR', bill_date: '2026-03-15', amount: 1 };
      await t.engine.insert('fx_org_bill', { id: 'a1', ...row, organization_id: 'org_a' }, SYS as any);
      await refused(t.engine.insert('fx_org_bill', { id: 'b1', ...row, organization_id: 'org_b', reverses: 'a1' }, SYS as any), 'invalid_value', /another organization/);
      await t.engine.insert('fx_org_bill', { id: 'a2', ...row, organization_id: 'org_a', reverses: 'a1' }, SYS as any);
    });

    it('validate() answers the same', async () => {
      const preview = await t.engine.validate('fx_bill', { title: 'r', currency_code: 'GBP', bill_date: '2026-03-20', amount: -1, reverses: 'b1' });
      expect(preview.results?.[0]?.errors).toEqual([expect.objectContaining({ field: 'reverses', code: 'invalid_value' })]);
    });
  });

  describe('while a record names it, a record keeps what decides its rate', () => {
    beforeEach(async () => { await reversal('r1', 'b1'); });

    it.each([
      ['its document date', { bill_date: '2026-03-16' }, 'bill_date'],
      ['its currency', { currency_code: 'GBP' }, 'currency_code'],
      ['the record it takes its own rate from', { reverses: 'r1' }, 'reverses'],
      ['its amount, where that would convert it at another rate', { amount: 200 }, 'amount'],
      ['its amount to blank, which would leave it no rate', { amount: null }, 'amount'],
    ])('refuses a change of %s', async (_what, patch, field) => {
      t.rate('GBP', '2026-01-01', 0.7);
      const before = { ...stored('b1') };
      const err = await refusalOf(t.engine.update('fx_bill', { id: 'b1', ...patch }));
      expect(err?.fields).toEqual([expect.objectContaining({ field, code: 'invalid_value', message: expect.stringContaining('took over the exchange rate') })]);
      expect(stored('b1')).toEqual(before);
    });

    it('on the predicate path too', async () => {
      const err = await refusalOf(t.engine.update('fx_bill', { bill_date: '2026-03-16' }, { where: { title: 'b1' }, multi: true }));
      expect(err?.fields?.map((f) => f.field)).toEqual(['bill_date']);
    });

    it('takes another field, the same values again at the same rate, and every change once no record names it', async () => {
      await t.engine.update('fx_bill', { id: 'b1', title: 'x' });
      t.rate('EUR', '2026-01-01', 0.8);
      await t.engine.update('fx_bill', { id: 'b1', bill_date: '2026-03-15', currency_code: 'EUR', reverses: null });
      expect([money('b1'), money('r1')]).toEqual([[166.66, 0.8], [-166.66, 0.8]]);
      t.rate('EUR', '2026-01-01', 0.9);
      await t.engine.update('fx_bill', { id: 'r1', reverses: null });
      await t.engine.update('fx_bill', { id: 'b1', bill_date: '2026-03-16' });
      expect(money('b1')).toEqual([148.14, 0.9]);
    });

    it('refuses the same document date again where that would convert the bill at the corrected rate, by id and by predicate', async () => {
      for (const write of [
        () => t.engine.update('fx_bill', { id: 'b1', bill_date: '2026-03-15' }),
        () => t.engine.update('fx_bill', { bill_date: '2026-03-15' }, { where: { title: 'b1' }, multi: true }),
      ]) {
        const err = await refusalOf(write());
        expect(err?.fields).toEqual([expect.objectContaining({ field: 'bill_date', message: expect.stringContaining("converts 'amount' at the rate in force now") })]);
        expect(money('b1')).toEqual([166.66, 0.8]);
      }
    });

    it('says a cleared amount would leave the two apart, not that it converts at another rate', async () => {
      const err = await refusalOf(t.engine.update('fx_bill', { id: 'b1', amount: null }));
      expect(err?.message).toContain('the two would no longer cancel');
      expect(err?.message).not.toContain('at the rate in force now');
    });

    it('names both objects to recompute where the reversals are an object of their own', async () => {
      await bill('b3', { bill_date: '2026-03-15' });
      await t.engine.insert('fx_credit', { id: 'c3', currency_code: 'EUR', bill_date: '2026-03-20', amount: -133.33, reverses: 'b3' });
      t.rate('EUR', '2026-01-01', 0.5);
      const messageOf = async (id: string) => (await refusalOf(t.engine.update('fx_bill', { id, amount: 200 })))?.message;
      expect(await messageOf('b3')).toContain("Recompute the home amounts of 'fx_bill', then those of 'fx_credit', first");
      expect(await messageOf('b1')).toContain("Recompute the home amounts of 'fx_bill' first");
    });

    it.each([['home', { amount_home: 1 }, 'amount_home'], ['rate', { amount_rate: 0.5 }, 'amount_home']])(
      'refuses a system write of the %s field alone, which would convert the bill at the corrected rate',
      async (_what, patch, field) => {
        const err = await refusalOf(t.engine.update('fx_bill', { id: 'b1', ...patch }, { context: { isSystem: true } }));
        expect(err?.fields).toEqual([expect.objectContaining({ field, code: 'invalid_value', message: expect.stringContaining("converts 'amount' at") })]);
        expect(money('b1')).toEqual([166.66, 0.8]);
      },
    );

    it('a recompute is let past for the record it writes, and a write its hook makes is not', async () => {
      await bill('b2', { bill_date: '2026-03-15' });
      t.rate('EUR', '2026-01-01', 0.8);
      await reversal('r2', 'b2');
      const refusals: unknown[] = [];
      t.engine.registerHook('afterUpdate', async (ctx: any) => {
        if (ctx.input.id !== 'b1') return;
        refusals.push(await refusalOf(t.engine.update('fx_bill', { id: 'b2', amount_home: 1 }, { context: ctx.context ?? ctx.session })));
      }, { object: 'fx_bill' });
      t.rate('EUR', '2026-01-01', 0.5);
      const report = await run({ apply: true });
      expect(report.failures).toEqual([]);
      expect(refusals).toHaveLength(1);
      expect(['b1', 'r1', 'b2', 'r2'].map((id) => money(id))).toEqual([[266.66, 0.5], [-266.66, 0.5], [266.66, 0.5], [-266.66, 0.5]]);
    });

    it('an amount changed at the same rate is no change of the rate', async () => {
      t.rate('EUR', '2026-01-01', 0.8);
      await t.engine.update('fx_bill', { id: 'b1', amount: 200 });
      expect(money('b1')).toEqual([250, 0.8]);
    });
  });

  describe('recompute', () => {
    it('brings a record and the one that reverses it along together, whichever is stored first', async () => {
      await reversal('a_first', 'b1');
      const dry = await run();
      const to = Object.fromEntries(dry.changes.map((c) => [c.recordId, [c.to.home, c.to.rate]]));
      expect(to).toEqual({ b1: [148.14, 0.9], a_first: [-148.14, 0.9] });
      expect(money('a_first')).toEqual([-166.66, 0.8]);
      const applied = await run({ apply: true });
      expect(applied).toMatchObject({ changed: 2, written: 2, skippedTotal: 0, failures: [] });
      expect(applied.followers).toEqual([{ object: 'fx_credit', fields: ['amount'], from: 'amount', behind: 0 }]);
      expect([money('b1'), money('a_first')]).toEqual([[148.14, 0.9], [-148.14, 0.9]]);
      expect(homeAmountRecomputeComplete(await run({ apply: true }))).toBe(true);
    });

    it('follows a chain to its end, in order, in a dry run as in an apply', async () => {
      await reversal('a2', 'b1');
      await reversal('a1', 'a2', { amount: 133.33 });
      const dry = await run();
      expect(dry.changes.map((c) => [c.recordId, c.to.rate])).toEqual([['b1', 0.9], ['a2', 0.9], ['a1', 0.9]]);
      await run({ apply: true });
      expect(['b1', 'a2', 'a1'].map((id) => money(id))).toEqual([[148.14, 0.9], [-148.14, 0.9], [148.14, 0.9]]);
    });

    it('under `since` the two are in the window of the date that picked the rate', async () => {
      await reversal('r1', 'b1');
      expect(await run({ since: '2026-03-18' })).toMatchObject({ amounts: 0, outsideSince: 2, changed: 0 });
      expect(await run({ since: '2026-03-15' })).toMatchObject({ amounts: 2, outsideSince: 0, changed: 2 });
    });

    it('lists a loop and a record with no rate to take over, each with its reason, and writes neither', async () => {
      await reversal('l1', 'b1');
      await reversal('l2', 'l1');
      Object.assign(stored('l1'), { reverses: 'l2' });
      await reversal('n1', 'b1');
      Object.assign(stored('n1'), { reverses: 'gone' });
      const report = await run({ apply: true });
      expect(report.skipped.map((s) => [s.recordId, s.reason]).sort()).toEqual([
        ['l1', 'rate_source_loop'], ['l2', 'rate_source_loop'], ['n1', 'rate_source_unusable'],
      ]);
      expect(money('l1')).toEqual([-166.66, 0.8]);
      expect(homeAmountRecomputeComplete(report)).toBe(false);
      const lines = formatHomeAmountRecomputeReport(report).join('\n');
      expect(lines).toContain('rate_source_loop: ');
      expect(lines).toContain('rate_source_unusable: ');
    });

    it('stays open while an amount of another object still stores the older rate, and says which', async () => {
      await t.engine.insert('fx_credit', { id: 'c1', currency_code: 'EUR', bill_date: '2026-03-20', amount: -133.33, reverses: 'b1' });
      expect(money('c1', 'fx_credit')).toEqual([-166.66, 0.8]);
      const behind = [{ object: 'fx_credit', fields: ['amount'], from: 'amount', behind: 1 }];
      expect((await run()).followers).toEqual(behind);
      const report = await run({ apply: true });
      expect(report).toMatchObject({ written: 1, followers: behind });
      expect(homeAmountRecomputeComplete(report)).toBe(false);
      expect(auditRows(t)[0]!.metadata.followers).toEqual(behind);
      expect(formatHomeAmountRecomputeReport(report).join('\n')).toContain('os migrate recompute-home-amounts --object fx_credit');
      await run({ object: 'fx_credit', apply: true });
      expect(money('c1', 'fx_credit')).toEqual([-148.14, 0.9]);
      const again = await run({ apply: true });
      expect(again.followers[0]!.behind).toBe(0);
      expect(homeAmountRecomputeComplete(again)).toBe(true);
    });

    it('a dry run under `since` counts no follower of a record it leaves out', async () => {
      await t.engine.insert('fx_credit', { id: 'c1', currency_code: 'EUR', bill_date: '2026-03-20', amount: -133.33, reverses: 'b1' });
      expect((await run({ since: '2026-03-18' })).followers[0]!.behind).toBe(0);
    });
  });
});
