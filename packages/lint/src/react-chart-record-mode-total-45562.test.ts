// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#45562] A react page's `<ObjectChart aggregate>` that totals amounts in each
// record's own currency, or quantities in each record's own unit, is refused
// where the page is checked, as the engine refuses its query when it is opened.
// The accept set is the engine doors': the code field as `groupBy`, a count, a
// fixed or plain value and the home field stay silent.
import { describe, expect, it } from 'vitest';

import { runAuthoringRules } from './authoring-rules.js';
import {
  MEASURE_RECORD_MODE_UNGROUPED_REFUSED,
  recordModeAggregateJudge,
} from './validate-dataset-record-mode-measures.js';
import { validateReactPageProps } from './validate-react-page-props.js';

const objects = [
  {
    name: 'acme_invoice',
    label: 'Invoice',
    sharingModel: 'private',
    fields: {
      status: { type: 'text' },
      currency_code: { type: 'text' },
      unit_code: { type: 'text' },
      order: { type: 'master_detail', reference: 'acme_order' },
      total: {
        type: 'currency',
        currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: { field: 'total_home', rateDate: 'status' } },
      },
      bare_total: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
      order_total: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'order.currency_code' } },
      rolled: { type: 'summary', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
      total_home: { type: 'currency' },
      plain: { type: 'number', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
      qty: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit_code' } },
      net_kg: { type: 'number', unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
    },
  },
  { name: 'acme_order', label: 'Order', sharingModel: 'private', fields: { currency_code: { type: 'text' }, total: { type: 'currency' } } },
];

const stackOf = (chart: string, extra: Record<string, unknown> = {}) => ({
  objects,
  pages: [{ name: 'billing', label: 'Billing', kind: 'react', source: `function Page() { const by = useBy(); return (${chart}); }` }],
  ...extra,
});
const chartOf = (aggregate: string, rest = '') =>
  `<ObjectChart objectName="acme_invoice" type="bar" aggregate={{ ${aggregate} }} ${rest}/>`;
const refusals = (chart: string, extra?: Record<string, unknown>) =>
  validateReactPageProps(stackOf(chart, extra)).filter((f) => f.rule === MEASURE_RECORD_MODE_UNGROUPED_REFUSED);

describe('[#45562] a react chart that totals a per-record currency or unit', () => {
  it.each(['sum', 'avg', 'min', 'max'])('refuses %s of an amount in each record\'s own currency, by another field', (fn) => {
    const found = refusals(chartOf(`function: '${fn}', field: 'total', groupBy: 'status'`));
    expect(found).toEqual([{
      severity: 'error',
      rule: MEASURE_RECORD_MODE_UNGROUPED_REFUSED,
      where: 'page "billing" › <ObjectChart>',
      path: 'pages[0].source',
      message:
        `the chart's aggregate takes the ${fn} of "total", a record-currency amount whose currency is each record's `
        + '"currency_code", and it does not group by "currency_code", so the query is refused (400 INVALID_FIELD)',
      hint:
        'Group by "currency_code" for one row per currency, or point the aggregate at "total_home", the home-currency '
        + 'amount of "total", for one total in the home currency.',
    }]);
  });

  it('refuses it when the groupBy is an object, and accepts the code field in both spellings', () => {
    expect(refusals(chartOf(`function: 'sum', field: 'total', groupBy: { field: 'status' }`))).toHaveLength(1);
    expect(refusals(chartOf(`function: 'sum', field: 'total', groupBy: 'currency_code'`))).toEqual([]);
    expect(refusals(chartOf(`function: 'sum', field: 'total', groupBy: { field: 'currency_code' }`))).toEqual([]);
  });

  it('says how to declare a home field when the amount has none', () => {
    const [found] = refusals(chartOf(`function: 'sum', field: 'bare_total', groupBy: 'status'`));
    expect(found!.hint).toContain('declare `currencyConfig.homeAmount` on "bare_total" of object "acme_invoice"');
  });

  it.each(['status', 'currency_code', 'order.currency_code'])('refuses an amount that follows its parent, grouped by %s', (by) => {
    const [found] = refusals(chartOf(`function: 'sum', field: 'order_total', groupBy: '${by}'`));
    expect(found!.message).toContain('whose currency is its parent\'s "order.currency_code", which no groupBy makes one currency');
    expect(found!.hint).not.toContain('Group by');
  });

  it('judges a roll-up in the record\'s currency as the amount it is', () => {
    expect(refusals(chartOf(`function: 'sum', field: 'rolled', groupBy: 'status'`))).toHaveLength(1);
  });

  it('refuses a quantity in each record\'s own unit unless grouped by its unit field', () => {
    const [found] = refusals(chartOf(`function: 'sum', field: 'qty', groupBy: 'status'`));
    expect(found!.message).toContain('a quantity whose unit is each record\'s "unit_code"');
    expect(found!.hint).toBe('Group by "unit_code", for one row per unit.');
    expect(refusals(chartOf(`function: 'sum', field: 'qty', groupBy: 'unit_code'`))).toEqual([]);
  });

  it.each([
    ['a count of the amount', chartOf(`function: 'count', field: 'total', groupBy: 'status'`)],
    ['the home field', chartOf(`function: 'sum', field: 'total_home', groupBy: 'status'`)],
    ['a fixed unit', chartOf(`function: 'sum', field: 'net_kg', groupBy: 'status'`)],
    ['a groupBy computed at run time', chartOf(`function: 'sum', field: 'total', groupBy: by`)],
    ['a field reached by a path', chartOf(`function: 'sum', field: 'order.total', groupBy: 'status'`)],
    ['inline data', chartOf(`function: 'sum', field: 'total', groupBy: 'status'`, 'data={[]}')],
    ['a dataset, whose rows are drawn instead', chartOf(`function: 'sum', field: 'total', groupBy: 'status'`, 'dataset="sales"')],
    ['a spread', chartOf(`function: 'sum', field: 'total', groupBy: 'status'`, '{...by}')],
    ['an object this stack does not define', `<ObjectChart objectName="other" aggregate={{ function: 'sum', field: 'total', groupBy: 'status' }} />`],
  ])('is silent on %s', (_what, chart) => {
    expect(refusals(chart)).toEqual([]);
  });

  it('follows the server on a number with a record currency: refused by name, answered by a { field } node (#47978)', () => {
    expect(refusals(chartOf(`function: 'sum', field: 'plain', groupBy: 'status'`))).toHaveLength(1);
    expect(refusals(chartOf(`function: 'sum', field: 'plain', groupBy: { field: 'status' }`))).toEqual([]);
  });

  it('reads the object as served, a field an extension adds included', () => {
    const objectExtensions = [{
      extend: 'acme_order',
      fields: { fee: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } } },
    }];
    const chart = `<ObjectChart objectName="acme_order" aggregate={{ function: 'sum', field: 'fee', groupBy: 'total' }} />`;
    expect(refusals(chart, { objectExtensions })).toHaveLength(1);
  });

  it.each(['validate', 'lint', 'build'] as const)('reaches the author through `os %s`', (command) => {
    const stack = stackOf(chartOf(`function: 'sum', field: 'total', groupBy: 'status'`));
    const found = runAuthoringRules(command, { normalized: stack, parsed: stack })
      .filter((f) => f.rule === MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
    expect(found).toHaveLength(1);
  });
});

describe('[#45562] the judge, for a surface that groups by nothing or by several fields', () => {
  const judge = recordModeAggregateJudge({ objects });
  const ask = (groupBy: string[], field: string | undefined = 'total', fn = 'sum') =>
    judge({ object: 'acme_invoice', function: fn, field, groupBy })?.rule;

  it('refuses an ungrouped total, and accepts one of several groupings being the code field', () => {
    expect(ask([])).toBe(MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
    expect(ask(['status'])).toBe(MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
    expect(ask(['status', 'currency_code'])).toBeUndefined();
    expect(ask([], 'total', 'count')).toBeUndefined();
    expect(ask([], 'total', 'count_distinct')).toBeUndefined();
  });
});
