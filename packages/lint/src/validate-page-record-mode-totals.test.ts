// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47978] A page block that sends its own aggregate query is refused where the
// page is checked and saved, as the server refuses the query when it is opened.
import { describe, expect, it } from 'vitest';

import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { MEASURE_RECORD_MODE_UNGROUPED_REFUSED } from './validate-dataset-record-mode-measures.js';
import { validatePageRecordModeTotals } from './validate-page-record-mode-totals.js';

const record = (currencyField: string, extra = {}) => ({ currencyConfig: { currencyMode: 'record', currencyField, ...extra } });
const objects = [
  {
    name: 'acme_invoice',
    label: 'Invoice',
    sharingModel: 'private',
    fields: {
      status: { type: 'text', label: 'Status' },
      currency_code: { type: 'text', label: 'Currency' },
      unit_code: { type: 'text', label: 'Unit' },
      order: { type: 'master_detail', label: 'Order', reference: 'acme_order' },
      total: { type: 'currency', label: 'Total', ...record('currency_code', { homeAmount: { field: 'total_home', rateDate: 'status' } }) },
      bare_total: { type: 'currency', label: 'Bare total', ...record('currency_code') },
      order_total: { type: 'currency', label: 'Order total', ...record('order.currency_code') },
      total_home: { type: 'currency', label: 'Home total' },
      computed: { type: 'formula', label: 'Computed', expression: '1', ...record('currency_code') },
      plain: { type: 'number', label: 'Plain', ...record('currency_code') },
      qty: { type: 'number', label: 'Quantity', unitConfig: { unitMode: 'record', unitField: 'unit_code' } },
    },
  },
  { name: 'acme_order', label: 'Order', sharingModel: 'private', fields: { currency_code: { type: 'text', label: 'Currency' } } },
];

type Block = Record<string, unknown>;
const chart = (aggregate: Block, props: Block = {}): Block =>
  ({ type: 'object-chart', properties: { objectName: 'acme_invoice', chartType: 'bar', aggregate, ...props } });
const metric = (aggregate: Block, props: Block = {}): Block =>
  ({ type: 'object-metric', properties: { objectName: 'acme_invoice', label: 'Total', aggregate, ...props } });
const number = (aggregate: string, field?: string): Block =>
  ({ type: 'element:number', dataSource: { object: 'acme_invoice' }, properties: { aggregate, ...(field ? { field } : {}) } });

const pageOf = (...components: Block[]) =>
  ({ name: 'billing', label: 'Billing', type: 'app', regions: [{ name: 'main', components }] });
const refusals = (...components: Block[]) => validatePageRecordModeTotals({ objects, pages: [pageOf(...components)] });

describe('[#47978] a page block that totals a per-record currency or unit', () => {
  it.each(['sum', 'avg', 'min', 'max'])('refuses %s in all three blocks', (fn) => {
    const found = refusals(
      chart({ function: fn, field: 'total', groupBy: 'status' }),
      metric({ function: fn, field: 'total' }),
      number(fn, 'total'),
    );
    expect(found.map((f) => [f.severity, f.rule, f.where, f.path])).toEqual([
      ['error', MEASURE_RECORD_MODE_UNGROUPED_REFUSED, 'page "billing" · object-chart', 'pages[0].regions[0].components[0].properties.aggregate.field'],
      ['error', MEASURE_RECORD_MODE_UNGROUPED_REFUSED, 'page "billing" · object-metric', 'pages[0].regions[0].components[1].properties.aggregate.field'],
      ['error', MEASURE_RECORD_MODE_UNGROUPED_REFUSED, 'page "billing" · element:number', 'pages[0].regions[0].components[2].properties.field'],
    ]);
  });

  it('says it in the words of the react chart, and sends a one-figure block to a chart for one row per currency', () => {
    const verdict = 'takes the sum of "total", a record-currency amount whose currency is each record\'s "currency_code", '
      + 'and it does not group by "currency_code", so the query is refused (400 INVALID_FIELD)';
    const home = 'for one row per currency, or point the aggregate at "total_home", the home-currency amount of "total", '
      + 'for one total in the home currency.';
    expect(refusals(
      chart({ function: 'sum', field: 'total', groupBy: 'status' }),
      metric({ function: 'sum', field: 'total' }),
      number('sum', 'total'),
    ).map(({ message, hint }) => ({ message, hint }))).toEqual([
      { message: `the chart's aggregate ${verdict}`, hint: `Group by "currency_code" ${home}` },
      { message: `the metric's aggregate ${verdict}`, hint: `Use an \`object-chart\` grouped by "currency_code" ${home}` },
      { message: `the number ${verdict}`, hint: `Use an \`object-chart\` grouped by "currency_code" ${home}` },
    ]);
  });

  it.each(['currency_code', { field: 'currency_code' }])('accepts a grouping by the code field, written %j', (groupBy) => {
    expect(refusals(chart({ function: 'sum', field: 'total', groupBy }), metric({ function: 'sum', field: 'total', groupBy }))).toEqual([]);
  });

  it('refuses an amount that follows its parent whatever it groups by, with no grouping advice', () => {
    const found = refusals(
      chart({ function: 'sum', field: 'order_total', groupBy: 'order.currency_code' }),
      metric({ function: 'sum', field: 'order_total' }),
      number('sum', 'order_total'),
    );
    expect(found).toHaveLength(3);
    for (const f of found) {
      expect(f.message).toContain('which no groupBy makes one currency');
      expect(f.hint).not.toContain('grouped by');
      expect(f.hint).not.toContain('Group by');
    }
  });

  it('refuses a quantity in each record\'s own unit unless grouped by its unit field', () => {
    expect(refusals(chart({ function: 'sum', field: 'qty', groupBy: 'status' }))[0]!.hint).toBe('Group by "unit_code", for one row per unit.');
    expect(refusals(number('sum', 'qty'))[0]!.hint).toBe('Use an `object-chart` grouped by "unit_code", for one row per unit.');
    expect(refusals(chart({ function: 'sum', field: 'qty', groupBy: 'unit_code' }))).toEqual([]);
  });

  it('reads the object the node\'s dataSource binds, before the block\'s own prop', () => {
    const block = { ...metric({ function: 'sum', field: 'total' }, { objectName: 'acme_order' }), dataSource: { object: 'acme_invoice' } };
    expect(refusals(block)).toHaveLength(1);
  });

  it('finds a block inside a tab', () => {
    const tabs = { type: 'page:tabs', properties: { items: [{ label: 'A', children: [metric({ function: 'sum', field: 'total' })] }] } };
    expect(refusals(tabs).map((f) => f.path)).toEqual([
      'pages[0].regions[0].components[0].properties.items[0].children[0].properties.aggregate.field',
    ]);
  });

  it.each<[string, Block]>([
    ['a count of the amount', metric({ function: 'count', field: 'total' })],
    ['a count of distinct values', chart({ function: 'count_distinct', field: 'total', groupBy: 'status' })],
    ['a count in a number', number('count')],
    ['the home field', metric({ function: 'sum', field: 'total_home' })],
    ['a chart on a dataset', chart({ function: 'sum', field: 'total', groupBy: 'status' }, { dataset: 'sales' })],
    ['a chart with its own rows', chart({ function: 'sum', field: 'total', groupBy: 'status' }, { data: [{ status: 'a', total: 1 }] })],
    ['a groupBy written as a list', chart({ function: 'sum', field: 'total', groupBy: ['currency_code'] })],
    ['a field reached by a path', metric({ function: 'sum', field: 'order.total' })],
    ['an object this stack does not define', metric({ function: 'sum', field: 'total' }, { objectName: 'other' })],
    ['a number with no object', { type: 'element:number', properties: { aggregate: 'sum', field: 'total' } }],
    ['another block', { type: 'object-grid', properties: { objectName: 'acme_invoice', aggregate: { function: 'sum', field: 'total' } } }],
  ])('is silent on %s', (_what, block) => {
    expect(refusals(block)).toEqual([]);
  });

  it('tells a total over a formula field to store the amount first', () => {
    const [found] = refusals(metric({ function: 'sum', field: 'computed' }));
    expect(found!.hint).toMatch(/^Computed on read, the field stores no value: .* Once it is stored, use an `object-chart` grouped by "currency_code"/);
    expect(refusals(chart({ function: 'sum', field: 'computed', groupBy: { field: 'status' } }))).toHaveLength(1);
  });

  it('follows the server on a number with a record currency: refused by name, answered by a { field } node', () => {
    expect(refusals(chart({ function: 'sum', field: 'plain', groupBy: 'status' }))).toHaveLength(1);
    expect(refusals(metric({ function: 'sum', field: 'plain' }))).toHaveLength(1);
    expect(refusals(chart({ function: 'sum', field: 'plain', groupBy: { field: 'status' } }))).toEqual([]);
  });

  it.each(['validate', 'lint', 'build'] as const)('reaches the author through `os %s`', (command) => {
    const stack = { objects, pages: [pageOf(metric({ function: 'sum', field: 'total' }))] };
    const found = runAuthoringRules(command, { normalized: stack, parsed: stack });
    expect(found.filter((f) => f.rule === MEASURE_RECORD_MODE_UNGROUPED_REFUSED)).toHaveLength(1);
  });

  it('refuses the save of the page, and lets the corrected page through', () => {
    const save = (field: string) => runRuntimeAuthoringRules({
      type: 'page', item: pageOf(metric({ function: 'sum', field })), context: { objects },
    }).errors.filter((f) => f.rule === MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
    expect(save('total')).toHaveLength(1);
    expect(save('total_home')).toEqual([]);
  });
});
