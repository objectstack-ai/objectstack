/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * Drill-down helpers shared by PivotTable and chart widgets.
 *
 * The functions here implement the **Style A (declarative)** drill-down
 * protocol: a widget schema may carry an optional `drillDown` block, and
 * when a user clicks a cell / bar / segment the widget builds a click
 * payload (`event`) and asks these helpers to derive a filter + title for
 * the drill-down drawer.
 *
 * ```jsonc
 * "drillDown": {
 *   "enabled": true,
 *   "filter": { "stage": "${event.rowKey}", "lead_source": "${event.colKey}" },
 *   "title":  "${event.rowLabel} × ${event.colLabel}"
 * }
 * ```
 *
 * The helpers are intentionally protocol-agnostic — any caller can
 * synthesize an `event` object and rely on the same defaults / templating.
 */

import { isPlainRecord, parseFilterAST } from '@objectstack/spec/browser-safe';
import type { DrillDownConfig } from '@object-ui/types';

import { FilterOperatorError, mergeFilterNodes } from './filter-converter.js';

/**
 * Generic click payload. Pivots provide row/col, charts provide
 * category/series. Extra fields are passed through verbatim so callers
 * can reference them in templates.
 */
export interface DrillEvent {
  /** Pivot: row field raw value. */
  rowKey?: string;
  /** Pivot: column field raw value. */
  colKey?: string;
  /** Pivot: human-readable row label. */
  rowLabel?: string;
  /** Pivot: human-readable column label. */
  colLabel?: string;
  /** Chart: x-axis / category value. */
  category?: string;
  /** Chart: human-readable label for the category (when raw differs from display). */
  categoryLabel?: string;
  /**
   * Chart: the clicked series' key, a measure. On a dataset chart split by a
   * second dimension: that dimension's stored value, as `category` is the
   * first's; the label is in `seriesLabel`.
   */
  series?: string;
  /** Aggregated value at the click point. */
  value?: number;
  /** Pivot scope: which cell type was clicked. */
  scope?: 'cell' | 'row' | 'column' | 'total';
  /** Free-form pass-through (e.g. raw record reference). */
  [key: string]: unknown;
}

/** Default field hints used to derive a filter when `config.filter` is omitted. */
export interface DrillDefaults {
  rowField?: string;
  columnField?: string;
  /** Chart group-by field (xAxisKey / aggregate.groupBy). */
  groupByField?: string;
  /**
   * The list condition the clicked `category` stands for, when its value alone
   * is none: a month bucket's key (`2026-11`) equals no stored date, so the
   * chart hands the bucket's span here, and it says the empty text a record
   * stores (`{ $eq: '' }`), which would read as "no value" here. It takes the category's place wherever
   * the filter compares a field with it for equality. The event keeps the key,
   * which is what a title reads.
   */
  categoryCondition?: Record<string, unknown>;
}

const TEMPLATE = /\$\{event\.([a-zA-Z0-9_]+)\}/g;
const WHOLE_TEMPLATE = /^\$\{event\.([a-zA-Z0-9_]+)\}$/;

/**
 * "The field has no value". A bare `null` under a field is a cleared filter to
 * the converter every list request goes through (`convertFiltersToAST`), which
 * drops it, and the list would show every record.
 */
const NO_VALUE = { $null: true } as const;

/**
 * A filter with each bare `null` under a field said as {@link NO_VALUE}.
 *
 * `null` compared for equality is the spec's "has no value", and the server
 * counts the clicked number by it. The converter every list request goes
 * through reads it as a cleared filter instead: alone it drops the condition,
 * and as one branch of an `$or` it drops the whole `$or`. So a drill never
 * hands a bare `null` on. An `undefined` states nothing and stays that.
 *
 * Read where that converter reads a field: this level and the members of
 * `$and` / `$or`. A related record's condition is handed on as written, `null`
 * included. A filter that says no such `null` comes back as it was.
 */
function withNoValueStated(filter: unknown): unknown {
  if (!isPlainRecord(filter)) return filter;
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(filter)) {
    let stated: unknown = value;
    if ((key === '$and' || key === '$or') && Array.isArray(value)) {
      const members = value.map(withNoValueStated);
      if (members.some((member, i) => member !== value[i])) stated = members;
    } else if (value === null && !key.startsWith('$')) {
      stated = { ...NO_VALUE };
    }
    if (stated !== value) changed = true;
    out[key] = stated;
  }
  return changed ? out : filter;
}

/** Whether an event value is the empty group's. A pivot spells it `''`. */
const isEmptyGroup = (raw: unknown): boolean => raw === null || raw === '';

/**
 * Substitute `${event.x}` placeholders in a string with values from the
 * event payload. Unknown keys resolve to an empty string.
 *
 * Non-string values are coerced via `String(...)`. Returns the input
 * unchanged when no placeholder is present.
 */
export function interpolate(template: string, event: DrillEvent): string {
  if (typeof template !== 'string' || template.indexOf('${event.') === -1) {
    return template;
  }
  return template.replace(TEMPLATE, (_match, key: string) => {
    const v = event[key];
    if (v === undefined || v === null) return '';
    return String(v);
  });
}

/**
 * What a whole-string template (`"${event.rowKey}"`) means where a field is
 * compared with it for equality, when its bare value is no such condition: a
 * category with a `categoryCondition` is that condition, and the empty group is
 * "has no value". `undefined` for anything else. A key the event does not name
 * states no group, so it is not the empty one.
 */
function equalityCondition(
  value: unknown,
  event: DrillEvent,
  categoryCondition: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const key = typeof value === 'string' ? WHOLE_TEMPLATE.exec(value)?.[1] : undefined;
  if (key === undefined) return undefined;
  if (key === 'category' && categoryCondition) return categoryCondition;
  return isEmptyGroup(event[key]) ? { ...NO_VALUE } : undefined;
}

/** Whether a comparand is a whole-string template naming a key the event does not have. */
function namesNoEventKey(value: unknown, event: DrillEvent): boolean {
  const key = typeof value === 'string' ? WHOLE_TEMPLATE.exec(value)?.[1] : undefined;
  return key !== undefined && event[key] === undefined;
}

/**
 * Recursively walk a filter object/value and replace `${event.*}` strings
 * with the event values. Whole-string templates that resolve to a single
 * event field preserve the original (typed) value — e.g. `"${event.value}"`
 * stays a number — so backend filters can compare against the right type.
 *
 * A field compared with a key the event does not name states nothing, so it is
 * `undefined`, never the `null` that says "has no value". Not under a
 * relationship (`related`): a related condition with no comparand is one the
 * server refuses.
 */
function interpolateValue(
  value: unknown,
  event: DrillEvent,
  categoryCondition: Record<string, unknown> | undefined,
  related = false,
): unknown {
  if (typeof value === 'string') {
    // Whole-string template (e.g. "${event.rowKey}") → keep typed value
    const m = WHOLE_TEMPLATE.exec(value);
    if (m) {
      const raw = event[m[1]];
      // Convert empty string sentinel back to null for SQL filter friendliness
      if (raw === '') return null;
      return raw === undefined ? null : raw;
    }
    return interpolate(value, event);
  }
  if (Array.isArray(value)) {
    return value.map(v => interpolateValue(v, event, categoryCondition, related));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      // A field is compared for equality by the bare value, or by `$eq` alone.
      const comparand = v && typeof v === 'object' && Object.keys(v).join() === '$eq'
        ? (v as { $eq: unknown }).$eq
        : v;
      const isField = !k.startsWith('$');
      const condition = isField ? equalityCondition(comparand, event, categoryCondition) : undefined;
      out[k] = !condition && isField && !related && namesNoEventKey(comparand, event)
        ? undefined
        : condition ?? interpolateValue(v, event, categoryCondition, related || isField);
    }
    return out;
  }
  return value;
}

/**
 * Compute the filter object passed to the drilled list view.
 *
 * Resolution order:
 * 1. `config.filter` (interpolated against the event)
 * 2. Defaults derived from `defaults`:
 *    - `rowField` + event.rowKey  (pivot)
 *    - `columnField` + event.colKey  (pivot)
 *    - `groupByField` + event.category  (chart)
 *
 * A category that `defaults.categoryCondition` spells out is that condition in
 * both, and the group without a value is `{ $null: true }`.
 *
 * Pivot scope shortcuts:
 *   - scope === 'row'    → only rowField filter
 *   - scope === 'column' → only columnField filter
 *   - scope === 'total'  → empty filter (drill-through to the full set)
 */
export function computeDrillFilter(
  config: DrillDownConfig | undefined,
  event: DrillEvent,
  defaults: DrillDefaults = {},
): Record<string, unknown> {
  if (config?.filter) {
    return interpolateValue(config.filter, event, defaults.categoryCondition) as Record<string, unknown>;
  }

  const out: Record<string, unknown> = {};
  const { rowField, columnField, groupByField, categoryCondition } = defaults;
  const scope = event.scope ?? 'cell';

  if (scope === 'total') return out;

  const matching = (raw: unknown): unknown => (raw === undefined || isEmptyGroup(raw) ? { ...NO_VALUE } : raw);

  if ((scope === 'cell' || scope === 'row') && rowField && 'rowKey' in event) {
    out[rowField] = matching(event.rowKey);
  }
  if ((scope === 'cell' || scope === 'column') && columnField && 'colKey' in event) {
    out[columnField] = matching(event.colKey);
  }
  if (groupByField && 'category' in event) {
    out[groupByField] = categoryCondition ?? matching(event.category);
  }
  return out;
}

/**
 * Compute the drill-down title (for drawer/dialog header).
 *
 * Falls back to the most descriptive non-empty thing we know about the
 * click point. Always returns a non-empty string.
 */
export function resolveDrillTitle(
  config: DrillDownConfig | undefined,
  event: DrillEvent,
  fallback = 'Details',
): string {
  if (config?.title) {
    const t = interpolate(config.title, event).trim();
    if (t) return t;
  }

  const parts: string[] = [];
  if (event.rowLabel) parts.push(event.rowLabel);
  if (event.colLabel) parts.push(event.colLabel);
  if (event.categoryLabel) parts.push(event.categoryLabel);
  else if (event.category) parts.push(event.category);
  if (event.series) parts.push(event.series);
  return parts.length > 0 ? parts.join(' × ') : fallback;
}

/** Whether drill-down is enabled on a config (treats `{}` as enabled too). */
export function isDrillEnabled(config: DrillDownConfig | undefined): boolean {
  if (!config) return false;
  return config.enabled !== false;
}

/**
 * Compose a widget's OWN filter with the filter a drill click derived, into the
 * one filter the drilled list is scoped by.
 *
 * ## The rule: `widget.filter ∧ drill.filter`
 *
 * The two are independent filter SOURCES and a drill must satisfy BOTH. The
 * widget's filter is what scopes the chart; the click context only says WHICH
 * bucket of that scope the user asked to see. So a drill may narrow the widget's
 * scope and may never widen it — which makes the composition a conjunction, not
 * a merge and emphatically not a spread.
 *
 * ⛔ The rule is NOT invented here. It is the contract {@link mergeFilterNodes}
 * already states — "combine filter sources under a single `and`, each as its OWN
 * child" — the sink every other multi-source filter in this repo goes through
 * (`ObjectView`, `RelatedList`, `LineItemsPanel`, `RecordPickerDialog`,
 * `ElementDataSourceGate`, `buildEffectiveFilter`). This function only applies
 * it at the drill seam and names it, so the answer is in one place rather than
 * re-derived per widget.
 *
 * ## Why the two arms needed a sink at all (objectui#8944)
 *
 * `ObjectChartSchema.filter` admits BOTH a spec `FilterArray`
 * (`[['stage','=','won']]`) and the ObjectQL `$filter` object
 * (`{ close_date: { $gte } }`), because both are read — both are forwarded
 * verbatim to `ds.aggregate` / `ds.find`. The drill seam used to compose them by
 * SPREADING the widget's filter into an object literal, which is correct for the
 * object arm and silent nonsense for the array arm: spreading `[['stage','=',
 * 'won']]` yields the index key `{ '0': ['stage','=','won'] }`, so the widget's
 * own conditions were replaced by a key the query layer ignores and the drilled
 * list showed rows the chart itself was scoped to exclude. `toFilterNode` (via
 * `mergeFilterNodes`) already lowers all three shapes in circulation, so routing
 * the pair through it is what makes the array arm survive.
 *
 * ## Why the result is lowered back to the object dialect
 *
 * {@link mergeFilterNodes} answers in the ObjectQL AST
 * (`['and', <widget>, <drill>]`). Both drill sinks take the `FilterCondition`
 * OBJECT dialect instead — the drawer hands the value to `object-data-table`'s
 * `filter` (which becomes `$filter`), and `DrillNavigationContext.openRecordList`
 * declares `Record<string, unknown>` and serializes it to `filter[...]` URL
 * params. `parseFilterAST` is the spec's single lowering sink between the two
 * dialects, so it is what converts, rather than a second local translation.
 *
 * ⭐ A lone surviving source lowers back to exactly the flat object the spread
 * produced (`{ stage: 'won' }`), so a chart with no filter of its own drills
 * identically to before; only a genuinely composed pair gains the `$and`.
 *
 * Returns `undefined` when neither source carries anything, so callers can omit
 * the key rather than send an empty filter.
 *
 * ## No condition is lost to a bare `null` (objectstack-ai/objectstack#45832)
 *
 * Both filters and the result say "has no value" as `{ $null: true }`, never as
 * a bare `null` the list's own converter would drop ({@link withNoValueStated}).
 *
 * ⚠️ Refusals are the sink's, not this seam's: `mergeFilterNodes` rejects a
 * comparand the wire would also reject (a bare array on `=`, a `RegExp`) with
 * the `INVALID_FILTER` / 400 envelope. Such a filter already fails the widget's
 * OWN query for the same reason, so the drill and the chart now agree instead of
 * the drill quietly sending something the chart could not.
 *
 * ## One refusal type out of this seam (objectui#10789)
 *
 * The seam has TWO refusing steps, and they used to throw two different
 * things. `mergeFilterNodes` throws a {@link FilterOperatorError}. The spec's
 * `parseFilterAST`, which judges comparand shapes the converter passes
 * through, throws a plain `Error` that carries the same envelope as own
 * properties: `code: 'INVALID_FILTER'` and `status: 400`. An array-dialect
 * widget filter holds no rule objects, so the converter never judges it, and
 * `[['stage', 'in', 'won']]` (a scalar on a list operator) is refused only
 * there. So is the object spelling `{ stage: { $in: 'won' } }`.
 *
 * Every caller catches the refusal as a `FilterOperatorError`: the chart,
 * pivot and dataset drills report it and open nothing (never a filter-less
 * drill). So the spec's refusal is re-raised here AS one, with its message
 * verbatim and the same `INVALID_FILTER` / 400 envelope, rather than taught to
 * each caller as a second shape. Only an error whose `code` is
 * `INVALID_FILTER` is re-raised; anything else from `parseFilterAST` is a
 * defect rather than a statement about the author's filter, and passes
 * through untouched.
 */
export function composeDrillFilter(
  widgetFilter: unknown,
  drillFilter: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const merged = mergeFilterNodes(withNoValueStated(widgetFilter), withNoValueStated(drillFilter));
  try {
    // `FilterCondition` is the spec's object-dialect filter; the drill sinks
    // type the same value as `Record<string, unknown>`, and this is the one
    // seam where the two names meet.
    // The rule-array form and `{ $eq: null }` come out of it as a bare `null`.
    return withNoValueStated(parseFilterAST(merged)) as Record<string, unknown> | undefined;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== 'INVALID_FILTER') throw error;
    throw new FilterOperatorError((error as Error).message);
  }
}

/**
 * The fields a drill's measure scope says hold a value (`{ field: { $null:
 * false } }`, which the dataset answer's `drillScopes` writes for a measure
 * over a field): the fields the clicked number aggregates, which its list shows
 * by default. A measure with a filter of its own states both under `$and`, so
 * ANDed members are read too; a field one branch of an `$or` names is not.
 *
 * One reading for the dashboard's tiles and the report's cells (objectstack#46781).
 */
export function measuredFieldsOf(scope: unknown): string[] {
  if (!isPlainRecord(scope)) return [];
  return Object.entries(scope).flatMap(([key, condition]) => {
    if (key === '$and' && Array.isArray(condition)) return condition.flatMap(measuredFieldsOf);
    const holdsAValue = isPlainRecord(condition) && condition.$null === false && Object.keys(condition).length === 1;
    return !key.startsWith('$') && holdsAValue ? [key] : [];
  });
}
