// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0144 D6, D8 rule 4] The three record-currency guards, through the engine
// and the registry:
//
//  - a write storing a `record`-mode amount beside a blank code is refused
//    `ERR_CURRENCY_CODE_REQUIRED` / 400 (insert, by-id update, predicate update);
//  - `sum` / `avg` / `min` / `max` over a `record`-mode amount is refused
//    `INVALID_FIELD` / 400 unless the query groups by the code field;
//  - a `summary` roll-up reading one is refused `INVALID_METADATA` / 422 at
//    registration, whichever end registers second.
//
// The fixture is the measurement round's `fx_invoice` (epic #8345, comment
// 6041378776), with the sibling code field DECLARED as the record currency.
// Every refusal here precedes the driver, so the driver is the rows-shaped
// in-memory double the roll-up suite uses; the same probes on SqlDriver over
// better-sqlite3 and on SqliteWasmDriver are packages/qa/dogfood's
// `test/record-currency-probes.test.ts`. The write's blank-code refusal is
// also the `validate()` preview's finding (changeset 26684's parity).
//
// [ADR-0144 D2 and D6, amended 2026-11-09 by #31743] The last four describes
// pin a child amount that follows its parent's currency through a
// `master_detail` (`currencyField: 'invoice.currency_code'`): its code is the
// parent's at every write, an aggregate over it is refused whatever it groups
// by, a `summary` through that very `master_detail` registers and totals each
// parent's own rows, and the parent's code locks while a child row (a binned
// one included) follows it.

import { describe, it, expect, beforeEach } from 'vitest';
import { defineStack } from '@objectstack/spec';
import {
  RECYCLE_BIN_ENTRY_FIELDS,
  RECYCLE_BIN_OBJECT,
  recordCurrencyDynamicRollupNotHomeError,
  type EngineAggregateOptions,
  type EngineUpdateOptions,
} from '@objectstack/spec/data';
import { resolveThrownHttpError } from '@objectstack/types';
import { ObjectQL } from './engine.js';
import { recomputeHomeAmounts } from './home-amount-recompute.js';
import { aggregateSummaryValue, aggregateSummaryValuesTogether } from './summary-aggregate.js';
import { assertRecordCurrencyCodes, followParentCurrencyCodes, recordCurrencyPairs } from './validation/record-currency-code.js';

function makeDriver() {
  const stores = new Map<string, Map<string, any>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  const matches = (row: any, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    return Object.entries(where).every(([k, v]: [string, any]) => {
      if (k === '$and') return (v as any[]).every((w) => matches(row, w));
      if (k === '$or') return (v as any[]).some((w) => matches(row, w));
      if (v !== null && typeof v === 'object' && '$eq' in v) return row?.[k] === v.$eq;
      if (v !== null && typeof v === 'object' && '$in' in v) return (v.$in as unknown[]).includes(row?.[k]);
      return row?.[k] === v;
    });
  };
  let n = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) {
      const rows = Array.from(storeFor(object).values()).filter((r) => matches(r, ast?.where));
      const page = typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
      return page.map((r) => ({ ...r }));
    },
    async findOne(object: string, ast: any) {
      for (const r of storeFor(object).values()) if (matches(r, ast?.where)) return { ...r };
      return null;
    },
    async create(object: string, data: Record<string, unknown>) {
      n += 1;
      const id = (data.id as string) ?? `r_${n}`;
      const row = { ...data, id };
      storeFor(object).set(id, row);
      return row;
    },
    async update(object: string, id: string, data: Record<string, unknown>) {
      const s = storeFor(object);
      const row = { ...s.get(id), ...data, id };
      s.set(id, row);
      return row;
    },
    async updateMany(object: string, ast: any, data: Record<string, unknown>) {
      const s = storeFor(object);
      let count = 0;
      for (const [id, r] of Array.from(s.entries())) {
        if (matches(r, ast?.where)) { s.set(id, { ...r, ...data, id }); count += 1; }
      }
      return count;
    },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async deleteMany() { return 0; },
    async count() { return 0; },
    async bulkCreate(object: string, rows: Record<string, unknown>[]) {
      return Promise.all(rows.map((r) => this.create(object, r)));
    },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, storeFor };
}

type Thrown = (Error & {
  code?: string; status?: number; httpStatus?: number; field?: string; fields?: string[];
  amountField?: string; object?: string; param?: string; objectName?: string; fieldName?: string;
}) | null;

const refusalOf = async (p: Promise<unknown> | (() => unknown)): Promise<Thrown> => {
  try {
    await (typeof p === 'function' ? p() : p);
    return null;
  } catch (e) {
    return e as Thrown;
  }
};
const envelopeOf = (err: Thrown) => ({ code: err?.code, status: err?.status, httpStatus: err?.httpStatus });

const CODE_REQUIRED = { code: 'ERR_CURRENCY_CODE_REQUIRED', status: 400, httpStatus: 400 };
const INVALID_FIELD = { code: 'INVALID_FIELD', status: 400, httpStatus: 400 };
const INVALID_METADATA = { code: 'INVALID_METADATA', status: 422, httpStatus: 422 };

const RECORD = { currencyMode: 'record', currencyField: 'currency_code' } as const;
/** Typed at the call, never asserted (`check:query-options-erasure`). */
const aggregateQuery = (query: EngineAggregateOptions): EngineAggregateOptions => query;
const BATCH: EngineUpdateOptions = { where: { title: 'batch' }, multi: true };

const FX_INVOICE = {
  name: 'fx_invoice',
  fields: {
    title: { type: 'text' },
    currency_code: { type: 'text', valueDomain: 'iso_4217_currency' },
    amount: { type: 'currency', currencyConfig: RECORD },
    amt_usd: { type: 'currency', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } },
  },
};

async function bootEngine() {
  const engine = new ObjectQL();
  const d = makeDriver();
  engine.registerDriver(d.driver, true);
  await engine.init();
  return { engine, storeFor: d.storeFor, driver: d.driver };
}

describe('a record-mode amount is stored with its currency code (ERR_CURRENCY_CODE_REQUIRED)', () => {
  let engine: ObjectQL;
  let storeFor: ReturnType<typeof makeDriver>['storeFor'];

  beforeEach(async () => {
    ({ engine, storeFor } = await bootEngine());
    engine.registry.registerObject(FX_INVOICE as any);
  });

  it('insert: an amount beside a blank code is refused, naming the code field, and nothing is written', async () => {
    for (const code of [undefined, null, '', '   ']) {
      const err = await refusalOf(engine.insert('fx_invoice', { title: 'i1', amount: 100, ...(code === undefined ? {} : { currency_code: code }) }));
      expect(envelopeOf(err), String(code)).toEqual(CODE_REQUIRED);
      expect(err?.field).toBe('currency_code');
      expect(err?.fields).toEqual(['currency_code']);
      expect(err?.amountField).toBe('amount');
      expect(err?.message).toContain("'currency_code' is blank");
    }
    expect(storeFor('fx_invoice').size).toBe(0);
  });

  it('insert: an amount with its code, or no amount at all, is written', async () => {
    await engine.insert('fx_invoice', { title: 'i1', amount: 100, currency_code: 'USD' });
    await engine.insert('fx_invoice', { title: 'i2', amount: 0, currency_code: 'JPY' });
    await engine.insert('fx_invoice', { title: 'i3' });
    await engine.insert('fx_invoice', { title: 'i4', amount: null });
    expect(storeFor('fx_invoice').size).toBe(4);
  });

  it('by-id update: clearing the code under a stored amount, or writing an amount onto a row with none, is refused', async () => {
    const withCode = await engine.insert('fx_invoice', { title: 'i1', amount: 100, currency_code: 'USD' });
    const noAmount = await engine.insert('fx_invoice', { title: 'i2' });

    const cleared = await refusalOf(engine.update('fx_invoice', { id: withCode.id, currency_code: null }));
    expect(envelopeOf(cleared)).toEqual(CODE_REQUIRED);
    expect(cleared?.message).toContain(`(record ${withCode.id})`);
    expect(storeFor('fx_invoice').get(withCode.id).currency_code).toBe('USD');

    const amountOnly = await refusalOf(engine.update('fx_invoice', { id: noAmount.id, amount: 50 }));
    expect(envelopeOf(amountOnly)).toEqual(CODE_REQUIRED);
    expect(storeFor('fx_invoice').get(noAmount.id).amount).toBeUndefined();

    // The controls: the stored code covers a new amount; amount and code cleared together.
    await engine.update('fx_invoice', { id: withCode.id, amount: 250 });
    expect(storeFor('fx_invoice').get(withCode.id).amount).toBe(250);
    await engine.update('fx_invoice', { id: withCode.id, amount: null, currency_code: null });
    expect(storeFor('fx_invoice').get(withCode.id).currency_code).toBeNull();
  });

  it('by-id update: a row stored before the guard is not refused for an edit that leaves the pair alone', async () => {
    storeFor('fx_invoice').set('legacy', { id: 'legacy', title: 'old', amount: 100, currency_code: null });
    await engine.update('fx_invoice', { id: 'legacy', title: 'renamed' });
    expect(storeFor('fx_invoice').get('legacy').title).toBe('renamed');
  });

  it('predicate update: one matched row left without a code refuses the whole write', async () => {
    const a = await engine.insert('fx_invoice', { title: 'batch', amount: 1, currency_code: 'EUR' });
    const b = await engine.insert('fx_invoice', { title: 'batch' });

    const err = await refusalOf(engine.update('fx_invoice', { amount: 9 }, BATCH));
    expect(envelopeOf(err)).toEqual(CODE_REQUIRED);
    expect(err?.message).toContain(`(record ${b.id})`);
    expect(storeFor('fx_invoice').get(a.id).amount).toBe(1);

    // The control: the same write carrying the code.
    await engine.update('fx_invoice', { amount: 9, currency_code: 'EUR' }, BATCH);
    expect(storeFor('fx_invoice').get(b.id)).toMatchObject({ amount: 9, currency_code: 'EUR' });
  });
  it('validate(): the insert and by-id update previews refuse what the write refuses, as the row\'s finding', async () => {
    const insertPreview = await engine.validate('fx_invoice', [
      { title: 'p1', amount: 100 },
      { title: 'p2', amount: 100, currency_code: 'USD' },
      { title: 'p3' },
    ]);
    expect(insertPreview.valid).toBe(false);
    expect(insertPreview.results?.map((r) => r.valid)).toEqual([false, true, true]);
    expect(insertPreview.results?.[0]?.errors).toEqual([
      { field: 'currency_code', code: 'ERR_CURRENCY_CODE_REQUIRED', message: expect.stringContaining("'currency_code' is blank") },
    ]);

    const withCode = await engine.insert('fx_invoice', { title: 'i1', amount: 100, currency_code: 'USD' });
    storeFor('fx_invoice').set('legacy', { id: 'legacy', title: 'old', amount: 100, currency_code: null });
    const cleared = await engine.validate('fx_invoice', { id: withCode.id, currency_code: null }, { mode: 'update' });
    expect(cleared.valid).toBe(false);
    expect(cleared.results?.[0]?.errors).toEqual([
      { field: 'currency_code', code: 'ERR_CURRENCY_CODE_REQUIRED', message: expect.stringContaining(`(record ${withCode.id})`) },
    ]);

    // The controls, answered as the write answers them: the stored code covers
    // a new amount, and a codeless legacy row's unrelated edit is not judged.
    expect((await engine.validate('fx_invoice', { id: withCode.id, amount: 250 }, { mode: 'update' })).valid).toBe(true);
    expect((await engine.validate('fx_invoice', { id: 'legacy', title: 'renamed' }, { mode: 'update' })).valid).toBe(true);
    expect(storeFor('fx_invoice').get(withCode.id)).toMatchObject({ amount: 100, currency_code: 'USD' });
  });
});

describe('a raw aggregate over a record-mode amount groups by its code field (PROBE-A, PROBE-C)', () => {
  let engine: ObjectQL;

  beforeEach(async () => {
    ({ engine } = await bootEngine());
    engine.registry.registerObject(FX_INVOICE as any);
    await engine.insert('fx_invoice', { title: 'i1', currency_code: 'USD', amount: 100, amt_usd: 100 });
    await engine.insert('fx_invoice', { title: 'i2', currency_code: 'EUR', amount: 100, amt_usd: 0 });
  });

  it('sum / avg / min / max ungrouped is refused INVALID_FIELD, with the route first', async () => {
    for (const fn of ['sum', 'avg', 'min', 'max'] as const) {
      const err = await refusalOf(engine.aggregate('fx_invoice', aggregateQuery({
        aggregations: [{ function: fn, field: 'amount', alias: 'v' }],
      })));
      expect(envelopeOf(err), fn).toEqual(INVALID_FIELD);
      expect(err?.field).toBe('amount');
      expect(err?.param).toBe('aggregations');
      expect(err?.message).toContain("does not group by 'currency_code'");
      expect(err?.message.indexOf("Add 'currency_code' to groupBy")).toBeLessThan(500);
    }
  });

  it('grouped by a field other than the code is still refused', async () => {
    const err = await refusalOf(engine.aggregate('fx_invoice', aggregateQuery({
      groupBy: ['title'],
      aggregations: [{ function: 'sum', field: 'amount', alias: 'v' }],
    })));
    expect(envelopeOf(err)).toEqual(INVALID_FIELD);
  });

  it('grouped by the code field answers one correct total per currency', async () => {
    const groupings: Array<EngineAggregateOptions['groupBy']> = [['currency_code'], [{ field: 'currency_code' }]];
    for (const groupBy of groupings) {
      const rows = await engine.aggregate('fx_invoice', aggregateQuery({
        groupBy,
        aggregations: [{ function: 'sum', field: 'amount', alias: 'total' }],
      }));
      const byCode = Object.fromEntries(rows.map((r: any) => [r.currency_code, r.total]));
      expect(byCode).toEqual({ USD: 100, EUR: 100 });
    }
  });

  it('count, and a fixed-currency amount, are not judged', async () => {
    const rows = await engine.aggregate('fx_invoice', aggregateQuery({
      aggregations: [
        { function: 'count', field: 'amount', alias: 'n' },
        { function: 'sum', field: 'amt_usd', alias: 'usd' },
      ],
    }));
    expect(rows[0]).toMatchObject({ n: 2, usd: 100 });
  });
});

describe('a summary roll-up over a record-mode amount is refused at registration (PROBE-R)', () => {
  const LINE = {
    name: 'fx_line',
    fields: {
      currency_code: { type: 'text', valueDomain: 'iso_4217_currency' },
      amount: { type: 'currency', currencyConfig: RECORD },
      invoice: { type: 'master_detail', reference: 'fx_parent' },
    },
  };
  const parentWith = (fn: string, field = 'amount') => ({
    name: 'fx_parent',
    fields: {
      title: { type: 'text' },
      billed: { type: 'summary', summaryOperations: { object: 'fx_line', field, function: fn } },
    },
  });

  it('the parent registering after the child is refused, naming the roll-up', async () => {
    for (const fn of ['sum', 'avg', 'min', 'max']) {
      const { engine } = await bootEngine();
      engine.registry.registerObject(LINE as any);
      const err = await refusalOf(() => engine.registry.registerObject(parentWith(fn) as any));
      expect(envelopeOf(err), fn).toEqual(INVALID_METADATA);
      expect(err?.name).toBe('RecordCurrencySummaryRefusedError');
      expect(err?.objectName).toBe('fx_parent');
      expect(err?.fieldName).toBe('billed');
      expect(err?.message).toContain(`rolls up ${fn}(fx_line.amount)`);
      expect(engine.registry.getObject('fx_parent')).toBeUndefined();
    }
  });

  it('[#29673] the pre-flight `objectRegistrationRefusal` leaves this door to the registration: it reads other objects, not the body alone', async () => {
    const { engine } = await bootEngine();
    engine.registry.registerObject(LINE as any);
    // A sibling drafted in the same batch may take the child's amount out of
    // record-currency mode before this parent registers, so the pre-flight a
    // save or promote asks does not refuse it; the registration still does.
    expect(engine.registry.objectRegistrationRefusal(parentWith('sum') as any)).toBeNull();
    const err = await refusalOf(() => engine.registry.registerObject(parentWith('sum') as any));
    expect(err?.name).toBe('RecordCurrencySummaryRefusedError');
    expect(engine.registry.getObject('fx_parent')).toBeUndefined();
  });

  it('[ADR-0144 D2 and D6, amended] a single save naming `againstRegistry` is asked this door too, once the cold boot has sealed the registry', async () => {
    const { engine } = await bootEngine();
    engine.registry.registerObject(LINE as any);
    // Cold boot (unsealed): the option changes nothing.
    expect(engine.registry.objectRegistrationRefusal(parentWith('sum') as any, undefined, 'own', { againstRegistry: true })).toBeNull();
    engine.registry.sealBareNameHolders();
    // Sealed, a batch's question (no option) still leaves it to the registration…
    expect(engine.registry.objectRegistrationRefusal(parentWith('sum') as any)).toBeNull();
    // …and a single save's question answers what the registration throws, registering nothing.
    const asked = engine.registry.objectRegistrationRefusal(parentWith('sum') as any, undefined, 'own', { againstRegistry: true }) as any;
    expect(envelopeOf(asked)).toEqual(INVALID_METADATA);
    expect(asked?.name).toBe('RecordCurrencySummaryRefusedError');
    expect(engine.registry.getObject('fx_parent')).toBeUndefined();
  });

  it('the child registering after the parent is refused, naming the same roll-up', async () => {
    const { engine } = await bootEngine();
    engine.registry.registerObject(parentWith('sum') as any);
    const err = await refusalOf(() => engine.registry.registerObject(LINE as any));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.objectName).toBe('fx_parent');
    expect(err?.message).toContain('rolls up sum(fx_line.amount)');
    expect(engine.registry.getObject('fx_line')).toBeUndefined();
  });

  it('a count roll-up over the amount, and a sum over a non-record child field, register', async () => {
    const { engine } = await bootEngine();
    engine.registry.registerObject(LINE as any);
    engine.registry.registerObject(parentWith('count') as any);
    expect(engine.registry.getObject('fx_parent')).toBeDefined();

    const other = await bootEngine();
    other.engine.registry.registerObject({
      ...LINE,
      fields: { ...LINE.fields, qty: { type: 'number' } },
    } as any);
    other.engine.registry.registerObject(parentWith('sum', 'qty') as any);
    expect(other.engine.registry.getObject('fx_parent')).toBeDefined();
  });
});

// ── [ADR-0144 D2 and D6, amended 2026-11-09 by #31743] A child that follows its parent's currency ──

const CODE_FIELD = { type: 'text', valueDomain: 'iso_4217_currency' } as const;
const FOLLOWS = { currencyMode: 'record', currencyField: 'invoice.currency_code' } as const;
const PP_INVOICE = {
  name: 'pp_invoice',
  fields: {
    title: { type: 'text' },
    currency_code: CODE_FIELD,
    billing_currency: CODE_FIELD,
    subtotal: {
      type: 'summary',
      currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' },
      summaryOperations: { object: 'pp_line', field: 'amount', function: 'sum' },
    },
  },
};
const PP_LINE = {
  name: 'pp_line',
  fields: {
    title: { type: 'text' },
    invoice: { type: 'master_detail', reference: 'pp_invoice' },
    amount: { type: 'currency', currencyConfig: FOLLOWS },
  },
};
const VALIDATION_FAILED = { code: 'VALIDATION_FAILED', status: 400 };
/** The refusal as every HTTP door reads it (ADR-0112): a `ValidationError` carries its 400 there, not on itself. */
const httpOf = (err: Thrown) => {
  const { code, status } = resolveThrownHttpError(err);
  return { code, status };
};
const BIN = { name: RECYCLE_BIN_OBJECT, label: 'Recycle Bin Entry', managedBy: 'engine-owned', fields: { ...RECYCLE_BIN_ENTRY_FIELDS } };

async function bootFollowing(options: { bin?: boolean; parentFirst?: boolean } = {}) {
  const booted = await bootEngine();
  const { engine } = booted;
  if (options.bin) engine.registry.registerObject(BIN as any);
  for (const o of options.parentFirst === false ? [PP_LINE, PP_INVOICE] : [PP_INVOICE, PP_LINE]) engine.registry.registerObject(o as any);
  await engine.insert('pp_invoice', { id: 'inv_usd', title: 'usd', currency_code: 'USD' });
  await engine.insert('pp_invoice', { id: 'inv_eur', title: 'eur', currency_code: 'EUR' });
  await engine.insert('pp_invoice', { id: 'inv_blank', title: 'blank' });
  return booted;
}

describe('a child amount that follows its parent\'s currency is written with the parent\'s code (ADR-0144 D2, amended)', () => {
  let engine: ObjectQL;
  let storeFor: ReturnType<typeof makeDriver>['storeFor'];

  beforeEach(async () => {
    ({ engine, storeFor } = await bootFollowing());
  });

  it('insert: a line under a parent holding a code is written, and stores no code of its own', async () => {
    const line = await engine.insert('pp_line', { title: 'l1', invoice: 'inv_usd', amount: 100 });
    const stored = storeFor('pp_line').get(line.id);
    expect(stored).toMatchObject({ invoice: 'inv_usd', amount: 100 });
    expect(Object.keys(stored).filter((k) => k.includes('.') || k === 'currency_code')).toEqual([]);
  });

  it('insert: a line with an amount under a parent with no code is refused ERR_CURRENCY_CODE_REQUIRED, and nothing is written', async () => {
    const err = await refusalOf(engine.insert('pp_line', { title: 'l1', invoice: 'inv_blank', amount: 100 }));
    expect(envelopeOf(err)).toEqual(CODE_REQUIRED);
    expect(err?.field).toBe('invoice.currency_code');
    expect(err?.amountField).toBe('amount');
    expect(err?.message).toContain("the 'pp_invoice' record it names has a blank 'currency_code'");
    expect(storeFor('pp_line').size).toBe(0);
    // The control: no amount needs no code.
    await engine.insert('pp_line', { title: 'l2', invoice: 'inv_blank' });
    expect(storeFor('pp_line').size).toBe(1);
  });

  it('insert: a line naming a parent that is not there is answered by the reference check, not the currency guard', async () => {
    const err = await refusalOf(engine.insert('pp_line', { title: 'l1', invoice: 'inv_gone', amount: 100 }));
    expect(err?.code).not.toBe('ERR_CURRENCY_CODE_REQUIRED');
    expect(httpOf(err)).toEqual(VALIDATION_FAILED);
    expect((err as any)?.fields?.map((f: any) => [f.field, f.code])).toEqual([['invoice', 'reference_not_found']]);
    expect(storeFor('pp_line').size).toBe(0);
  });

  it('by-id update: moving a line to a parent with no code is refused; to a parent with one it passes; an unrelated edit is not judged', async () => {
    const line = await engine.insert('pp_line', { title: 'l1', invoice: 'inv_usd', amount: 100 });
    const moved = await refusalOf(engine.update('pp_line', { id: line.id, invoice: 'inv_blank' }));
    expect(envelopeOf(moved)).toEqual(CODE_REQUIRED);
    expect(moved?.message).toContain(`(record ${line.id})`);
    expect(storeFor('pp_line').get(line.id).invoice).toBe('inv_usd');

    await engine.update('pp_line', { id: line.id, invoice: 'inv_eur' });
    expect(storeFor('pp_line').get(line.id).invoice).toBe('inv_eur');
    storeFor('pp_line').set('legacy', { id: 'legacy', title: 'old', invoice: 'inv_blank', amount: 5 });
    await engine.update('pp_line', { id: 'legacy', title: 'renamed' });
    expect(storeFor('pp_line').get('legacy').title).toBe('renamed');
  });

  it('predicate update: one matched line whose parent holds no code refuses the whole write', async () => {
    const a = await engine.insert('pp_line', { title: 'batch', invoice: 'inv_usd', amount: 1 });
    const b = await engine.insert('pp_line', { title: 'batch', invoice: 'inv_blank' });
    const err = await refusalOf(engine.update('pp_line', { amount: 9 }, BATCH));
    expect(envelopeOf(err)).toEqual(CODE_REQUIRED);
    expect(err?.message).toContain(`(record ${b.id})`);
    expect(storeFor('pp_line').get(a.id).amount).toBe(1);
    // The control: the same write, moving every line under a parent with a code.
    await engine.update('pp_line', { amount: 9, invoice: 'inv_eur' }, BATCH);
    expect(storeFor('pp_line').get(b.id)).toMatchObject({ amount: 9, invoice: 'inv_eur' });
  });

  it('validate(): the insert and update previews refuse what the write refuses', async () => {
    const preview = await engine.validate('pp_line', [
      { title: 'p1', invoice: 'inv_blank', amount: 1 },
      { title: 'p2', invoice: 'inv_usd', amount: 1 },
    ]);
    expect(preview.results?.map((r) => r.valid)).toEqual([false, true]);
    expect(preview.results?.[0]?.errors?.[0]).toMatchObject({ field: 'invoice.currency_code', code: 'ERR_CURRENCY_CODE_REQUIRED' });
    const line = await engine.insert('pp_line', { title: 'l1', invoice: 'inv_usd', amount: 1 });
    const moved = await engine.validate('pp_line', { id: line.id, invoice: 'inv_blank' }, { mode: 'update' });
    expect(moved.results?.[0]?.errors?.[0]).toMatchObject({ field: 'invoice.currency_code', code: 'ERR_CURRENCY_CODE_REQUIRED' });
    expect((await engine.validate('pp_line', { id: line.id, invoice: 'inv_eur' }, { mode: 'update' })).valid).toBe(true);
  });
});

describe('an aggregate over a child amount that follows its parent is refused whatever it groups by (ADR-0144 D6, Open item 14)', () => {
  let engine: ObjectQL;

  beforeEach(async () => {
    ({ engine } = await bootFollowing());
    await engine.insert('pp_line', { title: 'u', invoice: 'inv_usd', amount: 100 });
    await engine.insert('pp_line', { title: 'e', invoice: 'inv_eur', amount: 100 });
  });

  it('ungrouped, grouped by the parent path, and grouped by the master_detail are each refused INVALID_FIELD', async () => {
    // Grouped by the parent path, the engine read the dotted key as a column of
    // the line, which no line stores: USD 100 and EUR 100 answered one null
    // group of 200. The door refuses before any driver is asked.
    for (const groupBy of [undefined, ['invoice.currency_code'], [{ field: 'invoice.currency_code' }], ['invoice']]) {
      const err = await refusalOf(engine.aggregate('pp_line', aggregateQuery({
        ...(groupBy ? { groupBy: groupBy as EngineAggregateOptions['groupBy'] } : {}),
        aggregations: [{ function: 'sum', field: 'amount', alias: 'total' }],
      })));
      expect(envelopeOf(err), JSON.stringify(groupBy)).toEqual(INVALID_FIELD);
      expect(err?.field).toBe('amount');
      expect(err?.message).toContain("following 'invoice.currency_code' through the master_detail 'invoice'");
      expect(err?.message.indexOf('Aggregate a stored home-currency amount field')).toBeLessThan(500);
    }
  });

  it('count is not judged', async () => {
    const rows = await engine.aggregate('pp_line', aggregateQuery({ aggregations: [{ function: 'count', field: 'amount', alias: 'n' }] }));
    expect(rows[0]).toMatchObject({ n: 2 });
  });

  it('the parent\'s roll-up is in each parent\'s own currency: refused ungrouped, one total per currency grouped by its code', async () => {
    const err = await refusalOf(engine.aggregate('pp_invoice', aggregateQuery({ aggregations: [{ function: 'sum', field: 'subtotal', alias: 'v' }] })));
    expect(envelopeOf(err)).toEqual(INVALID_FIELD);
    expect(err?.message).toContain("does not group by 'currency_code'");
    const rows = await engine.aggregate('pp_invoice', aggregateQuery({
      groupBy: ['currency_code'],
      aggregations: [{ function: 'sum', field: 'subtotal', alias: 'v' }],
    }));
    expect(Object.fromEntries(rows.filter((r: any) => r.currency_code).map((r: any) => [r.currency_code, r.v]))).toEqual({ USD: 100, EUR: 100 });
  });
});

describe('a summary rolled up through the master_detail its children follow registers, in the parent\'s currency (ADR-0144 D6, amended)', () => {
  it('registers in either order, and each parent totals its own lines', async () => {
    for (const parentFirst of [true, false]) {
      const { engine, storeFor } = await bootFollowing({ parentFirst });
      expect(engine.registry.getObject('pp_invoice'), String(parentFirst)).toBeDefined();
      await engine.insert('pp_line', { title: 'u1', invoice: 'inv_usd', amount: 100 });
      await engine.insert('pp_line', { title: 'u2', invoice: 'inv_usd', amount: 50 });
      await engine.insert('pp_line', { title: 'e1', invoice: 'inv_eur', amount: 100 });
      expect(storeFor('pp_invoice').get('inv_usd').subtotal, String(parentFirst)).toBe(150);
      expect(storeFor('pp_invoice').get('inv_eur').subtotal, String(parentFirst)).toBe(100);
    }
  });

  it('[#33795] a batch of lines across two parents totals each in one grouped aggregate, as one line at a time does', async () => {
    const LINES = [
      { title: 'u1', invoice: 'inv_usd', amount: 100 },
      { title: 'e1', invoice: 'inv_eur', amount: 70 },
      { title: 'u2', invoice: 'inv_usd', amount: 50 },
      { title: 'e2', invoice: 'inv_eur', amount: 30 },
    ];
    // One line at a time: each recompute asks the one-parent aggregate.
    const single = await bootFollowing();
    for (const line of LINES) await single.engine.insert('pp_line', line);
    // One batch: the recompute asks ONE aggregate grouped by the master_detail
    // over both parents, and the same one again after the writes (#46117). The door admits it on the roll-up's own channel only:
    // had it refused, the insert would answer ERR_SUMMARY_RECOMPUTE and both
    // subtotals would stay stale.
    const batch = await bootFollowing();
    const lineReads: unknown[] = [];
    const find = batch.driver.find;
    batch.driver.find = async (object: string, ast: any) => {
      if (object === 'pp_line') lineReads.push(ast?.where);
      return find.call(batch.driver, object, ast);
    };
    await batch.engine.insert('pp_line', LINES);
    const grouped = lineReads.filter((where) => JSON.stringify(where).includes('$in'));
    expect(grouped).toHaveLength(2);
    for (const read of grouped) expect(JSON.stringify(read)).toContain('"invoice":{"$in":["inv_usd","inv_eur"]}');
    for (const id of ['inv_usd', 'inv_eur']) {
      expect(batch.storeFor('pp_invoice').get(id).subtotal, id).toBe(single.storeFor('pp_invoice').get(id).subtotal);
    }
    expect(batch.storeFor('pp_invoice').get('inv_usd').subtotal).toBe(150);
    expect(batch.storeFor('pp_invoice').get('inv_eur').subtotal).toBe(100);
    // The same grouped statement asked by a caller, without the channel, is
    // still refused: the grouping does not make it one currency, the channel does.
    const err = await refusalOf(batch.engine.aggregate('pp_line', aggregateQuery({
      where: { invoice: { $in: ['inv_usd', 'inv_eur'] } },
      groupBy: ['invoice'],
      aggregations: [{ function: 'sum', field: 'amount', alias: 'value' }],
    })));
    expect(envelopeOf(err)).toEqual(INVALID_FIELD);
  });

  const PROJECT = { name: 'pp_project', fields: { title: { type: 'text' } } };
  const lineWith = (extra: Record<string, unknown>) => ({ ...PP_LINE, fields: { ...PP_LINE.fields, ...extra } });

  it('a summary through another relation is refused INVALID_METADATA, whichever end registers second', async () => {
    const PROJECT_TOTAL = {
      ...PROJECT,
      fields: { ...PROJECT.fields, total: { type: 'summary', summaryOperations: { object: 'pp_line', field: 'amount', function: 'sum' } } },
    };
    const line = lineWith({ project: { type: 'master_detail', reference: 'pp_project' } });
    for (const order of [[line, PROJECT_TOTAL], [PROJECT_TOTAL, line]]) {
      const { engine } = await bootEngine();
      engine.registry.registerObject(PP_INVOICE as any);
      engine.registry.registerObject(order[0] as any);
      const err = await refusalOf(() => engine.registry.registerObject(order[1] as any));
      expect(envelopeOf(err)).toEqual(INVALID_METADATA);
      expect(err?.name).toBe('RecordCurrencySummaryRefusedError');
      expect(err?.objectName).toBe('pp_project');
      expect(err?.message).toContain("totals the rows of 'pp_project' records, not of the 'pp_invoice' record each row follows");
    }
  });

  it('a summary on Users that names no relation is read through the authored master_detail, not the platform\'s created_by (#44748)', async () => {
    const user = {
      name: 'sys_user', managedBy: 'better-auth',
      fields: {
        ...PP_INVOICE.fields,
        subtotal: { ...PP_INVOICE.fields.subtotal, summaryOperations: { object: 'pp_line', field: 'amount', function: 'sum' } },
      },
    };
    const line = (via: string) => ({
      name: 'pp_line',
      fields: {
        [via]: { type: 'master_detail', reference: 'sys_user' },
        amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'person.currency_code' } },
        person: { type: 'master_detail', reference: 'sys_user' },
      },
    });
    const { engine } = await bootEngine();
    engine.registry.registerObject(line('person') as any);
    engine.registry.registerObject(user as any);
    expect(engine.registry.getObject('sys_user')).toBeDefined();
    // The control: another authored link before the one the amount follows is the one read, and refused.
    const other = await bootEngine();
    other.engine.registry.registerObject(line('reviewer') as any);
    const err = await refusalOf(() => other.engine.registry.registerObject(user as any));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.message).toContain("goes through 'reviewer'");
  });

  it('a summary on the parent read through another relation back to it is refused, naming the relation', async () => {
    const { engine } = await bootEngine();
    engine.registry.registerObject(lineWith({ origin: { type: 'lookup', reference: 'pp_invoice' } }) as any);
    const err = await refusalOf(() => engine.registry.registerObject({
      ...PP_INVOICE,
      fields: {
        ...PP_INVOICE.fields,
        subtotal: { ...PP_INVOICE.fields.subtotal, summaryOperations: { ...PP_INVOICE.fields.subtotal.summaryOperations, relationshipField: 'origin' } },
      },
    } as any));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.message).toContain("goes through 'origin'");
    // The control: the same roll-up written through the master_detail the amount follows registers.
    engine.registry.registerObject({
      ...PP_INVOICE,
      fields: {
        ...PP_INVOICE.fields,
        subtotal: { ...PP_INVOICE.fields.subtotal, summaryOperations: { ...PP_INVOICE.fields.subtotal.summaryOperations, relationshipField: 'invoice' } },
      },
    } as any);
    expect(engine.registry.getObject('pp_invoice')).toBeDefined();
  });

  it('a roll-up one level up over the parent\'s roll-up is refused: each parent total is in its own currency', async () => {
    const { engine } = await bootEngine();
    engine.registry.registerObject({ ...PP_INVOICE, fields: { ...PP_INVOICE.fields, account: { type: 'master_detail', reference: 'pp_account' } } } as any);
    engine.registry.registerObject(PP_LINE as any);
    const err = await refusalOf(() => engine.registry.registerObject({
      name: 'pp_account',
      fields: { total: { type: 'summary', summaryOperations: { object: 'pp_invoice', field: 'subtotal', function: 'sum' } } },
    } as any));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.message).toContain("rolls up sum(pp_invoice.subtotal)");
    expect(err?.message).toContain("the code in 'currency_code'");
  });
});

describe('a record a child row follows keeps its code field (ADR-0144 D2, amended: the lock)', () => {
  let engine: ObjectQL;
  let storeFor: ReturnType<typeof makeDriver>['storeFor'];

  beforeEach(async () => {
    ({ engine, storeFor } = await bootFollowing({ bin: true }));
    await engine.insert('pp_line', { id: 'l_usd', title: 'batch', invoice: 'inv_usd', amount: 100 });
    await engine.insert('pp_line', { id: 'l_blank', title: 'n', invoice: 'inv_blank' });
  });

  const expectLocked = (err: Thrown, record: string, to: string) => {
    expect(httpOf(err)).toEqual(VALIDATION_FAILED);
    expect((err as any)?.fields?.map((f: any) => [f.field, f.code])).toEqual([['currency_code', 'invalid_value']]);
    expect(err?.message).toContain(`'currency_code' on 'pp_invoice' (record ${record}) cannot change from 'USD' to ${to}`);
    expect(err?.message).toContain("rows of 'pp_line' follow this record's currency");
    expect(err?.message).toContain('The code can change once no child row follows it');
  };

  it('by id: another code, or blank, is refused VALIDATION_FAILED / invalid_value, and nothing is written', async () => {
    expectLocked(await refusalOf(engine.update('pp_invoice', { id: 'inv_usd', currency_code: 'EUR' })), 'inv_usd', "'EUR'");
    expectLocked(await refusalOf(engine.update('pp_invoice', { id: 'inv_usd', currency_code: null })), 'inv_usd', 'blank');
    expect(storeFor('pp_invoice').get('inv_usd').currency_code).toBe('USD');
  });

  it('by predicate: a matched record a child follows refuses the whole write', async () => {
    expectLocked(await refusalOf(engine.update('pp_invoice', { currency_code: 'JPY' }, { where: { title: 'usd' }, multi: true })), 'inv_usd', "'JPY'");
    expect(storeFor('pp_invoice').get('inv_usd').currency_code).toBe('USD');
  });

  it('the same code again, a first code over a blank one, another field, and a record no child follows all pass', async () => {
    await engine.update('pp_invoice', { id: 'inv_usd', currency_code: 'USD', title: 'same' });
    await engine.update('pp_invoice', { id: 'inv_blank', currency_code: 'EUR' });
    await engine.update('pp_invoice', { id: 'inv_usd', billing_currency: 'GBP' });
    await engine.update('pp_invoice', { id: 'inv_eur', currency_code: 'JPY' });
    expect([...storeFor('pp_invoice').values()].map((r) => [r.id, r.currency_code])).toEqual([
      ['inv_usd', 'USD'], ['inv_eur', 'JPY'], ['inv_blank', 'EUR'],
    ]);
  });

  it('validate(): the update preview refuses what the write refuses', async () => {
    const preview = await engine.validate('pp_invoice', { id: 'inv_usd', currency_code: 'EUR' }, { mode: 'update' });
    expect(preview.valid).toBe(false);
    expect(preview.results?.[0]?.errors?.[0]).toMatchObject({ field: 'currency_code', code: 'invalid_value' });
  });

  it('a deleted line in the recycle bin still follows: the lock holds until it is purged, then lifts', async () => {
    await engine.delete('pp_line', { where: { id: 'l_usd' } } as any);
    expect(storeFor('pp_line').has('l_usd')).toBe(false);
    const [entry] = [...storeFor(RECYCLE_BIN_OBJECT).values()];
    expect(entry?.object_name).toBe('pp_line');
    const held = await refusalOf(engine.update('pp_invoice', { id: 'inv_usd', currency_code: 'EUR' }));
    expectLocked(held, 'inv_usd', "'EUR'");
    expect(held?.message).toContain('a deleted row in the recycle bin included');

    await engine.purge(entry.id, { context: { isSystem: true } } as any);
    await engine.update('pp_invoice', { id: 'inv_usd', currency_code: 'EUR' });
    expect(storeFor('pp_invoice').get('inv_usd').currency_code).toBe('EUR');
  });
});

describe('a record whose exchange rate another took over keeps it while that one is in the recycle bin (`homeAmount.rateFrom`)', () => {
  const bootBills = async () => {
    const { engine, storeFor } = await bootEngine();
    engine.registry.registerObject(BIN as any);
    engine.setHomeLocalizationResolver(async () => ({ currency: 'USD' }));
    engine.registry.registerObject({
      name: 'rl_bill',
      fields: {
        currency_code: CODE_FIELD, doc_date: { type: 'date' },
        reverses: { type: 'lookup', reference: 'rl_bill', deleteBehavior: 'restrict' },
        amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: { field: 'amount_home', rateDate: 'doc_date', rateField: 'amount_rate', rateFrom: 'reverses.amount' } } },
        amount_home: { type: 'currency', readonly: true }, amount_rate: { type: 'number', readonly: true },
      },
    } as any);
    const bill = { currency_code: 'USD', doc_date: '2026-03-15', amount: 10 };
    return { engine, storeFor, bill };
  };

  it('the lock holds until the reversal is purged, then lifts', async () => {
    const { engine, storeFor, bill } = await bootBills();
    await engine.insert('rl_bill', { id: 'b1', ...bill });
    await engine.insert('rl_bill', { id: 'r1', ...bill, amount: -10, reverses: 'b1' });
    await engine.delete('rl_bill', { where: { id: 'r1' } } as any);
    const err = await refusalOf(engine.update('rl_bill', { id: 'b1', doc_date: '2026-03-16' }));
    expect((err as any)?.fields).toEqual([expect.objectContaining({ field: 'doc_date', code: 'invalid_value', message: expect.stringContaining('it is in the recycle bin') })]);
    const [entry] = [...storeFor(RECYCLE_BIN_OBJECT).values()];
    await engine.purge(entry.id, { context: { isSystem: true } } as any);
    await engine.update('rl_bill', { id: 'b1', doc_date: '2026-03-16' });
    expect(storeFor('rl_bill').get('b1')?.doc_date).toBe('2026-03-16');
  });

  it('a reversal restored after its original was deleted returns as stored: a write that converts it is refused, a recompute skips it', async () => {
    const { engine, storeFor, bill } = await bootBills();
    await engine.insert('rl_bill', { id: 'b1', ...bill });
    await engine.insert('rl_bill', { id: 'r1', ...bill, amount: -10, reverses: 'b1' });
    await engine.delete('rl_bill', { where: { id: 'r1' } } as any);
    const [entry] = [...storeFor(RECYCLE_BIN_OBJECT).values()];
    await engine.delete('rl_bill', { where: { id: 'b1' } } as any);
    await engine.restore(entry.id, { context: { isSystem: true } } as any);
    const restored = { amount: -10, amount_home: -10, amount_rate: 1, reverses: 'b1' };
    expect(storeFor('rl_bill').get('r1')).toMatchObject(restored);
    const err = await refusalOf(engine.update('rl_bill', { id: 'r1', amount: -5 }));
    expect((err as any)?.fields).toEqual([expect.objectContaining({ field: 'reverses', code: 'reference_not_found' })]);
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const report = await recomputeHomeAmounts(engine as never, quiet as never, { object: 'rl_bill', apply: true, since: '2099-01-01' });
    expect(report).toMatchObject({ skipped: [{ recordId: 'r1', reason: 'rate_source_unusable' }], written: 0, outsideSince: 0 });
    expect(storeFor('rl_bill').get('r1')).toMatchObject(restored);
  });
});

// ── [ADR-0144 D2, amended] The parent a child amount follows is read through the writer's read door ──
//
// Review record 6773022506 on PR #32216, F1 and F2. A non-system writer that
// names a parent it cannot read (another owner's row, another organization's
// row) is answered `reference_not_found` before any currency verdict, exactly
// as a parent that exists nowhere: no missing-rate refusal naming the
// parent's currency, no blank-code refusal saying the parent has none. A
// writer with no read door (a system writer) never stores a following amount
// without a currency either: a parent its elevated read does not find is no
// code, and the amount is refused.

const ORG_X = 'org_x_acme';
const ORG_Y = 'org_y_globex';
const GP_INVOICE = {
  name: 'gp_invoice',
  fields: { title: { type: 'text' }, owner_name: { type: 'text' }, currency_code: CODE_FIELD },
};
const GP_LINE = {
  name: 'gp_line',
  fields: {
    title: { type: 'text' },
    invoice: { type: 'master_detail', reference: 'gp_invoice' },
    line_date: { type: 'date' },
    amount: {
      type: 'currency',
      currencyConfig: {
        currencyMode: 'record',
        currencyField: 'invoice.currency_code',
        homeAmount: { field: 'amount_home', rateDate: 'line_date', rateField: 'amount_rate' },
      },
    },
    amount_home: { type: 'currency', readonly: true },
    amount_rate: { type: 'number', readonly: true },
  },
};
/** Alice, a member of organization X, reads the invoices she owns. */
const ALICE = { context: { userId: 'alice', tenantId: ORG_X } } as const;
/** Carol's read of the invoice object fails outright. */
const CAROL = { context: { userId: 'carol', tenantId: ORG_X } } as const;
/** A system writer bound to organization X. */
const SYSTEM_X = { context: { isSystem: true, tenantId: ORG_X } } as const;

/** The guards' driver, scoped to the organization the driver options name (`SqlDriver.applyTenantScope`). */
function makeTenantDriver() {
  const d = makeDriver();
  const inScope = (row: Record<string, unknown>, options: any): boolean => {
    const tenantId = options?.tenantId;
    if (tenantId === undefined || tenantId === null || tenantId === '') return true;
    const own = row?.organization_id ?? null;
    return own === null || String(own) === String(tenantId);
  };
  const find = d.driver.find.bind(d.driver);
  d.driver.find = async (o: string, ast: any, options?: any) => (await find(o, ast)).filter((r: any) => inScope(r, options));
  d.driver.findOne = async (o: string, ast: any, options?: any) => (await d.driver.find(o, ast, options))[0] ?? null;
  return d;
}

async function bootGated() {
  const engine = new ObjectQL();
  engine.setTenancyPostureProvider(() => 'isolated');
  const d = makeTenantDriver();
  engine.registerDriver(d.driver, true);
  await engine.init();
  engine.registry.registerObject(GP_INVOICE as any);
  engine.registry.registerObject(GP_LINE as any);
  engine.setHomeLocalizationResolver(async () => ({ currency: 'CNY' }));
  // A non-system caller reads only the invoices it owns; Carol's read fails.
  engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
    if (ctx.object === 'gp_invoice' && ['find', 'findOne'].includes(ctx.operation) && ctx.context?.isSystem !== true) {
      if (ctx.context?.userId === 'carol') throw Object.assign(new Error('[Security] Access denied: read on gp_invoice'), { code: 'PERMISSION_DENIED', status: 403 });
      const scoped = { owner_name: ctx.context?.userId ?? '' };
      const ast: any = ctx.ast ?? { object: ctx.object };
      ast.where = ast.where ? { $and: [ast.where, scoped] } : scoped;
      ctx.ast = ast;
    }
    await next();
  });
  // No rate table is registered: an amount converted from any code but the home one (CNY) would be
  // refused ERR_EXCHANGE_RATE_MISSING naming that code, the oracle these pins rule out.
  const invoices = d.storeFor('gp_invoice');
  invoices.set('inv_mine', { id: 'inv_mine', title: 'mine', owner_name: 'alice', currency_code: 'CNY', organization_id: ORG_X });
  invoices.set('inv_hidden', { id: 'inv_hidden', title: 'hidden', owner_name: 'bob', currency_code: 'EUR', organization_id: ORG_X });
  invoices.set('inv_other_org', { id: 'inv_other_org', title: 'other org', owner_name: 'alice', currency_code: 'JPY', organization_id: ORG_Y });
  const lines = d.storeFor('gp_line');
  for (const [id, title] of [['l1', 'one'], ['b1', 'batch'], ['b2', 'batch']] as const) {
    lines.set(id, { id, title, invoice: 'inv_mine', line_date: '2026-03-15', amount: 10, amount_home: 10, amount_rate: 1, organization_id: ORG_X });
  }
  return { engine, storeFor: d.storeFor };
}

/** The answer with the parent's id taken out, so two refusals of two ids compare. */
const withoutId = (err: Thrown, id: string) => ({
  ...httpOf(err),
  fields: ((err as any)?.fields ?? []).map((f: any) => [f.field, f.code]),
  message: String(err?.message ?? '').split(id).join('ID'),
});

describe('a followed parent the writer cannot read answers reference_not_found before any currency verdict (F1)', () => {
  let engine: ObjectQL;
  let storeFor: ReturnType<typeof makeDriver>['storeFor'];

  beforeEach(async () => {
    ({ engine, storeFor } = await bootGated());
  });

  /** The reference check's answer for a parent that exists nowhere: the answer an unreadable one must give. */
  const nowhere = async () => withoutId(
    await refusalOf(engine.insert('gp_line', { title: 'n', invoice: 'inv_nowhere', line_date: '2026-03-15', amount: 5 }, ALICE as any)),
    'inv_nowhere',
  );
  const expectAsNowhere = async (err: Thrown, id: string) => {
    const answer = withoutId(err, id);
    expect(answer).toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: [['invoice', 'reference_not_found']] });
    expect(answer.message).not.toMatch(/EUR|JPY|currenc|rate/i);
    expect(answer).toEqual(await nowhere());
  };

  it('the control: a line under an invoice the writer reads is written and converted', async () => {
    const row = await engine.insert('gp_line', { title: 'ok', invoice: 'inv_mine', line_date: '2026-03-15', amount: 5 }, ALICE as any);
    expect(storeFor('gp_line').get(row.id)).toMatchObject({ amount_home: 5, amount_rate: 1 });
  });

  for (const [parent, why] of [['inv_hidden', 'another owner\'s invoice'], ['inv_other_org', 'another organization\'s invoice']] as const) {
    it(`insert under ${why}`, async () => {
      const before = storeFor('gp_line').size;
      await expectAsNowhere(await refusalOf(engine.insert('gp_line', { title: 'x', invoice: parent, line_date: '2026-03-15', amount: 5 }, ALICE as any)), parent);
      expect(storeFor('gp_line').size).toBe(before);
    });

    it(`by-id update moving a line under ${why}`, async () => {
      await expectAsNowhere(await refusalOf(engine.update('gp_line', { id: 'l1', invoice: parent }, ALICE as any)), parent);
      expect(storeFor('gp_line').get('l1')).toMatchObject({ invoice: 'inv_mine', amount_home: 10 });
    });

    it(`predicate update moving lines under ${why}`, async () => {
      await expectAsNowhere(await refusalOf(engine.update('gp_line', { invoice: parent }, { where: { title: 'batch' }, multi: true, ...ALICE } as any)), parent);
      expect(storeFor('gp_line').get('b1')).toMatchObject({ invoice: 'inv_mine' });
    });

    it(`the validate() previews of an insert and an update under ${why}`, async () => {
      const inserted = await engine.validate('gp_line', { title: 'x', invoice: parent, line_date: '2026-03-15', amount: 5 }, ALICE as any);
      const moved = await engine.validate('gp_line', { id: 'l1', invoice: parent }, { mode: 'update', ...ALICE } as any);
      for (const preview of [inserted, moved]) {
        expect(preview.valid).toBe(false);
        expect(preview.results?.[0]?.errors?.map((e) => [e.field, e.code])).toEqual([['invoice', 'reference_not_found']]);
        expect(JSON.stringify(preview.results?.[0]?.errors)).not.toMatch(/EUR|JPY|currenc|rate/i);
      }
    });
  }

  it('a read door that fails answers as one that returns nothing: reference_not_found, no currency', async () => {
    const err = await refusalOf(engine.insert('gp_line', { title: 'c', invoice: 'inv_hidden', line_date: '2026-03-15', amount: 5 }, CAROL as any));
    expect(withoutId(err, 'inv_hidden')).toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: [['invoice', 'reference_not_found']] });
    expect(String(err?.message)).not.toMatch(/EUR|currenc|rate/i);
  });
});

describe('a record whose rate is taken over answers reference_not_found where the writer cannot read it', () => {
  const RATED = { currencyMode: 'record', currencyField: 'currency_code' } as const;
  const home = (rateFrom?: string) => ({ field: 'amount_home', rateDate: 'doc_date', rateField: 'amount_rate', ...(rateFrom ? { rateFrom } : {}) });
  const NOTE = {
    name: 'gp_note',
    fields: {
      title: { type: 'text' }, doc_date: { type: 'date' }, currency_code: CODE_FIELD,
      reverses: { type: 'lookup', reference: 'gp_invoice', deleteBehavior: 'restrict' },
      amount: { type: 'currency', currencyConfig: { ...RATED, homeAmount: home('reverses.amount') } },
      amount_home: { type: 'currency', readonly: true }, amount_rate: { type: 'number', readonly: true },
    },
  };

  async function bootNotes() {
    const booted = await bootGated();
    const { engine, storeFor } = booted;
    engine.registry.registerObject({
      ...GP_INVOICE,
      fields: {
        ...GP_INVOICE.fields, doc_date: { type: 'date' }, amount: { type: 'currency', currencyConfig: { ...RATED, homeAmount: home() } },
        amount_home: { type: 'currency', readonly: true }, amount_rate: { type: 'number', readonly: true },
      },
    } as any);
    engine.registry.registerObject(NOTE as any);
    for (const row of storeFor('gp_invoice').values()) Object.assign(row, { currency_code: 'EUR', amount: 8, amount_home: 10, amount_rate: 0.8 });
    return booted;
  }
  const note = (reverses: string, over: Record<string, unknown> = {}) => ({ title: 'n', currency_code: 'EUR', doc_date: '2026-03-20', amount: -8, reverses, ...over });

  it('the control: a record the writer reads gives its rate, with no rate table at all', async () => {
    const { engine, storeFor } = await bootNotes();
    const row = await engine.insert('gp_note', note('inv_mine'), ALICE as any);
    expect(storeFor('gp_note').get(row.id)).toMatchObject({ amount_home: -10, amount_rate: 0.8 });
  });

  it.each(['inv_hidden', 'inv_other_org'])('%s answers as a record that exists nowhere, whatever else is wrong with the write', async (id) => {
    const { engine, storeFor } = await bootNotes();
    const nowhere = withoutId(await refusalOf(engine.insert('gp_note', note('inv_nowhere'), ALICE as any)), 'inv_nowhere');
    expect(nowhere.fields).toEqual([['reverses', 'reference_not_found']]);
    for (const over of [{}, { currency_code: 'JPY' }]) {
      const answer = withoutId(await refusalOf(engine.insert('gp_note', note(id, over), ALICE as any)), id);
      expect(answer).toEqual(nowhere);
    }
    expect(storeFor('gp_note').size).toBe(0);
  });
});

describe('no following amount is stored without a currency, whoever writes it (F2)', () => {
  let engine: ObjectQL;
  let storeFor: ReturnType<typeof makeDriver>['storeFor'];

  beforeEach(async () => {
    ({ engine, storeFor } = await bootGated());
  });

  it('a system insert naming a parent that is not there, or one in another organization, is refused ERR_CURRENCY_CODE_REQUIRED', async () => {
    for (const parent of ['inv_nowhere', 'inv_other_org']) {
      const before = storeFor('gp_line').size;
      const err = await refusalOf(engine.insert('gp_line', { title: 's', invoice: parent, line_date: '2026-03-15', amount: 5 }, SYSTEM_X as any));
      expect(envelopeOf(err), parent).toEqual(CODE_REQUIRED);
      expect(err?.field).toBe('invoice.currency_code');
      expect(storeFor('gp_line').size, parent).toBe(before);
    }
  });

  it('a system update moving a line under a parent that is not there is refused, and the old home amount is not kept beside it', async () => {
    const err = await refusalOf(engine.update('gp_line', { id: 'l1', invoice: 'inv_nowhere' }, SYSTEM_X as any));
    expect(envelopeOf(err)).toEqual(CODE_REQUIRED);
    expect(storeFor('gp_line').get('l1')).toMatchObject({ invoice: 'inv_mine', amount_home: 10, amount_rate: 1 });
  });

  it('an update that would convert a line again (its document date) is judged too: under a parent that is gone it is refused', async () => {
    storeFor('gp_line').set('orphan', { id: 'orphan', title: 'o', invoice: 'inv_gone', line_date: '2026-03-15', amount: 7, amount_home: 7, amount_rate: 1, organization_id: ORG_X });
    const err = await refusalOf(engine.update('gp_line', { id: 'orphan', line_date: '2026-04-01' }, SYSTEM_X as any));
    expect(envelopeOf(err)).toEqual(CODE_REQUIRED);
    expect(storeFor('gp_line').get('orphan')).toMatchObject({ line_date: '2026-03-15', amount_home: 7 });
    // The control: under a parent with a code, the same update converts again.
    await engine.update('gp_line', { id: 'l1', line_date: '2026-04-01' }, SYSTEM_X as any);
    expect(storeFor('gp_line').get('l1')).toMatchObject({ line_date: '2026-04-01', amount_home: 10, amount_rate: 1 });
  });

  it('a parent named by a value that is no row id reads as no code', async () => {
    const follow = await followParentCurrencyCodes(
      recordCurrencyPairs(GP_LINE.fields),
      [{ invoice: { id: 'inv_mine' } }, { invoice: ['inv_mine'] }],
      async () => new Map([['inv_mine', { id: 'inv_mine', currency_code: 'CNY' }]]),
    );
    for (const invoice of [{ id: 'inv_mine' }, ['inv_mine']]) {
      const image = follow({ invoice, amount: 5 });
      expect(image['invoice.currency_code']).toBeNull();
      const err = await refusalOf(() => assertRecordCurrencyCodes('gp_line', GP_LINE.fields, image, 'insert'));
      expect(envelopeOf(err)).toEqual(CODE_REQUIRED);
    }
  });
});

describe('the roll-up channel rides one concrete parent id (F3)', () => {
  it('aggregateSummaryValue, a public export, admits one parent\'s total and refuses a cross-parent sum', async () => {
    const { engine } = await bootFollowing();
    await engine.insert('pp_line', { title: 'u', invoice: 'inv_usd', amount: 100 });
    await engine.insert('pp_line', { title: 'e', invoice: 'inv_eur', amount: 100 });
    const desc = { parentObject: 'pp_invoice', summaryField: 'subtotal', childObject: 'pp_line', fkField: 'invoice', fn: 'sum', sourceField: 'amount' } as const;
    expect(await aggregateSummaryValue(engine as never, desc as never, 'inv_usd')).toBe(100);
    for (const parentId of [{ $ne: null }, { $in: ['inv_usd', 'inv_eur'] }, '']) {
      const err = await refusalOf(aggregateSummaryValue(engine as never, desc as never, parentId as never));
      expect(envelopeOf(err), JSON.stringify(parentId)).toEqual(INVALID_FIELD);
      expect(err?.field).toBe('amount');
    }
  });

  it('[#46215] and so does aggregateSummaryValuesTogether, for several totals of one parent', async () => {
    const { engine } = await bootFollowing();
    await engine.insert('pp_line', { title: 'u', invoice: 'inv_usd', amount: 100 });
    await engine.insert('pp_line', { title: 'e', invoice: 'inv_eur', amount: 100 });
    const total = (fn: string) => ({ parentObject: 'pp_invoice', summaryField: fn, childObject: 'pp_line', fkField: 'invoice', fn, sourceField: 'amount' });
    const totals = [total('sum'), total('max')] as never;
    expect(await aggregateSummaryValuesTogether(engine as never, totals, 'inv_usd')).toEqual([100, 100]);
    for (const parentId of [{ $ne: null }, { $in: ['inv_usd', 'inv_eur'] }, '']) {
      const err = await refusalOf(aggregateSummaryValuesTogether(engine as never, totals, parentId as never));
      expect(envelopeOf(err), JSON.stringify(parentId)).toEqual(INVALID_FIELD);
      expect(err?.field).toBe('amount');
    }
  });
});

// ── [ADR-0144 D2 and D6, amended] The follow door: what `defineStack` judges across two objects, at a single-object save ──

describe('a single-object save is refused when the currency it follows is not there (ADR-0144 D2 and D6, amended: the follow door)', () => {
  /** A registry past its cold boot: the seal the engine plugin sets at `kernel:bootstrapped`. */
  async function bootSealed() {
    const booted = await bootEngine();
    booted.engine.registry.sealBareNameHolders();
    return booted;
  }
  const lineFollowing = (pointer: string) => ({
    ...PP_LINE,
    fields: { ...PP_LINE.fields, amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: pointer } } },
  });
  const invoiceWithout = (field: string) => {
    const fields: Record<string, unknown> = { ...PP_INVOICE.fields };
    delete fields[field];
    return { ...PP_INVOICE, fields };
  };
  /** The same pair through `defineStack`: its one cross-reference finding. */
  const stackFinding = (objects: unknown[]): string => {
    try {
      defineStack({ manifest: { id: 'com.example.followdoor', name: 'follow-door', version: '1.0.0', type: 'app' }, objects } as Parameters<typeof defineStack>[0]);
    } catch (e) {
      const issues = (e as { issues?: unknown[] }).issues ?? [];
      expect(issues).toHaveLength(1);
      return String(issues[0]);
    }
    throw new Error('defineStack accepted the pair');
  };
  const FOLLOW_REFUSED = 'RecordCurrencyFollowRefusedError';
  /**
   * A single save or publish through the metadata protocol: it asks the
   * registry with `againstRegistry` before anything is stored, and registers
   * (the write-through) only when that question passes.
   */
  const save = (engine: ObjectQL, def: unknown, packageId?: string, ownership: 'own' | 'extend' = 'own') => {
    const refusal = engine.registry.objectRegistrationRefusal(def as any, packageId, ownership, { againstRegistry: true });
    if (refusal) throw refusal;
    return engine.registry.registerObject(def as any, packageId, undefined, ownership);
  };

  it('a child whose path names no field of the registered parent is refused 422 at its save, in defineStack\'s words', async () => {
    const { engine } = await bootSealed();
    engine.registry.registerObject(PP_INVOICE as any);
    const child = lineFollowing('invoice.currency');
    const err = await refusalOf(() => save(engine, child));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.name).toBe(FOLLOW_REFUSED);
    expect(err?.objectName).toBe('pp_line');
    expect(err?.fieldName).toBe('amount');
    expect(err?.message).toBe(stackFinding([PP_INVOICE, child]));
    expect(err?.message).toContain("'pp_invoice' declares no field 'currency'");
    expect(engine.registry.getObject('pp_line')).toBeUndefined();
  });

  it('a child whose path names a field that holds no ISO 4217 code is refused 422 at its save, in defineStack\'s words', async () => {
    const { engine } = await bootSealed();
    engine.registry.registerObject(PP_INVOICE as any);
    const child = lineFollowing('invoice.title');
    const err = await refusalOf(() => save(engine, child));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.name).toBe(FOLLOW_REFUSED);
    expect(err?.message).toBe(stackFinding([PP_INVOICE, child]));
    expect(err?.message).toContain("follows 'pp_invoice.title', a 'text' field that does not hold an ISO 4217 code");
    expect(engine.registry.getObject('pp_line')).toBeUndefined();
  });

  it('the parent registering, or re-registering, without the code field a registered child follows is refused at its save', async () => {
    // Child first: no parent yet, so no verdict at the child.
    const first = await bootSealed();
    first.engine.registry.registerObject(PP_LINE as any);
    expect(first.engine.registry.getObject('pp_line')).toBeDefined();
    const late = await refusalOf(() => save(first.engine, invoiceWithout('currency_code')));
    expect(envelopeOf(late)).toEqual(INVALID_METADATA);
    expect(late?.name).toBe(FOLLOW_REFUSED);
    expect(late?.objectName).toBe('pp_line');
    expect(late?.message).toContain("'pp_invoice' does not hold the code a registered amount follows.");
    expect(late?.message).toContain("'pp_invoice' declares no field 'currency_code'");
    expect(first.engine.registry.getObject('pp_invoice')).toBeUndefined();

    // Re-registration: the registered parent stays as it was.
    const { engine } = await bootSealed();
    engine.registry.registerObject(PP_INVOICE as any);
    engine.registry.registerObject(PP_LINE as any);
    const demoted = { ...PP_INVOICE, fields: { ...PP_INVOICE.fields, currency_code: { type: 'text' } } };
    const err = await refusalOf(() => save(engine, demoted));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.message).toContain("a 'text' field that does not hold an ISO 4217 code");
    expect((engine.registry.getObject('pp_invoice')?.fields as any)?.currency_code?.valueDomain).toBe('iso_4217_currency');
  });

  describe('an amount that takes over another record\'s rate (`homeAmount.rateFrom`)', () => {
    const amount = (rateFrom?: string) => ({
      type: 'currency',
      currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: { field: 'amount_home', rateDate: 'doc_date', rateField: 'amount_rate', ...(rateFrom ? { rateFrom } : {}) } },
    });
    const FIELDS = {
      currency_code: CODE_FIELD, doc_date: { type: 'date' },
      amount_home: { type: 'currency', readonly: true }, amount_rate: { type: 'number', readonly: true },
    };
    const BILL = { name: 'rf_bill', fields: { ...FIELDS, amount: amount() } };
    const REVERSES = { type: 'lookup', reference: 'rf_bill', deleteBehavior: 'restrict' };
    const credit = (rateFrom: string, reverses: Record<string, unknown> = REVERSES) =>
      ({ name: 'rf_credit', fields: { ...FIELDS, reverses, amount: amount(rateFrom) } });

    it('is refused 422 when the named amount stores no rate, whichever end registers second, in defineStack\'s words', async () => {
      const bad = credit('reverses.amount_home');
      const first = await bootSealed();
      first.engine.registry.registerObject(BILL as any);
      const err = await refusalOf(() => save(first.engine, bad));
      expect(envelopeOf(err)).toEqual(INVALID_METADATA);
      expect([err?.name, err?.objectName, err?.fieldName]).toEqual([FOLLOW_REFUSED, 'rf_credit', 'amount']);
      expect(err?.message).toBe(stackFinding([BILL, bad]));

      const second = await bootSealed();
      second.engine.registry.registerObject(bad as any);
      const late = await refusalOf(() => save(second.engine, BILL));
      expect(late?.message).toContain("'rf_bill' does not store the rate a registered amount takes over");
      expect(late?.objectName).toBe('rf_credit');
    });

    it('is refused when the lookup an extension names is no lookup that restricts deletion, naming the package', async () => {
      const { engine } = await bootSealed();
      engine.registry.registerObject(BILL as any, 'com.owner');
      const own = { name: 'rf_note', fields: { doc_date: { type: 'date' }, currency_code: CODE_FIELD, reverses: { type: 'lookup', reference: 'rf_bill' } } };
      engine.registry.registerObject(own as any, 'com.owner');
      const added = { name: 'rf_note', fields: { amount: amount('reverses.amount'), amount_home: FIELDS.amount_home, amount_rate: FIELDS.amount_rate } };
      const err = await refusalOf(() => save(engine, added, 'com.extra', 'extend'));
      expect(envelopeOf(err)).toEqual(INVALID_METADATA);
      expect(err?.message).toContain("Add `deleteBehavior: 'restrict'` to 'reverses'");
      save(engine, { ...own, fields: { ...own.fields, reverses: REVERSES } }, 'com.owner');
      save(engine, added, 'com.extra', 'extend');
      // The owner taking `restrict` away again breaks the package's field, and is told whose it is.
      const taken = await refusalOf(() => save(engine, own, 'com.owner'));
      expect(taken?.message).toContain("'rf_note.amount' is added to 'rf_note' by package 'com.extra'");
    });

    it('a reload that takes the stored rate from the named amount is refused and keeps the definitions that served; CONTROL: one that keeps it passes', async () => {
      const { engine } = await bootSealed();
      for (const object of [BILL, credit('reverses.amount')]) engine.registry.registerObject(object as any);
      const reload = (def: unknown) => engine.registry.restoringOnRefusal(() => engine.registry.registerObject(def as any));
      expect(() => reload({ ...BILL, label: 'Bill' })).not.toThrow();
      const bare = { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } };
      const err = await refusalOf(() => reload({ ...BILL, fields: { ...FIELDS, amount: bare } }));
      expect([err?.name, err?.objectName, err?.fieldName]).toEqual([FOLLOW_REFUSED, 'rf_credit', 'amount']);
      expect((engine.registry.getObject('rf_bill')?.fields as any).amount.currencyConfig.homeAmount).toMatchObject({ rateField: 'amount_rate' });
    });

    it('CONTROL: the honest pair registers in either order, and an unregistered object is no verdict', async () => {
      for (const pair of [[BILL, credit('reverses.amount')], [credit('reverses.amount'), BILL]]) {
        const { engine } = await bootSealed();
        for (const object of pair) save(engine, object);
        expect(engine.registry.getObject('rf_credit')).toBeDefined();
      }
    });
  });

  it('a `record` roll-up over a child amount that follows nothing is refused, whichever end registers second', async () => {
    const cases = [
      { label: 'fixed', amount: { type: 'currency', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'EUR' } }, says: 'is fixed to EUR' },
      { label: 'no currency', amount: { type: 'number' }, says: 'declares no currency that follows this record' },
    ];
    for (const { label, amount, says } of cases) {
      const child = { ...PP_LINE, fields: { ...PP_LINE.fields, amount } };
      for (const order of [[child, PP_INVOICE], [PP_INVOICE, child]]) {
        const { engine } = await bootSealed();
        engine.registry.registerObject(order[0] as any);
        const err = await refusalOf(() => save(engine, order[1]));
        const at = `${label}, ${(order[1] as { name: string }).name} second`;
        expect(envelopeOf(err), at).toEqual(INVALID_METADATA);
        expect(err?.name, at).toBe(FOLLOW_REFUSED);
        expect(err?.objectName, at).toBe('pp_invoice');
        expect(err?.fieldName, at).toBe('subtotal');
        expect(err?.message, at).toBe(stackFinding([PP_INVOICE, child]));
        expect(err?.message, at).toContain(says);
        expect(engine.registry.getObject((order[1] as { name: string }).name), at).toBeUndefined();
      }
    }
  });

  it('a `record` roll-up over a child amount in its own record currency was already refused by D6 (pinned, not re-judged)', async () => {
    const child = { ...PP_LINE, fields: { ...PP_LINE.fields, currency_code: CODE_FIELD, amount: { type: 'currency', currencyConfig: RECORD } } };
    for (const sealed of [false, true]) {
      const { engine } = sealed ? await bootSealed() : await bootEngine();
      engine.registry.registerObject(child as any);
      for (const ask of [() => engine.registry.registerObject(PP_INVOICE as any), () => save(engine, PP_INVOICE)]) {
        const err = await refusalOf(ask);
        expect(envelopeOf(err), String(sealed)).toEqual(INVALID_METADATA);
        expect(err?.name, String(sealed)).toBe('RecordCurrencySummaryRefusedError');
      }
    }
  });

  it('CONTROL: a path to a code field, and the roll-up through that master_detail, register in either order', async () => {
    for (const order of [[PP_INVOICE, PP_LINE], [PP_LINE, PP_INVOICE]]) {
      const { engine } = await bootSealed();
      for (const o of order) save(engine, o);
      expect(engine.registry.getObject('pp_invoice')).toBeDefined();
      expect(engine.registry.getObject('pp_line')).toBeDefined();
    }
    // A summary declaring no currency over a fixed amount is not judged here.
    const { engine } = await bootSealed();
    engine.registry.registerObject({ ...PP_LINE, fields: { ...PP_LINE.fields, amount: { type: 'number' } } } as any);
    const plain = { ...PP_INVOICE, fields: { ...PP_INVOICE.fields, subtotal: { ...PP_INVOICE.fields.subtotal, currencyConfig: undefined } } };
    save(engine, plain);
    expect(engine.registry.getObject('pp_invoice')).toBeDefined();
  });

  it('CONTROL: a code field the parent gets from a registered extension counts, and an extension body is judged only on its own roll-ups', async () => {
    const { engine } = await bootSealed();
    engine.registry.registerObject(invoiceWithout('currency_code') as any, 'pkg_owner');
    engine.registry.registerObject({ name: 'pp_invoice', fields: { currency_code: CODE_FIELD } } as any, 'pkg_ext', undefined, 'extend');
    save(engine, PP_LINE);
    expect(engine.registry.getObject('pp_line')).toBeDefined();
    // The owner re-saving keeps the extension's code field under it.
    save(engine, invoiceWithout('currency_code'), 'pkg_owner');
    expect(engine.registry.getObject('pp_invoice')).toBeDefined();
  });

  it('a disabled package\'s extension supplies no code field, at either end: both read the parent the served fold reads', async () => {
    const { engine } = await bootSealed();
    engine.registry.registerObject(invoiceWithout('currency_code') as any, 'pkg_owner');
    engine.registerApp({ id: 'com.test.ext_code', name: 'ext-code', objectExtensions: [{ extend: 'pp_invoice', fields: { currency_code: CODE_FIELD } }] } as any);
    engine.registry.registerObject(PP_LINE as any);
    engine.registry.disablePackage('com.test.ext_code');
    // The child end reads the served parent, which holds no code field now…
    const child = await refusalOf(() => save(engine, { ...PP_LINE, label: 'Line' }));
    expect(child?.name).toBe(FOLLOW_REFUSED);
    // …and so does the parent end: the withheld extension's field does not count.
    const parent = await refusalOf(() => save(engine, invoiceWithout('currency_code'), 'pkg_owner'));
    expect(parent?.name).toBe(FOLLOW_REFUSED);
    expect(parent?.message).toContain("'pp_invoice' declares no field 'currency_code'");
    engine.registry.enablePackage('com.test.ext_code');
    expect(() => save(engine, invoiceWithout('currency_code'), 'pkg_owner')).not.toThrow();
  });

  it('`registerObject` never asks the follow door: a registration outside a run and without the option (the stored-row hydration, a batch writer\'s row) registers the pair as before', async () => {
    const { engine } = await bootSealed();
    engine.registry.registerObject(PP_INVOICE as any);
    engine.registry.registerObject(lineFollowing('invoice.title') as any);
    expect(engine.registry.getObject('pp_line')).toBeDefined();
    engine.registry.registerObject(invoiceWithout('currency_code') as any);
    expect(engine.registry.getObject('pp_invoice')).toBeDefined();
    // The body-only pre-flight (a draft, a batch face) does not ask it either.
    expect(engine.registry.objectRegistrationRefusal(lineFollowing('invoice.currency') as any)).toBeNull();
  });

  it('a post-seal `registerApp` whose own `objectExtensions` supplies the parent\'s code field installs: its run is asked once, at its end, with the extension registered', async () => {
    const { engine } = await bootSealed();
    engine.registry.registerObject(invoiceWithout('currency_code') as any, 'pkg_owner');
    // The package's object registers (step 2) before its extension (step 2b).
    engine.registerApp({
      id: 'com.test.follow_pkg', name: 'follow-pkg',
      objects: [PP_LINE],
      objectExtensions: [{ extend: 'pp_invoice', fields: { currency_code: CODE_FIELD } }],
    } as any);
    expect(engine.registry.getObject('pp_line')).toBeDefined();
    expect((engine.registry.getObject('pp_invoice')?.fields as any)?.currency_code?.valueDomain).toBe('iso_4217_currency');
  });

  it('a post-seal `registerApp` with a bad pair is refused 422 at the end of its run, in defineStack\'s words, and leaves nothing of the package', async () => {
    const { engine } = await bootSealed();
    engine.registry.registerObject(PP_INVOICE as any, 'pkg_owner');
    const child = lineFollowing('invoice.currency');
    const err = await refusalOf(() => engine.registerApp({ id: 'com.test.follow_pkg', name: 'follow-pkg', objects: [child] } as any));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.name).toBe(FOLLOW_REFUSED);
    expect(err?.objectName).toBe('pp_line');
    expect(err?.fieldName).toBe('amount');
    expect(err?.message).toBe(stackFinding([PP_INVOICE, child]));
    expect(engine.registry.getObject('pp_line')).toBeUndefined();
    expect(engine.registry.getPackage('com.test.follow_pkg')).toBeUndefined();
    expect(engine.registry.getObjectOwner('pp_invoice')?.packageId).toBe('pkg_owner');
  });

  it('before the seal the same `registerApp` registers the pair: a cold boot is not asked', async () => {
    const { engine } = await bootEngine();
    engine.registry.registerObject(PP_INVOICE as any, 'pkg_owner');
    engine.registerApp({ id: 'com.test.follow_pkg', name: 'follow-pkg', objects: [lineFollowing('invoice.currency')] } as any);
    expect(engine.registry.getObjectOwner('pp_line')?.packageId).toBe('com.test.follow_pkg');
  });

  it('during the cold boot nothing is judged, even a single save naming the option: the boot registers what it registered before the seal', async () => {
    const { engine } = await bootEngine();
    save(engine, PP_INVOICE);
    save(engine, lineFollowing('invoice.title'));
    expect(engine.registry.getObject('pp_line')).toBeDefined();
    save(engine, invoiceWithout('currency_code'));
    expect(engine.registry.getObject('pp_invoice')).toBeDefined();
  });
});

// ── [#33713, ADR-0144 D6 and D8 rule 5] A `dynamic` roll-up at the single-object save ──
//
// `defineStack`'s case (d) admits a `dynamic` summary only over an amount in
// the home currency: a child `currency` field in `dynamic` mode, a stored home
// amount included (seat ruling record 7000258793 widened #33659's home amount
// alone). The follow door asks the same of a single save, a batch writer's row
// and a registration run's end, against the objects as served, through the
// same predicate (`isTenantCurrencyRollupSource`) and in the same words
// (`recordCurrencyDynamicRollupNotHomeError`, `@objectstack/spec/data`).
describe('a single-object save is refused a `dynamic` roll-up over a child field that is not an amount in the home currency (case (d))', () => {
  async function bootSealed() {
    const booted = await bootEngine();
    booted.engine.registry.sealBareNameHolders();
    return booted;
  }
  const save = (engine: ObjectQL, def: unknown, packageId?: string, ownership: 'own' | 'extend' = 'own') => {
    const refusal = engine.registry.objectRegistrationRefusal(def as any, packageId, ownership, { againstRegistry: true });
    if (refusal) throw refusal;
    return engine.registry.registerObject(def as any, packageId, undefined, ownership);
  };
  const FOLLOW_REFUSED = 'RecordCurrencyFollowRefusedError';
  /** The child: an amount in each expense's own currency, converted at write into `amount_home` (the #33659 probe). */
  const EXPENSE = {
    name: 'hr_expense',
    fields: {
      project: { type: 'master_detail', reference: 'hr_project' },
      currency_code: CODE_FIELD,
      expense_date: { type: 'date' },
      rate_used: { type: 'number', readonly: true },
      amount: {
        type: 'currency',
        currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: { field: 'amount_home', rateDate: 'expense_date', rateField: 'rate_used' } },
      },
      amount_home: { type: 'currency', readonly: true },
      eur_amount: { type: 'currency', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'EUR' } },
      plain: { type: 'number' },
      doubled: { type: 'formula', expression: 'plain * 2', returnType: 'number' },
      cost: { type: 'currency' },
      cost_dynamic: { type: 'currency', currencyConfig: { currencyMode: 'dynamic' } },
    },
  };
  /** The parent, rolling `fn(hr_expense.field)` up in `currencyConfig` (dynamic unless given; `null` declares none). */
  const project = (field: string, currencyConfig: unknown = { currencyMode: 'dynamic' }, fn = 'sum') => ({
    name: 'hr_project',
    fields: {
      title: { type: 'text' },
      total: {
        type: 'summary',
        ...(currencyConfig === null ? {} : { currencyConfig }),
        summaryOperations: { object: 'hr_expense', field, function: fn, relationshipField: 'project' },
      },
    },
  });
  const stackFinding = (objects: unknown[], objectExtensions?: unknown[]): string => {
    try {
      defineStack({ manifest: { id: 'com.example.dyndoor', name: 'dyn-door', version: '1.0.0', type: 'app' }, objects, objectExtensions } as Parameters<typeof defineStack>[0]);
    } catch (e) {
      const issues = (e as { issues?: unknown[] }).issues ?? [];
      expect(issues).toHaveLength(1);
      return String(issues[0]);
    }
    throw new Error('defineStack accepted the pair');
  };

  it('a `dynamic` roll-up over a fixed EUR amount, a plain number or a formula is refused 422, whichever end registers second, in defineStack\'s words', async () => {
    for (const [field, says] of [
      ['eur_amount', 'is fixed to EUR'],
      ['plain', "is a 'number' field, not a `currency` field in `dynamic` mode"],
      ['doubled', "is a 'formula' field, not a `currency` field in `dynamic` mode"],
    ] as const) {
      const parent = project(field);
      for (const order of [[EXPENSE, parent], [parent, EXPENSE]]) {
        const { engine } = await bootSealed();
        engine.registry.registerObject(order[0] as any);
        const second = (order[1] as { name: string }).name;
        const err = await refusalOf(() => save(engine, order[1]));
        const at = `${field}, ${second} second`;
        expect(envelopeOf(err), at).toEqual(INVALID_METADATA);
        expect(err?.name, at).toBe(FOLLOW_REFUSED);
        expect(err?.objectName, at).toBe('hr_project');
        expect(err?.fieldName, at).toBe('total');
        expect(err?.message, at).toBe(stackFinding([parent, EXPENSE]));
        expect(err?.message, at).toContain(says);
        expect(engine.registry.getObject(second), at).toBeUndefined();
      }
    }
  });

  it('a `dynamic` roll-up over the record-mode amount itself was already refused by D6, whatever it declares (pinned, not re-judged)', async () => {
    for (const order of [[EXPENSE, project('amount')], [project('amount'), EXPENSE]]) {
      const { engine } = await bootSealed();
      engine.registry.registerObject(order[0] as any);
      const err = await refusalOf(() => save(engine, order[1]));
      expect(envelopeOf(err)).toEqual(INVALID_METADATA);
      expect(err?.name).toBe('RecordCurrencySummaryRefusedError');
    }
  });

  it('a `currencyConfig` naming no mode is `dynamic`, and min / max / avg are judged as sum is', async () => {
    for (const [config, fn] of [[{}, 'sum'], [{ currencyMode: 'dynamic' }, 'min'], [{ currencyMode: 'dynamic' }, 'max'], [{ currencyMode: 'dynamic' }, 'avg']] as const) {
      const { engine } = await bootSealed();
      engine.registry.registerObject(EXPENSE as any);
      const err = await refusalOf(() => save(engine, project('plain', config, fn)));
      expect(err?.name, fn).toBe(FOLLOW_REFUSED);
      expect(err?.message, fn).toBe(stackFinding([project('plain', config, fn), EXPENSE]));
    }
  });

  it('a `dynamic` roll-up of a plain `dynamic` amount no `homeAmount` names registers in either order, as defineStack admits it', async () => {
    for (const field of ['cost', 'cost_dynamic']) {
      for (const [config, fn] of [[{ currencyMode: 'dynamic' }, 'sum'], [{}, 'sum'], [{ currencyMode: 'dynamic' }, 'min'], [{ currencyMode: 'dynamic' }, 'max'], [{ currencyMode: 'dynamic' }, 'avg']] as const) {
        const parent = project(field, config, fn);
        expect(() => defineStack({ manifest: { id: 'com.example.dyndoor', name: 'dyn-door', version: '1.0.0', type: 'app' }, objects: [parent, EXPENSE] } as Parameters<typeof defineStack>[0])).not.toThrow();
        for (const order of [[EXPENSE, parent], [parent, EXPENSE]]) {
          const { engine } = await bootSealed();
          for (const o of order) save(engine, o);
          const at = `${field} ${fn} ${JSON.stringify(config)}`;
          expect((engine.registry.getObject('hr_project')?.fields as any)?.total?.currencyConfig, at).toEqual(config);
          expect(engine.registry.getObject('hr_expense'), at).toBeDefined();
        }
      }
    }
  });

  it('CONTROL: the #33659 probe shape, a `dynamic` roll-up of the stored home amount, registers in either order', async () => {
    for (const fn of ['sum', 'min', 'max', 'avg']) {
      for (const order of [[EXPENSE, project('amount_home', undefined, fn)], [project('amount_home', undefined, fn), EXPENSE]]) {
        const { engine } = await bootSealed();
        for (const o of order) save(engine, o);
        expect(engine.registry.getObject('hr_project'), fn).toBeDefined();
        expect(engine.registry.getObject('hr_expense'), fn).toBeDefined();
      }
    }
  });

  it('CONTROL: a summary with no currency, or `fixed`, over the same fields is not judged by this arm', async () => {
    for (const config of [null, { currencyMode: 'fixed', defaultCurrency: 'EUR' }]) {
      const { engine } = await bootSealed();
      engine.registry.registerObject(EXPENSE as any);
      for (const field of ['eur_amount', 'plain', 'doubled']) {
        expect(() => save(engine, project(field, config)), `${field} ${JSON.stringify(config)}`).not.toThrow();
      }
    }
  });

  it('the child re-saved so that a registered `dynamic` roll-up no longer reads an amount in the home currency is refused, naming the roll-up; a run leaving a refused pair as it found it is not refused for it', async () => {
    const { engine } = await bootSealed();
    save(engine, EXPENSE);
    save(engine, project('amount_home'));
    // A writable plain amount is still in the home currency (seat ruling
    // record 7000258793), so de-homing it alone moves nothing: the roll-up
    // reads a `dynamic` amount either way.
    const writable = { ...EXPENSE, fields: { ...EXPENSE.fields, amount_home: { type: 'currency' } } };
    expect(engine.registry.objectRegistrationRefusal(writable as any, undefined, 'own', { againstRegistry: true })).toBeNull();
    const dehomed = { ...EXPENSE, fields: { ...EXPENSE.fields, amount_home: { type: 'number', readonly: true } } };
    const err = await refusalOf(() => save(engine, dehomed));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.name).toBe(FOLLOW_REFUSED);
    expect(err?.objectName).toBe('hr_project');
    expect(err?.fieldName).toBe('total');
    // `defineStack` never meets this pair: its object door refuses a home field that is no `currency` field first.
    expect(err?.message).toBe(recordCurrencyDynamicRollupNotHomeError(
      { object: 'hr_project', field: 'total', fn: 'sum', childObject: 'hr_expense', childField: 'amount_home' },
      dehomed.fields,
      dehomed.fields.amount_home,
    ));
    expect(err?.message).toContain("'hr_expense.amount_home' is a 'number' field, not a `currency` field in `dynamic` mode");
    expect(err?.message).toContain("The amounts of 'hr_expense' in the home currency are 'cost', 'cost_dynamic'; roll up one of them");
    expect((engine.registry.getObject('hr_expense')?.fields as any)?.amount_home?.type).toBe('currency');

    // A roll-up registered past the door (a stored row's hydration): a run that
    // re-registers the child unchanged leaves the pair as it found it, so its
    // end does not refuse it (#33593 ruling R7); one that de-homes it does.
    const second = await bootSealed();
    second.engine.registry.registerObject(EXPENSE as any);
    second.engine.registry.registerObject(project('plain') as any);
    expect(() => second.engine.registry.restoringOnRefusal(() => second.engine.registry.registerObject({ ...EXPENSE, label: 'Expense' } as any))).not.toThrow();
    second.engine.registry.registerObject(project('amount_home') as any);
    const run = await refusalOf(() => second.engine.registry.restoringOnRefusal(() => second.engine.registry.registerObject(dehomed as any)));
    expect(run?.name).toBe(FOLLOW_REFUSED);
    expect((second.engine.registry.getObject('hr_expense')?.fields as any)?.amount_home?.type).toBe('currency');
  });

  it('[N6] an `object_extension` adding the roll-up to the parent is judged as the parent is served', async () => {
    const { engine } = await bootSealed();
    save(engine, EXPENSE);
    save(engine, { name: 'hr_project', fields: { title: { type: 'text' } } }, 'pkg_owner');
    const total = project('plain').fields.total;
    const err = await refusalOf(() => save(engine, { name: 'hr_project', fields: { total } }, 'pkg_ext', 'extend'));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.name).toBe(FOLLOW_REFUSED);
    expect(err?.message).toBe(stackFinding([project('plain'), EXPENSE]));
    expect((engine.registry.getObject('hr_project')?.fields as any)?.total).toBeUndefined();
    // CONTROL: the extension adding the roll-up of the home amount is served.
    save(engine, { name: 'hr_project', fields: { total: project('amount_home').fields.total } }, 'pkg_ext', 'extend');
    expect((engine.registry.getObject('hr_project')?.fields as any)?.total?.type).toBe('summary');
  });

  it('[N6] a child field an `object_extension` adds is judged as the child is served, at either end', async () => {
    const { fields: { plain: _plain, ...ownFields } } = EXPENSE;
    // Parent second: the child as served holds the extension's field.
    const first = await bootSealed();
    save(first.engine, { ...EXPENSE, fields: ownFields }, 'pkg_owner');
    save(first.engine, { name: 'hr_expense', fields: { plain: { type: 'number' } } }, 'pkg_ext', 'extend');
    const atParent = await refusalOf(() => save(first.engine, project('plain')));
    expect(atParent?.name).toBe(FOLLOW_REFUSED);
    expect(atParent?.message).toBe(stackFinding([project('plain'), EXPENSE]));
    // Extension second: the parent's roll-up names a field no layer adds yet (no verdict), then the extension adds it.
    const second = await bootSealed();
    save(second.engine, { ...EXPENSE, fields: ownFields }, 'pkg_owner');
    save(second.engine, project('plain'));
    const atExtension = await refusalOf(() => save(second.engine, { name: 'hr_expense', fields: { plain: { type: 'number' } } }, 'pkg_ext', 'extend'));
    expect(atExtension?.name).toBe(FOLLOW_REFUSED);
    expect(atExtension?.objectName).toBe('hr_project');
    expect((second.engine.registry.getObject('hr_expense')?.fields as any)?.plain).toBeUndefined();
  });

  it('[N6] a post-seal `registerApp` whose `objectExtensions` add the roll-up is refused at the end of its run, and leaves nothing of the package', async () => {
    const { engine } = await bootSealed();
    save(engine, EXPENSE, 'pkg_owner');
    save(engine, { name: 'hr_project', fields: { title: { type: 'text' } } }, 'pkg_owner');
    const err = await refusalOf(() => engine.registerApp({
      id: 'com.test.dyn_ext', name: 'dyn-ext',
      objectExtensions: [{ extend: 'hr_project', fields: { total: project('eur_amount').fields.total } }],
    } as any));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.name).toBe(FOLLOW_REFUSED);
    expect(err?.message).toBe(stackFinding([project('eur_amount'), EXPENSE]));
    expect((engine.registry.getObject('hr_project')?.fields as any)?.total).toBeUndefined();
    expect(engine.registry.getPackage('com.test.dyn_ext')).toBeUndefined();
  });

  it('[N7] a `homeAmount` an extension forges on the child does not make a plain number a home amount; a valid one does', async () => {
    const forging = (target: string, rateField = 'rate_used') => ({
      forged: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: { field: target, rateDate: 'expense_date', rateField } } },
    });
    const { engine } = await bootSealed();
    save(engine, EXPENSE, 'pkg_owner');
    save(engine, { name: 'hr_expense', fields: forging('plain') }, 'pkg_ext', 'extend');
    const err = await refusalOf(() => save(engine, project('plain')));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.name).toBe(FOLLOW_REFUSED);
    // The stack parse refuses the extension itself, so the finding compared is the roll-up's without it.
    expect(err?.message).toBe(stackFinding([project('plain'), EXPENSE]));
    // CONTROL: the extension adds its own readonly home and rate fields and the amount that converts into it.
    const valid = await bootSealed();
    save(valid.engine, EXPENSE, 'pkg_owner');
    save(valid.engine, { name: 'hr_expense', fields: { ext_home: { type: 'currency', readonly: true }, ext_rate: { type: 'number', readonly: true }, ...forging('ext_home', 'ext_rate') } }, 'pkg_ext', 'extend');
    expect(() => save(valid.engine, project('ext_home'))).not.toThrow();
  });
});

// ── [#39070, seat word 7606566574] A roll-up of a `dynamic` roll-up at the single-object save ──
//
// The follow door admits, as `defineStack` does, a `dynamic` summary over a
// child `sum` / `min` / `max` / `avg` summary that itself declares `dynamic`
// (`isTenantCurrencyRollupSource`): one link, whose own (d) the same door
// judges. A child summary with no `currencyConfig` stays refused, in the same
// words, whichever end registers second.
describe('a single-object save admits a `dynamic` roll-up over a child summary that declares `dynamic` itself (case (d), #39070)', () => {
  async function bootSealed() {
    const booted = await bootEngine();
    booted.engine.registry.sealBareNameHolders();
    return booted;
  }
  const save = (engine: ObjectQL, def: unknown) => {
    const refusal = engine.registry.objectRegistrationRefusal(def as any, undefined, 'own', { againstRegistry: true });
    if (refusal) throw refusal;
    return engine.registry.registerObject(def as any, undefined, undefined, 'own');
  };
  const LINE = {
    name: 'hr_budget_line',
    fields: {
      budget: { type: 'master_detail', reference: 'hr_budget' },
      cost: { type: 'currency' },
    },
  };
  const linesOf = (currencyConfig: unknown) => ({
    type: 'summary',
    ...(currencyConfig === null ? {} : { currencyConfig }),
    summaryOperations: { object: 'hr_budget_line', field: 'cost', function: 'sum', relationshipField: 'budget' },
  });
  const BUDGET = {
    name: 'hr_budget',
    fields: {
      project: { type: 'master_detail', reference: 'hr_project' },
      total_cost: linesOf({ currencyMode: 'dynamic' }),
      bare_total: linesOf(null),
    },
  };
  const project = (field: string, fn = 'sum') => ({
    name: 'hr_project',
    fields: {
      approved_budget: {
        type: 'summary',
        currencyConfig: { currencyMode: 'dynamic' },
        summaryOperations: { object: 'hr_budget', field, function: fn, relationshipField: 'project' },
      },
    },
  });
  const stackFinding = (objects: unknown[]): string => {
    try {
      defineStack({ manifest: { id: 'com.example.dynchain', name: 'dyn-chain', version: '1.0.0', type: 'app' }, objects } as Parameters<typeof defineStack>[0]);
    } catch (e) {
      const issues = (e as { issues?: unknown[] }).issues ?? [];
      expect(issues).toHaveLength(1);
      return String(issues[0]);
    }
    throw new Error('defineStack accepted the pair');
  };

  it('the HotCRM shape (a sum of a sum of a dynamic cost) registers in either order, as defineStack admits it', async () => {
    for (const fn of ['sum', 'min', 'max', 'avg']) {
      const parent = project('total_cost', fn);
      expect(() => defineStack({ manifest: { id: 'com.example.dynchain', name: 'dyn-chain', version: '1.0.0', type: 'app' }, objects: [parent, BUDGET, LINE] } as Parameters<typeof defineStack>[0]), fn).not.toThrow();
      for (const order of [[LINE, BUDGET, parent], [parent, BUDGET, LINE], [LINE, parent, BUDGET]]) {
        const { engine } = await bootSealed();
        for (const o of order) save(engine, o);
        expect(engine.registry.getObject('hr_project'), fn).toBeDefined();
        expect(engine.registry.getObject('hr_budget'), fn).toBeDefined();
      }
    }
  });

  it('a `dynamic` roll-up over a child summary with no `currencyConfig` is refused 422, whichever end registers second, in defineStack\'s words', async () => {
    const parent = project('bare_total');
    for (const order of [[BUDGET, parent], [parent, BUDGET]]) {
      const { engine } = await bootSealed();
      save(engine, LINE);
      save(engine, order[0]);
      const second = (order[1] as { name: string }).name;
      const err = await refusalOf(() => save(engine, order[1]));
      expect(envelopeOf(err), second).toEqual(INVALID_METADATA);
      expect(err?.name, second).toBe('RecordCurrencyFollowRefusedError');
      expect(err?.objectName, second).toBe('hr_project');
      expect(err?.fieldName, second).toBe('approved_budget');
      expect(err?.message, second).toBe(stackFinding([parent, BUDGET, LINE]));
      expect(err?.message, second).toContain("'hr_budget.bare_total' is a 'summary' field with no `currencyConfig`, so it carries no currency");
      expect(engine.registry.getObject(second), second).toBeUndefined();
    }
  });

  it('a summary that rolls up itself through a self master_detail is refused (L1 R1); CONTROL: the same over its amount registers', async () => {
    const node = (field: string) => ({
      name: 'hr_node',
      fields: {
        parent: { type: 'master_detail', reference: 'hr_node' },
        cost: { type: 'currency' },
        total: { type: 'summary', currencyConfig: { currencyMode: 'dynamic' }, summaryOperations: { object: 'hr_node', field, function: 'sum', relationshipField: 'parent' } },
      },
    });
    const { engine } = await bootSealed();
    const err = await refusalOf(() => save(engine, node('total')));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.name).toBe('RecordCurrencyFollowRefusedError');
    expect(err?.message).toBe(stackFinding([node('total')]));
    expect(err?.message).toContain("'hr_node.total' → 'hr_node.total': the summary rolls up itself");
    expect(engine.registry.getObject('hr_node')).toBeUndefined();
    expect(() => save(engine, node('cost'))).not.toThrow();
  });

  it('two objects whose `dynamic` summaries roll up each other are refused whichever registers second; CONTROL: the acyclic pair registers', async () => {
    const A = (bReads = 'y') => ({
      name: 'hr_a',
      fields: {
        b: { type: 'master_detail', reference: 'hr_b' },
        amount: { type: 'currency' },
        x: { type: 'summary', currencyConfig: { currencyMode: 'dynamic' }, summaryOperations: { object: 'hr_b', field: bReads, function: 'sum', relationshipField: 'a' } },
      },
    });
    const B = (aReads = 'x') => ({
      name: 'hr_b',
      fields: {
        a: { type: 'master_detail', reference: 'hr_a' },
        cost: { type: 'currency' },
        y: { type: 'summary', currencyConfig: { currencyMode: 'dynamic' }, summaryOperations: { object: 'hr_a', field: aReads, function: 'sum', relationshipField: 'b' } },
      },
    });
    for (const order of [[A(), B()], [B(), A()]]) {
      const { engine } = await bootSealed();
      save(engine, order[0]);
      const second = (order[1] as { name: string }).name;
      const err = await refusalOf(() => save(engine, order[1]));
      expect(envelopeOf(err), second).toEqual(INVALID_METADATA);
      expect(err?.name, second).toBe('RecordCurrencyFollowRefusedError');
      expect(err?.message, second).toContain('returns to where it started');
      expect(engine.registry.getObject(second), second).toBeUndefined();
    }
    for (const order of [[A(), B('amount')], [B('amount'), A()]]) {
      const { engine } = await bootSealed();
      for (const o of order) save(engine, o);
      expect(engine.registry.getObject('hr_a')).toBeDefined();
      expect(engine.registry.getObject('hr_b')).toBeDefined();
    }
  });

  it('a new roll-up over a stored `dynamic` summary whose own roll-up is refused (held grandfathered) is refused too (L2); CONTROL: over a healthy one it registers', async () => {
    const { engine } = await bootSealed();
    save(engine, { ...LINE, fields: { ...LINE.fields, qty: { type: 'number' } } });
    // A stored row hydrated past the door: `total_cost` rolls up a plain number under `dynamic`.
    const broken = { ...BUDGET, fields: { ...BUDGET.fields, total_cost: { ...linesOf({ currencyMode: 'dynamic' }), summaryOperations: { object: 'hr_budget_line', field: 'qty', function: 'sum', relationshipField: 'budget' } } } };
    engine.registry.registerObject(broken as any);
    const err = await refusalOf(() => save(engine, project('total_cost')));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.objectName).toBe('hr_project');
    expect(err?.fieldName).toBe('approved_budget');
    expect(err?.message).toContain("its chain reaches 'hr_budget.total_cost', a `dynamic` summary over 'hr_budget_line.qty'");
    const healthy = await bootSealed();
    for (const o of [LINE, BUDGET, project('total_cost')]) save(healthy.engine, o);
    expect(healthy.engine.registry.getObject('hr_project')).toBeDefined();
  });

  it('the child summary re-saved without its `dynamic` currency is refused, naming the registered roll-up over it', async () => {
    const { engine } = await bootSealed();
    for (const o of [LINE, BUDGET, project('total_cost')]) save(engine, o);
    const stripped = { ...BUDGET, fields: { ...BUDGET.fields, total_cost: linesOf(null) } };
    const err = await refusalOf(() => save(engine, stripped));
    expect(envelopeOf(err)).toEqual(INVALID_METADATA);
    expect(err?.objectName).toBe('hr_project');
    expect(err?.fieldName).toBe('approved_budget');
    expect(err?.message).toBe(recordCurrencyDynamicRollupNotHomeError(
      { object: 'hr_project', field: 'approved_budget', fn: 'sum', childObject: 'hr_budget', childField: 'total_cost' },
      stripped.fields,
      stripped.fields.total_cost,
    ));
    expect((engine.registry.getObject('hr_budget')?.fields as any)?.total_cost?.currencyConfig).toEqual({ currencyMode: 'dynamic' });
  });
});

// ── [ADR-0144 D2, amended] A followed parent code field the parent no longer serves ──
//
// The fixture is the package-lifecycle measurement's shape: `billing` owns
// `suite_invoice` and `suite_line`, `supplier` extends `suite_invoice` with the
// code field, and `suite_line.amount` follows `invoice.currency_code`. After the
// supplier leaves, the next child write is still refused ERR_CURRENCY_CODE_REQUIRED
// / 400, and the message says the field is not served instead of asking for a
// code to be written into a field that is not there.

describe('a following amount whose parent code field is no longer served is refused, and the message says so (ADR-0144 D2, amended)', () => {
  const BILLING = 'com.test.billing';
  const SUPPLIER = 'com.test.supplier';
  const NOT_SERVED = "and 'suite_invoice' does not serve a field 'currency_code' (";
  const NO_CODE_TO_FOLLOW = "; the amount has no code to follow until that field is served again, or leave 'amount' empty. The row was not written.";

  async function bootSuite() {
    const booted = await bootEngine();
    booted.engine.registerApp({
      id: BILLING, name: 'billing',
      objects: [
        { name: 'suite_invoice', fields: { title: { type: 'text' } } },
        { name: 'suite_line', fields: { title: { type: 'text' }, invoice: { type: 'master_detail', reference: 'suite_invoice' }, amount: { type: 'currency', currencyConfig: FOLLOWS } } },
      ],
    } as any);
    booted.engine.registerApp({ id: SUPPLIER, name: 'supplier', objectExtensions: [{ extend: 'suite_invoice', fields: { currency_code: CODE_FIELD } }] } as any);
    await booted.engine.insert('suite_invoice', { id: 'inv_usd', title: 'usd', currency_code: 'USD' });
    await booted.engine.insert('suite_invoice', { id: 'inv_blank', title: 'blank' });
    // CONTROL: while the supplier serves the field, a line under a parent holding a code is written.
    await booted.engine.insert('suite_line', { title: 'before', invoice: 'inv_usd', amount: 100 });
    return booted;
  }

  it('disable: the supplier disabled, a line with an amount is refused naming the field as not served and the disabled package', async () => {
    const { engine, storeFor } = await bootSuite();
    engine.registry.disablePackage(SUPPLIER);
    expect((engine.registry.getObject('suite_invoice')?.fields as any)?.currency_code).toBeUndefined();
    const err = await refusalOf(engine.insert('suite_line', { title: 'after', invoice: 'inv_usd', amount: 100 }));
    expect(envelopeOf(err)).toEqual(CODE_REQUIRED);
    expect(err?.field).toBe('invoice.currency_code');
    expect(err?.message).toContain(`${NOT_SERVED}the package '${SUPPLIER}' that contributed it is disabled)${NO_CODE_TO_FOLLOW}`);
    expect(err?.message).not.toContain('has a blank');
    expect(storeFor('suite_line').size).toBe(1);
    // Uninstalled, the registry no longer holds the contribution: the package clause is the generic one.
    engine.registry.uninstallPackage(SUPPLIER);
    const gone = await refusalOf(engine.insert('suite_line', { title: 'gone', invoice: 'inv_usd', amount: 100 }));
    expect(envelopeOf(gone)).toEqual(CODE_REQUIRED);
    expect(gone?.message).toContain(`${NOT_SERVED}a package that contributed it may be disabled or uninstalled)${NO_CODE_TO_FOLLOW}`);
  });

  it('CONTROL: a served code field that is blank on the parent keeps the blank-code text', async () => {
    const { engine } = await bootSuite();
    const err = await refusalOf(engine.insert('suite_line', { title: 'blank', invoice: 'inv_blank', amount: 100 }));
    expect(envelopeOf(err)).toEqual(CODE_REQUIRED);
    expect(err?.message).toBe(
      "Insert on 'suite_line' was REFUSED: 'amount' holds an amount in its parent record's currency (currencyMode: 'record', "
        + "following 'invoice.currency_code' through the master_detail 'invoice'), and the 'suite_invoice' record it names "
        + "has a blank 'currency_code', or it names none. The row was not written. Write the parent's ISO 4217 code (for "
        + "example 'USD') into 'suite_invoice.currency_code' first, and name that parent in 'invoice', or leave 'amount' "
        + 'empty. A child stores no code of its own: it follows its parent\'s. The server never fills a currency in: a '
        + 'form pre-fills the organization\'s currency, and the stored code is always the one submitted.',
    );
  });
});
