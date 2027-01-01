// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { describe, expect, it } from 'vitest';
import { findingUserMessage } from './finding-user-text.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';
import { BALANCE_MEASURE_SPLIT_REFUSED, validateBalanceSplits } from './validate-balance-splits.js';

/** `posted`, `posted_month` and `posted_text` read one column; `due` is a second date. */
const stock = {
  name: 'stock',
  label: 'Stock',
  object: 'entry',
  dimensions: [
    { name: 'item', field: 'item', type: 'string' },
    { name: 'posted', label: 'Posted on', field: 'day', type: 'date' },
    { name: 'posted_month', field: 'day', type: 'date', dateGranularity: 'month' },
    { name: 'posted_text', field: 'day' },
    { name: 'due', field: 'due_on', type: 'date', dateGranularity: 'month' },
  ],
  measures: [
    { name: 'moved', aggregate: 'sum', field: 'qty' },
    { name: 'opening', aggregate: 'sum', field: 'qty', balance: { at: 'start', dimension: 'posted' } },
    { name: 'closing', label: 'Closing stock', aggregate: 'sum', field: 'qty', balance: { at: 'end', dimension: 'posted' } },
    { name: 'owed', aggregate: 'sum', field: 'qty', balance: { at: 'end', dimension: 'due' } },
    { name: 'change', derived: { op: 'difference', of: ['closing', 'opening'] } },
    { name: 'change_twice', derived: { op: 'sum', of: ['change', 'change'] } },
    { name: 'loop', derived: { op: 'sum', of: ['loop', 'moved'] } },
  ],
};
/** One date, which the balance does not name. */
const cash = {
  name: 'cash',
  object: 'entry',
  dimensions: [{ name: 'day', field: 'day', type: 'date' }],
  measures: [{ name: 'held', aggregate: 'sum', field: 'qty', balance: { at: 'end' } }],
};
const datasets = [stock, cash];

const widget = (over: object) => ({
  datasets,
  dashboards: [{ name: 'board', widgets: [{ id: 'w', title: 'Stock by day', type: 'line', dataset: 'stock', values: ['closing'], ...over }] }],
});
const report = (over: object) => ({ datasets, reports: [{ name: 'r', type: 'summary', dataset: 'stock', values: ['closing'], ...over }] });
const paths = (stack: Record<string, unknown>) => validateBalanceSplits(stack).map((f) => f.path);

describe('balance-measure-split-refused: the three splits', () => {
  it('the bare date: names the measure, the date and both repairs', () => {
    const [finding, ...rest] = validateBalanceSplits(widget({ dimensions: ['item', 'posted'] }));
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      severity: 'warning', rule: BALANCE_MEASURE_SPLIT_REFUSED, path: 'dashboards[0].widgets[0].dimensions[1]',
    });
    expect(finding.message).toContain('"closing"');
    expect(finding.message).toContain('"posted"');
    expect(finding.hint).toContain('options.dateGranularity');
  });

  it('the date in two columns, bucketed or not, by whatever names and types', () => {
    expect(paths(widget({ dimensions: ['posted', 'item', 'posted_month'], options: { dateGranularity: 'month' } })))
      .toEqual(['dashboards[0].widgets[0].dimensions[2]']);
    expect(paths(widget({ dimensions: ['posted_month', 'posted_text'] }))).toEqual(['dashboards[0].widgets[0].dimensions[1]']);
  });

  it('two balances on two dates, split by both', () => {
    const both = { dimensions: ['posted_month', 'due'], values: ['closing', 'owed'] };
    const [finding] = validateBalanceSplits(widget(both));
    expect(finding.path).toBe('dashboards[0].widgets[0].dimensions[1]');
    for (const name of ['closing', 'owed', 'posted_month', 'due']) expect(finding.message).toContain(`"${name}"`);
    expect(paths(widget({ ...both, dimensions: ['posted_month'] }))).toEqual([]);
  });

  it('reads the balances a derived measure reaches, at any depth, and ends on a cycle', () => {
    expect(paths(widget({ dimensions: ['posted'], values: ['change_twice'] }))).toHaveLength(1);
    expect(paths(widget({ dimensions: ['posted'], values: ['loop'] }))).toEqual([]);
  });

  it('a balance that names no date is taken on the one date of its dataset', () => {
    expect(paths(widget({ dataset: 'cash', dimensions: ['day'], values: ['held'] }))).toHaveLength(1);
  });
});

describe('balance-measure-split-refused: what is drawn is not warned about', () => {
  it.each([
    ['a bucket size on the widget', { dimensions: ['posted'], options: { dateGranularity: 'month' } }],
    ['a bucket size on the dimension', { dimensions: ['posted_month'] }],
    ['no date at all', { dimensions: ['item'] }],
    ['no dimensions', {}],
    ['another date', { dimensions: ['due'] }],
    ['a plain measure by the bare date', { dimensions: ['posted'], values: ['moved'] }],
    ['a dataset nobody declares', { dataset: 'missing', dimensions: ['posted'] }],
  ])('%s', (_label, over) => {
    expect(validateBalanceSplits(widget(over))).toEqual([]);
  });

  it('a stack with nothing in it, and junk members', () => {
    expect(validateBalanceSplits({})).toEqual([]);
    expect(validateBalanceSplits({ datasets: [null, stock], dashboards: [null, { widgets: [null] }], reports: [null, {}] })).toEqual([]);
  });
});

describe('balance-measure-split-refused: every place a dataset is drawn', () => {
  it('a report table: `rows`, and `columns` only for the matrix that draws them', () => {
    expect(paths(report({ rows: ['item', 'posted'] }))).toEqual(['reports[0].rows[1]']);
    expect(paths(report({ type: 'matrix', rows: ['item'], columns: ['posted'] }))).toEqual(['reports[0].columns[0]']);
    expect(paths(report({ rows: ['item'], columns: ['posted'] }))).toEqual([]);
    // A report has no bucket size of its own, so the repair is on the dataset.
    expect(validateBalanceSplits(report({ rows: ['posted'] }))[0].hint).not.toContain('options.dateGranularity');
  });

  it('a report chart, which asks its own query: its axis and its split', () => {
    const chart = { type: 'line', xAxis: 'posted', yAxis: 'closing' };
    expect(paths(report({ rows: ['item'], chart }))).toEqual(['reports[0].chart.xAxis']);
    expect(paths(report({ rows: ['item'], chart: { ...chart, xAxis: 'posted_month', seriesBy: 'posted' } }))).toEqual(['reports[0].chart.seriesBy']);
    // A single number and a table ask for no axis.
    for (const type of ['kpi', 'gauge', 'table', 'pivot']) expect(paths(report({ rows: ['item'], chart: { ...chart, type } }))).toEqual([]);
  });

  it('each block of a joined report, and nothing on the joined report itself', () => {
    const block = { name: 'b', dataset: 'stock', values: ['closing'], rows: ['posted'] };
    expect(paths(report({ type: 'joined', rows: ['posted'], blocks: [{ ...block, rows: ['item'] }, block] }))).toEqual(['reports[0].blocks[1].rows[0]']);
  });

  it('a list view chart, in each shape a view is written in', () => {
    const list = { chart: { chartType: 'line', dataset: 'stock', dimensions: ['posted'], values: ['closing'] } };
    expect(paths({ datasets, views: [{ name: 'v', list, listViews: { a: list } }] }))
      .toEqual(['views[0].list.chart.dimensions[0]', 'views[0].listViews.a.chart.dimensions[0]']);
    expect(paths({ datasets, views: [{ name: 'v', viewKind: 'list', ...list }] })).toEqual(['views[0].chart.dimensions[0]']);
    expect(paths({ datasets, views: [{ name: 'v', viewKind: 'list', config: list }] })).toEqual(['views[0].config.chart.dimensions[0]']);
    expect(paths({ datasets, objects: [{ name: 'o', listViews: { a: list } }] })).toEqual(['objects[0].listViews.a.chart.dimensions[0]']);
  });

  it('a chart on a page', () => {
    const chart = { type: 'object-chart', properties: { dataset: 'stock', dimensions: ['posted'], values: ['closing'] } };
    expect(paths({ datasets, pages: [{ name: 'p', regions: [{ name: 'main', components: [chart] }] }] }))
      .toEqual(['pages[0].regions[0].components[0].properties.dimensions[0]']);
  });
});

describe('balance-measure-split-refused: at the save', () => {
  const bare = { dataset: 'stock', dimensions: ['posted'], values: ['closing'] };
  const items = {
    dashboard: { name: 'board', label: 'Board', widgets: [{ id: 'w', title: 'Stock by day', type: 'line', ...bare }] },
    report: { name: 'r', label: 'Stock by day', type: 'summary', dataset: 'stock', rows: ['posted'], values: ['closing'] },
    view: { name: 'v', label: 'Stock by day', viewKind: 'list', chart: { chartType: 'line', ...bare } },
    object: { name: 'entry', fields: {}, listViews: { a: { label: 'Stock by day', chart: { chartType: 'line', ...bare } } } },
    page: { name: 'p', label: 'Stock by day', regions: [{ name: 'main', components: [{ type: 'object-chart', properties: bare }] }] },
  };

  it.each(Object.entries(items))('a %s write is advised, never refused', (type, item) => {
    expect(runtimeAuthoringRulesFor(type).map((r) => r.name)).toContain('validateBalanceSplits');
    const result = runRuntimeAuthoringRules({ type, item, context: { datasets, objects: [], permissions: [], books: [] } });
    expect(result.advisories.filter((f) => f.rule === BALANCE_MEASURE_SPLIT_REFUSED)).toHaveLength(1);
    expect(result.errors.filter((f) => f.rule === BALANCE_MEASURE_SPLIT_REFUSED)).toEqual([]);
  });

  it('says it to the person who saved, in every platform language, by the names they see', () => {
    const faults = [
      [widget({ dimensions: ['posted'] }), ['Stock by day', 'Closing stock', 'Posted on']],
      [widget({ dimensions: ['posted', 'posted_month'] }), ['Stock by day', 'Closing stock', 'Posted on', 'posted_month']],
      [widget({ dimensions: ['posted_month', 'due'], values: ['closing', 'owed'] }), ['Stock by day', 'Closing stock', 'owed', 'posted_month', 'due']],
    ] as const;
    for (const [stack, names] of faults) {
      const [finding] = validateBalanceSplits(stack);
      const said = PLATFORM_LOCALE_TAGS.map((locale) => findingUserMessage(finding, [locale]));
      expect(new Set(said).size).toBe(PLATFORM_LOCALE_TAGS.length);
      for (const sentence of said) for (const name of names) expect(sentence).toContain(name);
    }
  });
});
