// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46940] A report, widget or chart that splits a balance measure in a way no
 * query answers is advised where it is saved.
 *
 * A balance (`balance: { at, dimension }` on a dataset measure) is taken on one
 * date. Three selections of one are refused with `400 DATASET_INVALID`, and
 * only when they are drawn: grouped by that date with no bucket size, by that
 * date in two columns, and two balances on two dates grouped by both. The
 * person who opens the dashboard was the first to read it.
 *
 * ⛔ The verdict is `judgeBalanceSplit` (`@objectstack/spec/ui`), the function
 * the dataset executor refuses by. This file only says what each surface asks
 * for: its measures, the dimensions it groups by, and its bucket size.
 *
 * ## What each surface asks for
 *
 * Each of these sends its own dataset query, so each is judged by itself:
 *
 * - a dashboard widget: `dimensions` × `values`. `options.dateGranularity`
 *   buckets every date of it, before the dimension's own `dateGranularity`. No
 *   other surface has a bucket size of its own;
 * - a report, and each block of a joined one: `rows`, and for a `matrix` also
 *   `columns`, × `values`. The other types do not draw `columns`;
 * - a report's chart: `xAxis` and `seriesBy` × `yAxis`. A single number asks
 *   for no axis, and a `table` or `pivot` draws no chart;
 * - a list view's chart and a page's dataset-bound chart: `dimensions` ×
 *   `values`.
 *
 * A `derived` measure asks for the balances it reaches through `of`. A dataset
 * or a name that resolves to nothing is `chart-dataset-unknown`'s and its
 * siblings' finding, not this rule's. A `<ObjectChart>` in a page's source is
 * not read here, as no rule reads its dataset binding.
 *
 * `warning`, never `error`: a stored dashboard with one such tile still saves.
 */

import { judgeBalanceSplit, type BalanceSplitVerdict } from '@objectstack/spec/ui';
import type { UserTextParams } from './finding-user-text.js';
import { recordsOf } from './object-graph.js';
import { walkPageComponents, type AnyRec } from './page-walk.js';
import { indexResolvableDatasets, isChartFamilyWidgetType } from './validate-widget-bindings.js';

export const BALANCE_MEASURE_SPLIT_REFUSED = 'balance-measure-split-refused';

export interface BalanceSplitFinding {
  severity: 'warning';
  rule: typeof BALANCE_MEASURE_SPLIT_REFUSED;
  where: string;
  /** The column to change, e.g. `reports[0].rows[1]`. */
  path: string;
  message: string;
  hint: string;
  /** What the user sentence reads (`validate-balance-splits.user-text.ts`). */
  userTextParams: UserTextParams;
}

/** One dataset query a surface sends. */
interface Grid {
  dataset: unknown;
  measures: string[];
  columns: Array<{ name: string; path: string }>;
  /** The widget's own bucket size; `undefined` where the surface has none. */
  widgetBucket?: { size: string | undefined };
  where: string;
  /** The name the person who saves it sees. */
  shown: string;
}

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const names = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap((n) => text(n) ?? []) : []);
/** A list of names with the path of each, positions as authored. */
const columnsAt = (v: unknown, path: string) =>
  (Array.isArray(v) ? v.flatMap((n, i) => (text(n) ? [{ name: n as string, path: `${path}[${i}]` }] : [])) : []);
/** The stored label when it is plain text, else the API name. */
const shownAs = (label: unknown, fallback: string) => (typeof label === 'string' && label.trim() !== '' ? label : fallback);

function widgetGrids(stack: AnyRec): Grid[] {
  return recordsOf(stack.dashboards).flatMap((dashboard, di) =>
    (Array.isArray(dashboard.widgets) ? dashboard.widgets : []).flatMap((widget: unknown, wi: number) => {
      if (!isRec(widget)) return [];
      const id = text(widget.id) ?? text(widget.name) ?? `#${wi}`;
      return [{
        dataset: widget.dataset,
        measures: names(widget.values),
        columns: columnsAt(widget.dimensions, `dashboards[${di}].widgets[${wi}].dimensions`),
        widgetBucket: { size: isRec(widget.options) ? text(widget.options.dateGranularity) : undefined },
        where: `dashboard "${text(dashboard.name) ?? `#${di}`}" · widget "${id}"`,
        shown: shownAs(widget.title, id),
      }];
    }));
}

function reportGrids(stack: AnyRec): Grid[] {
  return recordsOf(stack.reports).flatMap((report, ri) => {
    const name = text(report.name) ?? `#${ri}`;
    const table = (body: AnyRec, where: string, path: string, shown: string): Grid => ({
      dataset: body.dataset,
      measures: names(body.values),
      columns: [
        ...columnsAt(body.rows, `${path}.rows`),
        ...(body.type === 'matrix' ? columnsAt(body.columns, `${path}.columns`) : []),
      ],
      where,
      shown,
    });
    const shown = shownAs(report.label, name);
    if (report.type === 'joined') {
      return (Array.isArray(report.blocks) ? report.blocks : []).flatMap((block: unknown, bi: number) => {
        if (!isRec(block)) return [];
        const blockName = text(block.name) ?? `#${bi}`;
        return [table(block, `report "${name}" · block "${blockName}"`, `reports[${ri}].blocks[${bi}]`, shownAs(block.label, blockName))];
      });
    }
    const grids = [table(report, `report "${name}"`, `reports[${ri}]`, shown)];
    const chart = report.chart;
    if (isRec(chart) && isChartFamilyWidgetType(chart.type) && text(chart.xAxis)) {
      grids.push({
        dataset: report.dataset,
        measures: names([chart.yAxis]),
        columns: (['xAxis', 'seriesBy'] as const).flatMap((key) => {
          const column = text(chart[key]);
          return column ? [{ name: column, path: `reports[${ri}].chart.${key}` }] : [];
        }),
        where: `report "${name}" · chart`,
        shown,
      });
    }
    return grids;
  });
}

/** The `dataset` / `dimensions` / `values` binding a list view's chart and a page's chart share. */
const chartGrid = (chart: AnyRec, where: string, path: string, shown: string): Grid => ({
  dataset: chart.dataset,
  measures: names(chart.values),
  columns: columnsAt(chart.dimensions, `${path}.dimensions`),
  where,
  shown,
});

function listChartGrids(stack: AnyRec): Grid[] {
  const chartOf = (list: unknown, where: string, path: string, fallback: string): Grid[] =>
    (isRec(list) && isRec(list.chart) ? [chartGrid(list.chart, `${where} · chart`, `${path}.chart`, shownAs(list.label, fallback))] : []);
  const named = (views: unknown, where: string, path: string): Grid[] =>
    (isRec(views) ? Object.entries(views) : []).flatMap(([key, list]) => chartOf(list, `${where} · listViews.${key}`, `${path}.listViews.${key}`, key));
  return [
    ...recordsOf(stack.views).flatMap((view, vi) => {
      const name = text(view.name) ?? text(view.objectName) ?? `#${vi}`;
      const where = `view "${name}"`;
      const path = `views[${vi}]`;
      const shown = shownAs(view.label, name);
      return [
        // A list view stored by itself carries the chart on itself, or one level down in `config`.
        ...(view.viewKind !== 'list' ? [] : isRec(view.config) ? chartOf(view.config, where, `${path}.config`, shown) : chartOf(view, where, path, shown)),
        ...chartOf(view.list, `${where} · list`, `${path}.list`, shown),
        ...named(view.listViews, where, path),
      ];
    }),
    ...recordsOf(stack.objects).flatMap((object, oi) => named(object.listViews, `object "${text(object.name) ?? `#${oi}`}"`, `objects[${oi}]`)),
  ];
}

function pageChartGrids(stack: AnyRec): Grid[] {
  return recordsOf(stack.pages).flatMap((page, pi) => {
    const name = text(page.name) ?? `#${pi}`;
    return [...walkPageComponents(page, `pages[${pi}]`)].flatMap(({ component, path }) => {
      const props = component.properties;
      if (!isRec(props) || !text(props.dataset)) return [];
      return [chartGrid(props, `page "${name}" · ${text(component.type) ?? 'chart'}`, `${path}.properties`, shownAs(props.title, shownAs(page.label, name)))];
    });
  });
}

/** A dataset as the verdict reads it. */
interface BalanceDataset {
  dimensions: Map<string, AnyRec>;
  measures: Map<string, AnyRec>;
  /** The balances a selection asks for, those a derived measure reaches included. */
  balancesOf: (selected: readonly string[]) => Array<{ measure: string; dimension: string }>;
}

function readDataset(dataset: AnyRec): BalanceDataset {
  const byName = (members: unknown) => new Map(recordsOf(members).flatMap((m) => (text(m.name) ? [[m.name as string, m] as const] : [])));
  const dimensions = byName(dataset.dimensions);
  const measures = byName(dataset.measures);
  const dates = [...dimensions].flatMap(([name, d]) => (d.type === 'date' ? [name] : []));
  return {
    dimensions,
    measures,
    balancesOf: (selected) => {
      const found: Array<{ measure: string; dimension: string }> = [];
      const seen = new Set<string>();
      const visit = (name: string): void => {
        const measure = measures.get(name);
        if (!measure || seen.has(name)) return;
        seen.add(name);
        if (isRec(measure.derived)) return names(measure.derived.of).forEach(visit);
        if (!isRec(measure.balance)) return;
        // Left out, it is the dataset's one date; `DatasetSchema` refuses a balance with no date to take.
        const dimension = text(measure.balance.dimension) ?? (dates.length === 1 ? dates[0] : undefined);
        if (dimension !== undefined && dates.includes(dimension)) found.push({ measure: name, dimension });
      };
      selected.forEach(visit);
      return found;
    },
  };
}

type Refused = Extract<BalanceSplitVerdict, { ok: false }>;

/** The two sentences of a refused split, and the column the repair starts at. */
function wording(fault: Refused, dataset: string, widget: boolean): { message: string; hint: string; column: string } {
  const drawn = 'so its query is refused (400 DATASET_INVALID) and it draws an error';
  if (fault.reason === 'no-bucket-size') {
    const dimension = `\`dateGranularity\` (day, week, month, quarter or year) on dimension "${fault.column}" of dataset "${dataset}"`;
    return {
      column: fault.column,
      message: `groups balance measure "${fault.measure}" of dataset "${dataset}" by "${fault.column}" with no bucket size, and that is the date the balance is taken on, ${drawn}.`,
      hint:
        `Give the date a bucket size: ${widget ? `\`options.dateGranularity\` on this widget, or ${dimension}` : dimension}. `
        + `To leave "${fault.column}" as it is for other readers, declare a second dimension over the same field with a bucket size and group by that one. `
        + `For one balance without a split, take "${fault.column}" out.`,
    };
  }
  if (fault.reason === 'date-twice') {
    const columns = fault.columns.map((c) => `"${c}"`).join(' and ');
    return {
      column: fault.columns[1],
      message: `groups balance measure "${fault.measure}" of dataset "${dataset}" by ${columns} at once, which are one date, the one the balance is taken on, ${drawn}.`,
      hint: `Keep one of ${columns}, with a bucket size (\`dateGranularity\`).`,
    };
  }
  const [one, other] = fault.measures;
  const [first, second] = fault.columns;
  return {
    column: second,
    message: `groups balance measures "${one}" and "${other}" of dataset "${dataset}" by "${first}" and "${second}" at once, and each is taken on one of these two dates, ${drawn}.`,
    hint: `Put "${one}" and "${other}" in two charts, each grouped by its own date, or group this one by one of the two dates.`,
  };
}

/** See the module note. Pure; safe on a pre- or post-parse stack and on the save door's snapshot. */
export function validateBalanceSplits(stack: AnyRec): BalanceSplitFinding[] {
  if (!isRec(stack)) return [];
  const resolvable = indexResolvableDatasets(stack);
  const read = new Map<string, BalanceDataset>();
  const grids = [...widgetGrids(stack), ...reportGrids(stack), ...listChartGrids(stack), ...pageChartGrids(stack)];
  return grids.flatMap((grid): BalanceSplitFinding[] => {
    const name = text(grid.dataset);
    const declared = name === undefined ? undefined : resolvable.get(name);
    if (name === undefined || !declared) return [];
    const dataset = read.get(name) ?? readDataset(declared);
    read.set(name, dataset);
    const fault = judgeBalanceSplit({
      balances: dataset.balancesOf(grid.measures),
      columns: grid.columns.map((c) => c.name),
      columnOf: (dimension) => text(dataset.dimensions.get(dimension)?.field) ?? dimension,
      granularityOf: (dimension) => {
        const d = dataset.dimensions.get(dimension);
        return d?.type === 'date' ? grid.widgetBucket?.size ?? text(d.dateGranularity) : undefined;
      },
    });
    if (fault.ok) return [];
    const { message, hint, column } = wording(fault, name, grid.widgetBucket !== undefined);
    const shown = (members: Map<string, AnyRec>, member: string) => shownAs(members.get(member)?.label, member);
    const [measure, otherMeasure] = fault.reason === 'two-dates' ? fault.measures : [fault.measure];
    const [date, otherDate] = fault.reason === 'no-bucket-size' ? [fault.column] : fault.columns;
    return [{
      severity: 'warning',
      rule: BALANCE_MEASURE_SPLIT_REFUSED,
      where: grid.where,
      // A column named twice is its second mention.
      path: [...grid.columns].reverse().find((c) => c.name === column)!.path,
      message,
      hint,
      userTextParams: {
        fault: fault.reason,
        item: grid.shown,
        measure: shown(dataset.measures, measure),
        date: shown(dataset.dimensions, date),
        ...(otherMeasure !== undefined ? { otherMeasure: shown(dataset.measures, otherMeasure) } : {}),
        ...(otherDate !== undefined ? { otherDate: shown(dataset.dimensions, otherDate) } : {}),
      },
    }];
  });
}
