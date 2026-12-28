import { describe, it, expect } from 'vitest';
import { ChartTypeSchema } from '@objectstack/spec/ui';
import { runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import {
  validateWidgetBindings as validateWidgetBindingsUnrecorded,
  MARK_MIXING_CHART_TYPES,
  METRIC_WIDGET_TYPES,
  TABULAR_WIDGET_TYPES,
  CHART_FAMILY_WIDGET_TYPES,
  CHART_MEASURES_MISSING,
  CHART_DIMENSIONS_MISSING,
  WIDGET_MEASURES_MISSING,
  NON_CHART_DATASET_WIDGET_TYPES,
  TABLE_COUNT_ONLY,
  WIDGET_DATASET_UNKNOWN,
  WIDGET_DIMENSION_UNKNOWN,
  WIDGET_MEASURE_UNKNOWN,
  CHART_FIELD_UNKNOWN,
  CHART_CONFIG_MISSING,
  MEASURE_AGGREGATE_INCOHERENT,
  WIDGET_LEGACY_ANALYTICS_SHAPE,
  WIDGET_LEGACY_ANALYTICS_UNRENDERABLE,
  DASHBOARD_FILTER_FIELD_UNKNOWN,
  DASHBOARD_FILTER_FIELD_UNPROVISIONED,
  DASHBOARD_FILTER_FIELD_NOT_INCLUDED,
  DASHBOARD_FILTER_BINDING_UNKNOWN,
  WIDGET_FILTER_FIELD_UNKNOWN,
  WIDGET_FILTER_FIELD_NOT_INCLUDED,
  WIDGET_SORTBY_UNSELECTED,
  DASHBOARD_WITHOUT_WIDGETS,
} from './validate-widget-bindings.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { explainRule } from './rule-explanations.js';

// [#22161] Each finding of the rule ids this file's rule shortened is one
// verdict sentence; the reasoning it used to carry is the id's `os explain`
// entry. Every call below records what it fired, and the last case in this
// file holds each recorded verdict of those ids to one line of at most 200
// characters — so the pin covers every firing variant this suite exercises,
// not a chosen few. Run the whole file: that case reads what the cases above
// fired.
const SHORTENED_RULE_IDS: readonly string[] = [
  WIDGET_LEGACY_ANALYTICS_UNRENDERABLE,
  DASHBOARD_FILTER_FIELD_UNKNOWN,
  DASHBOARD_FILTER_FIELD_NOT_INCLUDED,
  DASHBOARD_FILTER_FIELD_UNPROVISIONED,
  WIDGET_FILTER_FIELD_UNKNOWN,
  WIDGET_FILTER_FIELD_NOT_INCLUDED,
  WIDGET_SORTBY_UNSELECTED,
  CHART_FIELD_UNKNOWN,
  CHART_MEASURES_MISSING,
  WIDGET_MEASURES_MISSING,
  CHART_DIMENSIONS_MISSING,
];
const firedShortened: Array<{ rule: string; message: string }> = [];
// [#22161] Slice 17: the ids whose `fix:` line this file shortened. Every
// finding of them is recorded too, and the hint block at the foot of the file
// holds each recorded `fix:` line to one line of at most 200 characters.
const HINT_SHORTENED_RULE_IDS: readonly string[] = [
  DASHBOARD_FILTER_FIELD_UNPROVISIONED,
  CHART_FIELD_UNKNOWN,
  DASHBOARD_FILTER_FIELD_UNKNOWN,
  CHART_MEASURES_MISSING,
  WIDGET_LEGACY_ANALYTICS_SHAPE,
  WIDGET_MEASURES_MISSING,
  WIDGET_FILTER_FIELD_UNKNOWN,
  WIDGET_LEGACY_ANALYTICS_UNRENDERABLE,
  TABLE_COUNT_ONLY,
  CHART_DIMENSIONS_MISSING,
  DASHBOARD_FILTER_FIELD_NOT_INCLUDED,
];
const firedHints: Array<{ rule: string; message: string; hint: string }> = [];
const validateWidgetBindings: typeof validateWidgetBindingsUnrecorded = (...args) => {
  const findings = validateWidgetBindingsUnrecorded(...args);
  for (const f of findings) if (SHORTENED_RULE_IDS.includes(f.rule)) firedShortened.push(f);
  for (const f of findings) if (HINT_SHORTENED_RULE_IDS.includes(f.rule)) firedHints.push(f);
  return findings;
};

/** The downstream repro from issue #1719 — dataset with a count AND a sum
 *  measure plus a dimension; the widget selects only the count, no dims. */
function reproStack(widgetOverrides: Record<string, unknown> = {}) {
  return {
    datasets: [{
      name: 'expense_report_metrics',
      label: 'Expense report metrics',
      object: 'expense_report',
      measures: [
        { name: 'report_count', label: 'report_count', aggregate: 'count' },
        { name: 'total_amount', label: 'total_amount', aggregate: 'sum', field: 'total_amount' },
      ],
      dimensions: [{ name: 'cost_center', field: 'cost_center' }],
    }],
    dashboards: [{
      name: 'expenses_overview_dashboard',
      label: 'Expenses Overview',
      widgets: [{
        id: 'pending_reports_table',
        type: 'table',
        dataset: 'expense_report_metrics',
        values: ['report_count'],
        filter: { status: 'submitted' },
        layout: { x: 0, y: 0, w: 6, h: 4 },
        ...widgetOverrides,
      }],
    }],
  };
}

/** The minimal repro from issue #1721 — dataset measure is `sum_amount`, but
 *  the chart's yAxis still names the old base column `amount`. */
function chartStack(widgetOverrides: Record<string, unknown> = {}) {
  return {
    datasets: [{
      name: 'expense_line_metrics',
      label: 'Expense line metrics',
      object: 'expense_line',
      dimensions: [{ name: 'category', field: 'category' }],
      measures: [
        { name: 'sum_amount', label: 'sum_amount', aggregate: 'sum', field: 'amount' },
        { name: 'ticket_count', label: 'ticket_count', aggregate: 'count' },
      ],
    }],
    dashboards: [{
      name: 'spend_dashboard',
      label: 'Spend',
      widgets: [{
        id: 'spend_by_category',
        type: 'bar',
        dataset: 'expense_line_metrics',
        dimensions: ['category'],
        values: ['sum_amount'],
        chartConfig: {
          type: 'bar',
          xAxis: { field: 'category' },
          yAxis: [{ field: 'sum_amount' }],
        },
        layout: { x: 0, y: 0, w: 6, h: 4 },
        ...widgetOverrides,
      }],
    }],
  };
}

describe('validateWidgetBindings (reference integrity, issue #1721)', () => {
  it('a fully resolved chart widget is clean', () => {
    expect(validateWidgetBindings(chartStack())).toHaveLength(0);
  });

  it('(a) errors on a dataset reference that does not resolve', () => {
    const findings = validateWidgetBindings(chartStack({ dataset: 'expense_line_metric' }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(WIDGET_DATASET_UNKNOWN);
    expect(findings[0].message).toContain('expense_line_metric');
    expect(findings[0].hint).toContain('Did you mean "expense_line_metrics"?');
  });

  // Issue #3583 — on the raw-config paths (`lint`/`doctor`) a widget with no
  // `dataset` key at all fell through a bare `continue` and silently bypassed
  // every binding and chart check. `dataset` is schema-REQUIRED, so reporting
  // it here matches what the parsed paths already enforce.
  it('(a2) errors on a widget that binds no dataset at all', () => {
    const stack = chartStack();
    delete (stack as any).dashboards[0].widgets[0].dataset;
    const findings = validateWidgetBindings(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(WIDGET_DATASET_UNKNOWN);
    expect(findings[0].message).toContain('binds no `dataset`');
  });

  it('(b) errors on a dimension name the dataset does not declare', () => {
    const findings = validateWidgetBindings(chartStack({ dimensions: ['categry'] }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(WIDGET_DIMENSION_UNKNOWN);
    expect(findings[0].message).toContain('"categry"');
    expect(findings[0].message).toContain('declared dimensions: category');
    expect(findings[0].hint).toContain('Did you mean "category"?');
  });

  it('(c) errors on a measure name the dataset does not declare', () => {
    const findings = validateWidgetBindings(chartStack({
      type: 'metric',
      values: ['amount'],
      chartConfig: undefined,
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(WIDGET_MEASURE_UNKNOWN);
    expect(findings[0].message).toContain('declared measures: sum_amount, ticket_count');
    expect(findings[0].hint).toContain('Did you mean "sum_amount"?');
  });

  // [#15463] The three positions below are the WHOLE of what `chart-field-unknown`
  // covers, and all three are WARNING tier: the pinned `@object-ui` revision
  // (`.objectui-sha`) refuses every one of them as a binding, so the authored key
  // is ignored rather than mis-queried. The `error`-tier assertions these four
  // cases used to carry are inverted below — the tier itself is the finding this
  // card changed, so a silent flip back must red here rather than anywhere else.
  it('(d) warns on the issue repro: yAxis.field naming the stale base column', () => {
    const findings = validateWidgetBindings(chartStack({
      chartConfig: {
        type: 'bar',
        xAxis: { field: 'category' },
        yAxis: [{ field: 'amount' }],
      },
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].severity).not.toBe('error');
    expect(findings[0].rule).toBe(CHART_FIELD_UNKNOWN);
    expect(findings[0].where).toContain('spend_by_category');
    expect(findings[0].message).toContain('chartConfig.yAxis[0].field "amount"');
    expect(findings[0].message).toContain('is not a measure of dataset "expense_line_metrics"');
    // The TRUE consequence: the axis `field` is stripped, not queried and missed.
    // [#22161] That it is a silent no-op is `os explain chart-field-unknown`'s
    // (pinned at the foot of this file), not the one-line verdict's.
    expect(findings[0].message).toContain('an authored axis `field` re-points nothing');
    expect(findings[0].message).not.toContain('will not contain');
    // [#22161] One remedy line plus the nearest selected measure; the
    // suppression is the `os explain` entry's.
    expect(findings[0].hint).toBe(
      'Delete the key: `chartConfig.yAxis` is refused on a dataset-bound widget; select the measure BY NAME ' +
        'in the widget\'s values. Did you mean "sum_amount"?',
    );
  });

  it('(d) warns on xAxis.field that is not a dataset dimension', () => {
    const findings = validateWidgetBindings(chartStack({
      chartConfig: {
        type: 'bar',
        xAxis: { field: 'categories' },
        yAxis: [{ field: 'sum_amount' }],
      },
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].severity).not.toBe('error');
    expect(findings[0].rule).toBe(CHART_FIELD_UNKNOWN);
    expect(findings[0].message).toContain('chartConfig.xAxis.field "categories"');
    // The derived binding the renderer keeps is NAMED, so the author can see
    // what the chart is actually plotting.
    expect(findings[0].message).toContain('x-axis stays bound to this widget\'s first dimension (category)');
    expect(findings[0].message).not.toContain('will not contain');
    expect(findings[0].hint).toBe(
      'Delete the key: `chartConfig.xAxis` is refused on a dataset-bound widget, and the x-axis comes from ' +
        'this widget\'s `dimensions`. Did you mean "category"?',
    );
  });

  it('(d) warns on series[].name that resolves to no selected measure', () => {
    const findings = validateWidgetBindings(chartStack({
      chartConfig: {
        type: 'bar',
        series: [{ name: 'value' }],
      },
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].severity).not.toBe('error');
    expect(findings[0].rule).toBe(CHART_FIELD_UNKNOWN);
    expect(findings[0].message).toContain('chartConfig.series[0].name "value"');
    // A series entry is matched BY NAME, so an unmatched entry is dropped
    // WHOLE — its presentation lands on nothing. That is a different sentence
    // from the axis positions, and the difference is the point. [#22161] The
    // BY-NAME mechanism is the `os explain` entry's; the verdict keeps the
    // outcome.
    expect(findings[0].message).toContain('pairs with no series');
    expect(findings[0].message).toContain('lands on nothing');
    expect(findings[0].message).not.toContain('will not contain');
    // The shape sentence now says DELETE rather than describing what the key
    // carried: `chartConfig.series` is refused on a dataset-bound widget
    // (ADR-0021; ruling 2026-09-12), so advice about how to use it correctly
    // would be advice about a document the parse refuses.
    expect(findings[0].hint).toContain('`chartConfig.series` is refused on a dataset-bound widget');
    expect(findings[0].hint).toMatch(/^Delete the key: /);
  });

  it('(d) a declared-but-unselected measure gets the targeted message', () => {
    const findings = validateWidgetBindings(chartStack({
      chartConfig: {
        type: 'bar',
        xAxis: { field: 'category' },
        yAxis: [{ field: 'ticket_count' }],
      },
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].rule).toBe(CHART_FIELD_UNKNOWN);
    expect(findings[0].message).toContain('not selected in the widget\'s values');
    expect(findings[0].message).not.toContain('will not contain');
    expect(findings[0].hint).toBe(
      'Delete the key: `chartConfig.yAxis` is refused on a dataset-bound widget; to plot "ticket_count", add ' +
        'it to the widget\'s values.',
    );
  });

  it('(d) all three refused keys are suppressible per widget (#15463)', () => {
    // Suppressibility is what the tier BUYS, and it is per widget rather than
    // global — pinned on one widget carrying all three positions at once so a
    // half-applied suppression (one position still shouting) reds here.
    const allThree = {
      type: 'bar',
      xAxis: { field: 'categories' },
      yAxis: [{ field: 'amount' }],
      series: [{ name: 'value' }],
    };
    const loud = validateWidgetBindings(chartStack({ chartConfig: allThree }));
    expect(loud.map((f) => f.rule)).toEqual([
      CHART_FIELD_UNKNOWN, CHART_FIELD_UNKNOWN, CHART_FIELD_UNKNOWN,
    ]);
    expect(loud.every((f) => f.severity === 'warning')).toBe(true);
    const quiet = validateWidgetBindings(chartStack({
      chartConfig: allThree,
      suppressWarnings: [CHART_FIELD_UNKNOWN],
    }));
    expect(quiet).toEqual([]);
  });

  it('(d) `chart-config-missing` is WITHDRAWN — a `combo` widget with no chartConfig is silent', () => {
    // It warned, and its hint said "Give each measure its mark — chartConfig:
    // { series: [{ name, type }] }". `chartConfig.series` is now refused on a
    // dataset-bound widget (ADR-0021; maintainer ruling 2026-09-12), so the
    // hint taught metadata the schema rejects. There is no authoring channel
    // for a per-series mark on this face at all, so the advice is withdrawn
    // rather than reworded: a warning nobody can act on is noise.
    expect(validateWidgetBindings(chartStack({ type: 'combo', chartConfig: undefined }))).toEqual([]);
  });

  it('(d) the withdrawn rule ID still exists, so an author\'s suppressWarnings keeps parsing', () => {
    // Compatibility, deliberately pinned: the id is exported and may be named
    // in a stack that predates the withdrawal. Naming it must stay a no-op
    // rather than becoming an unknown-rule error.
    expect(CHART_CONFIG_MISSING).toBe('chart-config-missing');
    expect(validateWidgetBindings(chartStack({
      type: 'combo',
      chartConfig: undefined,
      suppressWarnings: [CHART_CONFIG_MISSING],
    }))).toEqual([]);
  });

  it('(d) non-chart types do not warn on missing chartConfig', () => {
    for (const type of ['metric', 'kpi', 'gauge', 'solid-gauge', 'bullet', 'table', 'pivot']) {
      expect(validateWidgetBindings(chartStack({ type, chartConfig: undefined }))).toHaveLength(0);
    }
  });

  it('(d) [#14436] a chart family whose binding the renderer DERIVES is silent', () => {
    // The over-reach this rule shipped with. `DatasetWidget` derives the axis
    // key from `dimensions[0]` and one series per `values` entry, and refuses an
    // authored `ChartAxis.field` / `ChartSeries.name` — pinned in objectui's
    // `DatasetWidget.chartConfig.test.tsx` by the names quoted in the rule's
    // docblock. So a bar/line/pie with a resolvable selection and no
    // `chartConfig` renders correctly, and a warning on it is a false finding.
    for (const type of ['bar', 'horizontal-bar', 'column', 'line', 'area', 'pie',
      'donut', 'funnel', 'scatter', 'treemap', 'sankey', 'radar']) {
      const findings = validateWidgetBindings(chartStack({ type, chartConfig: undefined }));
      expect(findings, `expected NO finding for chart type '${type}'`).toHaveLength(0);
    }
  });

  it('(d) [#14436] every mark-mixing family is a declared chart type', () => {
    // objectui#2945's lesson, kept as a check rather than as a derivation:
    // membership is a fact about the RENDERER (which families carry their shape
    // in `chartConfig`), which the taxonomy cannot know — but a member that is
    // not a chart type at all is a typo or a retired family, and reds here.
    for (const type of MARK_MIXING_CHART_TYPES) {
      expect(ChartTypeSchema.options, `'${type}' is not a declared chart type`)
        .toContain(type);
    }
  });

  it('(d) [#14436] the SHIPPED `system_overview` chart tiles report nothing', () => {
    // The card's repro, as a fixture rather than a cross-package import: the two
    // Row 3 widgets of `packages/platform-objects/src/apps/dashboards/
    // system_overview.dashboard.ts`, bound to the `sys_audit_log_metrics`
    // dataset from `system.datasets.ts` in the same directory. Copied verbatim
    // (one dimension, one measure, no `chartConfig`) because that is the exact
    // shape the rule used to warn on — the platform's OWN metadata, on the
    // Setup dashboard every customer opens first.
    //
    // Kept as a shape rather than a snapshot: if either widget later gains a
    // `chartConfig` this test still asserts the thing that matters, which is
    // that not declaring one is not a finding.
    const findings = validateWidgetBindings({
      datasets: [{
        name: 'sys_audit_log_metrics',
        label: 'Audit Log Metrics',
        object: 'sys_audit_log',
        dimensions: [
          { name: 'action', label: 'Action', field: 'action', type: 'string' },
          { name: 'user_id', label: 'User', field: 'user_id', type: 'lookup' },
        ],
        measures: [{ name: 'event_count', label: 'Events', aggregate: 'count' }],
      }],
      dashboards: [{
        name: 'system_overview',
        label: 'System Overview',
        widgets: [
          {
            id: 'widget_events_by_type',
            dataset: 'sys_audit_log_metrics', dimensions: ['action'], values: ['event_count'],
            title: 'Audit Events by Action',
            type: 'pie',
            layout: { x: 0, y: 4, w: 6, h: 4 },
          },
          {
            id: 'widget_events_by_user',
            dataset: 'sys_audit_log_metrics', dimensions: ['user_id'], values: ['event_count'],
            title: 'Events by User',
            type: 'bar',
            layout: { x: 6, y: 4, w: 6, h: 4 },
          },
        ],
      }],
    });
    expect(findings).toEqual([]);
  });

  it('(d) [#14436] a combo that DOES declare its per-series marks is clean', () => {
    expect(validateWidgetBindings(chartStack({
      type: 'combo',
      chartConfig: { series: [{ name: 'sum_amount', type: 'line' }] },
    }))).toHaveLength(0);
  });

  it('errors are NOT suppressible via suppressWarnings', () => {
    const findings = validateWidgetBindings(chartStack({
      dataset: 'no_such_dataset',
      suppressWarnings: [WIDGET_DATASET_UNKNOWN],
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
  });

  it('does not double-report a chartConfig field that names an already-errored selection entry', () => {
    const findings = validateWidgetBindings(chartStack({
      values: ['amount'],
      chartConfig: {
        type: 'bar',
        xAxis: { field: 'category' },
        yAxis: [{ field: 'amount' }],
      },
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(WIDGET_MEASURE_UNKNOWN);
  });

  it('a dangling dataset reports once and skips the name checks', () => {
    const findings = validateWidgetBindings(chartStack({
      dataset: 'nope',
      dimensions: ['whatever'],
      values: ['also_whatever'],
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(WIDGET_DATASET_UNKNOWN);
  });
});

describe('validateWidgetBindings (table-count-only, issue #1719)', () => {
  it('warns on the issue repro: count-only table widget without dimensions', () => {
    const warnings = validateWidgetBindings(reproStack());
    expect(warnings).toHaveLength(1);
    expect(warnings[0].severity).toBe('warning');
    expect(warnings[0].rule).toBe(TABLE_COUNT_ONLY);
    expect(warnings[0].where).toContain('expenses_overview_dashboard');
    expect(warnings[0].where).toContain('pending_reports_table');
    expect(warnings[0].path).toBe('dashboards[0].widgets[0]');
    expect(warnings[0].message).toContain('report_count');
    expect(warnings[0].message).toContain('single summary row');
    // [#22161] One remedy line; ADR-0017 and the suppression are the `os
    // explain` entry's (pinned at the foot of this file).
    expect(warnings[0].hint).toBe(
      "List records with an object-bound ListView in app navigation, use a 'metric' widget for the count, " +
        'or add a dimension to group the rows.',
    );
  });

  it('warns for pivot widgets too', () => {
    const warnings = validateWidgetBindings(reproStack({ type: 'pivot' }));
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain("'pivot' widget");
  });

  it('is keyed on the WIDGET binding — selecting the sum measure is clean', () => {
    expect(validateWidgetBindings(reproStack({ values: ['total_amount'] }))).toHaveLength(0);
  });

  it('mixed count + non-count selection is clean', () => {
    expect(validateWidgetBindings(reproStack({ values: ['report_count', 'total_amount'] }))).toHaveLength(0);
  });

  it('declaring a dimension on the widget is clean', () => {
    expect(validateWidgetBindings(reproStack({ dimensions: ['cost_center'] }))).toHaveLength(0);
  });

  it('metric widgets are exactly what a count-only binding wants — clean', () => {
    expect(validateWidgetBindings(reproStack({ type: 'metric' }))).toHaveLength(0);
  });

  it('suppressWarnings opts a deliberate single-row table out', () => {
    expect(validateWidgetBindings(reproStack({ suppressWarnings: [TABLE_COUNT_ONLY] }))).toHaveLength(0);
  });

  it('unrelated suppressWarnings entries do not suppress', () => {
    expect(validateWidgetBindings(reproStack({ suppressWarnings: ['some-other-rule'] }))).toHaveLength(1);
  });

  it('a dangling dataset reference is the cross-reference error, not this rule', () => {
    const findings = validateWidgetBindings(reproStack({ dataset: 'no_such_dataset' }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(WIDGET_DATASET_UNKNOWN);
  });

  it('an unresolvable measure name is the cross-reference error, not this rule', () => {
    const findings = validateWidgetBindings(reproStack({ values: ['no_such_measure'] }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(WIDGET_MEASURE_UNKNOWN);
  });

  it('treats derived measures as non-count even when aggregate says count', () => {
    const stack = reproStack({ values: ['count_ratio'] });
    (stack.datasets[0].measures as Record<string, unknown>[]).push({
      name: 'count_ratio',
      aggregate: 'count',
      derived: { op: 'ratio', of: ['report_count', 'report_count'] },
    });
    expect(validateWidgetBindings(stack)).toHaveLength(0);
  });

  it('count_distinct is a deliberate analytic — clean', () => {
    const stack = reproStack({ values: ['unique_requesters'] });
    (stack.datasets[0].measures as Record<string, unknown>[]).push({
      name: 'unique_requesters',
      aggregate: 'count_distinct',
      field: 'requester',
    });
    expect(validateWidgetBindings(stack)).toHaveLength(0);
  });

  it('handles map-keyed datasets/dashboards collections', () => {
    const arrayForm = reproStack();
    const { name: _dsName, ...dsRest } = arrayForm.datasets[0];
    const { name: _dashName, ...dashRest } = arrayForm.dashboards[0];
    const stack = {
      datasets: { expense_report_metrics: dsRest },
      dashboards: { expenses_overview_dashboard: dashRest },
    };
    const warnings = validateWidgetBindings(stack);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].where).toContain('expenses_overview_dashboard');
  });

  it('is silent on stacks without dashboards or datasets', () => {
    expect(validateWidgetBindings({})).toHaveLength(0);
    expect(validateWidgetBindings({ dashboards: [], datasets: [] })).toHaveLength(0);
  });
});

describe('validateWidgetBindings (measure-aggregate-incoherent — rate aggregation)', () => {
  /** A dataset whose `probability` measure aggregates a percent field. */
  function crmStack(aggregate: string) {
    return {
      objects: [{
        name: 'opportunity',
        fields: [
          { name: 'amount', type: 'currency' },
          { name: 'probability', type: 'percent' },
          { name: 'stage', type: 'select' },
        ],
      }],
      datasets: [{
        name: 'opportunity_ds',
        object: 'opportunity',
        measures: [
          { name: 'count', aggregate: 'count' },
          { name: 'total_amount', aggregate: 'sum', field: 'amount' },
          { name: 'win_probability', aggregate, field: 'probability' },
        ],
        dimensions: [{ name: 'stage', field: 'stage' }],
      }],
    };
  }

  it('warns when a measure SUMs a percentage field', () => {
    const findings = validateWidgetBindings(crmStack('sum'));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].rule).toBe(MEASURE_AGGREGATE_INCOHERENT);
    expect(findings[0].where).toContain('opportunity_ds');
    expect(findings[0].where).toContain('win_probability');
    expect(findings[0].path).toBe('datasets[0].measures[2]');
    expect(findings[0].message).toContain('percent field "probability"');
    expect(findings[0].hint).toMatch(/avg/i);
  });

  it('is clean when the percentage field is AVG’d', () => {
    expect(validateWidgetBindings(crmStack('avg'))).toHaveLength(0);
  });

  it('also flags count_distinct of a percentage field', () => {
    const findings = validateWidgetBindings(crmStack('count_distinct'));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(MEASURE_AGGREGATE_INCOHERENT);
  });

  it('does not flag SUM of a currency/amount field', () => {
    // total_amount sums `amount` (currency) — additive, perfectly fine.
    expect(validateWidgetBindings(crmStack('avg')).filter((f) => f.rule === MEASURE_AGGREGATE_INCOHERENT)).toHaveLength(0);
  });

  it('cannot judge — and never false-positives — without the object field types', () => {
    const stack = crmStack('sum');
    delete (stack as { objects?: unknown }).objects;
    expect(validateWidgetBindings(stack)).toHaveLength(0);
  });
});

describe('validateWidgetBindings — legacy analytics shape (#1878/#1894)', () => {
  const only = (findings: ReturnType<typeof validateWidgetBindings>) =>
    findings.filter((f) => f.rule === WIDGET_LEGACY_ANALYTICS_SHAPE);

  it('warns (not errors) when a dataset-bound widget also carries a legacy key', () => {
    // valueField is dead once the widget is dataset-bound; steer the author off it.
    const findings = only(validateWidgetBindings(reproStack({ valueField: 'total_amount' })));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].message).toContain('`valueField`');
    expect(findings[0].hint).toMatch(/dataset.*dimensions.*values/is);
  });

  it('warns on a legacy pivot widget that has NO dataset (previously skipped silently)', () => {
    const stack = {
      dashboards: [{
        name: 'legacy_dash',
        label: 'Legacy',
        widgets: [{
          id: 'legacy_pivot',
          type: 'pivot',
          object: 'task',
          rowField: 'status',
          columnField: 'priority',
          valueField: 'id',
          aggregation: 'count',
          layout: { x: 0, y: 0, w: 6, h: 4 },
        }],
      }],
    };
    const findings = only(validateWidgetBindings(stack));
    expect(findings).toHaveLength(1);
    // all legacy keys reported in one finding
    expect(findings[0].message).toContain('`rowField`');
    expect(findings[0].message).toContain('`columnField`');
    expect(findings[0].message).toContain('`aggregation`');
  });

  it('does NOT warn on a clean dataset-shaped widget', () => {
    expect(only(validateWidgetBindings(reproStack()))).toHaveLength(0);
  });

  it('is suppressible per widget via suppressWarnings', () => {
    const findings = only(validateWidgetBindings(reproStack({
      categoryField: 'cost_center',
      suppressWarnings: [WIDGET_LEGACY_ANALYTICS_SHAPE],
    })));
    expect(findings).toHaveLength(0);
  });

  // ── error escalation (②): legacy keys as the ONLY data wiring ──

  const legacyOnly = (findings: ReturnType<typeof validateWidgetBindings>) =>
    findings.filter((f) => f.rule === WIDGET_LEGACY_ANALYTICS_UNRENDERABLE);

  it('ERRORS on a legacy chart with no dataset/object/data — it renders nothing', () => {
    const stack = {
      dashboards: [{
        name: 'broken_dash',
        label: 'Broken',
        widgets: [{
          id: 'orphan_chart',
          type: 'bar',
          categoryField: 'status',
          valueField: 'amount',
          aggregate: 'sum',
          layout: { x: 0, y: 0, w: 6, h: 4 },
        }],
      }],
    };
    const findings = legacyOnly(validateWidgetBindings(stack));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].message).toMatch(/renders nothing/i);
  });

  it('does NOT error when an object binding is present (legacy path still renders) — warns instead', () => {
    const stack = {
      dashboards: [{
        name: 'legacy_dash', label: 'Legacy',
        widgets: [{ id: 'obj_pivot', type: 'pivot', object: 'task', rowField: 'status', columnField: 'priority', valueField: 'id', aggregation: 'count', layout: { x: 0, y: 0, w: 6, h: 4 } }],
      }],
    };
    const findings = validateWidgetBindings(stack);
    expect(findings.filter((f) => f.rule === WIDGET_LEGACY_ANALYTICS_UNRENDERABLE)).toHaveLength(0);
    expect(findings.filter((f) => f.rule === WIDGET_LEGACY_ANALYTICS_SHAPE)).toHaveLength(1);
    expect(findings.find((f) => f.rule === WIDGET_LEGACY_ANALYTICS_SHAPE)!.severity).toBe('warning');
  });

  it('the unrenderable error is NOT suppressible', () => {
    const stack = {
      dashboards: [{
        name: 'broken_dash', label: 'Broken',
        widgets: [{ id: 'orphan', type: 'pie', categoryField: 'status', suppressWarnings: [WIDGET_LEGACY_ANALYTICS_UNRENDERABLE], layout: { x: 0, y: 0, w: 6, h: 4 } }],
      }],
    };
    // errors ignore suppressWarnings — a blank widget must not be silenceable
    expect(legacyOnly(validateWidgetBindings(stack))).toHaveLength(1);
  });
});

describe('validateWidgetBindings (dashboard-filter-field-unknown, issue #3365)', () => {
  const only = (findings: ReturnType<typeof validateWidgetBindings>) =>
    findings.filter((f) => f.rule === DASHBOARD_FILTER_FIELD_UNKNOWN);

  /**
   * The #3365 repro: a dashboard `dateRange` bound to `close_date` (which lives
   * only on the opportunity object) inherited by a widget over `crm_account`.
   * `dash` overrides the dashboard tail (dateRange/globalFilters); `widget`
   * overrides the single account widget.
   */
  function stack(dash: Record<string, unknown> = {}, widget: Record<string, unknown> = {}) {
    return {
      objects: [
        { name: 'crm_account', fields: [
          { name: 'name', type: 'text' },
          { name: 'industry', type: 'select' },
          { name: 'renewal_date', type: 'date' },
        ] },
        { name: 'crm_opportunity', fields: [
          { name: 'name', type: 'text' },
          { name: 'close_date', type: 'date' },
        ] },
      ],
      datasets: [
        { name: 'account_metrics', object: 'crm_account',
          dimensions: [{ name: 'industry', field: 'industry' }],
          measures: [{ name: 'account_count', aggregate: 'count' }] },
      ],
      dashboards: [{
        name: 'executive_dashboard',
        label: 'Executive',
        dateRange: { field: 'close_date', defaultRange: 'this_quarter' },
        widgets: [{
          id: 'total_accounts', type: 'metric',
          dataset: 'account_metrics', values: ['account_count'],
          ...widget,
        }],
        ...dash,
      }],
    };
  }

  it('errors on the repro: an inherited dateRange field absent on the widget object', () => {
    const findings = only(validateWidgetBindings(stack()));
    expect(findings).toHaveLength(1);
    const f = findings[0];
    expect(f.severity).toBe('error');
    // names the dashboard, widget, filter, field, and object (acceptance criteria)
    expect(f.where).toContain('executive_dashboard');
    expect(f.where).toContain('total_accounts');
    expect(f.message).toContain('dateRange');
    expect(f.message).toContain('close_date');
    expect(f.message).toContain('crm_account');
    expect(f.hint).toContain('filterBindings: { dateRange: false }');
    expect(f.path).toBe('dashboards[0].widgets[0]');
  });

  it('passes when the widget opts out via filterBindings: { dateRange: false }', () => {
    expect(only(validateWidgetBindings(stack({}, { filterBindings: { dateRange: false } })))).toHaveLength(0);
  });

  it('passes when the widget re-targets to an existing field', () => {
    expect(only(validateWidgetBindings(stack({}, { filterBindings: { dateRange: 'renewal_date' } })))).toHaveLength(0);
  });

  it('errors (explicit wording) when a re-target names a non-existent field', () => {
    const findings = only(validateWidgetBindings(stack({}, { filterBindings: { dateRange: 'closed_date' } })));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('via filterBindings');
    expect(findings[0].message).toContain('closed_date');
  });

  it('passes when the inherited field exists on the object', () => {
    expect(only(validateWidgetBindings(stack({ dateRange: { field: 'renewal_date' } })))).toHaveLength(0);
  });

  it('does not false-positive on the created_at system field (bare dateRange default)', () => {
    // dateRange with no `field` defaults to `created_at`, a registry-injected
    // system field never present in `object.fields`.
    expect(only(validateWidgetBindings(stack({ dateRange: { defaultRange: 'this_month' } })))).toHaveLength(0);
  });

  it('checks globalFilters[] fields too (name defaults to field)', () => {
    const findings = only(validateWidgetBindings(stack({
      dateRange: undefined,
      globalFilters: [{ field: 'region', type: 'select' }],
    })));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('region');
    expect(findings[0].message).toContain('crm_account');
  });

  it('a globalFilter opt-out uses the filter name (custom name honoured)', () => {
    // custom `name` becomes the filterBindings key, not the raw field.
    expect(only(validateWidgetBindings(stack(
      { dateRange: undefined, globalFilters: [{ name: 'sales_region', field: 'region', type: 'select' }] },
      { filterBindings: { sales_region: false } },
    )))).toHaveLength(0);
  });

  it('a targetWidgets allow-list gates the default binding (unlisted widget is unbound)', () => {
    // `region` targets only some_other_widget, so total_accounts never inherits
    // it — even though crm_account has no `region`.
    expect(only(validateWidgetBindings(stack({
      dateRange: undefined,
      globalFilters: [{ field: 'region', type: 'select', targetWidgets: ['some_other_widget'] }],
    })))).toHaveLength(0);
  });

  it('RESOLVES a relationship-path filter field instead of skipping it (#14275)', () => {
    // REWRITTEN, not deleted. This case pinned the branch's
    // `if (field.includes('.')) continue;`, whose comment claimed a dotted path
    // "can't be checked here". That was accurate when nothing in this package
    // could walk hops and became false when `resolveFieldPath` landed
    // (#14267 for #14105); the assertion kept passing precisely because the
    // rule had stopped asking the question. `account` is not a field on
    // `crm_account`, so the head hop is a real miss and is now named as one.
    const findings = only(validateWidgetBindings(stack({ dateRange: { field: 'account.region' } })));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].message).toContain('account.region');
    expect(findings[0].message).toContain('traverses "account"');
    expect(findings[0].message).toContain('crm_account');
  });

  it('cannot judge — and never false-positives — when the object is not in the stack', () => {
    const s = stack();
    delete (s as { objects?: unknown }).objects;
    expect(only(validateWidgetBindings(s))).toHaveLength(0);
  });

  it('the error is NOT suppressible via suppressWarnings', () => {
    const findings = only(validateWidgetBindings(stack({}, {
      suppressWarnings: [DASHBOARD_FILTER_FIELD_UNKNOWN],
    })));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
  });

  it('is silent on dashboards with no dashboard-level filters', () => {
    expect(only(validateWidgetBindings(stack({ dateRange: undefined })))).toHaveLength(0);
  });
});

describe('dashboard-filter-binding-unknown (#27445)', () => {
  const only = (findings: ReturnType<typeof validateWidgetBindings>) =>
    findings.filter((f) => f.rule === DASHBOARD_FILTER_BINDING_UNKNOWN);

  /**
   * The card's probe, on a board that declares both kinds of filter: the
   * built-in `dateRange` and a `globalFilters` entry named `region`. `dash`
   * overrides the dashboard tail; `widget` the single widget.
   */
  function stack(dash: Record<string, unknown> = {}, widget: Record<string, unknown> = {}) {
    return {
      objects: [{ name: 'deal', fields: [
        { name: 'region', type: 'select' },
        { name: 'sales_region', type: 'select' },
        { name: 'signed_at', type: 'date' },
      ] }],
      datasets: [{ name: 'deal_metrics', object: 'deal',
        dimensions: [{ name: 'region', field: 'region' }],
        measures: [{ name: 'deal_count', aggregate: 'count' }] }],
      dashboards: [{
        name: 'deal_board',
        dateRange: { field: 'signed_at' },
        globalFilters: [{ name: 'region', field: 'region', type: 'select' }],
        widgets: [{ id: 'kpi_deals', type: 'metric', dataset: 'deal_metrics', values: ['deal_count'], ...widget }],
        ...dash,
      }],
    };
  }

  it("refuses the card's body: a key naming no declared filter, opt-out spelling", () => {
    const findings = only(validateWidgetBindings(stack({}, { filterBindings: { regoin: false } })));
    expect(findings).toHaveLength(1);
    const f = findings[0];
    expect(f.severity).toBe('error');
    expect(f.path).toBe('dashboards[0].widgets[0].filterBindings.regoin');
    expect(f.message).toBe(
      'widget "kpi_deals" binds `filterBindings.regoin`, but dashboard "deal_board" declares no filter ' +
        'named `regoin` (declared: dateRange, region), so the binding is never read',
    );
    expect(f.hint).toBe('Rename the key to a declared filter name, or delete the entry. Did you mean "region"?');
  });

  it('refuses the re-target spelling too, one finding per unknown key', () => {
    const findings = only(validateWidgetBindings(stack({}, {
      filterBindings: { region: 'sales_region', no_such_filter: 'status', other: false },
    })));
    expect(findings.map((f) => f.path)).toEqual([
      'dashboards[0].widgets[0].filterBindings.no_such_filter',
      'dashboards[0].widgets[0].filterBindings.other',
    ]);
  });

  it('accepts every key that names a declared filter, dateRange included', () => {
    expect(only(validateWidgetBindings(stack({}, {
      filterBindings: { dateRange: false, region: 'sales_region' },
    })))).toEqual([]);
  });

  it('a globalFilter with no `name` is bound by its `field`', () => {
    const findings = validateWidgetBindings(stack(
      { dateRange: undefined, globalFilters: [{ field: 'region', type: 'select' }] },
      { filterBindings: { region: false } },
    ));
    expect(only(findings)).toEqual([]);
  });

  it('a custom `name` replaces the field as the key: binding the raw field is refused', () => {
    const findings = only(validateWidgetBindings(stack(
      { globalFilters: [{ name: 'deal_region', field: 'region', type: 'select' }] },
      { filterBindings: { region: false } },
    )));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('(declared: dateRange, deal_region)');
  });

  it('`dateRange` is valid only on a dashboard that declares one', () => {
    const findings = only(validateWidgetBindings(stack(
      { dateRange: undefined },
      { filterBindings: { dateRange: false } },
    )));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('declares no filter named `dateRange` (declared: region)');
    expect(findings[0].hint).toBe('Declare `dateRange` on the dashboard, or delete the `dateRange` entry.');
  });

  it('a `globalFilters` entry named `dateRange` declares the name on a dashboard without `dateRange`', () => {
    const findings = only(validateWidgetBindings(stack(
      { dateRange: undefined, globalFilters: [{ name: 'dateRange', field: 'signed_at', type: 'date' }] },
      { filterBindings: { dateRange: false } },
    )));
    expect(findings).toEqual([]);
  });

  it('a dashboard with no filters at all refuses every key and says so', () => {
    const findings = only(validateWidgetBindings(stack(
      { dateRange: undefined, globalFilters: undefined },
      { filterBindings: { region: false } },
    )));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('declares no filters, so the binding is never read');
    expect(findings[0].hint).toBe("Declare the filter in the dashboard's `globalFilters`, or delete the entry.");
  });

  it('is judged even when the widget binds no dataset, and is not suppressible', () => {
    const findings = only(validateWidgetBindings(stack({}, {
      dataset: undefined,
      filterBindings: { regoin: false },
      suppressWarnings: [DASHBOARD_FILTER_BINDING_UNKNOWN],
    })));
    expect(findings).toHaveLength(1);
  });

  it('is silent on a widget with no filterBindings', () => {
    expect(only(validateWidgetBindings(stack()))).toEqual([]);
  });

  for (const command of ['validate', 'build'] as const) {
    it(`gates \`${command}\``, () => {
      const { errors } = splitBySeverity(runAuthoringRules(command, {
        normalized: stack({}, { filterBindings: { regoin: false } }),
      }));
      expect(errors.map((f) => f.rule)).toContain(DASHBOARD_FILTER_BINDING_UNKNOWN);
    });
  }

  it('has an `os explain` entry naming the reserved key and the fix', () => {
    const text = explainRule(DASHBOARD_FILTER_BINDING_UNKNOWN)!.paragraphs.join('\n');
    expect(text).toContain('`dateRange`');
    expect(text).toContain('`field` when `name` is omitted');
    expect(text).toContain('never read');
  });
});

describe('validateWidgetBindings (dashboard-filter-field-unprovisioned, issue #8340)', () => {
  const only = (findings: ReturnType<typeof validateWidgetBindings>) =>
    findings.filter((f) => f.rule === DASHBOARD_FILTER_FIELD_UNPROVISIONED);
  const unknownOnly = (findings: ReturnType<typeof validateWidgetBindings>) =>
    findings.filter((f) => f.rule === DASHBOARD_FILTER_FIELD_UNKNOWN);

  /**
   * The #8340 repro: a dashboard filter on `owner_id` — a registry-injected
   * system column, so #3365's existence error rightly stays silent — over a
   * dataset bound to an ADR-0015 `external` object, where the platform
   * registers the anchor and provisions no storage for it.
   *
   * `objectExtra` mutates the object (drop `external`, declare the column) so
   * each half of the derivation can be broken independently.
   */
  function stack(
    dash: Record<string, unknown> = {},
    widget: Record<string, unknown> = {},
    objectExtra: Record<string, unknown> = {},
  ) {
    return {
      objects: [
        {
          name: 'ext_customer',
          external: { remoteName: 'customers' },
          fields: [{ name: 'email', type: 'text' }, { name: 'signed_up_on', type: 'date' }],
          ...objectExtra,
        },
      ],
      datasets: [
        { name: 'customer_metrics', object: 'ext_customer',
          dimensions: [{ name: 'email', field: 'email' }],
          measures: [{ name: 'customer_count', aggregate: 'count' }] },
      ],
      dashboards: [{
        name: 'federation_dashboard',
        label: 'Federation',
        globalFilters: [{ field: 'owner_id', type: 'select' }],
        widgets: [{
          id: 'total_customers', type: 'metric',
          dataset: 'customer_metrics', values: ['customer_count'],
          ...widget,
        }],
        ...dash,
      }],
    };
  }

  it('warns on the repro: an inherited filter over an unprovisioned injected anchor', () => {
    const findings = only(validateWidgetBindings(stack()));
    expect(findings).toHaveLength(1);
    const f = findings[0];
    expect(f.severity).toBe('warning');
    expect(f.where).toContain('federation_dashboard');
    expect(f.where).toContain('total_customers');
    expect(f.message).toContain('owner_id');
    expect(f.message).toContain("external object 'ext_customer'");
    expect(f.message).toContain('injected column with no storage');
    // [#22161] The SQLite constant-false degradation is the `os explain` entry's.
    expect(f.message).toContain('the widget renders empty');
    // [#22161] The shared one-line anchor fix.
    expect(f.hint).toBe(
      "If the remote table carries 'owner_id', declare it in ext_customer's own fields (mapped through " +
        'columnMap); otherwise drop the reference or opt the object out of the injection',
    );
    expect(f.path).toBe('dashboards[0].widgets[0]');
    // The existence rule is UNCHANGED — the name still resolves.
    expect(unknownOnly(validateWidgetBindings(stack()))).toHaveLength(0);
  });

  it('is silent on the local twin — platform storage is real (mutation: drop `external`)', () => {
    // Break the ADR-0015 half of the derivation: the same filter over a
    // platform-stored object has a real `owner_id` column behind it.
    const local = stack({}, {}, { external: undefined });
    expect(only(validateWidgetBindings(local))).toHaveLength(0);
    expect(unknownOnly(validateWidgetBindings(local))).toHaveLength(0);
  });

  it('is silent when the author DECLARES the column — it maps a remote column they vouch for', () => {
    // #7859's security direction, and the second half of the derivation.
    const declared = stack({}, {}, {
      fields: [{ name: 'email', type: 'text' }, { name: 'owner_id', type: 'text' }],
    });
    expect(only(validateWidgetBindings(declared))).toHaveLength(0);
  });

  it('is silent on an ordinary declared field of the same external object', () => {
    expect(only(validateWidgetBindings(stack({
      globalFilters: [{ field: 'signed_up_on', type: 'date' }],
    })))).toHaveLength(0);
  });

  it('warns with the explicit wording when filterBindings re-targets onto an anchor', () => {
    const findings = only(validateWidgetBindings(stack(
      // A `select` filter: a `date` one re-targeted onto this lookup anchor is
      // refused outright (a date filter bound to a field that holds no date).
      { globalFilters: [{ name: 'owner', field: 'signed_up_on', type: 'select' }] },
      { filterBindings: { owner: 'created_by' } },
    )));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('via filterBindings');
    expect(findings[0].message).toContain('created_by');
  });

  it('is silent when the widget opts the filter out entirely', () => {
    expect(only(validateWidgetBindings(stack(
      { globalFilters: [{ name: 'owner_id', field: 'owner_id', type: 'select' }] },
      { filterBindings: { owner_id: false } },
    )))).toHaveLength(0);
  });

  it('IS suppressible — it is advice, not a broken query', () => {
    expect(only(validateWidgetBindings(stack({}, {
      suppressWarnings: [DASHBOARD_FILTER_FIELD_UNPROVISIONED],
    })))).toHaveLength(0);
  });

  it('cannot judge — and never false-positives — when the object is not in the stack', () => {
    const s = stack();
    delete (s as { objects?: unknown }).objects;
    expect(only(validateWidgetBindings(s))).toHaveLength(0);
  });

  it('[#14275] the anchor is looked up on the object the LEAF landed on, not the base', () => {
    // The #8340 question now rides the migrated branch, so it travels with the
    // verdict: a DOTTED filter path ending on an ADR-0015 external object is
    // answered, which the pre-#14275 branch could not do at all (it skipped
    // every dotted field before reaching the provenance test).
    const federated = {
      objects: [
        {
          name: 'crm_order',
          fields: [
            { name: 'total', type: 'number' },
            { name: 'customer', type: 'lookup', reference: 'ext_customer' },
          ],
        },
        {
          name: 'ext_customer',
          external: { remoteName: 'customers' },
          fields: [{ name: 'email', type: 'text' }],
        },
      ],
      datasets: [{
        name: 'order_metrics', object: 'crm_order', include: ['customer'],
        measures: [{ name: 'order_count', aggregate: 'count' }],
      }],
      dashboards: [{
        name: 'orders', label: 'Orders',
        globalFilters: [{ field: 'customer.owner_id', type: 'select' }],
        widgets: [{ id: 'total_orders', type: 'metric', dataset: 'order_metrics', values: ['order_count'] }],
      }],
    };
    const findings = only(validateWidgetBindings(federated));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    // The cause names ext_customer — the LEAF's object — not crm_order.
    expect(findings[0].message).toContain("external object 'ext_customer'");
    expect(findings[0].message).not.toContain('crm_order');
    expect(unknownOnly(validateWidgetBindings(federated))).toHaveLength(0);
  });
});

// ── [#14275] The DASHBOARD-level filter, on the object-graph seam ────────────

/**
 * The card's repro shape: a dashboard `dateRange` re-targeted onto a
 * relationship path (`account.signed_at`), broadcast into a widget whose
 * dataset joins `account`. Every knob the two gaps turn is exposed:
 * `dash`/`widget` for the binding, `datasetOverrides` for the `include` clause,
 * `objectOverrides` for the per-object injected set.
 */
function dashboardDottedStack(
  dash: Record<string, unknown> = {},
  widget: Record<string, unknown> = {},
  datasetOverrides: Record<string, unknown> = {},
  objectOverrides: Record<string, unknown> = {},
) {
  return {
    objects: [
      {
        name: 'crm_deal',
        fields: [
          { name: 'stage', type: 'select' },
          { name: 'amount', type: 'number' },
          { name: 'account', type: 'lookup', reference: 'crm_account' },
        ],
        ...objectOverrides,
      },
      {
        name: 'crm_account',
        fields: [
          { name: 'name', type: 'text' },
          { name: 'signed_at', type: 'date' },
        ],
      },
    ],
    datasets: [{
      name: 'deal_metrics',
      object: 'crm_deal',
      include: ['account'],
      dimensions: [{ name: 'stage', field: 'stage' }],
      measures: [{ name: 'deal_count', aggregate: 'count' }],
      ...datasetOverrides,
    }],
    dashboards: [{
      name: 'pipeline_health',
      label: 'Pipeline',
      dateRange: { field: 'account.signed_at', defaultRange: 'this_quarter' },
      widgets: [{
        id: 'open_deals', type: 'metric',
        dataset: 'deal_metrics', values: ['deal_count'],
        ...widget,
      }],
      ...dash,
    }],
  };
}

describe('dashboard-filter-field-unknown — gap 1: dotted paths are resolved (#14275)', () => {
  const unknown = (fs: ReturnType<typeof validateWidgetBindings>) =>
    fs.filter((f) => f.rule === DASHBOARD_FILTER_FIELD_UNKNOWN);

  it('is silent on the clean shape — a dotted path through a declared include', () => {
    expect(validateWidgetBindings(dashboardDottedStack())).toEqual([]);
  });

  it('errors when a HOP names nothing on the bound object', () => {
    const findings = unknown(validateWidgetBindings(
      dashboardDottedStack({ dateRange: { field: 'accont.signed_at' } }),
    ));
    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.severity).toBe('error');
    // Names the dashboard, the widget, the filter, the path and WHICH hop failed.
    expect(f.where).toBe('dashboard "pipeline_health" › widget "open_deals"');
    expect(f.message).toContain('dateRange');
    expect(f.message).toContain('traverses "accont"');
    expect(f.message).toContain('crm_deal');
    expect(f.message).toContain('Did you mean "account"?');
    expect(f.path).toBe('dashboards[0].widgets[0]');
  });

  it('errors when the LEAF names nothing on the object the hop landed on', () => {
    const findings = unknown(validateWidgetBindings(
      dashboardDottedStack({ dateRange: { field: 'account.signd_at' } }),
    ));
    expect(findings).toHaveLength(1);
    // The verdict travelled: the miss is reported against crm_ACCOUNT, the
    // object the leaf lives on, not against the dataset's base object.
    expect(findings[0].message).toContain('crm_account');
    // [#22161] The nearest field is the verdict's "Did you mean"; the hint is
    // the remedy alone, with no field list.
    expect(findings[0].message).toContain('Did you mean "signed_at"?');
    expect(findings[0].hint).toBe(
      "Point filterBindings: { dateRange: '<field>' } at a path that resolves on `crm_deal`, or opt out with " +
        'filterBindings: { dateRange: false }.',
    );
  });

  it('errors when a hop is not a relationship at all', () => {
    const findings = unknown(validateWidgetBindings(
      dashboardDottedStack({ dateRange: { field: 'amount.total' } }),
    ));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('not a relationship');
  });

  it('carries the explicit wording when filterBindings re-targets onto a bad path', () => {
    const findings = unknown(validateWidgetBindings(dashboardDottedStack(
      {},
      { filterBindings: { dateRange: 'accont.signed_at' } },
    )));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('via filterBindings');
    expect(findings[0].message).toContain('accont.signed_at');
  });

  it('is silent when the widget opts a bad dotted filter out entirely', () => {
    expect(validateWidgetBindings(dashboardDottedStack(
      { dateRange: { field: 'accont.signed_at' } },
      { filterBindings: { dateRange: false } },
    ))).toEqual([]);
  });

  it('takes the injected-hop skip — a path THROUGH a registry column is unknowable', () => {
    // `owner_id` is injected and IS a lookup at the registry, but its target is
    // registry-owned and invisible here. Reporting it would be the false
    // positive skip 3 exists to prevent (ADR-0072 D1).
    expect(validateWidgetBindings(
      dashboardDottedStack({ dateRange: { field: 'owner_id.name' } }),
    )).toEqual([]);
  });

  it('takes skip 2 — an object with no readable field map is never reported', () => {
    const s = dashboardDottedStack({ dateRange: { field: 'accont.signed_at' } });
    delete (s.objects[0] as { fields?: unknown }).fields;
    expect(unknown(validateWidgetBindings(s))).toHaveLength(0);
  });
});

describe('dashboard-filter-field-not-included — the include clause (#14275)', () => {
  const notIncluded = (fs: ReturnType<typeof validateWidgetBindings>) =>
    fs.filter((f) => f.rule === DASHBOARD_FILTER_FIELD_NOT_INCLUDED);

  it('errors when a RESOLVABLE dotted path traverses an undeclared relationship', () => {
    const findings = notIncluded(validateWidgetBindings(
      dashboardDottedStack({}, {}, { include: [] }),
    ));
    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.severity).toBe('error');
    expect(f.message).toContain('account');
    expect(f.message).toContain('deal_metrics');
    // The consequence that makes this a p2 rather than the widget-level twin:
    // the filter reaches every widget on the board.
    expect(f.message).toContain('the whole board renders empty');
    // [#22161] The remedy alone: the declared include paths are not echoed.
    expect(f.hint).toBe(
      'Add "account" to dataset "deal_metrics"\'s include, filter on a field of "crm_deal" itself, or opt out ' +
        'with filterBindings: { dateRange: false }.',
    );
  });

  it('is silent for a bare base column — it needs no join', () => {
    expect(notIncluded(validateWidgetBindings(
      dashboardDottedStack({ dateRange: { field: 'stage' } }, {}, { include: [] }),
    ))).toHaveLength(0);
  });

  it('does not double-report: an unresolvable path yields the existence finding only', () => {
    const all = validateWidgetBindings(
      dashboardDottedStack({ dateRange: { field: 'account.signd_at' } }, {}, { include: [] }),
    );
    expect(all.filter((f) => f.rule === DASHBOARD_FILTER_FIELD_UNKNOWN)).toHaveLength(1);
    expect(notIncluded(all)).toHaveLength(0);
  });

  it('honours the implicit-prefix rule — declaring "a.b" includes "a"', () => {
    expect(notIncluded(validateWidgetBindings(
      dashboardDottedStack({}, {}, { include: ['account.owner'] }),
    ))).toHaveLength(0);
  });

  it('is NOT suppressible — it describes a query the analytics service cannot satisfy', () => {
    expect(notIncluded(validateWidgetBindings(dashboardDottedStack(
      {}, { suppressWarnings: [DASHBOARD_FILTER_FIELD_NOT_INCLUDED] }, { include: [] },
    )))).toHaveLength(1);
  });
});

describe('dashboard-filter-field-unknown — gap 2: the PER-OBJECT injected set (#14275)', () => {
  const unknown = (fs: ReturnType<typeof validateWidgetBindings>) =>
    fs.filter((f) => f.rule === DASHBOARD_FILTER_FIELD_UNKNOWN);

  /** A bare `owner_id` dashboard filter, on the object knob that decides it. */
  const ownerFilter = (objectOverrides: Record<string, unknown>) =>
    dashboardDottedStack({ dateRange: undefined, globalFilters: [{ field: 'owner_id', type: 'select' }] },
      {}, {}, objectOverrides);

  it("reports owner_id on an `ownership: 'none'` object — the union answered this resolvable", () => {
    // The card's gap 2, stated as its consequence: the platform injects NO
    // `owner_id` here, so the broadcast filter emits `WHERE owner_id = …`
    // against a table without that column. The object-independent
    // `SYSTEM_FIELDS` union said "could be a system column anywhere" and the
    // rule stayed silent; `injectedColumnsFor` answers per object.
    const findings = unknown(validateWidgetBindings(ownerFilter({ ownership: 'none' })));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].message).toContain('owner_id');
    expect(findings[0].message).toContain('crm_deal');
  });

  it('stays silent on the twin where the platform DOES inject it (mutation: drop `ownership`)', () => {
    // Breaks the other half of the derivation — without it the test above
    // would pass for a rule that simply flags every injected column.
    expect(unknown(validateWidgetBindings(ownerFilter({})))).toHaveLength(0);
  });

  it("reports created_at on an object that opts out of the audit family", () => {
    // The same gap on the built-in date range's DEFAULT field: a bare
    // `dateRange` lands on `created_at`, which `systemFields: { audit: false }`
    // withholds.
    const s = dashboardDottedStack(
      { dateRange: { defaultRange: 'this_month' } }, {}, {},
      { systemFields: { audit: false } },
    );
    const findings = unknown(validateWidgetBindings(s));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('created_at');
  });

  it('stays silent on the same bare dateRange where the audit family IS injected', () => {
    expect(unknown(validateWidgetBindings(
      dashboardDottedStack({ dateRange: { defaultRange: 'this_month' } }),
    ))).toHaveLength(0);
  });
});

/**
 * [#14275] Both new answers gate `validate` AND `build`, pinned end-to-end
 * rather than inferred from the registry entry — `validateWidgetBindings` is
 * `commands: ALL`, and nothing else in this file would notice if that were
 * narrowed later. The dotted existence miss and the include miss are both
 * error-tier, so they also join the #7529 runtime publish gate as members of
 * the same "this board cannot render" reference-integrity class.
 */
describe('#14275 acceptance — the migrated branch gates `validate` AND `build`', () => {
  const missing = dashboardDottedStack({ dateRange: { field: 'accont.signed_at' } });
  const unjoined = dashboardDottedStack({}, {}, { include: [] });

  for (const command of ['validate', 'build'] as const) {
    it(`a dotted dashboard filter that does not resolve fails \`${command}\``, () => {
      const { errors } = splitBySeverity(runAuthoringRules(command, { normalized: missing }));
      expect(errors.map((f) => f.rule)).toContain(DASHBOARD_FILTER_FIELD_UNKNOWN);
    });

    it(`a resolvable-but-unjoined dotted dashboard filter fails \`${command}\``, () => {
      const { errors } = splitBySeverity(runAuthoringRules(command, { normalized: unjoined }));
      expect(errors.map((f) => f.rule)).toContain(DASHBOARD_FILTER_FIELD_NOT_INCLUDED);
    });

    it(`the clean shape passes \`${command}\``, () => {
      const { errors } = splitBySeverity(runAuthoringRules(command, { normalized: dashboardDottedStack() }));
      const mine = errors.filter((f) => [
        DASHBOARD_FILTER_FIELD_UNKNOWN, DASHBOARD_FILTER_FIELD_NOT_INCLUDED,
      ].includes(f.rule));
      expect(mine).toEqual([]);
    });
  }
});

// ── [#14148] The widget's OWN filter keys and options.sortBy ─────────────────

/**
 * The card's measured shape, reduced: a widget bound to a dataset over
 * `duly_task`, carrying its own presentation-scope `filter` and an
 * `options.sortBy`. The dataset joins `owner` so the include clause has both a
 * declared and an undeclared prefix to exercise.
 */
function widgetOwnStack(
  widgetOverrides: Record<string, unknown> = {},
  datasetOverrides: Record<string, unknown> = {},
) {
  return {
    objects: [
      {
        name: 'duly_task',
        fields: [
          { name: 'subject', type: 'text' },
          { name: 'due_date', type: 'date' },
          { name: 'business_unit', type: 'select' },
          { name: 'owner', type: 'lookup', reference: 'duly_user' },
          { name: 'estimate', type: 'number' },
        ],
      },
      {
        name: 'duly_user',
        fields: [
          { name: 'name', type: 'text' },
          { name: 'region', type: 'select' },
        ],
      },
    ],
    datasets: [{
      name: 'duly_workload',
      object: 'duly_task',
      include: ['owner'],
      dimensions: [{ name: 'business_unit', field: 'business_unit' }],
      measures: [
        { name: 'untouched_over_14d', aggregate: 'count' },
        { name: 'total_estimate', aggregate: 'sum', field: 'estimate' },
      ],
      ...datasetOverrides,
    }],
    dashboards: [{
      name: 'duly_duty_health',
      widgets: [{
        id: 'not_moving_14d',
        type: 'table',
        dataset: 'duly_workload',
        dimensions: ['business_unit'],
        values: ['untouched_over_14d'],
        ...widgetOverrides,
      }],
    }],
  };
}

const idsOf = <T extends { rule: string }>(fs: T[], rule: string): T[] =>
  fs.filter((f) => f.rule === rule);

describe('widget-filter-field-unknown (#14148 limb A)', () => {
  it('errors on the card\'s repro — a widget filter key that is not a column', () => {
    const findings = idsOf(
      validateWidgetBindings(widgetOwnStack({
        filter: { due_daet: { $gte: '{today}', $lte: '{14_days_from_now}' } },
      })),
      WIDGET_FILTER_FIELD_UNKNOWN,
    );
    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.severity).toBe('error');
    // Names dashboard, widget, key and object — the card's acceptance criterion.
    expect(f.where).toBe('dashboard "duly_duty_health" › widget "not_moving_14d"');
    expect(f.message).toContain('due_daet');
    expect(f.message).toContain('duly_task');
    expect(f.path).toBe('dashboards[0].widgets[0].filter.due_daet');
    // The "did you mean" is the verdict's; [#22161] the hint is the remedy
    // alone, and the object's field list is no longer echoed.
    expect(f.message).toContain('Did you mean "due_date"?');
    expect(f.hint).toBe(
      'Filter on a field of "duly_task" (dataset "duly_workload"), a dimension of that dataset, or a relationship ' +
        'path whose prefix its `include` declares.',
    );
    expect(f.hint).not.toContain('business_unit');
  });

  it('is silent on the clean shape — a real column', () => {
    expect(idsOf(
      validateWidgetBindings(widgetOwnStack({
        filter: { due_date: { $gte: '{today}' } },
      })),
      WIDGET_FILTER_FIELD_UNKNOWN,
    )).toHaveLength(0);
  });

  it('descends $and / $or / $not rather than reading only top-level keys', () => {
    const findings = idsOf(
      validateWidgetBindings(widgetOwnStack({
        filter: { $and: [{ due_date: { $lte: '{today}' } }, { $not: { bogus_column: 1 } }] },
      })),
      WIDGET_FILTER_FIELD_UNKNOWN,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('bogus_column');
  });

  it('judges the `{ field, operator }` rule shape and the `[field, op, value]` triple too', () => {
    expect(idsOf(
      validateWidgetBindings(widgetOwnStack({
        filter: { field: 'no_such_col', operator: 'equals', value: 1 },
      })),
      WIDGET_FILTER_FIELD_UNKNOWN,
    )).toHaveLength(1);
    expect(idsOf(
      validateWidgetBindings(widgetOwnStack({ filter: ['no_such_col', '=', 1] })),
      WIDGET_FILTER_FIELD_UNKNOWN,
    )).toHaveLength(1);
  });

  it('RESOLVES a dotted path through a declared include — the sub-question, answered', () => {
    // `owner` is declared in include and `region` is a real column on duly_user.
    expect(idsOf(
      validateWidgetBindings(widgetOwnStack({ filter: { 'owner.region': 'emea' } })),
      WIDGET_FILTER_FIELD_UNKNOWN,
    )).toHaveLength(0);
    // ...and a dangling leaf on the joined object is caught, not skipped.
    const findings = idsOf(
      validateWidgetBindings(widgetOwnStack({ filter: { 'owner.regionn': 'emea' } })),
      WIDGET_FILTER_FIELD_UNKNOWN,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('duly_user');
  });

  it('reads a nested condition object as one dotted position, not a bare leaf', () => {
    expect(idsOf(
      validateWidgetBindings(widgetOwnStack({ filter: { owner: { region: { $eq: 'emea' } } } })),
      WIDGET_FILTER_FIELD_UNKNOWN,
    )).toHaveLength(0);
  });

  it('errors when a hop is not a relationship at all', () => {
    const findings = idsOf(
      validateWidgetBindings(widgetOwnStack({ filter: { 'estimate.total': 1 } })),
      WIDGET_FILTER_FIELD_UNKNOWN,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('not a relationship');
  });

  it('takes skip 1 — an object this stack does not define is never reported', () => {
    const s = widgetOwnStack({ filter: { due_daet: 1 } });
    s.objects = s.objects.filter((o) => o.name !== 'duly_task');
    expect(idsOf(validateWidgetBindings(s), WIDGET_FILTER_FIELD_UNKNOWN)).toHaveLength(0);
  });

  it('takes skip 2 — an object with no readable field map is never reported', () => {
    const s = widgetOwnStack({ filter: { due_daet: 1 } });
    delete (s.objects[0] as { fields?: unknown }).fields;
    expect(idsOf(validateWidgetBindings(s), WIDGET_FILTER_FIELD_UNKNOWN)).toHaveLength(0);
  });

  it('takes skip 3 — a registry-injected system column resolves', () => {
    expect(idsOf(
      validateWidgetBindings(widgetOwnStack({ filter: { created_at: { $gte: '{today}' } } })),
      WIDGET_FILTER_FIELD_UNKNOWN,
    )).toHaveLength(0);
  });
});

// [#30006] One accept set for a bare key, shared with `report-filter-field-unknown`:
// a field, then a dimension of the dataset; a measure is refused with its own
// message. The dimension `state` is named APART from the field it reads, so
// "a dimension key is accepted" is a different fact from "a field key is".
describe('widget-filter-field-unknown — dataset dimensions and measures (#30006)', () => {
  const ds = {
    dimensions: [{ name: 'state', field: 'business_unit' }],
    measures: [
      { name: 'untouched_over_14d', aggregate: 'count' },
      { name: 'total_estimate', aggregate: 'sum', field: 'estimate' },
      { name: 'estimate', aggregate: 'avg', field: 'estimate' },
      { name: 'estimate_per_task', derived: { op: 'ratio', of: ['total_estimate', 'untouched_over_14d'] } },
    ],
  };
  const judge = (filter: unknown) =>
    idsOf(validateWidgetBindings(widgetOwnStack({ filter }, ds)), WIDGET_FILTER_FIELD_UNKNOWN);

  it('accepts a bare key naming a dimension of the dataset, under `$` combinators too', () => {
    expect(judge({ state: 'emea' })).toEqual([]);
    expect(judge({ $or: [{ state: 'emea' }, { $not: { state: 'apac' } }] })).toEqual([]);
  });

  it('refuses a key naming a measure, with the measure message and its column as the fix', () => {
    const findings = judge({ total_estimate: { $gt: 100 } });
    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.severity).toBe('error');
    expect(f.path).toBe('dashboards[0].widgets[0].filter.total_estimate');
    expect(f.message).toContain('names a measure of dataset "duly_workload"');
    expect(f.message).toContain('"estimate"');
    expect(f.message).not.toContain('Did you mean');
    expect(f.hint).toContain('key the filter by the field "estimate"');
  });

  it('refuses a count and a derived measure, which read no single column', () => {
    for (const key of ['untouched_over_14d', 'estimate_per_task']) {
      const [f, ...rest] = judge({ [key]: { $gt: 1 } });
      expect(rest, key).toEqual([]);
      expect(f.message, key).toContain('reads no single column');
      expect(f.hint, key).toContain('a dimension of the dataset');
    }
  });

  it('a measure sharing a field\'s name is the field: accepted, as the dataset door binds it', () => {
    expect(judge({ estimate: { $gt: 3 } })).toEqual([]);
  });

  it('CONTROL — an unknown bare key and a dotted dimension-shaped key are still refused as unknown', () => {
    const findings = judge({ $and: [{ no_such_key: 1 }, { 'owner.state': 'x' }] });
    expect(findings.map((f) => f.path)).toEqual([
      'dashboards[0].widgets[0].filter.$and[0].no_such_key',
      'dashboards[0].widgets[0].filter.$and[1].owner.state',
    ]);
    expect(findings.every((f) => !f.message.includes('names a measure'))).toBe(true);
  });
});

describe('widget-filter-field-not-included (#14148 limb A, the include clause)', () => {
  it('errors when a resolvable dotted key traverses an UNDECLARED relationship', () => {
    const findings = idsOf(
      validateWidgetBindings(widgetOwnStack(
        { filter: { 'owner.region': 'emea' } },
        { include: [] },
      )),
      WIDGET_FILTER_FIELD_NOT_INCLUDED,
    );
    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.severity).toBe('error');
    expect(f.message).toContain('owner');
    expect(f.message).toContain('duly_workload');
    expect(f.hint).toContain('(none)');
  });

  it('is silent for a bare base column — it needs no join', () => {
    expect(idsOf(
      validateWidgetBindings(widgetOwnStack({ filter: { due_date: 1 } }, { include: [] })),
      WIDGET_FILTER_FIELD_NOT_INCLUDED,
    )).toHaveLength(0);
  });

  it('does not double-report: an unresolvable key yields the existence finding only', () => {
    const all = validateWidgetBindings(widgetOwnStack(
      { filter: { 'owner.regionn': 'emea' } },
      { include: [] },
    ));
    expect(idsOf(all, WIDGET_FILTER_FIELD_UNKNOWN)).toHaveLength(1);
    expect(idsOf(all, WIDGET_FILTER_FIELD_NOT_INCLUDED)).toHaveLength(0);
  });
});

describe('widget-sortby-unselected (#14148 limb B)', () => {
  it('errors on the card\'s repro — sortBy names nothing the widget selects', () => {
    const findings = idsOf(
      validateWidgetBindings(widgetOwnStack({
        options: { sortBy: 'not_selected', sortOrder: 'asc' },
      })),
      WIDGET_SORTBY_UNSELECTED,
    );
    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.severity).toBe('error');
    expect(f.where).toBe('dashboard "duly_duty_health" › widget "not_moving_14d"');
    expect(f.path).toBe('dashboards[0].widgets[0].options.sortBy');
    expect(f.message).toContain('not_selected');
    // Lists what the widget DOES select — the card's acceptance criterion.
    expect(f.message).toContain('business_unit');
    expect(f.message).toContain('untouched_over_14d');
  });

  it('is silent when sortBy names a selected dimension', () => {
    expect(idsOf(
      validateWidgetBindings(widgetOwnStack({ options: { sortBy: 'business_unit' } })),
      WIDGET_SORTBY_UNSELECTED,
    )).toHaveLength(0);
  });

  it('is silent when sortBy names a selected measure', () => {
    expect(idsOf(
      validateWidgetBindings(widgetOwnStack({ options: { sortBy: 'untouched_over_14d' } })),
      WIDGET_SORTBY_UNSELECTED,
    )).toHaveLength(0);
  });

  it('is silent when there is no sortBy at all', () => {
    expect(idsOf(
      validateWidgetBindings(widgetOwnStack({ options: { limit: 10 } })),
      WIDGET_SORTBY_UNSELECTED,
    )).toHaveLength(0);
  });

  it('names the declared-but-unselected case apart — the fix is a selection, not a spelling', () => {
    const findings = idsOf(
      validateWidgetBindings(widgetOwnStack({ options: { sortBy: 'total_estimate' } })),
      WIDGET_SORTBY_UNSELECTED,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('is declared by dataset "duly_workload" but is not');
    expect(findings[0].hint).toContain("this widget's values");
  });

  it('does not double-report a dimension entry that rule (b) already errored on', () => {
    const all = validateWidgetBindings(widgetOwnStack({
      dimensions: ['business_unitt'],
      options: { sortBy: 'business_unitt' },
    }));
    expect(idsOf(all, WIDGET_DIMENSION_UNKNOWN)).toHaveLength(1);
    expect(idsOf(all, WIDGET_SORTBY_UNSELECTED)).toHaveLength(0);
  });
});

/**
 * [#14148] The card's binding acceptance criterion, pinned end-to-end rather
 * than inferred from the registry entry: BOTH limbs must fail `validate` AND
 * `build`. `build` is the publish gate and is where these currently ship, so a
 * validate-only fix was explicitly not acceptable — and nothing else in this
 * file would notice if the entry's `commands` were narrowed later.
 */
describe('#14148 acceptance — both limbs gate `validate` AND `build`', () => {
  const limbA = widgetOwnStack({ filter: { due_daet: { $gte: '{today}' } } });
  const limbB = widgetOwnStack({ options: { sortBy: 'not_selected', sortOrder: 'asc' } });

  for (const command of ['validate', 'build'] as const) {
    it(`limb A (widget filter key) fails \`${command}\``, () => {
      const { errors } = splitBySeverity(runAuthoringRules(command, { normalized: limbA }));
      expect(errors.map((f) => f.rule)).toContain(WIDGET_FILTER_FIELD_UNKNOWN);
    });

    it(`limb B (options.sortBy) fails \`${command}\``, () => {
      const { errors } = splitBySeverity(runAuthoringRules(command, { normalized: limbB }));
      expect(errors.map((f) => f.rule)).toContain(WIDGET_SORTBY_UNSELECTED);
    });

    it(`the clean shape passes \`${command}\` on both limbs`, () => {
      const clean = widgetOwnStack({
        filter: { due_date: { $gte: '{today}' }, 'owner.region': 'emea' },
        options: { sortBy: 'business_unit', sortOrder: 'asc' },
      });
      const { errors } = splitBySeverity(runAuthoringRules(command, { normalized: clean }));
      const mine = errors.filter((f) => [
        WIDGET_FILTER_FIELD_UNKNOWN, WIDGET_FILTER_FIELD_NOT_INCLUDED, WIDGET_SORTBY_UNSELECTED,
      ].includes(f.rule));
      expect(mine).toEqual([]);
    });
  }
});

/**
 * [#15462] The two empty-selection shapes. Both are read at the `@object-ui`
 * revision this repo PINS (`.objectui-sha`), in
 * `packages/plugin-dashboard/src/DatasetWidget.tsx`:
 *
 *   - `:683` — `if (values.length === 0)` returns the authoring placeholder
 *     "Pick measures (values) for this dataset widget.", above every family
 *     branch, so no chart is drawn at all;
 *   - `:423` — `const isMetric = METRIC_TYPES.has(widgetType) ||
 *     dimensions.length === 0;`, so a dimensionless `bar` renders as a KPI
 *     number instead of the family the author declared.
 *
 * Warning tier for both: an empty selection is a state an author passes
 * through, and this family's errors are reserved for bindings the analytics
 * service cannot satisfy.
 */
describe('chart-measures-missing / chart-dimensions-missing (#15462)', () => {
  const rules = (findings: { rule: string }[]) => findings.map((f) => f.rule);

  it('(1) warns when a chart-family widget selects no measures', () => {
    const findings = validateWidgetBindings(chartStack({ values: [], chartConfig: undefined }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].rule).toBe(CHART_MEASURES_MISSING);
    expect(findings[0].where).toContain('spend_by_category');
    expect(findings[0].path).toBe('dashboards[0].widgets[0]');
    // The message names the PINNED consequence — the placeholder string the
    // renderer returns — not an inferred one.
    expect(findings[0].message).toContain('Pick measures (values) for this dataset widget.');
    expect(findings[0].message).toContain('no chart is drawn at all');
    // [#22161] One remedy line naming the declared measures (at most three).
    expect(findings[0].hint).toBe(
      'Select a measure of dataset "expense_line_metrics" BY NAME in `values` (declared: sum_amount, ticket_count).',
    );
  });

  it('(1) an absent `values` key reports the same shape as an empty array', () => {
    const stack = chartStack({ chartConfig: undefined });
    delete (stack as { dashboards: { widgets: Record<string, unknown>[] }[] })
      .dashboards[0].widgets[0].values;
    const findings = validateWidgetBindings(stack);
    expect(rules(findings)).toEqual([CHART_MEASURES_MISSING]);
  });

  it('(2) warns when a chart-family widget selects no dimensions', () => {
    const findings = validateWidgetBindings(chartStack({ dimensions: [], chartConfig: undefined }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].rule).toBe(CHART_DIMENSIONS_MISSING);
    expect(findings[0].path).toBe('dashboards[0].widgets[0]');
    // The consequence. [#22161] The pinned `isMetric` expression that produces
    // it is quoted by `os explain chart-dimensions-missing` (foot of this file).
    expect(findings[0].message).toContain('draws a single KPI number');
    expect(findings[0].hint).toContain('(declared: category)');
    // The honest alternative repair: declare the family that actually renders.
    expect(findings[0].hint).toContain("'metric' or 'kpi'");
    expect(findings[0].hint).not.toContain('suppressWarnings');
  });

  it('each shape is suppressible per widget', () => {
    expect(validateWidgetBindings(chartStack({
      values: [], chartConfig: undefined, suppressWarnings: [CHART_MEASURES_MISSING],
    }))).toHaveLength(0);
    expect(validateWidgetBindings(chartStack({
      dimensions: [], chartConfig: undefined, suppressWarnings: [CHART_DIMENSIONS_MISSING],
    }))).toHaveLength(0);
  });

  it('an unrelated suppressWarnings entry suppresses neither', () => {
    expect(rules(validateWidgetBindings(chartStack({
      values: [], chartConfig: undefined, suppressWarnings: [CHART_DIMENSIONS_MISSING],
    })))).toEqual([CHART_MEASURES_MISSING]);
    expect(rules(validateWidgetBindings(chartStack({
      dimensions: [], chartConfig: undefined, suppressWarnings: [CHART_MEASURES_MISSING],
    })))).toEqual([CHART_DIMENSIONS_MISSING]);
  });

  it('a widget missing BOTH reports only the measures id — the pin returns first', () => {
    // `values.length === 0` short-circuits at `:683`, ABOVE the `isMetric`
    // branch, so this widget never renders the KPI number the other id
    // describes. Reporting both would attribute two consequences to one widget.
    const findings = validateWidgetBindings(chartStack({
      values: [], dimensions: [], chartConfig: undefined,
    }));
    expect(rules(findings)).toEqual([CHART_MEASURES_MISSING]);
    // The dimension is still named, so one fix round closes both.
    expect(findings[0].hint).toMatch(/, and a dimension to plot it against\.$/);
  });

  it('a single-value or tabular family with no dimensions is NOT the dimensions finding', () => {
    // The renderer routes these away from the chart branch on their TYPE
    // (`METRIC_TYPES` / `isTable`), so a dimensionless one renders exactly what
    // the author declared. `table`/`pivot` keep `table-count-only` as their own
    // dimensionless rule.
    for (const type of ['metric', 'kpi', 'gauge', 'solid-gauge', 'bullet', 'table', 'pivot']) {
      const findings = validateWidgetBindings(chartStack({ type, dimensions: [], chartConfig: undefined }));
      expect(rules(findings), `'${type}' must not report a chart-family finding`)
        .not.toContain(CHART_DIMENSIONS_MISSING);
    }
  });

  it('[#15508] a single-value or tabular family with no measures reports the FAMILY-NEUTRAL id', () => {
    // Was "reports nothing" when this id was chart-family only (#15462). The
    // pin's `values.length === 0` return stands above every family branch, so
    // these degrade identically — they just do not degrade to a missing CHART,
    // which is why the id they report is the other one.
    for (const type of ['metric', 'kpi', 'gauge', 'solid-gauge', 'bullet', 'table', 'pivot']) {
      const findings = validateWidgetBindings(chartStack({ type, values: [], chartConfig: undefined }));
      expect(rules(findings), `'${type}' selects no measures`).toContain(WIDGET_MEASURES_MISSING);
      expect(rules(findings), `'${type}' is not a chart`).not.toContain(CHART_MEASURES_MISSING);
    }
  });

  it('a chart-family widget that selects both is clean', () => {
    for (const type of CHART_FAMILY_WIDGET_TYPES) {
      const findings = validateWidgetBindings(chartStack({ type, chartConfig: undefined }));
      const mine = findings.filter((f) => f.rule === CHART_MEASURES_MISSING
        || f.rule === CHART_DIMENSIONS_MISSING);
      expect(mine, `'${type}' with one dimension and one measure must be clean`).toEqual([]);
    }
  });

  it('every declared family reports the MEASURES shape; only the chart family reports the dimensions one', () => {
    // [#15508] The two shapes now have different populations, and this sweep is
    // where that division is pinned across the WHOLE taxonomy rather than a
    // sample of it: every declared type reports a measures id (the `:683`
    // return is type-independent), and which of the two ids it is follows the
    // chart-family line exactly.
    for (const type of ChartTypeSchema.options as readonly string[]) {
      const noMeasures = rules(validateWidgetBindings(chartStack({ type, values: [], chartConfig: undefined })));
      const noDims = rules(validateWidgetBindings(chartStack({ type, dimensions: [], chartConfig: undefined })));
      const measuresId = CHART_FAMILY_WIDGET_TYPES.has(type)
        ? CHART_MEASURES_MISSING : WIDGET_MEASURES_MISSING;
      const otherId = CHART_FAMILY_WIDGET_TYPES.has(type)
        ? WIDGET_MEASURES_MISSING : CHART_MEASURES_MISSING;
      expect(noMeasures, `'${type}' selects no measures`).toContain(measuresId);
      expect(noMeasures, `'${type}' reports one measures id, not both`).not.toContain(otherId);
      if (CHART_FAMILY_WIDGET_TYPES.has(type)) {
        expect(noDims, `'${type}' selects no dimensions`).toContain(CHART_DIMENSIONS_MISSING);
      } else {
        expect(noDims, `'${type}' is not a chart family`).not.toContain(CHART_DIMENSIONS_MISSING);
      }
    }
  });

  it('a widget type outside the taxonomy is judged by none of the three ids', () => {
    expect(validateWidgetBindings(chartStack({ type: 'barr', values: [], dimensions: [], chartConfig: undefined })))
      .toEqual([]);
  });

  it('the exception sets mirror the PINNED renderer verbatim', () => {
    // `DatasetWidget.tsx:343` `METRIC_TYPES` and `:424` `isTable`. Our copies
    // drifting from the quoted lines reds here; the renderer's own set moving
    // is caught by re-reading the pin when `.objectui-sha` bumps, which is the
    // same contract `DATE_RANGE_DEFAULT_FIELD` carries in this file.
    expect([...METRIC_WIDGET_TYPES]).toEqual(['metric', 'kpi', 'gauge', 'solid-gauge', 'bullet']);
    expect([...TABULAR_WIDGET_TYPES]).toEqual(['table', 'pivot']);
  });

  it('every member of both exception sets is a declared chart type', () => {
    // #14436's check for `MARK_MIXING_CHART_TYPES`, applied to the two sets the
    // chart family is derived from: a member that is not a chart type at all is
    // a typo or a retired family, and would silently WIDEN the family.
    for (const type of [...METRIC_WIDGET_TYPES, ...TABULAR_WIDGET_TYPES]) {
      expect(ChartTypeSchema.options, `'${type}' is not a declared chart type`).toContain(type);
    }
  });

  it('the chart family is the taxonomy minus those two sets', () => {
    for (const type of ['bar', 'horizontal-bar', 'column', 'line', 'area', 'pie', 'donut',
      'funnel', 'scatter', 'treemap', 'sankey', 'combo', 'radar']) {
      expect(CHART_FAMILY_WIDGET_TYPES.has(type), `'${type}' should be a chart family`).toBe(true);
    }
    for (const type of [...METRIC_WIDGET_TYPES, ...TABULAR_WIDGET_TYPES]) {
      expect(CHART_FAMILY_WIDGET_TYPES.has(type), `'${type}' should NOT be a chart family`).toBe(false);
    }
  });

  it('the SHIPPED `system_overview` single-value tiles report nothing', () => {
    // The other half of #15461's fixture: the Row 1/2 tiles of
    // `packages/platform-objects/src/apps/dashboards/system_overview.dashboard.ts`
    // select a measure and NO dimensions — which is exactly shape 2's input,
    // and is correct here because they are `metric` widgets. Copied verbatim,
    // for the same reason that fixture was: first-party metadata is where a
    // mis-scoped warning-tier rule does its damage (ADR-0072 D1).
    const findings = validateWidgetBindings({
      datasets: [{
        name: 'sys_user_metrics',
        label: 'User Metrics',
        object: 'sys_user',
        dimensions: [{ name: 'is_active', label: 'Active', field: 'is_active', type: 'boolean' }],
        measures: [{ name: 'user_count', label: 'Users', aggregate: 'count' }],
      }],
      dashboards: [{
        name: 'system_overview',
        label: 'System Overview',
        widgets: [{
          id: 'widget_total_users',
          dataset: 'sys_user_metrics', values: ['user_count'],
          title: 'Total Users',
          type: 'metric',
          layout: { x: 0, y: 0, w: 3, h: 2 },
        }],
      }],
    });
    expect(findings).toEqual([]);
  });
});

/**
 * [#15508] The same empty-selection SHAPE on every other declared family. The
 * pinned `values.length === 0` return (`DatasetWidget.tsx:683` at
 * `.objectui-sha` = `a472b0716`) is type-independent and stands above
 * `isMetric` (`:423`), `isTable` (`:424`) and the chart branch alike, so a
 * `metric`/`kpi`/`gauge`/`solid-gauge`/`bullet` or `table`/`pivot` widget with
 * no measures renders the same authoring placeholder — the KPI number or the
 * table is simply not drawn. `chart-measures-missing` keeps the chart family
 * (its message, its id and its suppression are untouched here); this id takes
 * the rest.
 */
describe('widget-measures-missing (#15508)', () => {
  const rules = (findings: { rule: string }[]) => findings.map((f) => f.rule);

  it('warns when a `metric` tile selects no measures, naming the KPI consequence', () => {
    const findings = validateWidgetBindings(chartStack({ type: 'metric', values: [], chartConfig: undefined }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].rule).toBe(WIDGET_MEASURES_MISSING);
    expect(findings[0].where).toContain('spend_by_category');
    expect(findings[0].path).toBe('dashboards[0].widgets[0]');
    // The PINNED placeholder string, quoted — not an inferred consequence.
    expect(findings[0].message).toContain('Pick measures (values) for this dataset widget.');
    expect(findings[0].message).toContain('its KPI number is not drawn at all');
    // ...and NOT the chart family's consequence, which would be false here.
    expect(findings[0].message).not.toContain('no chart is drawn');
    expect(findings[0].hint).toBe(
      'Select a measure of dataset "expense_line_metrics" BY NAME in `values` (declared: sum_amount, ' +
        "ticket_count); a 'metric' widget needs no `dimensions`.",
    );
  });

  it('warns when a `table` selects no measures, naming the TABLE consequence', () => {
    const findings = validateWidgetBindings(chartStack({ type: 'table', values: [], chartConfig: undefined }));
    expect(rules(findings)).toEqual([WIDGET_MEASURES_MISSING]);
    expect(findings[0].message).toContain('no table is rendered at all');
    expect(findings[0].message).not.toContain('KPI number');
  });

  it('the `bar` control is unchanged — the chart family keeps its own id and wording', () => {
    const findings = validateWidgetBindings(chartStack({ type: 'bar', values: [], chartConfig: undefined }));
    expect(rules(findings)).toEqual([CHART_MEASURES_MISSING]);
    expect(findings[0].message).toContain('no chart is drawn at all');
  });

  it('an absent `values` key reports the same shape as an empty array', () => {
    const stack = chartStack({ type: 'metric', chartConfig: undefined });
    delete (stack as { dashboards: { widgets: Record<string, unknown>[] }[] })
      .dashboards[0].widgets[0].values;
    expect(rules(validateWidgetBindings(stack))).toEqual([WIDGET_MEASURES_MISSING]);
  });

  it('is suppressible per widget, and the two ids do not suppress each other', () => {
    expect(validateWidgetBindings(chartStack({
      type: 'metric', values: [], chartConfig: undefined,
      suppressWarnings: [WIDGET_MEASURES_MISSING],
    }))).toHaveLength(0);
    // A board carrying the #15462 spelling keeps suppressing the CHART id — the
    // reason that id was kept rather than renamed.
    expect(validateWidgetBindings(chartStack({
      values: [], chartConfig: undefined, suppressWarnings: [CHART_MEASURES_MISSING],
    }))).toHaveLength(0);
    // ...and does not reach across the family line in either direction.
    expect(rules(validateWidgetBindings(chartStack({
      type: 'metric', values: [], chartConfig: undefined,
      suppressWarnings: [CHART_MEASURES_MISSING],
    })))).toEqual([WIDGET_MEASURES_MISSING]);
    expect(rules(validateWidgetBindings(chartStack({
      values: [], chartConfig: undefined, suppressWarnings: [WIDGET_MEASURES_MISSING],
    })))).toEqual([CHART_MEASURES_MISSING]);
  });

  it('a `metric` with NO measures and NO dimensions reports exactly one finding', () => {
    // The ordering proof. `values.length === 0` returns at `:683` above the
    // `isMetric` test, so the dimensions id cannot also be true of this widget
    // — and a dimensionless `metric` is not a defect at all (the shipped
    // `system_overview` tiles are that shape). The hint therefore does NOT
    // steer toward a dimension the way the chart-family hint does.
    const findings = validateWidgetBindings(chartStack({
      type: 'metric', values: [], dimensions: [], chartConfig: undefined,
    }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(WIDGET_MEASURES_MISSING);
    expect(findings[0].hint).not.toContain('a dimension to plot it against');
    expect(findings[0].hint).toContain('needs no `dimensions`');
  });

  it('a `table` with NO measures and NO dimensions reports once — not also table-count-only', () => {
    // Rule (e) `continue`s on `values.length === 0` before it resolves a
    // measure, so the two never double-report the same widget. Without that
    // ordering this input is exactly `table-count-only`'s other precondition.
    const findings = validateWidgetBindings(chartStack({
      type: 'table', values: [], dimensions: [], chartConfig: undefined,
    }));
    expect(rules(findings)).toEqual([WIDGET_MEASURES_MISSING]);
    expect(rules(findings)).not.toContain(TABLE_COUNT_ONLY);
  });

  it('a non-chart family that DOES select a measure is clean', () => {
    for (const type of NON_CHART_DATASET_WIDGET_TYPES) {
      const findings = validateWidgetBindings(chartStack({ type, dimensions: [], chartConfig: undefined }));
      const mine = findings.filter((f) => f.rule === WIDGET_MEASURES_MISSING);
      expect(mine, `'${type}' selecting one measure must be clean`).toEqual([]);
    }
  });

  it('the population is the taxonomy minus the chart family — a partition, derived', () => {
    // Same discipline as `CHART_FAMILY_WIDGET_TYPES`: never hand-listed, so a
    // family added to the taxonomy or to either exception set lands on exactly
    // one side of the line without a second edit.
    expect([...NON_CHART_DATASET_WIDGET_TYPES].sort())
      .toEqual([...METRIC_WIDGET_TYPES, ...TABULAR_WIDGET_TYPES].sort());
    for (const type of NON_CHART_DATASET_WIDGET_TYPES) {
      expect(ChartTypeSchema.options, `'${type}' is not a declared chart type`).toContain(type);
      expect(CHART_FAMILY_WIDGET_TYPES.has(type), `'${type}' cannot be both`).toBe(false);
    }
    const union = new Set([...CHART_FAMILY_WIDGET_TYPES, ...NON_CHART_DATASET_WIDGET_TYPES]);
    expect([...union].sort()).toEqual([...(ChartTypeSchema.options as readonly string[])].sort());
  });

  it('a measureless clone of a SHIPPED `system_overview` tile is reported', () => {
    // The half #15462 could not see. `widget_total_users` is a `metric` bound
    // to `sys_user_metrics`; drop its `values` and the board renders the
    // authoring placeholder where the KPI belongs, which is the degradation
    // this id exists to name. (The real tile selects `user_count` and stays
    // clean — pinned in the #15462 block above.)
    const findings = validateWidgetBindings({
      datasets: [{
        name: 'sys_user_metrics',
        label: 'User Metrics',
        object: 'sys_user',
        dimensions: [{ name: 'is_active', label: 'Active', field: 'is_active', type: 'boolean' }],
        measures: [{ name: 'user_count', label: 'Users', aggregate: 'count' }],
      }],
      dashboards: [{
        name: 'system_overview',
        label: 'System Overview',
        widgets: [{
          id: 'widget_total_users',
          dataset: 'sys_user_metrics', values: [],
          title: 'Total Users',
          type: 'metric',
          layout: { x: 0, y: 0, w: 3, h: 2 },
        }],
      }],
    });
    expect(rules(findings)).toEqual([WIDGET_MEASURES_MISSING]);
    expect(findings[0].hint).toContain('(declared: user_count)');
  });
});

/**
 * [#15508] The tier the ruling carried over from #15462, pinned the same way:
 * a half-authored `metric` or `table` must not gate a build.
 */
describe('#15508 acceptance — the family-neutral id advises, never gates', () => {
  const noMeasures = chartStack({ type: 'metric', values: [], chartConfig: undefined });
  const tableNoMeasures = chartStack({ type: 'table', values: [], chartConfig: undefined });

  for (const command of ['validate', 'build'] as const) {
    it(`widget-measures-missing advises (never gates) \`${command}\``, () => {
      for (const stack of [noMeasures, tableNoMeasures]) {
        const { errors, advisories } = splitBySeverity(runAuthoringRules(command, { normalized: stack }));
        expect(errors.map((f) => f.rule)).not.toContain(WIDGET_MEASURES_MISSING);
        expect(advisories.map((f) => f.rule)).toContain(WIDGET_MEASURES_MISSING);
      }
    });
  }
});

/**
 * [#15462] Tier, pinned end-to-end rather than inferred from the constant: both
 * ids ride the advisory channel on `validate` AND `build`. Shape 1 was the one
 * the card left open (`error` "looks right — the renderer draws nothing"), and
 * it was ruled warning because an empty selection is a work-in-progress state a
 * build must tolerate — erroring would gate the `sys_metadata` publish path on
 * a half-authored widget. Nothing else in this file would notice a later flip.
 */
describe('#15462 acceptance — both ids are advisory on `validate` and `build`', () => {
  const noMeasures = chartStack({ values: [], chartConfig: undefined });
  const noDims = chartStack({ dimensions: [], chartConfig: undefined });

  for (const command of ['validate', 'build'] as const) {
    it(`chart-measures-missing advises (never gates) \`${command}\``, () => {
      const { errors, advisories } = splitBySeverity(runAuthoringRules(command, { normalized: noMeasures }));
      expect(errors.map((f) => f.rule)).not.toContain(CHART_MEASURES_MISSING);
      expect(advisories.map((f) => f.rule)).toContain(CHART_MEASURES_MISSING);
    });

    it(`chart-dimensions-missing advises (never gates) \`${command}\``, () => {
      const { errors, advisories } = splitBySeverity(runAuthoringRules(command, { normalized: noDims }));
      expect(errors.map((f) => f.rule)).not.toContain(CHART_DIMENSIONS_MISSING);
      expect(advisories.map((f) => f.rule)).toContain(CHART_DIMENSIONS_MISSING);
    });
  }
});

/**
 * [#15463] The same end-to-end tier pin for `chart-field-unknown`, which USED to
 * gate. It is the sharper of the two: this id did not arrive as a warning, it
 * was demoted, and the demotion is visible on the publish door as well as on the
 * CLI (`runtime-gate.test.ts` re-pins the door's accept-set). Nothing else in
 * this file would notice a later flip back.
 */
describe('#15463 acceptance — the refused chartConfig binding keys advise, never gate', () => {
  const refusedKey = chartStack({
    chartConfig: { type: 'bar', xAxis: { field: 'categories' }, yAxis: [{ field: 'sum_amount' }] },
  });

  for (const command of ['validate', 'build'] as const) {
    it(`chart-field-unknown advises (never gates) \`${command}\``, () => {
      const { errors, advisories } = splitBySeverity(runAuthoringRules(command, { normalized: refusedKey }));
      expect(errors.map((f) => f.rule)).not.toContain(CHART_FIELD_UNKNOWN);
      expect(advisories.map((f) => f.rule)).toContain(CHART_FIELD_UNKNOWN);
    });
  }
});

describe('[#22161] one-line verdicts — the rule ids this file shortened', () => {
  it('every verdict the cases above fired for those ids is one line of at most 200 characters', () => {
    // The coverage control first: each shortened id fired at least once, so
    // the shape assertion below cannot pass over an empty record.
    expect([...new Set(firedShortened.map((f) => f.rule))].sort()).toEqual([...SHORTENED_RULE_IDS].sort());
    for (const f of firedShortened) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  // What each verdict stopped saying, which `os explain RULE_ID` now prints.
  const MOVED: Record<string, readonly string[]> = {
    [WIDGET_LEGACY_ANALYTICS_UNRENDERABLE]: ['single-form cutover', 'DatasetWidget', '`xAxisField`', 'widget-legacy-analytics-shape'],
    [DASHBOARD_FILTER_FIELD_UNKNOWN]: ['EVERY bound widget', '`created_at`', 'filterBindings: { NAME: false }', 'broken query'],
    [DASHBOARD_FILTER_FIELD_NOT_INCLUDED]: ['`assertDeclared`', '`runtimeFilter`', 'EVERY bound widget', 'whole board renders empty'],
    [DASHBOARD_FILTER_FIELD_UNPROVISIONED]: ['ADR-0015', 'remote database owns the schema', 'constant-false', 'HTTP 200, zero rows, no error'],
    [WIDGET_FILTER_FIELD_UNKNOWN]: ['`runtimeFilter`', 'widens the scope', 'nothing reports the miss', 'filter-token-unknown'],
    [WIDGET_FILTER_FIELD_NOT_INCLUDED]: ['`assertDeclared`', '`runtimeFilter`', 'joins ONLY'],
    [WIDGET_SORTBY_UNSELECTED]: ['`resolveOrdering`', 'DATASET_INVALID', 'query RESULT', 'DashboardWidgetOptionsSchema.sortBy'],
    [CHART_FIELD_UNKNOWN]: ['`axisPresentation`', 'BY NAME', 'silent no-op', 'refused on a dataset-bound widget'],
    [CHART_MEASURES_MISSING]: ['DatasetWidget.tsx', 'widget-measures-missing', 'chart-dimensions-missing'],
    [WIDGET_MEASURES_MISSING]: ['`solid-gauge`', '`pivot`', 'one KPI number the tile exists to show'],
    [CHART_DIMENSIONS_MISSING]: ['METRIC_TYPES.has(widgetType) || dimensions.length === 0', 'declared chart family is simply gone', '`metric` or `kpi`'],
  };

  it('covers exactly the shortened ids', () => {
    expect(Object.keys(MOVED).sort()).toEqual([...SHORTENED_RULE_IDS].sort());
  });

  it.each([...SHORTENED_RULE_IDS])('`os explain %s` carries what its verdict no longer says', (rule) => {
    const explanation = explainRule(rule);
    expect(explanation, `no \`os explain ${rule}\` entry`).toBeDefined();
    const text = explanation!.paragraphs.join('\n');
    for (const fact of MOVED[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

// [#22161] Slice 17: the `fix:` line of the eleven ids above whose hint ran
// past 200 characters. One remedy line each; the field, include-path and full
// measure or dimension lists are no longer echoed (the verdict's "Did you
// mean" names the nearest field, and an empty selection names at most three
// declared names), and the reasoning and the suppression are each id's
// `os explain` entry.
describe('[#22161] one-line fix — the rule ids whose `fix:` line this file shortened', () => {
  it('every `fix:` line the cases above fired for those ids is one line of at most 200 characters', () => {
    // Coverage control: each id fired, and every hint arm of the multi-arm ids.
    expect([...new Set(firedHints.map((f) => f.rule))].sort()).toEqual([...HINT_SHORTENED_RULE_IDS].sort());
    const arms: Array<[string, (f: { rule: string; message: string; hint: string }) => boolean]> = [
      ['filter: dotted', (f) => f.rule === DASHBOARD_FILTER_FIELD_UNKNOWN && f.hint.includes('at a path that resolves')],
      ['filter: explicit', (f) => f.rule === DASHBOARD_FILTER_FIELD_UNKNOWN && f.hint.includes('at a field that exists')],
      ['filter: inherited', (f) => f.rule === DASHBOARD_FILTER_FIELD_UNKNOWN && f.hint.startsWith('Set filterBindings')],
      ['chart: xAxis', (f) => f.rule === CHART_FIELD_UNKNOWN && f.hint.includes('`chartConfig.xAxis`')],
      ['chart: yAxis', (f) => f.rule === CHART_FIELD_UNKNOWN && f.hint.includes('`chartConfig.yAxis`')],
      ['chart: series', (f) => f.rule === CHART_FIELD_UNKNOWN && f.hint.includes('`chartConfig.series`')],
      ['chart: declared, unselected', (f) => f.rule === CHART_FIELD_UNKNOWN && f.hint.includes('to plot "')],
      ['measures: no dimensions either', (f) => f.rule === CHART_MEASURES_MISSING && f.hint.includes('a dimension to plot it against')],
      ['measures: with dimensions', (f) => f.rule === CHART_MEASURES_MISSING && !f.hint.includes('a dimension to plot it against')],
    ];
    for (const [arm, test] of arms) expect(firedHints.some(test), arm).toBe(true);
    for (const f of firedHints) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
      for (const gone of ['suppressWarnings', 'Object fields:', 'Fields on "', 'Declared include paths', 'declared measures:', 'declared dimensions:']) {
        expect(f.hint, `${f.rule}: ${gone}`).not.toContain(gone);
      }
    }
  });

  it('an empty selection names at most three declared names, then an ellipsis', () => {
    const many = ['m_one', 'm_two', 'm_three', 'm_four', 'm_five'];
    const findings = validateWidgetBindings({
      datasets: [{
        name: 'wide_metrics', object: 'o',
        dimensions: [{ name: 'stage', field: 'stage' }],
        measures: many.map((name) => ({ name, aggregate: 'count' })),
      }],
      dashboards: [{ name: 'd', widgets: [{ id: 'w', type: 'bar', dataset: 'wide_metrics', dimensions: ['stage'], values: [] }] }],
    });
    expect(findings.map((f) => f.rule)).toEqual([CHART_MEASURES_MISSING]);
    expect(findings[0].hint).toBe('Select a measure of dataset "wide_metrics" BY NAME in `values` (declared: m_one, m_two, m_three, …).');
  });

  it('a dataset that declares no measures says so instead of listing none', () => {
    const findings = validateWidgetBindings({
      datasets: [{ name: 'bare_metrics', object: 'o', dimensions: [{ name: 'stage', field: 'stage' }], measures: [] }],
      dashboards: [{ name: 'd', widgets: [{ id: 'w', type: 'kpi', dataset: 'bare_metrics', values: [] }] }],
    });
    expect(findings.map((f) => f.rule)).toEqual([WIDGET_MEASURES_MISSING]);
    expect(findings[0].hint).toBe(
      "Select a measure of dataset \"bare_metrics\" BY NAME in `values` (it declares no measures yet); a 'kpi' widget needs no `dimensions`.",
    );
  });

  it('the two legacy-shape ids name the semantic shape in one line', () => {
    const shape = firedHints.find((f) => f.rule === WIDGET_LEGACY_ANALYTICS_SHAPE)!;
    expect(shape.hint).toMatch(/^Delete the legacy keys? and select fields BY NAME through the widget's dataset: `dataset`, `dimensions`, `values`\.$/);
    const dead = firedHints.find((f) => f.rule === WIDGET_LEGACY_ANALYTICS_UNRENDERABLE)!;
    expect(dead.hint).toBe("Bind a semantic dataset and select fields BY NAME: `dataset: '<name>', dimensions: [...], values: [...]`.");
  });

  // What each `fix:` line stopped saying, which `os explain RULE_ID` now prints.
  const MOVED_FROM_HINT: Record<string, readonly string[]> = {
    [DASHBOARD_FILTER_FIELD_UNPROVISIONED]: ['`columnMap`', '`ownership: \'none\'`', 'filterBindings: { NAME: false }', "suppressWarnings: ['dashboard-filter-field-unprovisioned']"],
    [CHART_FIELD_UNKNOWN]: ['Run `os migrate meta --from 17` to list the mechanical edits for existing sources', 'one entry per mark', 'second `dimensions` entry to split', "suppressWarnings: ['chart-field-unknown']"],
    [DASHBOARD_FILTER_FIELD_UNKNOWN]: ['`relationship[.relationship].field`', 'lookup, master_detail, user or tree', '`include`', '"Did you mean"'],
    [CHART_MEASURES_MISSING]: ['chart-dimensions-missing', 'up to three', "suppressWarnings: ['chart-measures-missing']"],
    [WIDGET_LEGACY_ANALYTICS_SHAPE]: ['DatasetWidget', 'pivot rows and columns come from `dimensions`', 'no-op', "suppressWarnings: ['widget-legacy-analytics-shape']"],
    [WIDGET_MEASURES_MISSING]: ['measures are the whole fix', 'up to three', "suppressWarnings: ['widget-measures-missing']"],
    [WIDGET_FILTER_FIELD_UNKNOWN]: ['`relationship[.relationship].field`', 'lookup, master_detail, user or tree', '"Did you mean"'],
    [WIDGET_LEGACY_ANALYTICS_UNRENDERABLE]: ['DatasetWidget', 'pivot rows and columns come from `dimensions`', 'has no data at all'],
    [TABLE_COUNT_ONLY]: ['A flat record listing is not an analytics dataset', 'ListView', 'ADR-0017', "suppressWarnings: ['table-count-only']"],
    [CHART_DIMENSIONS_MISSING]: ['`metric` or `kpi`', 'up to three', "suppressWarnings: ['chart-dimensions-missing']"],
    [DASHBOARD_FILTER_FIELD_NOT_INCLUDED]: ['declaring `a.b` implicitly includes `a`', 'filterBindings: { NAME: false }'],
  };

  it('covers exactly the ids whose `fix:` line was shortened', () => {
    expect(Object.keys(MOVED_FROM_HINT).sort()).toEqual([...HINT_SHORTENED_RULE_IDS].sort());
  });

  it.each([...HINT_SHORTENED_RULE_IDS])('`os explain %s` carries what its `fix:` line no longer says', (rule) => {
    const explanation = explainRule(rule);
    expect(explanation, `no \`os explain ${rule}\` entry`).toBeDefined();
    const text = explanation!.paragraphs.join('\n');
    for (const fact of MOVED_FROM_HINT[rule]) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

// [#35143] A dashboard with no widgets publishes and opens on its header over
// an empty canvas. A warning at every door: Studio, the spec's create seed and
// `os generate dashboard` all write `widgets: []` and fill it afterwards.
describe('[#35143] a dashboard with no widgets', () => {
  const EMPTY = { name: 'ops_board', label: 'Ops', widgets: [] };
  const datasets = [{ name: 'task_stats', object: 'task', measures: [{ name: 'n', aggregate: 'count' }] }];
  const objects = [{ name: 'task', fields: { title: { type: 'text' } } }];
  const FILLED = {
    ...EMPTY,
    widgets: [{ id: 'w1', type: 'metric', dataset: 'task_stats', values: ['n'], layout: { x: 0, y: 0, w: 3, h: 2 } }],
  };
  const emptyFindings = (stack: Record<string, unknown>) =>
    validateWidgetBindingsUnrecorded(stack).filter((f) => f.rule === DASHBOARD_WITHOUT_WIDGETS);

  it('is a warning at `widgets`, naming the fix', () => {
    const findings = emptyFindings({ objects, datasets, dashboards: [EMPTY] });
    expect(findings.map((f) => [f.severity, f.path])).toEqual([['warning', 'dashboards[0].widgets']]);
    expect(findings[0].hint).toContain('Add a widget');
  });

  it('is silent on a dashboard with a widget, and on one with no `widgets` array (the schema refuses that)', () => {
    expect(emptyFindings({ objects, datasets, dashboards: [FILLED] })).toEqual([]);
    expect(emptyFindings({ objects, datasets, dashboards: [{ name: 'x', label: 'X' }] })).toEqual([]);
  });

  for (const command of ['validate', 'build', 'lint'] as const) {
    it(`is an advisory on \`${command}\`, never an error`, () => {
      const { errors, advisories } = splitBySeverity(
        runAuthoringRules(command, { normalized: { objects, datasets, dashboards: [EMPTY] } }),
      );
      expect(advisories.map((f) => f.rule)).toContain(DASHBOARD_WITHOUT_WIDGETS);
      expect(errors.map((f) => f.rule)).not.toContain(DASHBOARD_WITHOUT_WIDGETS);
    });
  }

  it('is an advisory at the runtime `dashboard` door, never a refusal, and silent once a widget is added', () => {
    const empty = runRuntimeAuthoringRules({ type: 'dashboard', item: EMPTY, context: { objects, datasets } });
    expect(empty.errors).toEqual([]);
    expect(empty.advisories.map((f) => f.rule)).toEqual([DASHBOARD_WITHOUT_WIDGETS]);
    const filled = runRuntimeAuthoringRules({ type: 'dashboard', item: FILLED, context: { objects, datasets } });
    expect(filled.errors).toEqual([]);
    expect(filled.advisories.map((f) => f.rule)).not.toContain(DASHBOARD_WITHOUT_WIDGETS);
  });

  it('`os explain` says why it is advisory', () => {
    const text = explainRule(DASHBOARD_WITHOUT_WIDGETS)!.paragraphs.join('\n');
    for (const fact of ['`widgets: []`', 'Studio', 'os generate dashboard']) expect(text, fact).toContain(fact);
  });
});

describe('dashboard-filter-field-unknown — a date filter bound to a field that holds no date', () => {
  const only = (findings: ReturnType<typeof validateWidgetBindings>) =>
    findings.filter((f) => f.rule === DASHBOARD_FILTER_FIELD_UNKNOWN);

  /**
   * The card's reproduction, shrunk: an account object with a text, a select,
   * a number, a lookup and two date-typed fields, one widget over it, and a
   * dashboard `dateRange` on a date field. `dash` overrides the dashboard tail,
   * `widget` the widget.
   */
  function stack(dash: Record<string, unknown> = {}, widget: Record<string, unknown> = {}) {
    return {
      objects: [
        { name: 'crm_owner', fields: [{ name: 'name', type: 'text' }, { name: 'hired_on', type: 'date' }] },
        { name: 'crm_account', fields: [
          { name: 'name', type: 'text' },
          { name: 'industry', type: 'select' },
          { name: 'employees', type: 'number' },
          { name: 'owner', type: 'lookup', reference: 'crm_owner' },
          { name: 'signed_on', type: 'date' },
          { name: 'last_contact_at', type: 'datetime' },
          { name: 'opens_at', type: 'time' },
        ] },
      ],
      datasets: [
        { name: 'account_metrics', object: 'crm_account', include: ['owner'],
          dimensions: [{ name: 'industry', field: 'industry' }],
          measures: [{ name: 'account_count', aggregate: 'count' }] },
      ],
      dashboards: [{
        name: 'qadash_filters',
        dateRange: { field: 'signed_on', defaultRange: 'last_90_days' },
        widgets: [{ id: 'q_accounts', type: 'metric', dataset: 'account_metrics', values: ['account_count'], ...widget }],
        ...dash,
      }],
    };
  }

  it('refuses a dateRange re-target onto a select field, naming the field, its type and the fix', () => {
    const findings = only(validateWidgetBindings(stack({}, { filterBindings: { dateRange: 'industry' } })));
    expect(findings.map((f) => [f.severity, f.path])).toEqual([['error', 'dashboards[0].widgets[0]']]);
    expect(findings[0].message).toContain('`industry`');
    expect(findings[0].message).toContain('`select`');
    expect(findings[0].hint).toContain('filterBindings: { dateRange: false }');
  });

  it('refuses the dashboard-level dateRange.field on a field that holds no date (inherited binding)', () => {
    const findings = only(validateWidgetBindings(stack({ dateRange: { field: 'name' } })));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('inherits dashboard filter `dateRange(name)`');
    // A `text` field may hold ISO date text that the window matches by text
    // order, so its finding does not claim the widget reads zero, and the
    // hint offers the re-type the migration entry names.
    expect(findings[0].message).toContain('`text`');
    expect(findings[0].message).not.toContain('reads zero');
    expect(findings[0].hint).toContain('Re-type `name` to date');
  });

  it.each([['employees'], ['owner'], ['opens_at'], ['owner.name']])('refuses a dateRange bound to %s', (field) => {
    expect(only(validateWidgetBindings(stack({}, { filterBindings: { dateRange: field } })))).toHaveLength(1);
  });

  it.each([['signed_on'], ['last_contact_at'], ['owner.hired_on'], ['created_at']])('accepts a dateRange bound to %s', (field) => {
    expect(only(validateWidgetBindings(stack({}, { filterBindings: { dateRange: field } })))).toEqual([]);
  });

  it('accepts the bare dateRange default (created_at is an injected datetime)', () => {
    expect(only(validateWidgetBindings(stack({ dateRange: { defaultRange: 'this_month' } })))).toEqual([]);
  });

  it('judges a globalFilters entry of type date the same way, and leaves other filter types alone', () => {
    const date = only(validateWidgetBindings(stack({
      dateRange: undefined,
      globalFilters: [{ name: 'signed', field: 'industry', type: 'date' }],
    })));
    expect(date).toHaveLength(1);
    expect(date[0].message).toContain('`signed(industry)`');
    expect(only(validateWidgetBindings(stack({
      dateRange: undefined,
      globalFilters: [{ name: 'signed', field: 'signed_on', type: 'date' }, { field: 'industry', type: 'select' }],
    })))).toEqual([]);
  });

  it('does not judge a leaf of no declared type', () => {
    const s = stack({}, { filterBindings: { dateRange: 'untyped' } });
    (s.objects[1].fields as Array<Record<string, unknown>>).push({ name: 'untyped' });
    expect(only(validateWidgetBindings(s))).toEqual([]);
  });
});

describe('dashboard-filter-field-unknown — a number or text filter bound to a field it cannot compare', () => {
  const only = (findings: ReturnType<typeof validateWidgetBindings>) =>
    findings.filter((f) => f.rule === DASHBOARD_FILTER_FIELD_UNKNOWN);

  /** One declared field per value class the renderer's two lowerings meet. */
  const FIELDS: Array<Record<string, unknown>> = [
    { name: 'name', type: 'text' },
    { name: 'notes', type: 'textarea' },
    { name: 'stage', type: 'select' },
    { name: 'labels', type: 'tags' },
    { name: 'owner', type: 'lookup', reference: 'crm_owner' },
    { name: 'ref_no', type: 'autonumber' },
    { name: 'employees', type: 'number' },
    { name: 'revenue', type: 'currency' },
    { name: 'margin', type: 'percent' },
    { name: 'stars', type: 'rating' },
    { name: 'open_deals', type: 'summary' },
    { name: 'active', type: 'boolean' },
    { name: 'signed_on', type: 'date' },
    { name: 'last_contact_at', type: 'datetime' },
    { name: 'opens_at', type: 'time' },
    { name: 'payload', type: 'json' },
    { name: 'score', type: 'formula', returnType: 'number' },
    { name: 'untyped' },
  ];

  /** A board whose one global filter is `filter`; `widget` overrides the widget. */
  function stack(filter: Record<string, unknown>, widget: Record<string, unknown> = {}) {
    return {
      objects: [
        { name: 'crm_owner', fields: [{ name: 'name', type: 'text' }, { name: 'quota', type: 'currency' }] },
        { name: 'crm_account', fields: FIELDS },
      ],
      datasets: [
        { name: 'account_metrics', object: 'crm_account', include: ['owner'],
          dimensions: [{ name: 'stage', field: 'stage' }],
          measures: [{ name: 'account_count', aggregate: 'count' }] },
      ],
      dashboards: [{
        name: 'qadash_typed_filters',
        globalFilters: [{ name: 'flt', ...filter }],
        widgets: [{ id: 'q_accounts', type: 'metric', dataset: 'account_metrics', values: ['account_count'], ...widget }],
      }],
    };
  }

  const NUMERIC = ['employees', 'revenue', 'margin', 'stars', 'open_deals'];
  const NOT_NUMERIC = ['name', 'notes', 'stage', 'labels', 'owner', 'ref_no', 'active', 'signed_on', 'last_contact_at', 'opens_at', 'payload'];
  const HOLDS_TEXT = ['name', 'notes', 'stage', 'labels', 'owner', 'ref_no'];
  const HOLDS_NO_TEXT = ['employees', 'revenue', 'margin', 'stars', 'open_deals', 'active', 'signed_on', 'last_contact_at', 'opens_at', 'payload'];

  it.each(NOT_NUMERIC)('refuses a number filter bound to %s', (field) => {
    const findings = only(validateWidgetBindings(stack({ field, type: 'number' })));
    expect(findings.map((f) => [f.severity, f.path])).toEqual([['error', 'dashboards[0].widgets[0]']]);
    const type = FIELDS.find((f) => f.name === field)!.type as string;
    expect(findings[0].message).toContain(`\`${field}\` is a \`${type}\` field`);
    expect(findings[0].hint).toContain('filterBindings: { flt: false }');
  });

  it.each(NUMERIC)('accepts a number filter bound to %s', (field) => {
    expect(only(validateWidgetBindings(stack({ field, type: 'number' })))).toEqual([]);
  });

  it.each(HOLDS_NO_TEXT)('refuses a text filter bound to %s', (field) => {
    const findings = only(validateWidgetBindings(stack({ field, type: 'text' })));
    expect(findings.map((f) => [f.severity, f.path])).toEqual([['error', 'dashboards[0].widgets[0]']]);
    const type = FIELDS.find((f) => f.name === field)!.type as string;
    expect(findings[0].message).toContain(`\`${field}\` is a \`${type}\` field`);
  });

  it.each(HOLDS_TEXT)('accepts a text filter bound to %s', (field) => {
    expect(only(validateWidgetBindings(stack({ field, type: 'text' })))).toEqual([]);
  });

  it('names a number compared as text on a text field, and offers the text type', () => {
    const [finding] = only(validateWidgetBindings(stack({ field: 'name', type: 'number' })));
    expect(finding.message).toContain('as text');
    expect(finding.hint).toContain("type: 'text'");
    // A boolean field holds no text: no type change is offered.
    const [onBoolean] = only(validateWidgetBindings(stack({ field: 'active', type: 'number' })));
    expect(onBoolean.message).not.toContain('as text');
    expect(onBoolean.hint).not.toContain('type:');
  });

  it('offers the number type for a text filter on a numeric field, and none on a date field', () => {
    expect(only(validateWidgetBindings(stack({ field: 'revenue', type: 'text' })))[0].hint).toContain("type: 'number'");
    expect(only(validateWidgetBindings(stack({ field: 'signed_on', type: 'text' })))[0].hint).not.toContain('type:');
  });

  it('judges the filterBindings re-target, a dotted one included, not the filter field', () => {
    const retargeted = only(validateWidgetBindings(stack({ field: 'employees', type: 'number' }, { filterBindings: { flt: 'name' } })));
    expect(retargeted).toHaveLength(1);
    expect(retargeted[0].message).toContain('to field `name` (via filterBindings)');
    expect(retargeted[0].hint).toContain("Point filterBindings: { flt: '<field>' }");
    expect(only(validateWidgetBindings(stack({ field: 'name', type: 'number' }, { filterBindings: { flt: 'owner.quota' } })))).toEqual([]);
    expect(only(validateWidgetBindings(stack({ field: 'employees', type: 'number' }, { filterBindings: { flt: 'owner.name' } })))).toHaveLength(1);
    expect(only(validateWidgetBindings(stack({ field: 'name', type: 'number' }, { filterBindings: { flt: false } })))).toEqual([]);
  });

  it('leaves a formula field to `dashboard-filter-field-virtual`, and does not judge a field of no declared type, a select or lookup filter, or a filter of no type', () => {
    for (const type of ['number', 'text']) {
      expect(only(validateWidgetBindings(stack({ field: 'score', type }))), type).toEqual([]);
      expect(only(validateWidgetBindings(stack({ field: 'untyped', type }))), type).toEqual([]);
    }
    expect(only(validateWidgetBindings(stack({ field: 'revenue', type: 'select' })))).toEqual([]);
    expect(only(validateWidgetBindings(stack({ field: 'revenue', type: 'lookup' })))).toEqual([]);
    expect(only(validateWidgetBindings(stack({ field: 'revenue' })))).toEqual([]);
  });

  it('a date filter on a textarea field says it matches ISO date text by text order, not that it reads zero', () => {
    const [finding] = only(validateWidgetBindings(stack({ field: 'notes', type: 'date' })));
    expect(finding.message).toContain('`textarea`');
    expect(finding.message).toContain('text order');
    expect(finding.message).not.toContain('reads zero');
    expect(finding.hint).toContain('Re-type `notes` to date');
  });
});
