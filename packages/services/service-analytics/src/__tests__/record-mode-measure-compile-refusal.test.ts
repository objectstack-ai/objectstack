// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 "At build", ADR-0158 U7 R1] The compile-time half of the
 * record-mode aggregate rule (`measure-record-mode-grouping.ts`):
 *
 * - guard A: a raw `sum` / `avg` / `min` / `max` over a record-currency amount
 *   or a record-unit quantity is refused `DATASET_INVALID` / 400 when the
 *   dataset declares no dimension over its code / unit field, and always when
 *   the code follows the parent (`MASTER_DETAIL.CODE`);
 * - guard B: a derived `sum` / `difference` combining a record-unit quantity
 *   with a measure not in that unit field is refused.
 *
 * Pure compile pins with the host's hooks stubbed, then the real doors
 * (`queryDataset`, its draft preview) over a real engine
 * (ObjectQL over SqlDriver / better-sqlite3).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { DatasetSchema, type Dataset } from '@objectstack/spec/ui';
import type { AnalyticsService } from '../analytics-service.js';
import { compileDataset, type DatasetCompileOptions } from '../dataset-compiler.js';
import type { DeclaredCurrency } from '../measure-currency-coherence.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'os36083_line';

/** The declarations the host's `sourceFieldMeta` would relay, per field of {@link OBJECT}. */
const CURRENCY: Record<string, DeclaredCurrency> = {
  amount: { type: 'currency', currencyField: 'currency_code', currencyMode: 'record', homeAmountField: 'amount_home' },
  bare_amount: { type: 'currency', currencyField: 'currency_code', currencyMode: 'record' },
  parent_amount: { type: 'currency', currencyField: 'order.currency_code', currencyMode: 'record', homeAmountField: 'parent_home' },
  amount_home: { type: 'currency' },
  qty: { type: 'number' },
  other_qty: { type: 'number' },
  net_kg: { type: 'number' },
  plain: { type: 'number' },
};
const UNIT: Record<string, { unitField?: string }> = {
  amount: {},
  bare_amount: {},
  parent_amount: {},
  amount_home: {},
  qty: { unitField: 'unit_code' },
  other_qty: { unitField: 'other_unit' },
  net_kg: {},
  plain: {},
};

const HOOKS: DatasetCompileOptions = {
  declaredCurrency: (object, field) => (object === OBJECT ? CURRENCY[field] : undefined),
  declaredRecordUnit: (object, field) => (object === OBJECT ? UNIT[field] : undefined),
};

type Refusal = Error & { code?: string; status?: number };

const datasetOf = (measures: unknown[], dimensions: unknown[] = [], extra: Record<string, unknown> = {}): Dataset =>
  DatasetSchema.parse({ name: 'os36083_lines', label: 'Lines', object: OBJECT, dimensions, measures, ...extra });

const CODE_DIM = { name: 'currency', field: 'currency_code', type: 'string' };
const UNIT_DIM = { name: 'unit', field: 'unit_code', type: 'string' };
const OTHER_UNIT_DIM = { name: 'other_unit', field: 'other_unit', type: 'string' };
const REGION_DIM = { name: 'region', field: 'region', type: 'string' };

const refusalOfCompile = (dataset: Dataset, options: DatasetCompileOptions | undefined = HOOKS): Refusal => {
  try {
    compileDataset(dataset, undefined, options);
  } catch (e) {
    return e as Refusal;
  }
  throw new Error('expected a compile refusal, but the dataset compiled');
};

const expectDatasetInvalid = (err: Refusal, ...words: string[]) => {
  expect(err.code, err.message).toBe('DATASET_INVALID');
  expect(err.status).toBe(400);
  for (const w of words) expect(err.message).toContain(w);
};

describe('guard A: a raw measure over a record-mode value no declared dimension can group', () => {
  for (const aggregate of ['sum', 'avg', 'min', 'max'] as const) {
    it(`a ${aggregate} over a record-currency amount with no dimension over its code field is refused, naming both fixes`, () => {
      const err = refusalOfCompile(datasetOf([{ name: 'raw_total', aggregate, field: 'amount' }], [REGION_DIM]));
      expectDatasetInvalid(err, 'measure "raw_total"', `takes the ${aggregate} of field "amount"`, 'no dimension over "currency_code"', 'point the measure at "amount_home"', 'add a dimension over "currency_code"');
    });

    it(`a ${aggregate} over a record-unit quantity with no dimension over its unit field is refused, naming the fix`, () => {
      const err = refusalOfCompile(datasetOf([{ name: 'raw_total', aggregate, field: 'qty' }], [REGION_DIM]));
      expectDatasetInvalid(err, 'measure "raw_total"', `takes the ${aggregate} of field "qty"`, 'no dimension over "unit_code"', 'Add a dimension over "unit_code"');
    });
  }

  it('an amount with no declared home field names the declaration to add', () => {
    const err = refusalOfCompile(datasetOf([{ name: 'raw_total', aggregate: 'sum', field: 'bare_amount' }]));
    expectDatasetInvalid(err, 'declare `homeAmount` there first');
  });

  it("an amount whose code follows its parent is refused even beside a dimension over the parent's code, with the home field alone", () => {
    const err = refusalOfCompile(datasetOf(
      [{ name: 'raw_total', aggregate: 'sum', field: 'parent_amount' }],
      [{ name: 'parent_code', field: 'order.currency_code', type: 'string' }],
      { include: ['order'] },
    ));
    expectDatasetInvalid(err, 'its parent\'s "order.currency_code"', 'No dimension makes it one currency', 'point the measure at "parent_home"');
    expect(err.message).not.toContain('add a dimension');
  });

  it('CONTROL: the same measures compile beside a dimension over the code and unit fields', () => {
    expect(() => compileDataset(datasetOf(
      [
        { name: 'total', aggregate: 'sum', field: 'amount' },
        { name: 'largest', aggregate: 'max', field: 'bare_amount' },
        { name: 'qty_total', aggregate: 'sum', field: 'qty' },
        { name: 'qty_mean', aggregate: 'avg', field: 'qty' },
      ],
      [CODE_DIM, UNIT_DIM, REGION_DIM],
    ), undefined, HOOKS)).not.toThrow();
  });

  it('CONTROL: a count, a count_distinct, a home amount, a fixed-unit or plain number and a dotted field are not judged', () => {
    expect(() => compileDataset(datasetOf([
      { name: 'lines', aggregate: 'count' },
      { name: 'priced', aggregate: 'count', field: 'amount' },
      { name: 'distinct_qty', aggregate: 'count_distinct', field: 'qty' },
      { name: 'home', aggregate: 'sum', field: 'amount_home' },
      { name: 'kg', aggregate: 'sum', field: 'net_kg' },
      { name: 'plain_total', aggregate: 'sum', field: 'plain' },
    ]), undefined, HOOKS)).not.toThrow();
  });

  it('CONTROL: with no host hooks nothing is judged (cannot answer, do not block)', () => {
    expect(() => compileDataset(datasetOf([
      { name: 'total', aggregate: 'sum', field: 'amount' },
      { name: 'qty_total', aggregate: 'sum', field: 'qty' },
    ]))).not.toThrow();
  });
});

describe('guard B: a derived sum or difference across units', () => {
  const grouped = [CODE_DIM, UNIT_DIM, OTHER_UNIT_DIM];
  const base = [
    { name: 'qty_total', aggregate: 'sum', field: 'qty' },
    { name: 'qty_again', aggregate: 'max', field: 'qty' },
    { name: 'other_total', aggregate: 'sum', field: 'other_qty' },
    { name: 'kg', aggregate: 'sum', field: 'net_kg' },
    { name: 'plain_total', aggregate: 'sum', field: 'plain' },
    { name: 'lines', aggregate: 'count' },
  ];

  for (const op of ['sum', 'difference'] as const) {
    for (const [label, other, words] of [
      ['a fixed-unit quantity', 'kg', 'a value in no record unit'],
      ['a number declaring no unit', 'plain_total', 'a value in no record unit'],
      ['a quantity in another unit field', 'other_total', 'each record\'s "other_unit"'],
    ] as const) {
      it(`a derived ${op} of a record-unit quantity and ${label} is refused`, () => {
        const err = refusalOfCompile(datasetOf([...base, { name: 'mixed', derived: { op, of: ['qty_total', other] } }], grouped));
        expectDatasetInvalid(err, 'derived measure "mixed"', 'each record\'s "unit_code" (record unit)', words);
      });
    }
  }

  it('a derived measure built on a record-unit derived sum is judged at the next level', () => {
    const err = refusalOfCompile(datasetOf([
      ...base,
      { name: 'qty_twice', derived: { op: 'sum', of: ['qty_total', 'qty_again'] } },
      { name: 'mixed', derived: { op: 'sum', of: ['qty_twice', 'kg'] } },
    ], grouped));
    expectDatasetInvalid(err, 'derived measure "mixed"');
  });

  it('CONTROL: one unit field with itself, a count beside it, and a ratio or product are accepted', () => {
    expect(() => compileDataset(datasetOf([
      ...base,
      { name: 'qty_twice', derived: { op: 'sum', of: ['qty_total', 'qty_again'] } },
      { name: 'qty_plus_lines', derived: { op: 'sum', of: ['qty_total', 'lines'] } },
      { name: 'qty_per_kg', derived: { op: 'ratio', of: ['qty_total', 'kg'] } },
      { name: 'qty_by_plain', derived: { op: 'product', of: ['qty_total', 'plain_total'] } },
      { name: 'kg_plus_plain', derived: { op: 'sum', of: ['kg', 'plain_total'] } },
    ], grouped), undefined, HOOKS)).not.toThrow();
  });
});

describe('through the real doors', () => {
  const STOCK = {
    name: OBJECT,
    label: 'Line',
    fields: {
      currency_code: { name: 'currency_code', type: 'text' as const, valueDomain: 'iso_4217_currency' },
      unit_code: { name: 'unit_code', type: 'text' as const },
      region: { name: 'region', type: 'text' as const },
      amount: { name: 'amount', type: 'currency' as const, currencyConfig: { currencyMode: 'record' as const, currencyField: 'currency_code' } },
      qty: { name: 'qty', type: 'number' as const, unitConfig: { unitMode: 'record' as const, unitField: 'unit_code' } },
      net_kg: { name: 'net_kg', type: 'number' as const, unitConfig: { unitMode: 'fixed' as const, unit: 'KGM' } },
    },
  };
  const ROWS = [
    { id: 'l1', currency_code: 'USD', unit_code: 'KGM', region: 'amer', amount: 100, qty: 10, net_kg: 4 },
    { id: 'l2', currency_code: 'EUR', unit_code: 'LBR', region: 'emea', amount: 100, qty: 10, net_kg: 6 },
  ] as const;
  const quiet = { debug() {}, info() {}, warn() {}, error() {}, trace() {}, fatal() {}, child() { return quiet; } };
  const CTX = {} as ExecutionContext;
  let engine: ObjectQL;
  let service: AnalyticsService;

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
    engine = new ObjectQL({ logger: quiet } as never);
    engine.registerDriver(driver as never, true);
    await engine.init();
    engine.registry.registerObject(STOCK as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine as never);
    for (const row of ROWS) await engine.insert(OBJECT, { ...row } as never);
    const registered: Record<string, unknown> = {};
    const provided: Record<string, unknown> = { data: engine };
    await new AnalyticsServicePlugin({} as never).init({
      getService: (name: string) => provided[name] ?? registered[name],
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: quiet,
    } as never);
    service = registered.analytics as AnalyticsService;
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const refusalOf = (p: Promise<unknown>): Promise<Refusal> =>
    p.then<never, Refusal>(() => { throw new Error('expected a refusal, but the query resolved'); }, (e) => e as Refusal);

  for (const [label, measure, words] of [
    ['an ungrouped amount', { name: 'total', aggregate: 'sum', field: 'amount' }, 'no dimension over "currency_code"'],
    ['an ungrouped quantity', { name: 'total', aggregate: 'sum', field: 'qty' }, 'no dimension over "unit_code"'],
  ] as const) {
    for (const [door, options] of [['queryDataset', undefined], ['the draft preview', { previewDrafts: true }]] as const) {
      it(`${door} refuses a dataset declaring ${label}, even for a selection of its other measures`, async () => {
        const dataset = datasetOf([measure, { name: 'lines', aggregate: 'count' }], [REGION_DIM]);
        const err = await refusalOf(service.queryDataset(dataset, { dimensions: ['region'], measures: ['lines'] }, CTX, options as never));
        expectDatasetInvalid(err, words);
      });
    }
  }

  it('CONTROL: the dataset declaring the grouping compiles and answers per code and per unit', async () => {
    const dataset = datasetOf(
      [{ name: 'total', aggregate: 'sum', field: 'amount' }, { name: 'qty_total', aggregate: 'sum', field: 'qty' }],
      [CODE_DIM, UNIT_DIM, REGION_DIM],
    );
    const result = await service.queryDataset(dataset, { dimensions: ['currency', 'unit'], measures: ['total', 'qty_total'] }, CTX);
    expect(result.rows).toHaveLength(2);
  });
});
