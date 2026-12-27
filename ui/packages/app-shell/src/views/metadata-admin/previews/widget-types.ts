// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The ONE registry of the Dashboard widget types Studio knows and offers. Both
 * pickers read it: the designer's "Add widget" menu (`AddWidgetPicker`) and the widget
 * inspector's Type select (`DashboardWidgetInspector`).
 *
 * ## Derived from the spec, never hand-kept (objectstack#26745)
 *
 * The known SET is `@objectstack/spec`'s `ChartTypeSchema` vocabulary, read
 * at runtime ({@link WIDGET_TYPE_IDS}) — the closed set
 * `DashboardWidgetSchema.type` accepts. What is offered is that set without
 * the rows marked `offered: false` (next section). The two pickers used to keep their own
 * lists, and drifted: the Add menu offered 11 types, the Type select 10 (no
 * `scatter`) and the spec accepts 20, so nine types every dashboard surface
 * draws had no Studio entry at all.
 *
 * Every spec type is renderable: the spec lists only the chart families the
 * default renderer draws distinctly, and `@object-ui/plugin-dashboard`'s
 * `widget-dispatch-spec-parity.test.ts` refuses a spec type that its dispatch
 * does not route. `AddWidgetPicker.oneRegistry-26745.test.tsx` re-checks that
 * from this side, through the real `DashboardRenderer`.
 *
 * ## Not offered: a name that adds no drawing (objectstack#43810, objectstack#44774)
 *
 * No two entries draw the same chart or the same number: an author could not
 * tell them apart. A type that adds no drawing of its own carries
 * `offered: false` on its row, and neither picker offers it:
 *
 * - `gauge`, `solid-gauge` and `bullet` draw one number today, exactly as
 *   `metric` does (`METRIC_LIKE_TYPES` in `@object-ui/plugin-dashboard`), so an
 *   author who picks one gets something that does not look like its name. When
 *   such a type gets its own drawing, removing the flag from its row is the
 *   whole change here.
 * - `column` draws the chart `bar` draws. The picker keeps `bar`.
 * - `kpi` shows the number `metric` shows, in another frame and with other
 *   words around it: a `kpi` card has a title bar, its description and the
 *   measure's name; a `metric` card puts the title inside the tile, and its
 *   description takes the place of the measure's name. The picker keeps
 *   `metric`.
 *
 * A widget STORED with one of the five keeps it, draws as before, and still
 * reads its name in the Type select. `AddWidgetPicker.oneRegistry-26745.test.tsx`
 * draws every type through the real renderer and refuses two offered types that
 * come out the same.
 *
 * What stays per type is PRESENTATION — its names, category and icon — in
 * {@link WIDGET_TYPE_PRESENTATION}, which is checked against the spec type
 * with `satisfies`: a type the spec adds or retires fails the build here until
 * it is given (or loses) its row. `list` and `custom` are objectui-only widget
 * families with no `ChartTypeSchema` member (`DASHBOARD_WIDGET_TYPE_EXTENSIONS`
 * in `@object-ui/types`), so a widget authored with them can never publish
 * (framework#3251), and the pickers do not offer them.
 *
 * ## Readers of a type's name (objectui#10804, objectui#10805 folded in)
 *
 * - `labelKey` is what the Add menu SHOWS: a designer catalogue row
 *   (`engine.widgetPicker.type.*`), read in the designer locale. Its en row is
 *   the English `label` below, word for word.
 * - `selectLabelKey` is what the inspector's Type select shows
 *   (`engine.inspector.widget.type.*`, objectui#10748).
 *   A new widget's default title is WRITTEN from the same name, in the
 *   author's display language ({@link newWidgetTitle}, objectstack#44760).
 * - `label` is the English name, the one the `labelKey` en row repeats. No
 *   surface shows it. The stored `type` is the `id`, which no locale moves.
 */

import {
  Activity,
  AreaChart,
  BarChart,
  BarChart2,
  ChartBarBig,
  ChartColumn,
  ChartNoAxesCombined,
  CircleGauge,
  Database,
  Donut,
  Filter,
  Gauge,
  Hash,
  LayoutGrid,
  LineChart,
  PieChart,
  Radar,
  ScatterChart,
  Table2,
  TrendingDown,
  TrendingUp,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { ChartTypeSchema, type ChartType } from '@objectstack/spec/ui';
import { t, tFormat } from '../i18n.js';

export type WidgetCategory = 'kpi' | 'chart' | 'data';

export interface WidgetTypeMeta {
  id: ChartType;
  /** English name, never displayed: a reader sees `labelKey` or `selectLabelKey`. */
  label: string;
  /** Designer catalogue key of the name the Add menu displays, and a new widget's title is written from (`engine.widgetPicker.type.*`). */
  labelKey: string;
  /** Designer catalogue key of the name the inspector's Type select displays (`engine.inspector.widget.type.*`). */
  selectLabelKey: string;
  category: WidgetCategory;
  icon: LucideIcon;
  /** `false`: known and drawn, but not offered to an author who has not stored it (objectstack#43810, objectstack#44774). */
  offered?: false;
  /** Sensible defaults applied when this widget is added. */
  defaults?: Record<string, unknown>;
}

/**
 * Every widget type a dashboard can store, in the spec's own order: `ChartTypeSchema`'s
 * vocabulary, read at runtime so this file restates no list of names.
 */
export const WIDGET_TYPE_IDS: readonly ChartType[] = ChartTypeSchema.options;

/**
 * How each spec widget type is presented. Keyed by the spec's `ChartType` and
 * checked with `satisfies`, so it can neither miss a type the spec accepts nor
 * name one it does not.
 */
const WIDGET_TYPE_PRESENTATION = {
  bar: { label: 'Bar chart', labelKey: 'engine.widgetPicker.type.bar', selectLabelKey: 'engine.inspector.widget.type.bar', category: 'chart', icon: BarChart },
  'horizontal-bar': {
    label: 'Horizontal bar',
    labelKey: 'engine.widgetPicker.type.horizontalBar',
    selectLabelKey: 'engine.inspector.widget.type.horizontalBar',
    category: 'chart',
    icon: BarChart2,
  },
  column: { label: 'Column chart', labelKey: 'engine.widgetPicker.type.column', selectLabelKey: 'engine.inspector.widget.type.column', category: 'chart', icon: ChartColumn, offered: false },
  line: { label: 'Line chart', labelKey: 'engine.widgetPicker.type.line', selectLabelKey: 'engine.inspector.widget.type.line', category: 'chart', icon: LineChart },
  area: { label: 'Area chart', labelKey: 'engine.widgetPicker.type.area', selectLabelKey: 'engine.inspector.widget.type.area', category: 'chart', icon: AreaChart },
  pie: { label: 'Pie chart', labelKey: 'engine.widgetPicker.type.pie', selectLabelKey: 'engine.inspector.widget.type.pie', category: 'chart', icon: PieChart },
  donut: { label: 'Donut chart', labelKey: 'engine.widgetPicker.type.donut', selectLabelKey: 'engine.inspector.widget.type.donut', category: 'chart', icon: Donut },
  funnel: { label: 'Funnel', labelKey: 'engine.widgetPicker.type.funnel', selectLabelKey: 'engine.inspector.widget.type.funnel', category: 'chart', icon: TrendingDown },
  scatter: { label: 'Scatter plot', labelKey: 'engine.widgetPicker.type.scatter', selectLabelKey: 'engine.inspector.widget.type.scatter', category: 'chart', icon: ScatterChart },
  treemap: { label: 'Treemap', labelKey: 'engine.widgetPicker.type.treemap', selectLabelKey: 'engine.inspector.widget.type.treemap', category: 'chart', icon: LayoutGrid },
  sankey: { label: 'Sankey diagram', labelKey: 'engine.widgetPicker.type.sankey', selectLabelKey: 'engine.inspector.widget.type.sankey', category: 'chart', icon: Workflow },
  combo: { label: 'Combo chart', labelKey: 'engine.widgetPicker.type.combo', selectLabelKey: 'engine.inspector.widget.type.combo', category: 'chart', icon: ChartNoAxesCombined },
  gauge: { label: 'Gauge', labelKey: 'engine.widgetPicker.type.gauge', selectLabelKey: 'engine.inspector.widget.type.gauge', category: 'kpi', icon: Gauge, offered: false },
  'solid-gauge': {
    label: 'Solid gauge',
    labelKey: 'engine.widgetPicker.type.solidGauge',
    selectLabelKey: 'engine.inspector.widget.type.solidGauge',
    category: 'kpi',
    icon: CircleGauge,
    offered: false,
  },
  metric: { label: 'Metric (KPI)', labelKey: 'engine.widgetPicker.type.metric', selectLabelKey: 'engine.inspector.widget.type.metric', category: 'kpi', icon: Hash },
  kpi: { label: 'KPI', labelKey: 'engine.widgetPicker.type.kpi', selectLabelKey: 'engine.inspector.widget.type.kpi', category: 'kpi', icon: TrendingUp, offered: false },
  bullet: { label: 'Bullet chart', labelKey: 'engine.widgetPicker.type.bullet', selectLabelKey: 'engine.inspector.widget.type.bullet', category: 'kpi', icon: ChartBarBig, offered: false },
  radar: { label: 'Radar chart', labelKey: 'engine.widgetPicker.type.radar', selectLabelKey: 'engine.inspector.widget.type.radar', category: 'chart', icon: Radar },
  table: { label: 'Data table', labelKey: 'engine.widgetPicker.type.table', selectLabelKey: 'engine.inspector.widget.type.table', category: 'data', icon: Table2 },
  pivot: { label: 'Pivot table', labelKey: 'engine.widgetPicker.type.pivot', selectLabelKey: 'engine.inspector.widget.type.pivot', category: 'data', icon: Database },
} satisfies Record<ChartType, Omit<WidgetTypeMeta, 'id'>>;

/** Each type's presentation, keyed by the stored `type` — the types not offered included. */
export const WIDGET_TYPE_META: Record<string, WidgetTypeMeta> = Object.fromEntries(
  WIDGET_TYPE_IDS.map((id) => [id, { id, ...WIDGET_TYPE_PRESENTATION[id] }]),
);

/**
 * The types a picker lists: the offered ones, and `stored` when the widget at
 * hand already has a type that is not offered.
 */
export function widgetTypeChoices(stored?: string): WidgetTypeMeta[] {
  return WIDGET_TYPE_IDS.map((id) => WIDGET_TYPE_META[id]).filter((m) => m.offered !== false || m.id === stored);
}

/**
 * objectstack#44760 — the title a new widget of `type` is stored with, in the
 * author's display language: "New pie chart", 新饼图. The three doors that add a
 * widget (the canvas, the dashboard inspector, the page's design mode) write
 * it, and the people who open the dashboard read it until someone renames the
 * card. So the name is the one the Add menu shows, less a gloss in brackets
 * ("Metric (KPI)" gives "New metric"), and its capital goes down inside the
 * sentence (an acronym keeps its capitals).
 */
export function newWidgetTitle(type: string, locale?: string): string {
  const name = t(WIDGET_TYPE_META[type]?.labelKey ?? 'engine.inspector.widget.kind', locale)
    .replace(/\s*\([^()]*\)$/, '')
    .replace(/^\p{Lu}(?=\p{Ll})/u, (capital) => capital.toLowerCase());
  return tFormat('engine.widgetPicker.newTitle', locale, { type: name });
}

/** Designer catalogue key of each category heading the picker displays. */
export const WIDGET_CATEGORY_LABEL_KEY: Record<WidgetCategory, string> = {
  kpi: 'engine.widgetPicker.category.kpi',
  chart: 'engine.widgetPicker.category.chart',
  data: 'engine.widgetPicker.category.data',
};

export const WIDGETS_BY_CATEGORY: Array<{ category: WidgetCategory; types: WidgetTypeMeta[] }> = (
  ['kpi', 'chart', 'data'] as WidgetCategory[]
).map((category) => ({
  category,
  types: widgetTypeChoices().filter((m) => m.category === category),
}));

export const UnknownWidgetIcon = Activity;
export const FilterIcon = Filter;
