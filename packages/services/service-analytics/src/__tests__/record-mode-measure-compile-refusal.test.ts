// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 "At build", ADR-0158 U7 R1] The compile-time half of the
 * record-mode aggregate rule (`measure-record-mode-grouping.ts`):
 *
 * - guard A: a raw `sum` / `avg` / `min` / `max` over a record-currency amount
 *   or a record-unit quantity, on the base object or along an `include` path,
 *   is refused `DATASET_INVALID` / 400 when no declared dimension groups by
 *   its code / unit column on the same object, and always when the code
 *   follows the parent (`MASTER_DETAIL.CODE`);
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

  it('CONTROL: a count, a count_distinct, a home amount and a fixed-unit or plain number are not judged', () => {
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

describe('guard A and B along a relationship path (`order.amount`, `order.qty`)', () => {
  const ORDER = 'os36083_order';
  /** The joined object's declarations; `order` resolves to {@link ORDER}, as the host's resolver answers a lookup. */
  const ORDER_CURRENCY: Record<string, DeclaredCurrency> = {
    amount: { type: 'currency', currencyField: 'currency_code', currencyMode: 'record', homeAmountField: 'amount_home' },
    account_amount: { type: 'currency', currencyField: 'account.currency_code', currencyMode: 'record' },
    amount_home: { type: 'currency' },
    qty: { type: 'number' },
  };
  const ORDER_UNIT: Record<string, { unitField?: string }> = {
    amount: {}, account_amount: {}, amount_home: {}, qty: { unitField: 'unit_code' },
  };
  const hooks: DatasetCompileOptions = {
    declaredCurrency: (object, field) => (object === ORDER ? ORDER_CURRENCY[field] : HOOKS.declaredCurrency!(object, field)),
    declaredRecordUnit: (object, field) => (object === ORDER ? ORDER_UNIT[field] : HOOKS.declaredRecordUnit!(object, field)),
  };
  const resolver = (base: string, rel: string) => (base === OBJECT && rel === 'order' ? ORDER : undefined);
  const along = (measures: unknown[], dimensions: unknown[] = [REGION_DIM]) =>
    datasetOf(measures, dimensions, { include: ['order'] });
  const refusal = (dataset: Dataset): Refusal => {
    try {
      compileDataset(dataset, resolver, hooks);
    } catch (e) {
      return e as Refusal;
    }
    throw new Error('expected a compile refusal, but the dataset compiled');
  };
  const compiles = (dataset: Dataset) => expect(() => compileDataset(dataset, resolver, hooks)).not.toThrow();
  const ORDER_CODE_DIM = { name: 'order_currency', field: 'order.currency_code', type: 'string' };
  const ORDER_UNIT_DIM = { name: 'order_unit', field: 'order.unit_code', type: 'string' };

  for (const aggregate of ['sum', 'avg', 'min', 'max'] as const) {
    it(`a ${aggregate} over a joined record-currency amount with no dimension over its code is refused, naming both fixes on the path`, () => {
      const err = refusal(along([{ name: 'order_total', aggregate, field: 'order.amount' }]));
      expectDatasetInvalid(err, `takes the ${aggregate} of field "order.amount"`, `object "${ORDER}"`, 'no dimension over "order.currency_code"', 'point the measure at "order.amount_home"', 'add a dimension over "order.currency_code"');
    });
  }

  it('a joined record-unit quantity with no dimension over its unit is refused, naming the path', () => {
    const err = refusal(along([{ name: 'order_qty', aggregate: 'sum', field: 'order.qty' }]));
    expectDatasetInvalid(err, 'takes the sum of field "order.qty"', 'Add a dimension over "order.unit_code"');
  });

  it("a dimension over the base object's code does not group a joined amount: it is another record's currency", () => {
    const err = refusal(along([{ name: 'order_total', aggregate: 'sum', field: 'order.amount' }], [CODE_DIM]));
    expectDatasetInvalid(err, 'no dimension over "order.currency_code"');
  });

  it("a joined amount whose code follows its own parent is refused whatever the dataset declares", () => {
    const err = refusal(along(
      [{ name: 'order_total', aggregate: 'sum', field: 'order.account_amount' }],
      [{ name: 'acct_code', field: 'order.currency_code', type: 'string' }],
    ));
    expectDatasetInvalid(err, 'its parent\'s "account.currency_code"', 'No dimension makes it one currency');
  });

  it('a derived sum of a joined quantity and a base quantity is refused: two records, two units', () => {
    const err = refusal(along(
      [
        { name: 'order_qty', aggregate: 'sum', field: 'order.qty' },
        { name: 'line_qty', aggregate: 'sum', field: 'qty' },
        { name: 'both', derived: { op: 'sum', of: ['order_qty', 'line_qty'] } },
      ],
      [ORDER_UNIT_DIM, UNIT_DIM],
    ));
    expectDatasetInvalid(err, 'derived measure "both"', 'each record\'s "order.unit_code"', 'each record\'s "unit_code"');
  });

  it('CONTROL: grouped by the joined code and unit, the home amount, a count, and a same-path derived sum compile', () => {
    compiles(along(
      [
        { name: 'order_total', aggregate: 'sum', field: 'order.amount' },
        { name: 'order_qty', aggregate: 'sum', field: 'order.qty' },
        { name: 'order_qty_max', aggregate: 'max', field: 'order.qty' },
        { name: 'order_home', aggregate: 'sum', field: 'order.amount_home' },
        { name: 'order_count', aggregate: 'count_distinct', field: 'order.amount' },
        { name: 'qty_twice', derived: { op: 'sum', of: ['order_qty', 'order_qty_max'] } },
      ],
      [ORDER_CODE_DIM, ORDER_UNIT_DIM, REGION_DIM],
    ));
  });

  it('CONTROL: with no host hooks a joined measure is not judged', () => {
    expect(() => compileDataset(along([{ name: 'order_total', aggregate: 'sum', field: 'order.amount' }]), resolver)).not.toThrow();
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
      order: { name: 'order', type: 'lookup' as const, reference: 'os36083_order' },
    },
  };
  const ORDER_OBJECT = {
    name: 'os36083_order',
    label: 'Order',
    fields: {
      currency_code: { name: 'currency_code', type: 'text' as const, valueDomain: 'iso_4217_currency' },
      amount: { name: 'amount', type: 'currency' as const, currencyConfig: { currencyMode: 'record' as const, currencyField: 'currency_code' } },
    },
  };
  const ORDERS = [
    { id: 'o1', currency_code: 'USD', amount: 300 },
    { id: 'o2', currency_code: 'EUR', amount: 500 },
  ] as const;
  const ROWS = [
    { id: 'l1', currency_code: 'USD', unit_code: 'KGM', region: 'amer', amount: 100, qty: 10, net_kg: 4, order: 'o1' },
    { id: 'l2', currency_code: 'EUR', unit_code: 'LBR', region: 'emea', amount: 100, qty: 10, net_kg: 6, order: 'o2' },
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
    engine.registry.registerObject(ORDER_OBJECT as never);
    engine.registry.registerObject(STOCK as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine as never);
    for (const row of ORDERS) await engine.insert('os36083_order', { ...row } as never);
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

  for (const [door, options] of [['queryDataset', undefined], ['the draft preview', { previewDrafts: true }]] as const) {
    it(`${door} refuses a dataset declaring an ungrouped amount along \`include\`, resolved through the lookup's target`, async () => {
      const dataset = datasetOf(
        [{ name: 'order_total', aggregate: 'sum', field: 'order.amount' }, { name: 'lines', aggregate: 'count' }],
        [REGION_DIM],
        { include: ['order'] },
      );
      const err = await refusalOf(service.queryDataset(dataset, { dimensions: ['region'], measures: ['lines'] }, CTX, options as never));
      expectDatasetInvalid(err, 'field "order.amount"', 'object "os36083_order"', 'no dimension over "order.currency_code"');
    });
  }

  it('CONTROL: the joined amount grouped by the joined code compiles and answers one row per currency', async () => {
    const dataset = datasetOf(
      [{ name: 'order_total', aggregate: 'sum', field: 'order.amount' }],
      [{ name: 'order_currency', field: 'order.currency_code', type: 'string' }],
      { include: ['order'] },
    );
    const result = await service.queryDataset(dataset, { dimensions: ['order_currency'], measures: ['order_total'] }, CTX);
    expect(result.rows).toHaveLength(2);
  });

  it('CONTROL: the dataset declaring the grouping compiles and answers per code and per unit', async () => {
    const dataset = datasetOf(
      [{ name: 'total', aggregate: 'sum', field: 'amount' }, { name: 'qty_total', aggregate: 'sum', field: 'qty' }],
      [CODE_DIM, UNIT_DIM, REGION_DIM],
    );
    const result = await service.queryDataset(dataset, { dimensions: ['currency', 'unit'], measures: ['total', 'qty_total'] }, CTX);
    expect(result.rows).toHaveLength(2);
  });
});
