// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44429] A filter keyed on a `formula` field, at every position a dataset
 * query takes one from: the dataset's own filter, a measure's, a widget's, a
 * dashboard-level filter's effective field, and a report's. The analytics
 * service refuses each with `400 INVALID_FIELD` (#44367), so each is an error
 * here, under one id per position and with one wording.
 */
import { describe, expect, it } from 'vitest';

import { runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { DATASET_FILTER_FIELD_VIRTUAL } from './validate-dataset-references.js';
import { REPORT_FILTER_FIELD_VIRTUAL } from './validate-report-runtime-filter.js';
import {
  DASHBOARD_FILTER_FIELD_UNKNOWN,
  DASHBOARD_FILTER_FIELD_VIRTUAL,
  WIDGET_FILTER_FIELD_VIRTUAL,
} from './validate-widget-bindings.js';

type Rec = Record<string, unknown>;

/**
 * A stock line whose `expires_on` is a formula over its batch, and a dimension
 * of the same name that reads the batch's stored column: the pair the card
 * describes.
 */
const OBJECTS: Rec[] = [
  {
    name: 'erp_stock',
    label: 'Stock',
    sharingModel: 'private',
    fields: {
      name: { type: 'text', label: 'Name' },
      qty: { type: 'number', label: 'Quantity' },
      counted_on: { type: 'date', label: 'Counted' },
      batch: { type: 'lookup', label: 'Batch', reference: 'erp_batch' },
      item: { type: 'lookup', label: 'Item', reference: 'erp_item' },
      expires_on: { type: 'formula', label: 'Expires', expression: 'record.batch.expires_on', returnType: 'date' },
      is_low: { type: 'formula', label: 'Low', expression: 'record.qty < 5', returnType: 'boolean' },
    },
  },
  {
    name: 'erp_batch',
    label: 'Batch',
    sharingModel: 'private',
    fields: {
      name: { type: 'text', label: 'Name' },
      expires_on: { type: 'date', label: 'Expires' },
      days_left: { type: 'formula', label: 'Days left', expression: '1', returnType: 'number' },
    },
  },
  {
    name: 'erp_item',
    label: 'Item',
    sharingModel: 'private',
    fields: { name: { type: 'text', label: 'Name' }, margin: { type: 'formula', label: 'Margin', expression: '1', returnType: 'number' } },
  },
];

const dataset = (over: Rec = {}, measure: Rec = {}): Rec => ({
  name: 'stock_metrics',
  label: 'Stock',
  object: 'erp_stock',
  include: ['batch'],
  dimensions: [
    { name: 'expires_on', field: 'batch.expires_on', type: 'date' },
    { name: 'counted_on', field: 'counted_on', type: 'date' },
  ],
  measures: [{ name: 'line_count', aggregate: 'count', ...measure }],
  ...over,
});
const dashboard = (over: Rec = {}, widget: Rec = {}): Rec => ({
  name: 'stock_board',
  label: 'Stock',
  widgets: [{ id: 'lines', type: 'metric', dataset: 'stock_metrics', values: ['line_count'], ...widget }],
  ...over,
});
const report = (over: Rec = {}): Rec => ({
  name: 'stock_report',
  label: 'Stock',
  type: 'summary',
  dataset: 'stock_metrics',
  rows: ['counted_on'],
  values: ['line_count'],
  ...over,
});

/** Every position, as a function from the filter to a whole stack. */
interface Position {
  label: string;
  rule: string;
  /** The key path of the filter. */
  at: string;
  type: 'dataset' | 'dashboard' | 'report';
  stack: (filter: unknown) => { datasets: Rec[]; dashboards?: Rec[]; reports?: Rec[] };
}
const POSITIONS: Position[] = [
  {
    label: "a dataset's own filter",
    rule: DATASET_FILTER_FIELD_VIRTUAL,
    at: 'datasets[0].filter',
    type: 'dataset',
    stack: (filter) => ({ datasets: [dataset({ filter })] }),
  },
  {
    label: "a measure's filter",
    rule: DATASET_FILTER_FIELD_VIRTUAL,
    at: 'datasets[0].measures[0].filter',
    type: 'dataset',
    stack: (filter) => ({ datasets: [dataset({}, { filter })] }),
  },
  {
    label: "a widget's own filter",
    rule: WIDGET_FILTER_FIELD_VIRTUAL,
    at: 'dashboards[0].widgets[0].filter',
    type: 'dashboard',
    stack: (filter) => ({ datasets: [dataset()], dashboards: [dashboard({}, { filter })] }),
  },
  {
    label: "a report's runtimeFilter",
    rule: REPORT_FILTER_FIELD_VIRTUAL,
    at: 'reports[0].runtimeFilter',
    type: 'report',
    stack: (runtimeFilter) => ({ datasets: [dataset()], reports: [report({ runtimeFilter })] }),
  },
  {
    label: "a joined block's runtimeFilter",
    rule: REPORT_FILTER_FIELD_VIRTUAL,
    at: 'reports[0].blocks[0].runtimeFilter',
    type: 'report',
    stack: (runtimeFilter) => ({
      datasets: [dataset()],
      reports: [{
        name: 'stock_report',
        label: 'Stock',
        type: 'joined',
        blocks: [{ name: 'b1', label: 'B1', type: 'summary', dataset: 'stock_metrics', rows: ['counted_on'], values: ['line_count'], runtimeFilter }],
      }],
    }),
  },
];

const errorsOf = (stack: Rec, command: 'validate' | 'build' = 'validate') =>
  splitBySeverity(runAuthoringRules(command, { normalized: { objects: OBJECTS, ...stack } })).errors;

/** One verdict sentence and one fix, each on one line of at most 200 characters. */
const expectOneLine = (finding: { message: string; hint?: string }) => {
  for (const line of [finding.message, finding.hint ?? '']) {
    expect(line).not.toBe('');
    expect(line).not.toContain('\n');
    expect(line.length, line).toBeLessThanOrEqual(200);
  }
};

describe.each(POSITIONS)('[#44429] $label on a formula field', ({ rule, at, type, stack }) => {
  it('is an error in the condition-object shape, naming the field, its object and the fix', () => {
    const errors = errorsOf(stack({ is_low: true }));
    expect(errors.map((f) => [f.rule, f.path])).toEqual([[rule, `${at}.is_low`]]);
    expect(errors[0].message).toContain('"is_low" is a `formula` field of "erp_stock"');
    expect(errors[0].message).toContain('400 INVALID_FIELD');
    expect(errors[0].hint).toContain('stored fields');
    expectOneLine(errors[0]);
  });

  it('is an error in the rule-array shape and under a combinator', () => {
    expect(errorsOf(stack([{ field: 'is_low', operator: 'equals', value: true }])).map((f) => [f.rule, f.path]))
      .toEqual([[rule, `${at}[0].field`]]);
    expect(errorsOf(stack({ $or: [{ qty: { $gt: 1 } }, { $not: { is_low: true } }] })).map((f) => [f.rule, f.path]))
      .toEqual([[rule, `${at}.$or[1].$not.is_low`]]);
  });

  it("is an error through a relationship path, on the related object's formula", () => {
    const [finding, ...rest] = errorsOf(stack({ 'batch.days_left': { $lt: 5 } }));
    expect(rest).toEqual([]);
    expect([finding.rule, finding.path]).toEqual([rule, `${at}.batch.days_left`]);
    expect(finding.message).toContain('of "erp_batch"');
  });

  it('is one finding when the prefix is also missing from `include`: an include would not help', () => {
    expect(errorsOf(stack({ 'item.margin': 1 })).map((f) => f.rule)).toEqual([rule]);
  });

  it('offers the path of a dimension that shares the name, and that path passes', () => {
    const [finding] = errorsOf(stack({ expires_on: { $lt: '2026-12-31' } }));
    expect(finding.rule).toBe(rule);
    expect(finding.hint).toContain('write its path "batch.expires_on" as the key');
    expectOneLine(finding);
    expect(errorsOf(stack({ 'batch.expires_on': { $lt: '2026-12-31' } }))).toEqual([]);
  });

  it('leaves a stored field alone, and a misspelt one to the unknown-field verdict', () => {
    expect(errorsOf(stack({ qty: { $gt: 1 } }))).toEqual([]);
    const misspelt = errorsOf(stack({ is_loww: true }));
    expect(misspelt).toHaveLength(1);
    expect(misspelt[0].rule).toBe(rule.replace('-virtual', '-unknown'));
  });

  it('fails `build` too', () => {
    expect(errorsOf(stack({ is_low: true }), 'build').map((f) => f.rule)).toEqual([rule]);
  });

  it(`is refused at the publish door of a \`${type}\` write, and passes once it names a stored field`, () => {
    const gate = (filter: unknown) => {
      const { datasets, dashboards, reports } = stack(filter);
      const [item] = type === 'dataset' ? datasets : type === 'dashboard' ? dashboards! : reports!;
      return runRuntimeAuthoringRules({
        type,
        item,
        context: { objects: OBJECTS, datasets: type === 'dataset' ? [] : datasets },
      }).errors.map((f) => f.rule);
    };
    expect(gate({ is_low: true })).toEqual([rule]);
    expect(gate({ qty: { $gt: 1 } })).toEqual([]);
  });

  it('says nothing about an object this stack does not carry', () => {
    const findings = runAuthoringRules('validate', { normalized: { objects: [], ...stack({ is_low: true }) } });
    expect(findings.map((f) => f.rule)).not.toContain(rule);
  });
});

/**
 * Two packages that each add `score` to the stock line, as a stored `number`
 * and as a `formula`. At one priority the registry serves whichever registered
 * last, which a stack does not state; at two, the higher one.
 */
const scoreExtensions = (numberPriority: number, formulaPriority: number): Rec => ({
  packages: [
    { manifest: { id: 'com.acme.count', objectExtensions: [
      { extend: 'erp_stock', priority: numberPriority, fields: { score: { type: 'number', label: 'Score' } } },
    ] } },
    { manifest: { id: 'com.acme.rate', objectExtensions: [
      {
        extend: 'erp_stock',
        priority: formulaPriority,
        fields: { score: { type: 'formula', label: 'Score', expression: '1', returnType: 'number' } },
      },
    ] } },
  ],
});

describe('[#44429] a field that two packages define, one as a formula', () => {
  const rulesOf = (stack: Rec) => errorsOf(stack).map((f) => f.rule).filter((r) => r.includes('-filter-field-'));

  it.each(POSITIONS)('$label: not judged on a tie, judged when the formula has the higher priority', ({ rule, stack }) => {
    expect(rulesOf({ ...stack({ score: 1 }), ...scoreExtensions(200, 200) })).toEqual([]);
    expect(rulesOf({ ...stack({ score: 1 }), ...scoreExtensions(300, 200) })).toEqual([]);
    expect(rulesOf({ ...stack({ score: 1 }), ...scoreExtensions(200, 300) })).toEqual([rule]);
  });

  it.each(['date', 'number', 'text', 'select'])('a dashboard-level %s filter: the same', (type) => {
    const stack = { datasets: [dataset()], dashboards: [dashboard({ globalFilters: [{ name: 'flt', field: 'score', type }] })] };
    expect(rulesOf({ ...stack, ...scoreExtensions(200, 200) })).toEqual([]);
    expect(rulesOf({ ...stack, ...scoreExtensions(200, 300) })).toEqual([DASHBOARD_FILTER_FIELD_VIRTUAL]);
  });

  it('is not offered as the path of a dimension that shares a name', () => {
    const [finding] = errorsOf({
      datasets: [dataset({ dimensions: [{ name: 'is_low', field: 'score' }, { name: 'counted_on', field: 'counted_on' }], filter: { is_low: true } })],
      ...scoreExtensions(200, 200),
    }).filter((f) => f.rule === DATASET_FILTER_FIELD_VIRTUAL);
    expect(finding.hint).toContain('Filter on the stored fields the formula reads');
  });
});

describe('[#44429] a dashboard-level filter whose effective field is a formula', () => {
  const board = (over: Rec, widget: Rec = {}) =>
    errorsOf({ datasets: [dataset()], dashboards: [dashboard(over, widget)] }).filter((f) => f.rule.startsWith('dashboard-filter-'));

  it.each(['date', 'number', 'text', 'select', 'lookup', undefined])(
    'is an error whatever the filter type says (%s)',
    (type) => {
      const findings = board({ globalFilters: [{ name: 'flt', field: 'is_low', ...(type ? { type } : {}) }] });
      expect(findings.map((f) => [f.rule, f.path])).toEqual([[DASHBOARD_FILTER_FIELD_VIRTUAL, 'dashboards[0].widgets[0]']]);
      expect(findings[0].message).toContain('inherits dashboard filter `flt(is_low)`');
      expect(findings[0].message).toContain('400 INVALID_FIELD');
      expect(findings[0].hint).toContain('filterBindings: { flt: false }');
      expectOneLine(findings[0]);
    },
  );

  it('judges the built-in date range, and offers the path of the dimension that shares the name', () => {
    const [finding, ...rest] = board({ dateRange: { field: 'expires_on' } });
    expect(rest).toEqual([]);
    expect(finding.rule).toBe(DASHBOARD_FILTER_FIELD_VIRTUAL);
    expect(finding.hint).toContain("filterBindings: { dateRange: 'batch.expires_on' }");
    expectOneLine(finding);
    expect(board({ dateRange: { field: 'expires_on' } }, { filterBindings: { dateRange: 'batch.expires_on' } })).toEqual([]);
  });

  it('judges a `filterBindings` re-target, not the field it replaces, and accepts the opt-out', () => {
    const [finding] = board({ dateRange: { field: 'counted_on' } }, { filterBindings: { dateRange: 'batch.days_left' } });
    expect(finding.rule).toBe(DASHBOARD_FILTER_FIELD_VIRTUAL);
    expect(finding.message).toContain('to field `batch.days_left` (via filterBindings)');
    expectOneLine(finding);
    expect(board({ dateRange: { field: 'expires_on' } }, { filterBindings: { dateRange: 'counted_on' } })).toEqual([]);
    expect(board({ dateRange: { field: 'expires_on' } }, { filterBindings: { dateRange: false } })).toEqual([]);
  });

  it('leaves a stored field of the wrong type to `dashboard-filter-field-unknown`', () => {
    expect(board({ dateRange: { field: 'qty' } }).map((f) => f.rule)).toEqual([DASHBOARD_FILTER_FIELD_UNKNOWN]);
  });

  it('is refused at the publish door of a `dashboard` write', () => {
    const errors = runRuntimeAuthoringRules({
      type: 'dashboard',
      item: dashboard({ dateRange: { field: 'expires_on' } }),
      context: { objects: OBJECTS, datasets: [dataset()] },
    }).errors;
    expect(errors.map((f) => f.rule)).toEqual([DASHBOARD_FILTER_FIELD_VIRTUAL]);
  });
});

it.each([
  DATASET_FILTER_FIELD_VIRTUAL,
  WIDGET_FILTER_FIELD_VIRTUAL,
  DASHBOARD_FILTER_FIELD_VIRTUAL,
  REPORT_FILTER_FIELD_VIRTUAL,
])('[#44429] `os explain %s` carries the reasoning and the fix', (rule) => {
  const text = explainRule(rule)!.paragraphs.join('\n');
  for (const fact of ['400 INVALID_FIELD', 'no stored column', 'stored field', 'batch.expires_on', 'another package']) {
    expect(text, fact).toContain(fact);
  }
});
