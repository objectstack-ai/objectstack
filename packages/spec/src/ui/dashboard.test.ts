// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { RETIRED_KEY_UPGRADE_GUIDE_SENTENCE } from '../shared/protocol-upgrade-guide';
import {
  DashboardSchema,
  DashboardWidgetSchema,
  DashboardHeaderSchema,
  DashboardHeaderActionSchema,
  Dashboard,
  WidgetColorVariantSchema,
  WidgetActionTypeSchema,
  GlobalFilterSchema,
  GlobalFilterOptionsFromSchema,
  DATE_RANGE_PRESETS,
  DATE_RANGE_DEFAULT_RANGES,
  DashboardWidgetOptionsSchema,
  checkDashboardWidgetStageOrder,
  checkDashboardWidgetMetricMeasureArity,
  checkDashboardWidgetChartMeasureArity,
  checkDashboardWidgetEmptyState,
  DASHBOARD_WIDGET_MULTI_MEASURE_TYPES,
} from './dashboard.zod';
import * as ui from './index';
import { readFileSync } from 'node:fs';
import { ChartTypeSchema } from './chart.zod';
import { EmptyStateSchema } from './view.zod';
import { dashboardForm } from './dashboard.metadata-form';

/**
 * ADR-0021 single-form: every dashboard widget binds a `dataset` and selects
 * `dimensions`/`values` BY NAME. The legacy inline `object` + `categoryField` +
 * `valueField` + `aggregate` query was removed in the cutover, so these tests
 * cover the dataset shape and the surviving presentation sub-schemas.
 */
describe('DashboardWidgetSchema (dataset-bound)', () => {
  it('accepts a KPI/metric widget (dataset + values, no dimensions)', () => {
    const w = DashboardWidgetSchema.parse({
      id: 'total_pipeline', type: 'metric', dataset: 'sales', values: ['revenue'],
      layout: { x: 0, y: 0, w: 3, h: 2 },
    });
    expect(w.dataset).toBe('sales');
    expect(w.values).toEqual(['revenue']);
  });

  // Regression (Studio dashboard designer): the designer adds widgets WITHOUT a
  // `layout`; the renderer auto-flows them. `layout` must be OPTIONAL — when it
  // was required, every designer-authored dashboard failed validation (422 on
  // draft save) and Publish stayed disabled even though the widget rendered.
  it('accepts a widget with NO layout (auto-flowed; Studio designer omits it)', () => {
    const w = DashboardWidgetSchema.parse({
      id: 'widget_1', type: 'metric', dataset: 'showcase_task_metrics', values: ['task_count'],
    });
    expect(w.layout).toBeUndefined();
    expect(w.values).toEqual(['task_count']);
  });

  it('accepts a chart widget with dimensions', () => {
    const w = DashboardWidgetSchema.parse({
      id: 'by_stage', type: 'bar', dataset: 'sales', dimensions: ['stage'], values: ['revenue'],
      layout: { x: 0, y: 0, w: 6, h: 4 },
    });
    expect(w.dimensions).toEqual(['stage']);
  });

  it('keeps the presentation-scope filter (runtimeFilter) and compareTo', () => {
    const w = DashboardWidgetSchema.parse({
      id: 'won', type: 'metric', dataset: 'sales', values: ['revenue'],
      // #5011: `compareTo` is the executor's `{ kind, dimension? }` contract.
      // The bare string this used to assert is retired — see
      // `dashboard-compareto.test.ts` for the prescription it now raises.
      filter: { stage: 'closed_won' }, compareTo: { kind: 'previousPeriod' },
      layout: { x: 0, y: 0, w: 3, h: 2 },
    });
    expect(w.filter).toEqual({ stage: 'closed_won' });
    expect(w.compareTo).toEqual({ kind: 'previousPeriod' });
  });

  it('rejects a widget with no dataset', () => {
    expect(() => DashboardWidgetSchema.parse({ id: 'x', type: 'metric', values: ['revenue'], layout: { x: 0, y: 0, w: 3, h: 2 } })).toThrow();
  });

  it('rejects a widget with no values', () => {
    expect(() => DashboardWidgetSchema.parse({ id: 'x', type: 'metric', dataset: 'sales', values: [], layout: { x: 0, y: 0, w: 3, h: 2 } })).toThrow();
  });

  it('a widget supplying only the removed inline fields is invalid (missing dataset AND unknown keys)', () => {
    // Fails twice over now: no `dataset`/`values`, and under `.strict()` the
    // legacy `object`/`aggregate` keys are unrecognized.
    expect(() => DashboardWidgetSchema.parse({ id: 'x', type: 'metric', object: 'opportunity', aggregate: 'count', layout: { x: 0, y: 0, w: 3, h: 2 } } as any)).toThrow();
  });

  // ── .strict() endpoint (framework#3251, protocol 16 step16) ──────────────
  it('rejects an otherwise-valid widget carrying a legacy analytics key, and points at the dataset shape', () => {
    const legacy = { id: 'w_legacy', type: 'bar', dataset: 'sales', values: ['revenue'], categoryField: 'stage' } as any;
    const res = DashboardWidgetSchema.safeParse(legacy);
    expect(res.success).toBe(false);
    if (!res.success) {
      const unknown = res.error.issues.find((i) => i.code === 'unrecognized_keys');
      expect(unknown).toBeDefined();
      const msg = unknown!.message;
      expect(msg).toContain('categoryField');
      expect(msg).toContain('dataset');
    }
  });

  it('rejects the objectui-internal `component` / inline `data` keys', () => {
    expect(() => DashboardWidgetSchema.parse({ id: 'w_comp', type: 'metric', dataset: 'sales', values: ['revenue'], component: {} } as any)).toThrow();
    const res = DashboardWidgetSchema.safeParse({ id: 'w_data', type: 'metric', dataset: 'sales', values: ['revenue'], data: [] } as any);
    expect(res.success).toBe(false);
    if (!res.success) {
      const unknown = res.error.issues.find((i) => i.code === 'unrecognized_keys');
      expect(unknown!.message).toContain('objectui-internal');
    }
  });

  it('rejects an unknown/typo top-level key and names it in the error', () => {
    const res = DashboardWidgetSchema.safeParse({ id: 'w_typo', type: 'metric', dataset: 'sales', values: ['revenue'], colourVariant: 'blue' } as any);
    expect(res.success).toBe(false);
    if (!res.success) expect(JSON.stringify(res.error.issues)).toContain('colourVariant');
  });

  it('keeps `options` as the free-form renderer-extras escape hatch', () => {
    const w = DashboardWidgetSchema.parse({
      id: 'w_opts', type: 'bar', dataset: 'sales', values: ['revenue'],
      options: { stacked: true, palette: ['#111', '#222'], drillDown: { enabled: true } },
    });
    expect((w.options as any).stacked).toBe(true);
  });

  it('keeps the runtime capability gates', () => {
    const w = DashboardWidgetSchema.parse({
      id: 'gated', type: 'metric', dataset: 'sys', values: ['cnt'],
      requiresObject: 'sys_package_installation', requiresService: 'analytics',
      layout: { x: 0, y: 0, w: 3, h: 2 },
    });
    expect(w.requiresObject).toBe('sys_package_installation');
    expect(w.requiresService).toBe('analytics');
  });
});

/**
 * Message ORDER on the widget unknown-key rejection (#6416, applying #5955's
 * ruling; #6619 folded the map into the shared template).
 *
 * Written against `strictWidgetAnalyticsError`, the hand-written `$ZodErrorMap`
 * that neither #5955 nor #5593 could reach; #6416 direction 1 reordered it in
 * place with these pins as the acceptance criteria, and #6619 folded the three
 * prescription branches into `strictObject` `guidanceSets`
 * ({@link WIDGET_GUIDANCE_SETS} in `dashboard.zod.ts`). The pins migrated with
 * the code: the ORDER contract (front matter → fix channels → history last)
 * is now the template's own. Two byte-level changes rode the fold, each pinned
 * below where it lands:
 *
 * - prescriptions render as the template's `\n  • ` bullets instead of joined
 *   inline with a space;
 * - keys with no family and no prescription now get the template's
 *   edit-distance rename (`titel` → `title`), which the hand-written map had
 *   no channel for.
 *
 * ORDER pins, not presence checks: the fold deletes nothing, so every
 * `toContain` in the block above stays green either way. An edit that folds the
 * sentence back into the middle passes all of them and fails here.
 */
describe('widget unknown-key message order — fix before history', () => {
  const HISTORY =
    'Undeclared top-level keys were dropped silently before strict validation, ' +
    'shipping inert metadata; a stale or mis-layered key is now a loud parse error.';

  const base = { id: 'w1', type: 'metric', dataset: 'sales', values: ['revenue'] };
  const messageFor = (extra: Record<string, unknown>) => {
    const res = DashboardWidgetSchema.safeParse({ ...base, ...extra } as any);
    expect(res.success).toBe(false);
    const unknown = res.error!.issues.find((i) => i.code === 'unrecognized_keys');
    expect(unknown).toBeDefined();
    return unknown!.message;
  };

  const orderPin = (label: string, extra: Record<string, unknown>, key: string, fix: string) => {
    it(label, () => {
      const m = messageFor(extra);
      // 1. which key is wrong — and nothing before it
      expect(m.startsWith(`Unrecognized key(s) on this dashboard widget: \`${key}\`.`)).toBe(true);
      // 2. the fix, ahead of the history
      expect(m).toContain(fix);
      expect(m.indexOf(fix)).toBeLessThan(m.indexOf(HISTORY));
      // 3. the history sentence, verbatim, last — moved, never dropped
      expect(m.endsWith(` ${HISTORY}`)).toBe(true);
    });
  };

  orderPin(
    'legacy inline-analytics branch: the ADR-0021 dataset prescription comes first',
    { categoryField: 'stage' },
    'categoryField',
    'The pre-ADR-0021 inline analytics shape',
  );

  orderPin(
    'quarantine branch: the objectui-internal verdict comes first',
    { component: {} },
    'component',
    '`component` and inline `data` are objectui-internal renderer capabilities',
  );

  orderPin(
    'drill branch: the "AUTOMATIC" answer comes first',
    { drillDown: { enabled: true } },
    'drillDown',
    'Drill-through on a dashboard is AUTOMATIC and not configurable per widget',
  );

  it('keeps the whole drill answer ahead of the history, not just its opening', () => {
    // The #5022 branch is the longest of the three; its two "where the real
    // drills live" pointers are the actionable part and must not slip behind.
    const m = messageFor({ drillDown: { enabled: true } });
    expect(m.indexOf('`ChartDrillDownSchema`')).toBeLessThan(m.indexOf(HISTORY));
    expect(m.indexOf('`ReportSchema.drilldown` (ADR-0021 D2, on by default).'))
      .toBeLessThan(m.indexOf(HISTORY));
  });

  it('is unchanged in SHAPE when no fix matches — full-message pin', () => {
    // A key with no family, no guidance and no near-declared-key: the upgrade
    // guide sentence (#25767, the last fix channel) and then the history follow
    // the key statement directly. Any stray separator fails here.
    expect(messageFor({ zzWrongKey: 'blue' }))
      .toBe(`Unrecognized key(s) on this dashboard widget: \`zzWrongKey\`. ${RETIRED_KEY_UPGRADE_GUIDE_SENTENCE} ${HISTORY}`);
  });

  it('a near-miss of a DECLARED key now gets the rename the bespoke map never offered', () => {
    // `colourVariant` was this block's no-fix fixture while the map was
    // hand-written: it answered with nothing but the history, leaving the
    // author to find `colorVariant` alone. Folding onto the shared template
    // brought the edit-distance channel with it — a deliberate byte change,
    // in the fix-before-history order the block pins.
    const m = messageFor({ colourVariant: 'blue' });
    expect(m).toBe(
      'Unrecognized key(s) on this dashboard widget: `colourVariant`. '
      + `Did you mean \`colourVariant\` → \`colorVariant\`? ${RETIRED_KEY_UPGRADE_GUIDE_SENTENCE} ${HISTORY}`,
    );
  });

  it('emits the history exactly once, whatever the key count', () => {
    const m = messageFor({ categoryField: 'stage', alsoWrong: 1, andThis: 2 });
    expect(m.split(HISTORY)).toHaveLength(2);
    expect(m.endsWith(` ${HISTORY}`)).toBe(true);
  });

  it('keys from TWO families now surface BOTH prescriptions, in declaration order', () => {
    // The one deliberate behaviour change in the fold. The hand-written map
    // was an if/else chain: a widget carrying `categoryField` AND `component`
    // got only the legacy-analytics answer, and the quarantine verdict was
    // silently dropped. Sets answer independently — one bullet each, ordered
    // as declared — and each family speaks exactly once however many of its
    // members were written.
    const m = messageFor({ categoryField: 'stage', component: {} });
    const legacy = 'The pre-ADR-0021 inline analytics shape';
    const quarantine = '`component` and inline `data` are objectui-internal renderer capabilities';
    expect(m).toContain(legacy);
    expect(m).toContain(quarantine);
    expect(m.indexOf(legacy)).toBeLessThan(m.indexOf(quarantine));
    expect(m.endsWith(` ${HISTORY}`)).toBe(true);
    // Once per family, not once per member.
    expect(m.split(legacy)).toHaveLength(2);
  });

  it('a set answers once however many of its members are written', () => {
    const m = messageFor({ categoryField: 'stage', valueField: 'amount', aggregate: 'sum' });
    expect(m.split('The pre-ADR-0021 inline analytics shape')).toHaveLength(2);
    expect(m.endsWith(` ${HISTORY}`)).toBe(true);
  });
});

describe('DashboardSchema', () => {
  it('parses a dataset-bound dashboard', () => {
    const d = DashboardSchema.parse({
      name: 'sales_overview', label: 'Sales Overview',
      widgets: [
        { id: 'kpi', type: 'metric', dataset: 'sales', values: ['revenue'], layout: { x: 0, y: 0, w: 3, h: 2 } },
        { id: 'chart', type: 'bar', dataset: 'sales', dimensions: ['stage'], values: ['revenue'], layout: { x: 3, y: 0, w: 6, h: 4 } },
      ],
    });
    expect(d.widgets).toHaveLength(2);
  });

  it('parses a designer-authored dashboard whose widgets omit layout', () => {
    const d = DashboardSchema.parse({
      name: 'delivery_exec_overview', label: 'Delivery Executive Overview',
      widgets: [
        { id: 'widget_1', type: 'metric', dataset: 'showcase_task_metrics', values: ['task_count'] },
        { id: 'widget_2', type: 'donut', dataset: 'showcase_task_metrics', dimensions: ['status'], values: ['task_count'] },
      ],
    });
    expect(d.widgets.every((w) => w.layout === undefined)).toBe(true);
  });

  it('Dashboard.create factory parses + returns a typed dashboard', () => {
    const d = Dashboard.create({
      name: 'dash_x', label: 'D',
      widgets: [{ id: 'wid_x', type: 'metric', dataset: 'sales', values: ['revenue'], layout: { x: 0, y: 0, w: 3, h: 2 } }],
    });
    expect(d.name).toBe('dash_x');
  });

  it('supports columns/gap/refresh/dateRange/globalFilters', () => {
    const d = DashboardSchema.parse({
      name: 'dash_x', label: 'D', columns: 12, gap: 4, refreshIntervalSeconds: 60,
      dateRange: { field: 'close_date', defaultRange: 'this_quarter' },
      globalFilters: [{ field: 'owner', type: 'lookup' }],
      widgets: [{ id: 'wid_x', type: 'metric', dataset: 'sales', values: ['revenue'], layout: { x: 0, y: 0, w: 3, h: 2 } }],
    });
    expect(d.columns).toBe(12);
    expect(d.globalFilters).toHaveLength(1);
  });
});

describe('Dashboard presentation sub-schemas', () => {
  it('DashboardHeaderSchema + action', () => {
    const h = DashboardHeaderSchema.parse({ showTitle: true, actions: [{ label: 'New', actionUrl: '/new', actionType: 'modal' }] });
    expect(h.actions).toHaveLength(1);
    expect(DashboardHeaderActionSchema.parse({ label: 'X', actionUrl: '/x' }).label).toBe('X');
  });

  it('WidgetColorVariantSchema + WidgetActionTypeSchema enums', () => {
    expect(WidgetColorVariantSchema.parse('blue')).toBe('blue');
    expect(WidgetActionTypeSchema.parse('flow')).toBe('flow');
    expect(() => WidgetColorVariantSchema.parse('chartreuse')).toThrow();
  });

  it('GlobalFilterSchema + GlobalFilterOptionsFromSchema', () => {
    const f = GlobalFilterSchema.parse({ field: 'owner', type: 'lookup', optionsFrom: { object: 'user', valueField: 'id', labelField: 'name' }, scope: 'dashboard' });
    expect(f.scope).toBe('dashboard');
    expect(GlobalFilterOptionsFromSchema.parse({ object: 'user', valueField: 'id', labelField: 'name' }).object).toBe('user');
  });

  it('GlobalFilterSchema.name — optional stable variable key', () => {
    const named = GlobalFilterSchema.parse({ name: 'region', field: 'sales_region', type: 'select' });
    expect(named.name).toBe('region');
    // name stays optional — runtime defaults it to `field`.
    expect(GlobalFilterSchema.parse({ field: 'region' }).name).toBeUndefined();
  });

  describe('GlobalFilterSchema.object — i18n label-resolution key', () => {
    it('accepts a string object name and threads it through unchanged', () => {
      const f = GlobalFilterSchema.parse({ field: 'sales_channel', type: 'select', object: 'opportunity' });
      expect(f.object).toBe('opportunity');
    });

    it('is optional — absent stays absent, no default materializes', () => {
      const f = GlobalFilterSchema.parse({ field: 'sales_channel', type: 'select' }) as Record<string, unknown>;
      expect(f.object).toBeUndefined();
      expect('object' in f).toBe(false);
    });

    it('rejects a non-string value', () => {
      expect(() => GlobalFilterSchema.parse({ field: 'x', object: 123 } as any)).toThrow();
      expect(() => GlobalFilterSchema.parse({ field: 'x', object: true } as any)).toThrow();
      expect(() => GlobalFilterSchema.parse({ field: 'x', object: null } as any)).toThrow();
    });

    it('is independent of optionsFrom.object — the two may name different objects', () => {
      // A filter targeting `opportunity.owner` with its dropdown options
      // sourced from `user` — the label-resolution object and the
      // options-source object are deliberately allowed to differ.
      const f = GlobalFilterSchema.parse({
        field: 'owner',
        type: 'lookup',
        object: 'opportunity',
        optionsFrom: { object: 'user', valueField: 'id', labelField: 'name' },
      });
      expect(f.object).toBe('opportunity');
      expect(f.optionsFrom?.object).toBe('user');
    });

    it('does not disturb GlobalFilterSchema unknown-key strictness', () => {
      const res = GlobalFilterSchema.safeParse({ field: 'x', object: 'opportunity', bogusKey: true } as any);
      expect(res.success).toBe(false);
      if (!res.success) {
        const unknown = res.error.issues.find((i) => i.code === 'unrecognized_keys');
        expect(unknown).toBeDefined();
        expect(unknown!.message).toContain('bogusKey');
      }
    });

    it('declares a string JSON-Schema slot, not required', () => {
      const js = z.toJSONSchema(GlobalFilterSchema as unknown as z.ZodType, {
        unrepresentable: 'any',
        io: 'input',
      }) as any;
      const prop = js.properties?.object;
      expect(prop).toBeDefined();
      expect(prop.type).toBe('string');
      expect(js.required ?? []).not.toContain('object');
    });
  });

  it('DashboardWidgetSchema.filterBindings — field override / opt-out', () => {
    const w = DashboardWidgetSchema.parse({
      id: 'accounts_signed', type: 'line', dataset: 'accounts', values: ['count'],
      filterBindings: { dateRange: 'signed_at', region: 'sales_region', status: false },
    });
    expect(w.filterBindings).toEqual({ dateRange: 'signed_at', region: 'sales_region', status: false });
    // Only string (field name) or literal false are valid binding values.
    expect(() => DashboardWidgetSchema.parse({
      id: 'w_bad', type: 'metric', dataset: 'sales', values: ['revenue'],
      filterBindings: { region: true },
    })).toThrow();
  });
});

/**
 * #4614 — the date-range preset vocabulary, and the `defaultValue` check it
 * makes possible.
 *
 * Before this, `dateRange.defaultRange` was an enum (a typo there was already an
 * author-time error) while a `globalFilters` entry of `type: 'date'` accepted
 * any `string | number | boolean` unchecked. A misspelled preset therefore
 * failed silently and late — the renderer cannot lift it to a range, falls
 * through to "a bare string means equality on that day", and emits a condition
 * no row matches. The dashboard reads 0 everywhere and looks deliberately empty.
 */
describe('date-range preset vocabulary — one source, in the spec', () => {
  const dateFilter = (defaultValue: unknown) =>
    GlobalFilterSchema.parse({ field: 'created_at', type: 'date', defaultValue });

  it('is a closed vocabulary — counts pinned so a silent add/drop is loud', () => {
    // ADR-0122 receipt convention: assert the count, not just membership, so a
    // name appearing or vanishing cannot ride in under a passing test.
    // 13 shipped, plus next_month, next_quarter and next_30_days.
    expect(DATE_RANGE_PRESETS).toHaveLength(16);
    expect(DATE_RANGE_DEFAULT_RANGES).toHaveLength(17);

    // `custom` names no window — it is a `defaultRange` sentinel only.
    expect(DATE_RANGE_PRESETS).not.toContain('custom');
    expect(DATE_RANGE_DEFAULT_RANGES).toContain('custom');
    expect(new Set(DATE_RANGE_PRESETS).size).toBe(DATE_RANGE_PRESETS.length);
  });

  it('`dateRange.defaultRange` accepts exactly what it accepted before the extraction', () => {
    // The vocabulary moved out of this enum into a shared constant; this is the
    // assertion that the move was value-preserving.
    for (const range of DATE_RANGE_DEFAULT_RANGES) {
      const d = DashboardSchema.parse({
        name: 'dash_x', label: 'D', dateRange: { field: 'created_at', defaultRange: range },
        widgets: [{ id: 'wid_x', type: 'metric', dataset: 'sales', values: ['revenue'] }],
      });
      expect(d.dateRange?.defaultRange).toBe(range);
    }
    expect(() => DashboardSchema.parse({
      name: 'dash_x', label: 'D', dateRange: { defaultRange: 'last_7_dayz' },
      widgets: [{ id: 'wid_x', type: 'metric', dataset: 'sales', values: ['revenue'] }],
    })).toThrow();
  });

  it('accepts every preset name as a date filter default', () => {
    for (const preset of DATE_RANGE_PRESETS) {
      expect(dateFilter(preset).defaultValue).toBe(preset);
    }
  });

  it('accepts an ISO date — day, or day with an instant', () => {
    expect(dateFilter('2026-01-15').defaultValue).toBe('2026-01-15');
    expect(dateFilter('2026-01-15T08:30:00Z').defaultValue).toBe('2026-01-15T08:30:00Z');
  });

  it('accepts a KNOWN date-macro token, wrapped either way', () => {
    expect(dateFilter('{today}').defaultValue).toBe('{today}');
    expect(dateFilter('${30_days_ago}').defaultValue).toBe('${30_days_ago}');
    // The macro vocabulary is asked, not restated — an unknown token is exactly
    // the typo this guard exists to catch.
    expect(() => dateFilter('{yesteryear}')).toThrow();
  });

  it('REJECTS a misspelled preset name', () => {
    // The regression this issue is about. `last_7_dayz` reaches a query as
    // `created_at = 'last_7_dayz'` and the backend answers 200 OK with a zero.
    expect(() => dateFilter('last_7_dayz')).toThrow();
    expect(() => dateFilter('last-7-days')).toThrow();
    expect(() => dateFilter('Last 7 Days')).toThrow();
    expect(() => dateFilter('lastweek')).toThrow();
  });

  it('REJECTS `custom` — a sentinel with no bounds of its own', () => {
    // Legal as `dateRange.defaultRange`, meaningless as a bare filter value:
    // there is no from/to for it to hand over.
    expect(() => dateFilter('custom')).toThrow();
  });

  it('REJECTS a non-string default on a date filter', () => {
    expect(() => dateFilter(0)).toThrow();
    expect(() => dateFilter(true)).toThrow();
  });

  it('names the offending value and all three legal spellings', () => {
    // House rule: a strict gate ships with text an author can act on. Without
    // the value quoted back, a dashboard with several date filters gives no clue
    // WHICH one is wrong.
    let message = '';
    try { dateFilter('last_7_dayz'); } catch (e) { message = String(e); }

    expect(message).toContain('last_7_dayz');
    expect(message).toContain('last_7_days');       // the preset list, i.e. the fix
    expect(message).toContain('2026-01-15');        // the ISO form
    expect(message).toContain('{30_days_ago}');     // the macro form
  });

  it('REJECTS the period key {current_iso_week} — a week key is not a date', () => {
    // `PERIOD_KEY_TOKENS` is its own list, never a member of `DATE_MACRO_TOKENS`,
    // so a date filter refuses it in both wrappings.
    expect(() => dateFilter('{current_iso_week}')).toThrow();
    expect(() => dateFilter('${current_iso_week}')).toThrow();
  });

  it('accepts the period key {current_iso_week} as a text filter default, as written', () => {
    // Resolved by the renderer each time the dashboard opens; the schema keeps
    // the token. A literal week key stays a fixed default.
    expect(GlobalFilterSchema.parse({
      field: 'cost_week', type: 'text', defaultValue: '{current_iso_week}',
    }).defaultValue).toBe('{current_iso_week}');
    expect(GlobalFilterSchema.parse({
      field: 'cost_week', type: 'text', defaultValue: '2026-W47',
    }).defaultValue).toBe('2026-W47');
  });

  it('leaves every OTHER filter type untouched', () => {
    // A `select` filter's options are the author's own vocabulary — a value that
    // happens to look like a preset name is none of this check's business.
    expect(GlobalFilterSchema.parse({
      field: 'time_period', type: 'select', defaultValue: 'this_quarter',
    }).defaultValue).toBe('this_quarter');
    expect(GlobalFilterSchema.parse({
      field: 'period', type: 'select', defaultValue: 'last_7_dayz',
    }).defaultValue).toBe('last_7_dayz');
    expect(GlobalFilterSchema.parse({ field: 'q', type: 'text', defaultValue: 'today' }).defaultValue).toBe('today');
    expect(GlobalFilterSchema.parse({ field: 'n', type: 'number', defaultValue: 7 }).defaultValue).toBe(7);
    // A date filter with no default is still perfectly legal.
    expect(GlobalFilterSchema.parse({ field: 'created_at', type: 'date' }).defaultValue).toBeUndefined();
  });

  it('does not break the shipped System Overview dashboard', () => {
    // packages/platform-objects/.../system_overview.dashboard.ts — the only
    // date-filter default in the tree, and a legal one. Pinned here so the
    // strictness cannot regress a real, shipped declaration.
    expect(dateFilter('last_7_days').defaultValue).toBe('last_7_days');
  });
});

// ============================================================================
// [#4876] `widgets[].responsive` is RETIRED — mirrors #3896's `view.responsive`
// ============================================================================
//
// RUNTIME assertions, deliberately. #4642 established that a compile-time pin in
// `packages/spec` was a no-op until #5286: `tsconfig.json` excluded `**/*.test.ts` and
// `vitest.config.ts` never enables `typecheck`, so an `Assert< Equal< … > >`
// here was dead text until #5286. The tombstone's `tsc` channel is proved by the build
// of the packages that author dashboards, not by this file.
//
// The pair below is the whole contract of this retirement: the widget embed
// REJECTS with the prescription, and the shared shape it used to reference is
// untouched everywhere else. Splitting one shared schema's two embeds is
// exactly the change that silently over-reaches, so the control is not optional.
describe('DashboardWidgetSchema — retired `responsive`', () => {
  const widget = { id: 'orders_kpi', type: 'metric', dataset: 'orders', values: ['total'] };

  it('REFUSES an authored `responsive` as a strict unknown key, pointing at the upgrade guide (#25767)', () => {
    let message = '';
    try {
      DashboardWidgetSchema.parse({
        ...widget,
        responsive: { columns: { xs: 12, lg: 4 }, hiddenOn: ['xs'] },
      });
    } catch (e) { message = String((e as Error).message); }

    // The tombstone was a 16.x retirement kit and aged out (ADR-0087 D2 = A):
    // the strict widget shape refuses the key, and the refusal's trailing
    // sentence names the guide that carries the prescription (the #11027
    // `responsiveStyles` redirect included) from here. Never a silent strip.
    expect(message).toMatch(/Unrecognized key\(s\)[^\n]*`responsive`/);
    expect(message).toMatch(/Keys retired before the previous protocol major are no longer prescribed here/);
    expect(message).toMatch(/https:\/\/objectstack\.ai\/docs\/protocol-upgrade/);
  });

  it('still accepts a widget with no `responsive` (the retirement strips nothing else)', () => {
    const w = DashboardWidgetSchema.parse(widget);
    expect(w).not.toHaveProperty('responsive');
    expect(w.dataset).toBe('orders');
  });

  // ── The former CONTROLs, inverted by #11027 ────────────────────────────────
  // Until #11027 two controls here asserted that `ResponsiveConfigSchema`
  // stayed exported and that `page.components[].responsive` round-tripped —
  // the "only this embed goes" contract of #4876. The #11027 measurement
  // falsified the premise those controls encoded (nothing ever read the page
  // key either), so the shape left with its last carrier and the page key is
  // a tombstone of its own, pinned in `page.test.ts`
  // ("[#11027] PageComponentSchema — retired `responsive`"). The surviving
  // control is the channel the corrected prescriptions point at:
  it('CONTROL: `responsiveStyles` on a page component still parses (ADR-0065)', async () => {
    const { PageComponentSchema } = await import('./page.zod');
    const c = PageComponentSchema.parse({
      type: 'page:sidebar', properties: {},
      responsiveStyles: { small: { display: 'none' } },
    });
    expect(c.responsiveStyles).toEqual({ small: { display: 'none' } });
  });
});

// ============================================================================
// [#5010] the widget action trio + `aria` are RETIRED
// ============================================================================
//
// RUNTIME assertions for the same reason the #4876 block above gives: a
// compile-time pin in `packages/spec` was dead text until #5286 (#4642). The tombstone's
// `tsc` channel is proved by the build of the packages that author dashboards.
//
// Two affordances, one block, because they were retired as one change:
//   - `actionUrl`/`actionType`/`actionIcon` — a per-widget action BUTTON that no
//     renderer has ever drawn (every dispatched action comes from
//     `header.actions[]`);
//   - `aria` — ARIA attributes that never reached the DOM, the dashboard-level
//     `aria` retired by #3896 one level down.
describe('DashboardWidgetSchema — retired action trio + `aria`', () => {
  const widget = { id: 'orders_kpi', type: 'metric', dataset: 'orders', values: ['total'] };

  const parseWith = (extra: Record<string, unknown>): string => {
    try {
      DashboardWidgetSchema.parse({ ...widget, ...extra });
    } catch (e) { return String((e as Error).message); }
    return '';
  };

  it.each([
    ['actionUrl', 'export_dashboard_pdf'],
    ['actionType', 'script'],
    ['actionIcon', 'download'],
  ] as const)('REFUSES an authored `%s` as a strict unknown key, pointing at the upgrade guide (#25767)', (key, value) => {
    const message = parseWith({ [key]: value });

    // The trio's tombstones were 16.x retirement kits and aged out (ADR-0087
    // D2 = A). The strict widget shape refuses each key; the "delete all
    // three, the button lives on `header.actions[]`" prescription is the
    // guide's now, named by the refusal's trailing sentence. Never a strip.
    expect(message).toMatch(new RegExp(`Unrecognized key\\(s\\)[^\\n]*\`${key}\``));
    expect(message).toMatch(/Keys retired before the previous protocol major are no longer prescribed here/);
    expect(message).toMatch(/https:\/\/objectstack\.ai\/docs\/protocol-upgrade/);
  });

  it('REFUSES an authored `aria` the same way (#25767)', () => {
    const message = parseWith({ aria: { ariaLabel: 'Total orders' } });

    // The surviving `aria` carriers (`page.aria`, `page.components[].aria`)
    // are enumerated in `aria-carrier-tombstones.test.ts`; this refusal no
    // longer names them itself — the guide does.
    expect(message).toMatch(/Unrecognized key\(s\)[^\n]*`aria`/);
    expect(message).toMatch(/https:\/\/objectstack\.ai\/docs\/protocol-upgrade/);
  });

  it('still accepts a widget carrying none of the four (nothing else was stripped)', () => {
    const w = DashboardWidgetSchema.parse(widget);
    for (const k of ['actionUrl', 'actionType', 'actionIcon', 'aria']) {
      expect(w).not.toHaveProperty(k);
    }
    expect(w.dataset).toBe('orders');
    expect(w.values).toEqual(['total']);
  });

  // ── CONTROLS: only the WIDGET embeds go ────────────────────────────────────
  it('CONTROL: `header.actions[]` still takes the whole action vocabulary', () => {
    const d = DashboardSchema.parse({
      name: 'ops', label: 'Ops',
      header: {
        actions: [{ label: 'Export', actionUrl: 'export_dashboard_pdf', actionType: 'script', icon: 'download' }],
      },
      widgets: [widget],
    });
    // The header action is the live dispatch path (DashboardRenderer builds an
    // ActionDef from exactly these keys) — it must round-trip untouched.
    expect(d.header?.actions?.[0]).toMatchObject({
      label: 'Export', actionUrl: 'export_dashboard_pdf', actionType: 'script', icon: 'download',
    });
  });

  it('CONTROL: `AriaPropsSchema` is still exported and still parses', async () => {
    const ui = await import('./index');
    expect(ui.AriaPropsSchema).toBeTruthy();
    expect(ui.AriaPropsSchema.parse({ ariaLabel: 'Total orders' }).ariaLabel).toBe('Total orders');
  });

  it('CONTROL: `page.components[].aria` parses exactly as before', async () => {
    const { PageComponentSchema } = await import('./page.zod');
    const c = PageComponentSchema.parse({
      type: 'page:sidebar', properties: {}, aria: { ariaLabel: 'Sidebar' },
    });
    expect(c.aria).toEqual({ ariaLabel: 'Sidebar' });
  });
});

// #15680 (stack card 5/6 of #14478) — ruling B. The old spelling is a
// `retiredKey()` tombstone; asserted on the issue CODE and the prescription,
// never on a bare `toThrow()` — `DashboardSchema` IS `strictObject`, so a bare
// throw assertion passes identically on the unrecognized-key error, which is
// exactly the error that cannot carry the rename.
//
// The alias half is the part with no other guard: `refresh` / `autoRefresh` /
// `pollInterval` were rename hints pointing at the OLD spelling, and a hint
// left pointing at a tombstone would prescribe a key the shape refuses.
describe('dashboard.refreshInterval carries its unit', () => {
  const base = { name: 'dash_x', label: 'D', widgets: [] };

  it('REFUSES the retired `refreshInterval` with the rename in the message', () => {
    const result = DashboardSchema.safeParse({ ...base, refreshInterval: 60 });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.path.join('.') === 'refreshInterval');
    expect(issue).toBeDefined();
    expect(issue!.code).not.toBe('unrecognized_keys');
    expect(issue!.message).toContain('`dashboard.refreshInterval` was renamed to `refreshIntervalSeconds`');
  });

  it('accepts `refreshIntervalSeconds` at the same magnitude', () => {
    expect(DashboardSchema.parse({ ...base, refreshIntervalSeconds: 60 }).refreshIntervalSeconds).toBe(60);
  });

  it('prescribes the NEW spelling from all three rename-hint aliases', () => {
    for (const alias of ['refresh', 'autoRefresh', 'pollInterval']) {
      const result = DashboardSchema.safeParse({ ...base, [alias]: 60 });
      expect(result.success).toBe(false);
      const message = result.error!.issues.map((i) => i.message).join('\n');
      expect(message).toContain('refreshIntervalSeconds');
      // A hint still naming the tombstone would send the author to a key the
      // shape refuses — the one failure this rename could introduce silently.
      expect(message).not.toMatch(/`refreshInterval`(?!Seconds)/);
    }
  });
});

// ────────────────────────────────────────────────────────────────────────────
// #16458 — item-level property names: the header-action row schema carries a
// `title` per field, and the form declares the same children with the same
// labels
// ────────────────────────────────────────────────────────────────────────────

describe('DashboardHeaderAction fields carry an item-level `title`', () => {
  const ROW_TITLES: Record<string, string> = {
    label: 'Label',
    actionUrl: 'Action URL',
    actionType: 'Action Type',
    icon: 'Icon',
  };

  /**
   * The marker a tombstone's description carries, matched HEAD-ANCHORED and
   * with the trailing space — `retiredKey()` writes `[REMOVED] ${guidance}`
   * (`shared/retired-key.ts`), and so does the element-grain
   * `retiredComponentProps` (`ui/component.zod.ts`), so the head is where both
   * producers put it.
   *
   * ⛔ Not `includes`. Both spellings select the same five keys on this row
   * today, so the choice is about the failure direction rather than today's
   * reading: a tombstone's guidance is free prose, and a live key's
   * `.describe()` may quote the marker while explaining a retirement — under
   * `includes` that key joins a set this test then reports as "every
   * tombstone", and asserting it is untitled would be asserting the opposite
   * of the rule for an authorable key. The repo's other reader of this marker
   * is head-anchored (`isRetirementTombstone`,
   * `data/datasource-credential-redaction.ts`), as is the ledger pin's
   * `RETIRED_PREFIX` (`kernel/repeater-item-titles.test.ts`): one marker, one
   * predicate.
   */
  const RETIRED_DESCRIPTION_PREFIX = '[REMOVED] ';

  /**
   * Every `retiredKey()` tombstone on the dashboard ROOT, BY NAME, derived
   * from `z.toJSONSchema(DashboardSchema)` on this tree — the same set under
   * `io: 'input'` and `io: 'output'`. The five on the `widgets[]` row
   * (`actionIcon`/`actionType`/`actionUrl`/`aria`/`responsive`) were ≤16.x
   * kits and aged out on #25767: the row carries no tombstone now, so the
   * root's 17.x tombstone carries the rule and the row is the control.
   */
  const ROOT_TOMBSTONES = ['refreshInterval'] as const;

  // The console derives the panel schema with `io: 'input'`; `GET /meta`
  // derives it in output mode. The name must survive both.
  for (const io of ['input', 'output'] as const) {
    it(`z.toJSONSchema(DashboardSchema, { io: '${io}' }) names every header.actions[] column`, () => {
      const js = z.toJSONSchema(DashboardSchema, { io, unrepresentable: 'any' }) as any;
      const props = js.properties.header.properties.actions.items.properties;
      expect(Object.keys(props).sort()).toEqual(Object.keys(ROW_TITLES).sort());
      for (const [key, title] of Object.entries(ROW_TITLES)) {
        expect(props[key].title, `items.properties.${key}.title`).toBe(title);
        // The title is an annotation beside the existing description, not in
        // place of it.
        expect(typeof props[key].description).toBe('string');
      }
      // Control — a sibling item property with no authored title has none:
      // the pin above is reading a title, not a default the emitter invents.
      // The controls are the `retiredKey()` TOMBSTONES on the widget row, and
      // the rule is CLASS-wide: a tombstone declares its key unwritable, so an
      // authoring label on ANY of them would advertise it as writable. Naming
      // one carrier here pins one INSTANCE of that rule — the other tombstones
      // could each be titled with this file still green — so the set is
      // DERIVED from the served schema and every member is asserted.
      // (`widgets[].id` held this role until its carrier was titled.)
      const isTombstone = (props: any, k: string) =>
        typeof props[k]?.description === 'string' && props[k].description.startsWith(RETIRED_DESCRIPTION_PREFIX);
      const rootProps = js.properties;
      const tombstones = Object.keys(rootProps).filter((k) => isTombstone(rootProps, k));
      // Floor, BY NAME — the loop below is vacuously green over an EMPTY set,
      // and the `'Widget ID'` leg guards only that the node resolved, not that
      // the predicate still selects anything. A floor rather than an equality:
      // a second tombstone is covered by the loop on the day it lands, which is
      // the reason for deriving the set instead of listing it.
      expect(tombstones.slice().sort()).toEqual(expect.arrayContaining([...ROOT_TOMBSTONES]));
      for (const key of tombstones) {
        expect(rootProps[key].title, `properties.${key}.title`).toBeUndefined();
      }
      // CONTROL (#25767): the `widgets[]` row's five ≤16.x tombstones aged out
      // — they are strict unknown keys now, not rows, so the row derives EMPTY.
      const widgetProps = js.properties.widgets.items.properties;
      expect(Object.keys(widgetProps).filter((k) => isTombstone(widgetProps, k))).toEqual([]);
      // Lit — the authorable sibling really does carry one, so the lines above
      // measure the tombstone rule, not an emitter that never writes titles.
      expect(widgetProps.id.title).toBe('Widget ID');
    });
  }

  it('dashboardForm enumerates the header children and labels the row properties as the schema titles', () => {
    const header = (dashboardForm.sections as any[])
      .flatMap((s) => s.fields ?? [])
      .find((f: any) => f?.field === 'header');
    expect(header?.type).toBe('composite');
    // ALL of the composite's children — the panel prefers a declared list over
    // the schema-derived one, so a partial enumeration would drop a child.
    const headerKeys = Object.keys(
      (z.toJSONSchema(DashboardHeaderSchema, { io: 'input', unrepresentable: 'any' }) as any).properties,
    ).sort();
    expect((header.fields as any[]).map((f) => f.field).sort()).toEqual(headerKeys);
    const actions = (header.fields as any[]).find((f) => f.field === 'actions');
    expect(actions.type).toBe('repeater');
    // The extractor takes the English source from these labels; the panel
    // reads the schema `title`. One name, two spellings, pinned equal.
    const declared = Object.fromEntries((actions.fields as any[]).map((f) => [f.field, f.label]));
    expect(declared).toEqual(ROW_TITLES);
  });

  it('control — `columns` still declares no default and parses to undefined when absent (the renderer infers it from widget spans)', () => {
    const js = z.toJSONSchema(DashboardSchema, { io: 'input', unrepresentable: 'any' }) as any;
    expect(js.properties.columns.default).toBeUndefined();
    const parsed = DashboardSchema.parse({ name: 'dash_x', label: 'D', widgets: [] });
    expect(parsed.columns).toBeUndefined();
    expect('columns' in parsed).toBe(false);
  });
});


/**
 * `options.stageOrder` documented a chart type that cannot be built.
 *
 * The shipped prose is the whole surface here: `stageOrder` is an ungated
 * member of the open `options` bag, so the one sentence an author reads before
 * writing it is the only thing standing between them and a key that parses and
 * does nothing. That sentence named `funnel` / `pyramid` "stages above all",
 * and `pyramid` was removed from `ChartTypeSchema` as a variant that only ever
 * rendered as `funnel` — so its headline example could not be authored at all,
 * and its plural framing read as a promise about ordered marks generally.
 *
 * These pin the corrected prose against BOTH ways it can rot:
 *  - the vocabulary moving under it (a `pyramid` re-admitted to the taxonomy
 *    would make the sentence false in the other direction), and
 *  - the sentence being trimmed back to the plural framing.
 *
 * The renderer half is deliberately NOT pinned here: which chart types consult
 * the forwarded order is objectui's fact, measured against the console this
 * repo ships and reported on the issue, not something `packages/spec` can
 * assert.
 */
/** A minimal dataset-bound widget — everything `stageOrder` is not. */
const WIDGET_BASE = {
  id: 'stage_widget',
  dataset: 'contracts',
  dimensions: ['status'],
  values: ['count'],
  layout: { x: 0, y: 0, w: 6, h: 4 },
} as const;

/** The card's own fixture: an ordered mark that does NOT read the key. */
const nonFunnelWithStageOrder = {
  ...WIDGET_BASE,
  id: 'stage_bars',
  type: 'horizontal-bar',
  options: { stageOrder: ['draft', 'submitted', 'approved'] },
};

describe('DashboardWidgetOptions.stageOrder — the shipped doc string', () => {
  const description = () => {
    const d = (DashboardWidgetOptionsSchema as unknown as {
      shape: { stageOrder: { description?: string } };
    }).shape.stageOrder.description;
    expect(typeof d).toBe('string');
    return d as string;
  };

  it('names `funnel` and never `pyramid`', () => {
    const d = description();
    expect(d).toMatch(/funnel/);
    expect(d).not.toMatch(/pyramid.*(is|are) (a|the) (chart|widget) type/i);
    // The word may only appear as the correction that it does NOT exist.
    expect(d).toMatch(/no `?pyramid`? widget type/i);
  });

  it('states plainly that no other widget type reads the key', () => {
    const d = description();
    expect(d).toMatch(/only widget type that reads it/);
    // and points the other types at the keys that DO order them
    expect(d).toMatch(/sortBy/);
    expect(d).toMatch(/sortOrder/);
  });

  it('CONTROL — the taxonomy behind that prose: `funnel` parses, `pyramid` does not', () => {
    expect(ChartTypeSchema.safeParse('funnel').success).toBe(true);
    expect(ChartTypeSchema.safeParse('pyramid').success).toBe(false);
    // dark control: a type that never existed refuses the same way, so the
    // `pyramid` refusal above is not an artifact of how the probe is written
    expect(ChartTypeSchema.safeParse('ziggurat').success).toBe(false);
  });

  it('CONTROL — a `funnel` widget carrying `stageOrder` still parses unchanged', () => {
    const w = DashboardWidgetSchema.parse({
      id: 'stage_funnel', type: 'funnel', dataset: 'contracts',
      dimensions: ['status'], values: ['count'],
      layout: { x: 0, y: 0, w: 6, h: 4 },
      options: { stageOrder: ['draft', 'submitted', 'approved'] },
    });
    expect(w.options?.stageOrder).toEqual(['draft', 'submitted', 'approved']);
  });

  it('the key is GATED: a non-funnel widget carrying it is refused', () => {
    // The behaviour this pin replaces: until the ADR-0049 gate landed, this
    // very fixture PARSED and round-tripped the array, which is finding 1 of
    // the card — accepted, forwarded, and consulted by no renderer branch.
    const r = DashboardWidgetSchema.safeParse(nonFunnelWithStageOrder);
    expect(r.success).toBe(false);
  });
});


/**
 * `options.stageOrder` is gated to the one widget `type` that reads it
 * (ADR-0049 enforce-or-remove).
 *
 * The key is declared inside `DashboardWidgetOptionsSchema` — an OPEN bag —
 * while the `type` that decides whether it means anything is that object's
 * sibling one level up on `DashboardWidgetSchema`. So the rule cannot be a
 * per-field refinement on `stageOrder`, and these pin it where it has to live:
 * an object-level check on the widget, refusing at the key's own path.
 *
 * Every leg here is BEHAVIOURAL — `safeParse` on an authored widget — never a
 * reading of the schema's source or of its `.describe()` prose. The doc-string
 * pins above are a separate claim about a separate surface; a gate proven by
 * reading the sentence that documents it proves nothing.
 *
 * The refusal message carries three things because the defect was SILENCE, and
 * a bare "unrecognized key" would answer silence with a shrug: the key, the
 * type this widget carries, and the one type that honours it — plus where the
 * other types' ordering actually lives.
 */
describe('DashboardWidgetOptions.stageOrder — the ADR-0049 type gate', () => {
  const refusal = (widget: unknown) => {
    const r = DashboardWidgetSchema.safeParse(widget);
    expect(r.success).toBe(false);
    const issues = r.success ? [] : r.error.issues;
    const custom = issues.filter((i) => i.code === 'custom');
    expect(custom).toHaveLength(1);
    return custom[0];
  };

  it('refuses at the key\'s own path, not at the widget or the options bag', () => {
    expect(refusal(nonFunnelWithStageOrder).path.join('.')).toBe('options.stageOrder');
  });

  it('names the key, the type authored, and the one type that reads it', () => {
    const message = refusal(nonFunnelWithStageOrder).message;
    expect(message).toContain('`options.stageOrder`');
    // the type the author actually wrote, verbatim — not a generic "this type"
    expect(message).toContain("`type: 'horizontal-bar'`");
    expect(message).toContain("`type: 'funnel'`");
    // and where ordering lives for every other type
    expect(message).toContain('sortBy');
    expect(message).toContain('sortOrder');
  });

  it('names whichever type was authored — the message is not a fixed string', () => {
    // Two different authored types produce two different messages, so the
    // assertion above cannot be satisfied by a message that hard-codes one.
    const pie = refusal({ ...WIDGET_BASE, type: 'pie', options: { stageOrder: ['a', 'b'] } }).message;
    expect(pie).toContain("`type: 'pie'`");
    expect(pie).not.toContain("`type: 'horizontal-bar'`");
  });

  it('CONTROL — a `funnel` widget carrying `stageOrder` still parses, value intact', () => {
    const w = DashboardWidgetSchema.parse({
      ...WIDGET_BASE, type: 'funnel',
      options: { stageOrder: ['draft', 'submitted', 'approved'] },
    });
    expect(w.options?.stageOrder).toEqual(['draft', 'submitted', 'approved']);
  });

  it('CONTROL — a `horizontal-bar` widget WITHOUT `stageOrder` still parses', () => {
    // The accept set moved for exactly one shape. A non-funnel widget carrying
    // the other `options` members — which every widget type genuinely reads,
    // because they lower into the dataset query rather than into a chart
    // branch — is untouched.
    const w = DashboardWidgetSchema.parse({
      ...WIDGET_BASE, type: 'horizontal-bar',
      options: { sortBy: 'count', sortOrder: 'desc', limit: 10 },
    });
    expect(w.options?.sortBy).toBe('count');
    expect('stageOrder' in (w.options ?? {})).toBe(false);
  });

  it('CONTROL — a `horizontal-bar` widget with no `options` at all still parses', () => {
    expect(DashboardWidgetSchema.safeParse({ ...WIDGET_BASE, type: 'horizontal-bar' }).success).toBe(true);
  });

  it('a widget that declares NO type is refused, and the message says the type is missing', () => {
    // `type` carries `.default('metric')` and zod applies defaults BEFORE
    // object-level checks, so an omitted `type` is indistinguishable here from
    // an authored `metric`. The verdict is right either way — `metric` reads
    // the key no more than `horizontal-bar` does — and the message carries the
    // extra sentence for exactly this case.
    const message = refusal({ ...WIDGET_BASE, options: { stageOrder: ['a', 'b'] } }).message;
    expect(message).toContain("`type: 'metric'`");
    expect(message).toContain('declares no `type` at all');
  });

  it('an authored `metric` gets the same message — the gate cannot tell them apart', () => {
    const message = refusal({ ...WIDGET_BASE, type: 'metric', options: { stageOrder: ['a', 'b'] } }).message;
    expect(message).toContain('declares no `type` at all');
  });

  it('a `type` outside the enum reports the TYPE refusal alone, not both', () => {
    // Measured, and pinned so a later zod upgrade cannot change it silently:
    // `ChartTypeSchema`'s `invalid_value` aborts, so object-level checks are
    // skipped for that input. The author fixes the type first and meets the
    // stage-order refusal on the next parse — the two are never seen together.
    const r = DashboardWidgetSchema.safeParse({
      ...WIDGET_BASE, type: 'ziggurat', options: { stageOrder: ['a', 'b'] },
    });
    expect(r.success).toBe(false);
    const issues = r.success ? [] : r.error.issues;
    expect(issues.map((i) => i.code)).toEqual(['invalid_value']);
    expect(issues[0]?.path.join('.')).toBe('type');
  });

  it('the gate does NOT reach the array\'s contents — a misspelled stage still parses', () => {
    // Stated as a pin rather than left implied: whether a stored value exists
    // is a fact about the dataset's dimension, not about the widget, and is
    // not reachable from this schema. A funnel with a stage nobody declared
    // renders that stage in the sentinel position and nothing here refuses it.
    expect(DashboardWidgetSchema.safeParse({
      ...WIDGET_BASE, type: 'funnel', options: { stageOrder: ['drafft', 42, true] },
    }).success).toBe(true);
  });

  it('the rule the door runs is the EXPORT, attached by identifier — no inline copy', () => {
    // The reason this check is exported at all (the lesson of the `.shape`
    // mirrors): a consumer that spreads `DashboardWidgetSchema.shape` gets the
    // FIELDS and drops every object-level check, so it needs the rule as a
    // function it can re-attach. That is only true if the door runs the
    // exported function rather than a copy that can drift away from it.
    const src = readFileSync(new URL('./dashboard.zod.ts', import.meta.url), 'utf8');
    expect(src).toContain('export function checkDashboardWidgetStageOrder(');
    // exactly one declaration, so the count below keys on an unambiguous name
    expect(src.match(/^\s*(export )?function checkDashboardWidgetStageOrder\b/gm)).toHaveLength(1);
    // …and exactly one attachment, on its own line
    expect(src.match(/^[ \t]*\.superRefine\(checkDashboardWidgetStageOrder\)/gm)).toHaveLength(1);
  });

  it('`@objectstack/spec/ui` ships the same function object', () => {
    expect((ui as Record<string, unknown>).checkDashboardWidgetStageOrder)
      .toBe(checkDashboardWidgetStageOrder);
    expect(checkDashboardWidgetStageOrder.length).toBe(2);
  });

  it('the gate travels with the widget through `DashboardSchema.widgets[]`', () => {
    const r = DashboardSchema.safeParse({
      name: 'legal_dashboard', label: 'Legal', widgets: [nonFunnelWithStageOrder],
    });
    expect(r.success).toBe(false);
    const paths = (r.success ? [] : r.error.issues).map((i) => i.path.join('.'));
    expect(paths).toContain('widgets.0.options.stageOrder');
  });
});

/**
 * [#17779] objectui#8894 ruling D — a metric-family widget declares EXACTLY one
 * measure.
 *
 * The maintainer took **D** on objectui#8894 (decision batch #119 item 4,
 * 2026-09-12 「同意」): judge the protocol wrong rather than invent display
 * semantics for `values[1..]`. Before this, `values` was
 * `z.array(z.string()).min(1)` with no upper bound on EVERY widget type, so a
 * `metric` tile could declare three measures, the query ran all three, and the
 * tile rendered `values[0]`.
 *
 * "Exactly one" is the CONJUNCTION of two rules and the tests below read both:
 * the field's own `.min(1)` (0 measures → `too_small`) and
 * `checkDashboardWidgetMetricMeasureArity` (>1 on the family → `custom` at
 * `values`).
 */
describe('DashboardWidgetSchema — the metric family takes exactly one measure', () => {
  const widget = (over: Record<string, unknown>) => ({ ...WIDGET_BASE, ...over });
  const refusal = (value: Record<string, unknown>) => {
    const r = DashboardWidgetSchema.safeParse(value);
    expect(r.success).toBe(false);
    const issues = r.success ? [] : r.error.issues;
    expect(issues).toHaveLength(1);
    return issues[0]!;
  };

  // The family, read off the refusal rather than re-listed as a literal: the
  // message interpolates the authored type, so a member silently dropped from
  // the set would fail HERE rather than in a list that agrees with itself.
  const FAMILY = ['metric', 'kpi', 'gauge', 'solid-gauge', 'bullet'] as const;

  it.each(FAMILY)('refuses two measures on a `%s` tile, at `values`', (type) => {
    const issue = refusal(widget({ type, values: ['amount_sum', 'count'] }));
    expect(issue.code).toBe('custom');
    expect(issue.path.join('.')).toBe('values');
    expect(issue.message).toContain(`\`type: '${type}'\``);
  });

  it.each(FAMILY)('accepts ONE measure on a `%s` tile — the legal single-value card', (type) => {
    expect(DashboardWidgetSchema.safeParse(widget({ type, values: ['amount_sum'] })).success).toBe(true);
  });

  it('names the widget, the count, and the ruling\'s own prescription', () => {
    const issue = refusal(widget({ id: 'pipeline_total', type: 'metric', values: ['a', 'b', 'c'] }));
    // "The refusal names the widget and says one measure per tile, 'make N
    // tiles for N measures'" — the card's acceptance sentence, as an assertion.
    expect(issue.message).toContain('`pipeline_total`');
    expect(issue.message).toContain('declares 3 measures');
    expect(issue.message).toContain('one measure per tile');
    expect(issue.message).toContain('make N tiles for N measures');
    // …and it names the visuals that DO render several numbers, so "I really
    // want three" has an answer that is not "delete two".
    expect(issue.message).toContain("`type: 'table'`");
  });

  it('a widget that declares NO type is refused too — `type` defaults to `metric`', () => {
    const issue = refusal(widget({ values: ['a', 'b'] }));
    expect(issue.path.join('.')).toBe('values');
    expect(issue.message).toContain("`type: 'metric'`");
    // …and says so, because the gate cannot tell the two apart.
    expect(issue.message).toContain('declares no `type` at all');
  });

  const OTHERS = ['bar', 'horizontal-bar', 'column', 'line', 'area', 'pie', 'donut', 'funnel',
    'scatter', 'treemap', 'sankey', 'combo', 'radar', 'table', 'pivot'] as const;
  // [#21293] `WIDGET_BASE` carries a dimension, and with one the single-series
  // types are refused at two or more measures — by the SIBLING chart check, not
  // by this one. So this block's own claim, "the metric check leaves every
  // non-metric type alone", is read off the metric export directly, and the
  // parse leg keeps only the types no check refuses here.
  const SINGLE_SERIES: readonly string[] = ['pie', 'donut', 'funnel', 'treemap', 'sankey'];

  it.each(OTHERS)('the metric check leaves `%s` — every NON-metric type — silent at three measures', (type) => {
    const out: unknown[] = [];
    checkDashboardWidgetMetricMeasureArity(
      widget({ type, values: ['a', 'b', 'c'] }) as never,
      { addIssue: (i: unknown) => out.push(i) } as unknown as z.RefinementCtx,
    );
    expect(out).toHaveLength(0);
  });

  it.each(OTHERS.filter((t) => !SINGLE_SERIES.includes(t)))(
    'leaves `%s` — a non-metric, non-single-series type — accepting three measures with a dimension, unmoved',
    (type) => {
      expect(DashboardWidgetSchema.safeParse(widget({ type, values: ['a', 'b', 'c'] })).success).toBe(true);
    },
  );

  it('covers the whole taxonomy — the metric family plus the others IS `ChartTypeSchema`', () => {
    // Guards the `it.each` lists above against a new chart type landing in the
    // enum and being covered by neither.
    expect([...FAMILY, ...OTHERS].sort()).toEqual([...ChartTypeSchema.options].sort());
  });

  it('the EMPTY array keeps the field\'s own verdict — not a second `custom` issue', () => {
    // "Exactly one" is `.min(1)` AND this check; the check returns on 0 so the
    // author reads one refusal about an empty tile, not two.
    const issue = refusal(widget({ type: 'metric', values: [] }));
    expect(issue.code).toBe('too_small');
    expect(issue.path.join('.')).toBe('values');
  });

  it('a `type` outside the enum reports the TYPE refusal alone, not both', () => {
    // Same zod behaviour the stage-order gate pins: `invalid_value` on the enum
    // aborts, so object-level checks are skipped for that input.
    const issue = refusal(widget({ type: 'ziggurat', values: ['a', 'b'] }));
    expect(issue.code).toBe('invalid_value');
    expect(issue.path.join('.')).toBe('type');
  });

  it('does NOT reach whether the one measure exists in the dataset', () => {
    // A fact about the dataset, not about the widget — unreachable from here,
    // stated as a pin rather than left implied.
    expect(DashboardWidgetSchema.safeParse(widget({ type: 'metric', values: ['no_such_measure'] })).success)
      .toBe(true);
  });

  it('the rule the door runs is the EXPORT, attached by identifier — no inline copy', () => {
    const src = readFileSync(new URL('./dashboard.zod.ts', import.meta.url), 'utf8');
    expect(src).toContain('export function checkDashboardWidgetMetricMeasureArity(');
    expect(src.match(/^\s*(export )?function checkDashboardWidgetMetricMeasureArity\b/gm)).toHaveLength(1);
    expect(src.match(/^[ \t]*\.superRefine\(checkDashboardWidgetMetricMeasureArity\)/gm)).toHaveLength(1);
  });

  it('`@objectstack/spec/ui` ships the same function object', () => {
    expect((ui as Record<string, unknown>).checkDashboardWidgetMetricMeasureArity)
      .toBe(checkDashboardWidgetMetricMeasureArity);
    expect(checkDashboardWidgetMetricMeasureArity.length).toBe(2);
  });

  it('the gate travels with the widget through `DashboardSchema.widgets[]`', () => {
    const r = DashboardSchema.safeParse({
      name: 'sales_dashboard',
      label: 'Sales',
      widgets: [widget({ type: 'kpi', values: ['a', 'b'] })],
    });
    expect(r.success).toBe(false);
    const paths = (r.success ? [] : r.error.issues).map((i) => i.path.join('.'));
    expect(paths).toContain('widgets.0.values');
  });

  it('the shipped `values` doc string states the arity rule it enforces', () => {
    // declared = documented: the `.describe()` an author reads in the generated
    // reference cannot still say only "at least one".
    const described = (DashboardWidgetSchema as unknown as { shape: Record<string, { description?: string }> })
      .shape.values.description ?? '';
    expect(described).toContain('exactly one');
    for (const type of FAMILY) expect(described).toContain(type);
  });
});

/**
 * [#20958] objectui#8894 ruling D's principle, applied to the chart families — a
 * widget with NO dimension declares two or more measures only on a type that
 * renders them.
 *
 * Before this, `pie` / `donut` / `funnel` / `scatter` / `radar` / `treemap` /
 * `sankey` accepted `values: ['a', 'b']` with no `dimensions` at every door and
 * drew `values[0]`: the rest were queried and dropped. The multi-measure set is
 * ONE exported constant, `DASHBOARD_WIDGET_MULTI_MEASURE_TYPES`; the metric
 * family keeps its own refusal, unchanged, from
 * `checkDashboardWidgetMetricMeasureArity`.
 */
describe('DashboardWidgetSchema — a dimensionless widget takes several measures only on a multi-measure type', () => {
  // No `dimensions` on purpose: WIDGET_BASE carries one, and that is the
  // variable this block turns.
  const DIMLESS = { id: 'pipeline_mix', dataset: 'contracts', layout: { x: 0, y: 0, w: 6, h: 4 } } as const;
  const widget = (over: Record<string, unknown>) => ({ ...DIMLESS, ...over });
  const issuesOf = (value: Record<string, unknown>) => {
    const r = DashboardWidgetSchema.safeParse(value);
    return r.success ? [] : r.error.issues;
  };
  const refusal = (value: Record<string, unknown>) => {
    const issues = issuesOf(value);
    expect(issues).toHaveLength(1);
    return issues[0]!;
  };

  // The seven, read off the refusal rather than off a second constant: the
  // message interpolates the authored type, so a member silently admitted
  // fails HERE rather than in a list that agrees with itself.
  const SEVEN = ['pie', 'donut', 'funnel', 'scatter', 'radar', 'treemap', 'sankey'] as const;
  const FAMILY = ['metric', 'kpi', 'gauge', 'solid-gauge', 'bullet'] as const;

  it('the multi-measure set is exactly the card\'s eight, in ONE exported constant', () => {
    expect([...DASHBOARD_WIDGET_MULTI_MEASURE_TYPES].sort()).toEqual(
      ['table', 'pivot', 'bar', 'column', 'horizontal-bar', 'line', 'area', 'combo'].sort(),
    );
    expect((ui as Record<string, unknown>).DASHBOARD_WIDGET_MULTI_MEASURE_TYPES)
      .toBe(DASHBOARD_WIDGET_MULTI_MEASURE_TYPES);
  });

  it('covers the whole taxonomy — the seven, the metric family and the multi-measure set ARE `ChartTypeSchema`', () => {
    // A new chart type landing in the enum is covered by none of the three
    // lists here and turns this red, instead of slipping past both checks.
    expect([...SEVEN, ...FAMILY, ...DASHBOARD_WIDGET_MULTI_MEASURE_TYPES].sort())
      .toEqual([...ChartTypeSchema.options].sort());
  });

  it.each(SEVEN)('refuses two measures on a dimensionless `%s`, at `values`', (type) => {
    const issue = refusal(widget({ type, values: ['amount_sum', 'count'] }));
    expect(issue.code).toBe('custom');
    expect(issue.path.join('.')).toBe('values');
    expect(issue.message).toContain(`\`type: '${type}'\``);
  });

  it.each(SEVEN)('refuses an EXPLICITLY empty `dimensions: []` on `%s` the same way', (type) => {
    const issue = refusal(widget({ type, dimensions: [], values: ['amount_sum', 'count'] }));
    expect(issue.code).toBe('custom');
    expect(issue.path.join('.')).toBe('values');
  });

  // [#21293] With a dimension, five of the seven are the single-series arm's to
  // refuse (its own block below); this arm's dimensioned control is the two the
  // ruling left out.
  it.each(['scatter', 'radar'] as const)('accepts `%s` with ONE dimension and two measures — the dimensionless arm is about the dimensionless shape', (type) => {
    expect(DashboardWidgetSchema.safeParse(widget({ type, dimensions: ['stage'], values: ['amount_sum', 'count'] })).success)
      .toBe(true);
  });

  it.each(SEVEN)('accepts `%s` with no dimension and ONE measure', (type) => {
    expect(DashboardWidgetSchema.safeParse(widget({ type, values: ['amount_sum'] })).success).toBe(true);
  });

  it.each([...DASHBOARD_WIDGET_MULTI_MEASURE_TYPES])(
    'control: `%s` — in the multi-measure set — accepts three measures with no dimension',
    (type) => {
      expect(DashboardWidgetSchema.safeParse(widget({ type, values: ['a', 'b', 'c'] })).success).toBe(true);
    },
  );

  it('names the widget, the count and the type, and steers to `table`, a bar-family type, or one widget per measure', () => {
    const issue = refusal(widget({ type: 'radar', values: ['a', 'b', 'c'] }));
    expect(issue.message).toContain('`pipeline_mix`');
    expect(issue.message).toContain('declares 3 measures');
    expect(issue.message).toContain("`type: 'radar'`");
    expect(issue.message).toContain("`type: 'table'`");
    expect(issue.message).toContain('bar-family');
    expect(issue.message).toContain('its own widget');
    // The set in the message IS the constant — read, not restated.
    for (const t of DASHBOARD_WIDGET_MULTI_MEASURE_TYPES) expect(issue.message).toContain('`' + t + '`');
  });

  it.each(FAMILY)('the metric family\'s existing refusal is unchanged on a dimensionless `%s` — one issue, the metric check\'s', (type) => {
    const value = widget({ type, values: ['a', 'b'] });
    const issue = refusal(value);
    // The very message the metric export produces on the same body — not a
    // second issue from the dimensionless check, and not a new wording.
    const direct: string[] = [];
    checkDashboardWidgetMetricMeasureArity(
      value as never,
      { addIssue: (i: { message?: string }) => direct.push(String(i.message)) } as unknown as z.RefinementCtx,
    );
    expect(direct).toHaveLength(1);
    expect(issue.code).toBe('custom');
    expect(issue.path.join('.')).toBe('values');
    expect(issue.message).toBe(direct[0]);
  });

  it('a widget that declares NO type is the metric check\'s alone — `type` defaults to `metric`', () => {
    const issue = refusal(widget({ values: ['a', 'b'] }));
    expect(issue.message).toContain("`type: 'metric'`");
    expect(issue.message).toContain('declares no `type` at all');
  });

  it('a `type` outside the enum reports the TYPE refusal alone', () => {
    const issue = refusal(widget({ type: 'ziggurat', values: ['a', 'b'] }));
    expect(issue.code).toBe('invalid_value');
    expect(issue.path.join('.')).toBe('type');
  });

  it('the export judges only the types the spec declares — a mirror\'s wider enum is not refused by it', () => {
    // objectui's `.shape` mirror re-points `type` at a wider enum (`list`,
    // `custom`, component widget types) with no default. Through the spec's
    // door those never reach the check; called directly, the export stays
    // silent on them, and on a typeless widget (the metric default's case).
    const collect = (value: Record<string, unknown>) => {
      const out: unknown[] = [];
      checkDashboardWidgetChartMeasureArity(
        value as never,
        { addIssue: (i: unknown) => out.push(i) } as unknown as z.RefinementCtx,
      );
      return out;
    };
    expect(collect({ id: 'w', type: 'custom', values: ['a', 'b'] })).toHaveLength(0);
    expect(collect({ id: 'w', values: ['a', 'b'] })).toHaveLength(0);
    // Lit control: the same call refuses a declared member of the seven.
    expect(collect({ id: 'w', type: 'pie', values: ['a', 'b'] })).toHaveLength(1);
  });

  it('the rule the door runs is the EXPORT, attached by identifier — no inline copy', () => {
    const src = readFileSync(new URL('./dashboard.zod.ts', import.meta.url), 'utf8');
    expect(src).toContain('export function checkDashboardWidgetChartMeasureArity(');
    expect(src.match(/^\s*(export )?function checkDashboardWidgetChartMeasureArity\b/gm)).toHaveLength(1);
    expect(src.match(/^[ \t]*\.superRefine\(checkDashboardWidgetChartMeasureArity\)/gm)).toHaveLength(1);
    // ONE list: the constant is declared once and no second literal of the set
    // sits beside it.
    expect(src.match(/^export const DASHBOARD_WIDGET_MULTI_MEASURE_TYPES\b/gm)).toHaveLength(1);
  });

  it('`@objectstack/spec/ui` ships the same function object', () => {
    expect((ui as Record<string, unknown>).checkDashboardWidgetChartMeasureArity)
      .toBe(checkDashboardWidgetChartMeasureArity);
    expect(checkDashboardWidgetChartMeasureArity.length).toBe(2);
  });

  it('no longer exports `checkDashboardWidgetDimensionlessMeasureArity` — renamed with its second arm', () => {
    // The surviving export above is the lit control that the namespace is
    // really populated.
    expect('checkDashboardWidgetDimensionlessMeasureArity' in (ui as Record<string, unknown>)).toBe(false);
  });

  it('the gate travels with the widget through `DashboardSchema.widgets[]`', () => {
    const r = DashboardSchema.safeParse({
      name: 'sales_dashboard',
      label: 'Sales',
      widgets: [widget({ type: 'donut', values: ['a', 'b'] })],
    });
    expect(r.success).toBe(false);
    const paths = (r.success ? [] : r.error.issues).map((i) => i.path.join('.'));
    expect(paths).toContain('widgets.0.values');
  });

  it('the shipped `values` doc string states the dimensionless rule, reading the constant', () => {
    const described = (DashboardWidgetSchema as unknown as { shape: Record<string, { description?: string }> })
      .shape.values.description ?? '';
    expect(described).toContain('with no dimensions');
    expect(described).toContain(DASHBOARD_WIDGET_MULTI_MEASURE_TYPES.join('/'));
  });
});

/**
 * [#21293] The single-series arm — `pie` / `donut` / `funnel` / `treemap` /
 * `sankey` take ONE measure WITH a dimension too (triage's ruling on
 * objectui#11417, extending #20958's rule to the dimensioned arm).
 *
 * Before this, `{ type: 'pie', dimensions: ['stage'], values: ['revenue', 'cost'] }`
 * parsed at every door, and objectui's chart renderer drew `revenue` alone: it
 * binds `series[0]` on those five arms. Same check as the dimensionless arm
 * (`checkDashboardWidgetChartMeasureArity`), same `custom` issue at `values`;
 * `scatter` and `radar` with a dimension are outside the ruling.
 */
describe('DashboardWidgetSchema — a single-series type takes one measure WITH a dimension too', () => {
  // `WIDGET_BASE` carries `dimensions: ['status']` — the variable this block
  // holds fixed.
  const widget = (over: Record<string, unknown>) => ({ ...WIDGET_BASE, ...over });
  const issuesOf = (value: Record<string, unknown>) => {
    const r = DashboardWidgetSchema.safeParse(value);
    return r.success ? [] : r.error.issues;
  };
  const refusal = (value: Record<string, unknown>) => {
    const issues = issuesOf(value);
    expect(issues).toHaveLength(1);
    return issues[0]!;
  };
  const collect = (value: Record<string, unknown>) => {
    const out: Array<{ message?: string; path?: unknown }> = [];
    checkDashboardWidgetChartMeasureArity(
      value as never,
      { addIssue: (i: { message?: string; path?: unknown }) => out.push(i) } as unknown as z.RefinementCtx,
    );
    return out;
  };

  // The five, read off the refusal rather than off the module-private constant:
  // the message interpolates the authored type, so a member silently admitted
  // fails HERE rather than in a list that agrees with itself.
  const FIVE = ['pie', 'donut', 'funnel', 'treemap', 'sankey'] as const;
  const FAMILY = ['metric', 'kpi', 'gauge', 'solid-gauge', 'bullet'] as const;

  it.each(FIVE)('refuses two measures on `%s` WITH a dimension, at `values`', (type) => {
    const issue = refusal(widget({ type, values: ['amount_sum', 'count'] }));
    expect(issue.code).toBe('custom');
    expect(issue.path.join('.')).toBe('values');
    expect(issue.message).toContain(`\`type: '${type}'\``);
    expect(issue.message).toContain('single-series');
  });

  it.each(FIVE)('control: accepts ONE measure on `%s` with a dimension', (type) => {
    expect(DashboardWidgetSchema.safeParse(widget({ type, values: ['amount_sum'] })).success).toBe(true);
  });

  it.each(FIVE)('refuses `%s` with TWO dimensions as well — whatever the dimension', (type) => {
    const issue = refusal(widget({ type, dimensions: ['status', 'owner'], values: ['amount_sum', 'count', 'avg_days'] }));
    expect(issue.path.join('.')).toBe('values');
    expect(issue.message).toContain('declares 3 measures');
  });

  it.each(['scatter', 'radar'] as const)('outside the ruling: `%s` with a dimension keeps accepting two measures', (type) => {
    expect(DashboardWidgetSchema.safeParse(widget({ type, values: ['amount_sum', 'count'] })).success).toBe(true);
  });

  it.each([...DASHBOARD_WIDGET_MULTI_MEASURE_TYPES])(
    'control: `%s` — a multi-measure type — keeps accepting three measures with a dimension',
    (type) => {
      expect(DashboardWidgetSchema.safeParse(widget({ type, values: ['a', 'b', 'c'] })).success).toBe(true);
    },
  );

  it('with a dimension, the types refused at two measures are EXACTLY the metric family and the five', () => {
    // The whole taxonomy, read off the door: a new chart type, or a member
    // silently moved in or out of the single-series set, turns this red.
    const refused = ChartTypeSchema.options.filter(
      (type) => !DashboardWidgetSchema.safeParse(widget({ type, values: ['a', 'b'] })).success,
    );
    expect([...refused].sort()).toEqual([...FAMILY, ...FIVE].sort());
  });

  it('names the widget, the count, the type and the five, and steers to `table`, a bar-family type, or one widget per measure', () => {
    const issue = refusal(widget({ id: 'revenue_by_stage', type: 'funnel', values: ['revenue', 'cost', 'margin'] }));
    expect(issue.message).toContain('`revenue_by_stage`');
    expect(issue.message).toContain('declares 3 measures');
    expect(issue.message).toContain("`type: 'funnel'`");
    expect(issue.message).toContain('whatever its `dimensions`');
    expect(issue.message).toContain("`type: 'table'`");
    expect(issue.message).toContain('bar-family');
    expect(issue.message).toContain('its own widget');
    for (const t of FIVE) expect(issue.message).toContain('`' + t + '`');
  });

  it.each(FIVE)('a DIMENSIONLESS `%s` keeps the dimensionless refusal word for word — one issue, not two', (type) => {
    const value = { id: 'pipeline_mix', dataset: 'contracts', type, values: ['amount_sum', 'count'] };
    const issue = refusal(value);
    expect(issue.message).toContain('with no `dimensions`');
    expect(issue.message).not.toContain('single-series');
    // The very message the export produces on the same body — the parse leg and
    // the direct call agree on the arm.
    const direct = collect(value);
    expect(direct).toHaveLength(1);
    expect(issue.message).toBe(direct[0]!.message);
  });

  it.each(FAMILY)('the metric family keeps its OWN refusal with a dimension — one issue, the metric check\'s', (type) => {
    const value = widget({ type, values: ['a', 'b'] });
    const issue = refusal(value);
    expect(issue.message).not.toContain('single-series');
    expect(collect(value)).toHaveLength(0);
  });

  it('the export, called directly, refuses a dimensioned `pie` and judges only the types the spec declares', () => {
    expect(collect({ id: 'w', type: 'pie', dimensions: ['stage'], values: ['a', 'b'] })).toHaveLength(1);
    // A mirror's wider enum (objectui's `list` / `custom` / component types) is
    // not this export's to judge, with a dimension as without one.
    expect(collect({ id: 'w', type: 'custom', dimensions: ['stage'], values: ['a', 'b'] })).toHaveLength(0);
    expect(collect({ id: 'w', type: 'scatter', dimensions: ['stage'], values: ['a', 'b'] })).toHaveLength(0);
  });

  it('the gate travels with the widget through `DashboardSchema.widgets[]`', () => {
    const r = DashboardSchema.safeParse({
      name: 'sales_dashboard',
      label: 'Sales',
      widgets: [widget({ type: 'sankey', values: ['a', 'b'] })],
    });
    expect(r.success).toBe(false);
    const paths = (r.success ? [] : r.error.issues).map((i) => i.path.join('.'));
    expect(paths).toContain('widgets.0.values');
  });

  it('the shipped `values` doc string states the single-series rule', () => {
    const described = (DashboardWidgetSchema as unknown as { shape: Record<string, { description?: string }> })
      .shape.values.description ?? '';
    expect(described).toContain('single-series');
    expect(described).toContain(FIVE.join('/'));
  });
});

/**
 * [#44680] A widget says what its empty result means: `emptyState`, the list
 * view's own `EmptyStateSchema` by reference.
 */
describe('DashboardWidgetSchema — `emptyState`', () => {
  const COUNT_AGAIN = {
    ...WIDGET_BASE,
    id: 'count_again',
    type: 'table',
    title: 'To Be Counted Again',
    emptyState: {
      title: 'Nothing has to be counted again',
      message: { en: 'Every count agrees with the stock.', 'zh-CN': '每次盘点都与库存一致。' },
      icon: 'circle-check',
      link: { label: 'Counting history', url: '/apps/erp/counts' },
    },
  };
  const issuesOf = (emptyState: unknown, over: Record<string, unknown> = {}) => {
    const r = DashboardWidgetSchema.safeParse({ ...COUNT_AGAIN, ...over, emptyState });
    return r.success ? [] : r.error.issues.map((i) => ({ code: i.code, path: i.path.join('.') }));
  };

  it('is the list view\'s shape by reference, and every part survives the parse', () => {
    const slot = (DashboardWidgetSchema as unknown as {
      shape: { emptyState: { unwrap(): { shape: unknown } } };
    }).shape.emptyState;
    expect(slot.unwrap().shape === EmptyStateSchema.shape).toBe(true);
    expect(DashboardWidgetSchema.parse(COUNT_AGAIN).emptyState).toEqual(COUNT_AGAIN.emptyState);
  });

  it('refuses an unknown key inside, also through the whole dashboard', () => {
    expect(issuesOf({ titel: 'Nothing here' })).toEqual([{ code: 'unrecognized_keys', path: 'emptyState' }]);
    const r = DashboardSchema.safeParse({
      name: 'counting', label: 'Counting', widgets: [{ ...COUNT_AGAIN, emptyState: { titel: 'Nothing here' } }],
    });
    expect(r.success ? [] : r.error.issues.map((i) => i.path.join('.'))).toEqual(['widgets.0.emptyState']);
  });

  it('is refused exactly where the widget draws one number', () => {
    const NUMBER = ['metric', 'kpi', 'gauge', 'solid-gauge', 'bullet'];
    for (const type of ChartTypeSchema.options) {
      expect(issuesOf({ title: 'None' }, { type }), type)
        .toEqual(NUMBER.includes(type) ? [{ code: 'custom', path: 'emptyState' }] : []);
      expect(issuesOf({ title: 'None' }, { type, dimensions: undefined }), `${type}, no dimension`)
        .toEqual([{ code: 'custom', path: 'emptyState' }]);
      // Two measures and no dimension: a table or a chart where the type draws them all, and one number elsewhere.
      expect(issuesOf({ title: 'None' }, { type, dimensions: undefined, values: ['a', 'b'] })
        .filter((i) => i.path === 'emptyState'), `${type}, two measures`)
        .toEqual((DASHBOARD_WIDGET_MULTI_MEASURE_TYPES as readonly string[]).includes(type)
          ? [] : [{ code: 'custom', path: 'emptyState' }]);
    }
  });

  it('the rule the door runs is the EXPORT, attached by identifier and shipped by the barrel', () => {
    const src = readFileSync(new URL('./dashboard.zod.ts', import.meta.url), 'utf8');
    expect(src.match(/^\s*(export )?function checkDashboardWidgetEmptyState\b/gm)).toHaveLength(1);
    expect(src.match(/^[ \t]*\.superRefine\(checkDashboardWidgetEmptyState\)/gm)).toHaveLength(1);
    expect((ui as Record<string, unknown>).checkDashboardWidgetEmptyState).toBe(checkDashboardWidgetEmptyState);
    expect(checkDashboardWidgetEmptyState.length).toBe(2);
  });

  it('the dashboard form offers it on a widget row', () => {
    const rows = JSON.stringify(dashboardForm);
    expect(rows).toContain('"field":"emptyState"');
  });
});
