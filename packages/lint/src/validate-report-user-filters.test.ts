// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  validateReportUserFilters as validateReportUserFiltersUnrecorded,
  REPORT_USER_FILTER_DIMENSION_UNKNOWN,
  REPORT_USER_FILTER_DIMENSION_NOT_REFERENCE,
} from './validate-report-user-filters.js';
import { explainRule } from './rule-explanations.js';
import { validateReferenceIntegrity } from './reference-integrity-suite.js';

// Every call records what it fired; the last case holds each recorded verdict
// to one line of at most 200 characters (the one-verdict-per-finding shape).
const fired: Array<{ rule: string; message: string; hint: string }> = [];
const validateReportUserFilters: typeof validateReportUserFiltersUnrecorded = (...args) => {
  const findings = validateReportUserFiltersUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

/** A stock ledger whose item belongs to an item group, and the groups form a tree. */
const OBJECTS = [
  {
    name: 'stock_ledger_entry',
    fields: {
      item: { type: 'lookup', reference: 'item' },
      warehouse: { type: 'master_detail', reference: 'warehouse' },
      keeper: { type: 'user' },
      kind: { type: 'select' },
      posted_on: { type: 'date' },
      quantity: { type: 'number' },
      vendor: { type: 'lookup', reference: 'vendor' },
    },
  },
  { name: 'item', fields: { name: { type: 'text' }, item_group: { type: 'lookup', reference: 'item_group' } } },
  { name: 'item_group', fields: { name: { type: 'text' }, parent: { type: 'tree', reference: 'item_group' } } },
  { name: 'warehouse', fields: { name: { type: 'text' } } },
];

const LEDGER = {
  name: 'stock_ledger',
  object: 'stock_ledger_entry',
  include: ['item', 'vendor'],
  dimensions: [
    { name: 'item', field: 'item', type: 'lookup' },
    { name: 'warehouse', field: 'warehouse', type: 'lookup' },
    { name: 'keeper', field: 'keeper' },
    { name: 'kind', field: 'kind', type: 'string' },
    { name: 'posted_on', field: 'posted_on', type: 'date' },
    { name: 'item_group', field: 'item.item_group' },
    { name: 'item_name', field: 'item.name' },
    // `vendor` belongs to a package this stack does not carry.
    { name: 'vendor_country', field: 'vendor.country' },
  ],
  measures: [{ name: 'quantity', aggregate: 'sum', field: 'quantity' }],
};

const stack = (report: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  objects: OBJECTS,
  datasets: [LEDGER],
  reports: [{ name: 'stock', label: 'Stock', type: 'summary', dataset: 'stock_ledger', rows: ['item'], values: ['quantity'], ...report }],
  ...over,
});
const filters = (...dimensions: unknown[]) => ({ userFilters: { dimensions } });

describe('validateReportUserFilters', () => {
  it('is clean on every field that points to records, on the object and over a relationship path', () => {
    expect(validateReportUserFilters(stack(filters('warehouse', 'item', 'keeper', 'item_group')))).toEqual([]);
  });

  it('errors on a name the dataset does not declare, listing the ones that would do', () => {
    const [f, ...rest] = validateReportUserFilters(stack(filters('item', 'warehose')));
    expect(rest).toEqual([]);
    expect(f!.rule).toBe(REPORT_USER_FILTER_DIMENSION_UNKNOWN);
    expect(f!.severity).toBe('error');
    expect(f!.path).toBe('reports[0].userFilters.dimensions[1]');
    expect(f!.where).toBe('report "stock" · userFilters');
    for (const name of ['item', 'item_group', 'keeper', 'warehouse']) expect(f!.hint).toContain(name);
    expect(f!.hint).not.toContain('posted_on');
    expect(f!.hint).toContain('Did you mean "warehouse"?');
  });

  it.each([
    ['kind', 'select'],
    ['posted_on', 'date'],
    ['item_name', 'text'],
  ])('errors on `%s`, whose %s field points to no records', (name, type) => {
    const [f, ...rest] = validateReportUserFilters(stack(filters(name)));
    expect(rest).toEqual([]);
    expect(f!.rule).toBe(REPORT_USER_FILTER_DIMENSION_NOT_REFERENCE);
    expect(f!.path).toBe('reports[0].userFilters.dimensions[0]');
    expect(f!.message).toContain(`\`${type}\` field`);
  });

  it('errors on the record\'s own key, on the object and over a path, which no definition describes', () => {
    const dimensions = [...LEDGER.dimensions, { name: 'entry', field: 'id' }, { name: 'item_id', field: 'item.id' }, { name: 'id' }];
    const found = validateReportUserFilters(stack(filters('entry', 'item_id', 'id'), { datasets: [{ ...LEDGER, dimensions }] }));
    expect(found.map((f) => [f.rule, f.path])).toEqual([0, 1, 2].map((i) =>
      [REPORT_USER_FILTER_DIMENSION_NOT_REFERENCE, `reports[0].userFilters.dimensions[${i}]`]));
    expect(found[0]!.message).toContain("the record's own `id`");
  });

  it('leaves an `id` behind a path that does not resolve to the dataset\'s own rule', () => {
    const dimensions = [...LEDGER.dimensions, ...['nope.id', 'item.nope.id', 'kind.id'].map((field, i) => ({ name: `lost_${i}`, field }))];
    expect(validateReportUserFilters(stack(filters('lost_0', 'lost_1', 'lost_2'), { datasets: [{ ...LEDGER, dimensions }] }))).toEqual([]);
  });

  it('errors on an empty name, which is no dimension either', () => {
    expect(validateReportUserFilters(stack(filters(''))).map((f) => f.rule)).toEqual([REPORT_USER_FILTER_DIMENSION_UNKNOWN]);
  });

  it('leaves alone what this stack cannot type: another package\'s object, and a path that does not resolve', () => {
    const dimensions = [...LEDGER.dimensions, { name: 'lost', field: 'item.no_such_field' }];
    expect(validateReportUserFilters(stack(filters('vendor_country', 'lost'), {
      datasets: [{ ...LEDGER, dimensions }],
    }))).toEqual([]);
  });

  it('reads an object another package extends as it is served', () => {
    const dimensions = [...LEDGER.dimensions, { name: 'bin', field: 'bin' }];
    expect(validateReportUserFilters(stack(filters('bin'), {
      datasets: [{ ...LEDGER, dimensions }],
      objectExtensions: [{ extend: 'stock_ledger_entry', fields: { bin: { type: 'text' } } }],
    })).map((f) => f.rule)).toEqual([REPORT_USER_FILTER_DIMENSION_NOT_REFERENCE]);
  });

  it('leaves a report without the key, a joined report and an unresolvable dataset to their owners', () => {
    expect(validateReportUserFilters(stack({}))).toEqual([]);
    expect(validateReportUserFilters(stack({ type: 'joined', ...filters('nope') }))).toEqual([]);
    expect(validateReportUserFilters(stack({ dataset: 'no_such_dataset', ...filters('nope') }))).toEqual([]);
  });

  it('never throws on malformed input', () => {
    expect(validateReportUserFilters({ reports: [null, 3, { userFilters: 'x' }, { userFilters: { dimensions: 'x' } }], datasets: [null] } as never)).toEqual([]);
    expect(validateReportUserFilters(stack(filters(null, 3)))).toEqual([]);
    expect(validateReportUserFilters(null as never)).toEqual([]);
  });

  it('runs inside the reference-integrity suite (os validate / os lint / os build)', () => {
    const rules = validateReferenceIntegrity(stack(filters('warehose'))).map((f) => f.rule);
    expect(rules).toContain(REPORT_USER_FILTER_DIMENSION_UNKNOWN);
  });
});

describe('validateReportUserFilters — verdict shape', () => {
  it('every fired verdict is one line of at most 200 characters, and every id has an explanation', () => {
    expect(fired.length).toBeGreaterThan(0);
    for (const f of fired) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, f.message).toBeLessThanOrEqual(200);
      expect(f.hint, f.rule).not.toContain('\n');
    }
    for (const rule of [REPORT_USER_FILTER_DIMENSION_UNKNOWN, REPORT_USER_FILTER_DIMENSION_NOT_REFERENCE]) {
      expect(fired.some((f) => f.rule === rule), `${rule} fired in this file`).toBe(true);
      expect(explainRule(rule)?.rule, rule).toBe(rule);
    }
  });
});
