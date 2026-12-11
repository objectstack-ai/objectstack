// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { validateWidgetBindings, DASHBOARD_COMPARE_DATE_KEY_UNDECLARED } from './validate-widget-bindings.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { explainRule } from './rule-explanations.js';

/**
 * [#34308] A compare widget's date windows must land on dimensions its dataset
 * declares: the save/publish twin of the dataset door's refusal (#34198).
 */
type Rec = Record<string, unknown>;

function stack(opts: { dash?: Rec; widget?: Rec; dimensions?: Rec[]; include?: string[] } = {}) {
  return {
    objects: [
      { name: 'crm_account', fields: [
        { name: 'name', type: 'text' },
        { name: 'founded_at', type: 'date' },
      ] },
      { name: 'crm_opportunity', fields: [
        { name: 'name', type: 'text' },
        { name: 'stage', type: 'select' },
        { name: 'close_date', type: 'date' },
        { name: 'signed_on', type: 'date' },
        { name: 'account', type: 'lookup', reference: 'crm_account' },
      ] },
    ],
    datasets: [{
      name: 'opp_metrics', object: 'crm_opportunity',
      ...(opts.include ? { include: opts.include } : {}),
      dimensions: opts.dimensions ?? [
        { name: 'stage', field: 'stage' },
        { name: 'close_date', field: 'close_date', type: 'date' },
      ],
      measures: [{ name: 'opp_count', aggregate: 'count' }],
    }],
    dashboards: [{
      name: 'pipeline',
      dateRange: { field: 'signed_on', defaultRange: 'this_quarter' },
      widgets: [{
        id: 'won', type: 'metric', dataset: 'opp_metrics', values: ['opp_count'],
        compareTo: { kind: 'previousPeriod' },
        ...opts.widget,
      }],
      ...opts.dash,
    }],
  };
}

const only = (s: Rec) =>
  validateWidgetBindings(s).filter((f) => f.rule === DASHBOARD_COMPARE_DATE_KEY_UNDECLARED);

describe('dashboard-compare-date-key-undeclared (#34308)', () => {
  it('refuses a compare widget whose dashboard date-range field is not a declared dimension', () => {
    const findings = only(stack());
    expect(findings).toHaveLength(1);
    const f = findings[0];
    expect(f.severity).toBe('error');
    expect(f.path).toBe('dashboards[0].dateRange.field');
    expect(f.message).toContain('"signed_on"');
    expect(f.message).toContain('"opp_metrics"');
    expect(f.hint).toContain("{ name: 'signed_on', field: 'signed_on', type: 'date' }");
    // The one remedy: never "point compareTo.dimension elsewhere".
    expect(f.hint).not.toContain('compareTo');
  });

  it('serves the same widget once the dataset declares a dimension named after the field', () => {
    const dimensions = [
      { name: 'stage', field: 'stage' },
      { name: 'signed_on', field: 'signed_on', type: 'date' },
    ];
    expect(only(stack({ dimensions }))).toHaveLength(0);
  });

  it('judges every window once a named compareTo.dimension is dated by the widget filter', () => {
    const findings = only(stack({ widget: {
      compareTo: { kind: 'previousPeriod', dimension: 'close_date' },
      filter: { close_date: { $gte: '{current_quarter_start}', $lte: '{current_quarter_end}' } },
    } }));
    // close_date is declared; the date range on signed_on is still lowered beside it.
    expect(findings.map((f) => f.path)).toEqual(['dashboards[0].dateRange.field']);
  });

  it('serves a widget whose filter cannot date its named compareTo.dimension (no comparison runs)', () => {
    expect(only(stack({ widget: { compareTo: { kind: 'previousPeriod', dimension: 'close_date' } } }))).toHaveLength(0);
    // A date under the key in any position counts, as the renderer's filterDatesField reads it.
    const dated = only(stack({ widget: {
      compareTo: { kind: 'previousPeriod', dimension: 'close_date' },
      filter: { $or: [{ close_date: { $gte: '2026-01-01' } }] },
    } }));
    expect(dated.map((f) => f.path)).toEqual(['dashboards[0].dateRange.field']);
  });

  it('runs the comparison when compareTo.dimension is the bound date-range field', () => {
    const findings = only(stack({ widget: { compareTo: { kind: 'previousPeriod', dimension: 'signed_on' } } }));
    expect(findings.map((f) => f.path)).toEqual(['dashboards[0].dateRange.field']);
  });

  it('reads a declared name in compareTo.dimension as the dotted key it maps', () => {
    const dash = { dateRange: { field: 'account.founded_at' } };
    const include = ['account'];
    const dims = [
      { name: 'account_founded', field: 'account.founded_at', type: 'date' },
    ];
    // Dated through the date range on the dotted key, so the comparison runs and its other window
    // (signed_on, undeclared) is judged; the mapped date-range key itself is served.
    const findings = only(stack({ dash, include, dimensions: dims, widget: {
      compareTo: { kind: 'previousYear', dimension: 'account_founded' },
      filter: { signed_on: { $gte: '2026-01-01', $lte: '2026-03-31' } },
    } }));
    expect(findings.map((f) => f.path)).toEqual(['dashboards[0].widgets[0].filter.signed_on']);
  });

  it('defaults the date-range field to created_at', () => {
    const findings = only(stack({ dash: { dateRange: { defaultRange: 'this_year' } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('dashboards[0].dateRange');
    expect(findings[0].message).toContain('"created_at"');
  });

  it('follows a filterBindings re-target and an opt-out', () => {
    const retarget = only(stack({ widget: { filterBindings: { dateRange: 'close_date' } } }));
    expect(retarget).toHaveLength(0);
    const bad = only(stack({ widget: { filterBindings: { dateRange: 'signed_on' } } }));
    expect(bad.map((f) => f.path)).toEqual(['dashboards[0].widgets[0].filterBindings.dateRange']);
    expect(only(stack({ widget: { filterBindings: { dateRange: false } } }))).toHaveLength(0);
  });

  it('judges every closed date window in the widget own filter, macros included', () => {
    const findings = only(stack({
      dash: { dateRange: undefined },
      widget: {
        filter: {
          stage: 'closed_won',
          close_date: { $gte: '{current_quarter_start}', $lte: '{current_quarter_end}' },
          $and: [{ signed_on: { $gte: '2026-01-01', $lte: '2026-03-31' } }],
        },
      },
    }));
    expect(findings.map((f) => f.path)).toEqual(['dashboards[0].widgets[0].filter.$and[0].signed_on']);
  });

  it('leaves a non-window condition and an $or window alone', () => {
    const findings = only(stack({
      dash: { dateRange: undefined },
      widget: {
        filter: {
          signed_on: { $gte: '{current_year_start}' },
          $or: [{ signed_on: { $gte: '2026-01-01', $lte: '2026-03-31' } }],
        },
      },
    }));
    expect(findings).toHaveLength(0);
  });

  it('skips a widget without compareTo, and a chart family that ignores it', () => {
    expect(only(stack({ widget: { compareTo: undefined } }))).toHaveLength(0);
    for (const type of ['pie', 'donut', 'funnel', 'pyramid', 'scatter', 'bubble']) {
      expect(only(stack({ widget: { type, dimensions: ['stage'] } }))).toHaveLength(0);
    }
    // The same type with no dimensions draws as a number tile, which compares.
    expect(only(stack({ widget: { type: 'pie' } }))).toHaveLength(1);
    expect(only(stack({ widget: { type: 'bar', dimensions: ['stage'] } }))).toHaveLength(1);
  });

  it('serves a related-record key through the one date dimension declared over it', () => {
    const dash = { dateRange: { field: 'account.founded_at' } };
    const include = ['account'];
    const over = [{ name: 'account_founded', field: 'account.founded_at', type: 'date' }];
    expect(only(stack({ dash, include, dimensions: over }))).toHaveLength(0);
    const none = only(stack({ dash, include }));
    expect(none).toHaveLength(1);
    expect(none[0].hint).toContain("{ name: 'NAME', field: 'account.founded_at', type: 'date' }");
    const two = only(stack({ dash, include, dimensions: [...over, { name: 'founded_2', field: 'account.founded_at', type: 'date' }] }));
    expect(two).toHaveLength(1);
    expect(two[0].hint).toContain('keep exactly one');
  });

  it('refuses at the runtime door on a dashboard write, and serves the declared case', () => {
    const gate = (dimensions?: Rec[]) => {
      const s = stack({ dimensions });
      return runRuntimeAuthoringRules({
        type: 'dashboard',
        item: s.dashboards[0],
        context: { objects: s.objects, datasets: s.datasets },
      }).errors.map((e) => e.rule);
    };
    expect(gate()).toContain(DASHBOARD_COMPARE_DATE_KEY_UNDECLARED);
    expect(gate([
      { name: 'stage', field: 'stage' },
      { name: 'signed_on', field: 'signed_on', type: 'date' },
    ])).not.toContain(DASHBOARD_COMPARE_DATE_KEY_UNDECLARED);
  });

  it('has an os explain entry', () => {
    expect(explainRule(DASHBOARD_COMPARE_DATE_KEY_UNDECLARED)).toBeTruthy();
  });
});
