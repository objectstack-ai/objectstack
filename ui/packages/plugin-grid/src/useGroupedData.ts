/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useState, useMemo, useCallback } from 'react';
import type { GroupingConfig } from '@object-ui/types';
import { compareSortValues, getSortValue, referencedRecordTitle, type SortValue } from '@object-ui/core';
import { deriveColumnSummary, listViewGroupOrderColumn } from '@objectstack/spec/browser-safe';
import type { ListViewGroupHeaderRow } from '@objectstack/spec/ui';
import { temporalCellText, temporalExtreme, temporalInstant, type TemporalCellFace } from './temporalCellFace';
import { useGridTranslation } from './objectGridTranslations';
import { useDisplayLocale } from '@object-ui/i18n';
import { groupingLevelEmptyLabel } from './objectGridGroupingText';
import { isEmptyValue } from './useColumnSummary';

/** Supported aggregation function types. */
export type AggregationType = 'sum' | 'count' | 'avg' | 'min' | 'max' | 'count_distinct';

/**
 * Describes a single aggregation to compute per group — one entry of
 * `ObjectGridSchema.aggregations`, drawn in that group's header.
 *
 * Not named `AggregationConfig`: `@object-ui/types` publishes that name for
 * the query-AST aggregation `DriverQueryConfig.aggregations` carries
 * (`function`, `alias`, `distinct`, `separator`), which `@object-ui/core`'s
 * `QueryASTBuilder` compiles. The two share only `field`, so this one carries
 * the narrower name (objectui#6349, batch 7).
 */
export interface GroupAggregationConfig {
  /** The field to aggregate. */
  field: string;
  /** The aggregation function. */
  type: AggregationType;
}

/** Result of a computed aggregation for a group. */
export interface AggregationResult {
  /** The field that was aggregated. */
  field: string;
  /** The aggregation function used. */
  type: AggregationType;
  /**
   * The computed value. `null` when the group holds no value to compute it
   * from (`sum` / `avg` / `min` / `max` over empty cells) —
   * shown as a dash rather than invented as `0`. For a `min` / `max` over a
   * `date` / `datetime` field it is the extreme's instant in epoch
   * milliseconds, and {@link AggregationResult.display} carries the text.
   */
  value: number | null;
  /**
   * The value as the aggregated field's cell draws it, present only when that
   * is not the number: a `min` / `max` over a `date` / `datetime` field, drawn
   * through the cell's own face (locale, format) — objectstack#32119. Absent
   * on every numeric result, which is drawn from `value` as before.
   */
  display?: string;
}

/**
 * An aggregation with its chip's whole text: the calculation's word and the
 * figure, as the column's footer writes the two (#42846).
 *
 * A package-internal hand-off from the grid, which knows the column, to
 * `GroupRow`, which does not. The published {@link AggregationResult} carries
 * no text, and a result without one is drawn from its number.
 */
export interface LabelledAggregationResult extends AggregationResult {
  label: string;
}

/** The chip text the grid wrote on `result`, or `undefined` when it wrote none. */
export function aggregationLabelOf(result: AggregationResult): string | undefined {
  return (result as Partial<LabelledAggregationResult>).label;
}

/**
 * Writes one result's chip text. `keyValues` is the group's key at every
 * level; `rows` are the rows the figure was computed from, `undefined` when
 * the server answered it.
 */
export type AggregationLabeller = (
  result: AggregationResult,
  keyValues: Readonly<Record<string, unknown>>,
  rows: any[] | undefined,
) => string;

export interface GroupEntry {
  /** Composite key identifying this group (unique across all levels) */
  key: string;
  /** Display label for the group header (current level only) */
  label: string;
  /** Field name this group is bucketed by */
  field: string;
  /** Nesting depth (0 = top-level) */
  depth: number;
  /**
   * Rows belonging to this group (flattened across subgroups). Empty on a
   * server-grouped grid: the rows there are PAGED per group by the grid,
   * which holds each open group's current page — `count` is the group's size.
   */
  rows: any[];
  /**
   * The group's size. On a server-grouped grid this is the header query's
   * `count` — the group's TOTAL row count, a property of the query rather than
   * of any page (objectui#7189). Grouping rows the grid holds whole, it is
   * `rows.length`.
   */
  count: number;
  /**
   * The raw key of every level from the outermost down to this group, by
   * field name — what the group's own row query is compiled from. `null` is
   * the empty group's key.
   */
  keyValues: Record<string, unknown>;
  /** Whether the group section is collapsed */
  collapsed: boolean;
  /** Computed aggregations for this group (empty when no aggregations configured). */
  aggregations: AggregationResult[];
  /**
   * Nested subgroups for the next grouping field.
   *
   * Empty array (not undefined) when this is the deepest level so consumers
   * can switch on `subgroups.length` to decide whether to render a child
   * `GroupRow` or the data table.
   */
  subgroups: GroupEntry[];
}

export interface UseGroupedDataResult {
  /** Grouped entries (empty when grouping is not configured) */
  groups: GroupEntry[];
  /** Whether grouping is active */
  isGrouped: boolean;
  /** Toggle the collapsed state of a group by its key */
  toggleGroup: (key: string) => void;
}

/**
 * Extract a stable identity key from a value. For lookup / master_detail
 * fields the cell contains an expanded object (e.g. `{ id, name, ... }`); we
 * key off `id` so different referenced records produce distinct groups even
 * when they happen to share the same display name. Plain primitives are
 * stringified directly.
 */
function extractValueKey(value: any): string {
  if (value === undefined || value === null || value === '') return '';
  if (Array.isArray(value)) {
    return value.map((v) => extractValueKey(v)).join('|');
  }
  if (typeof value === 'object') {
    const id = (value as any).id ?? (value as any)._id ?? (value as any).pk ?? (value as any).value;
    if (id !== undefined && id !== null && id !== '') return String(id);
    const label = (value as any).name ?? (value as any).label ?? (value as any).title;
    if (label !== undefined && label !== null && label !== '') return String(label);
    try {
      return JSON.stringify(value);
    } catch {
      return '';
    }
  }
  return String(value);
}

/**
 * Build a value-only key segment for a single grouping field. Used to compose
 * stable composite keys across nesting levels.
 */
function buildSegmentKey(row: Record<string, any>, field: string): string {
  return extractValueKey(row[field]);
}

/**
 * Optional per-field value formatter. Returning `undefined` falls back to the
 * default stringification, so resolvers can opt out for individual values
 * (e.g. unknown select values).
 */
export type GroupValueFormatter = (field: string, value: any) => string | undefined;

/**
 * Build a human-readable label for a single grouping field value.
 *
 * When a `formatValue` resolver is supplied, it is consulted first so callers
 * can map raw values (e.g. select option codes, booleans) to display labels.
 * `emptyLabel` is the empty group's heading, in the reader's language.
 */
function buildSegmentLabel(
  value: any,
  field: string,
  formatValue: GroupValueFormatter | undefined,
  emptyLabel: string,
): string {
  if (value === undefined || value === null || value === '') return emptyLabel;
  if (formatValue) {
    const formatted = formatValue(field, value);
    if (formatted !== undefined && formatted !== '') return formatted;
  }
  if (Array.isArray(value)) {
    const joined = value
      .map((v) => {
        if (formatValue) {
          const f2 = formatValue(field, v);
          if (f2 !== undefined && f2 !== '') return f2;
        }
        return buildSegmentLabel(v, field, undefined, emptyLabel);
      })
      .join(', ');
    return joined || emptyLabel;
  }
  // Lookup / master_detail fields: the cell is an expanded object such as
  // `{ id, name, ... }`. Stringifying directly produces "[object Object]",
  // so it is named by the shared referenced-record ladder, falling back to
  // the id. With no target definition in hand the ladder reads the record
  // alone; a host that holds one names it through `formatValue` above.
  if (typeof value === 'object') {
    const label = referencedRecordTitle(undefined, value);
    if (label !== undefined) return label;
    const id = (value as any).id ?? (value as any)._id ?? (value as any).pk;
    if (id !== undefined && id !== null && id !== '') return String(id);
    return emptyLabel;
  }
  return String(value);
}

/**
 * Per aggregated field whose cell paints a date-family face, that face, and
 * the display locale its extremes are drawn under (objectstack#32119).
 *
 * A package-internal hand-off: `ObjectGrid` holds the object definition and
 * resolves the faces; the published {@link useGroupedData} carries none, and
 * there a `min` / `max` it cannot read as a number is left out.
 */
export interface TemporalAggregateFaces {
  faces: ReadonlyMap<string, TemporalCellFace>;
  locale: string | undefined;
}

/**
 * A `min` / `max` over a date-family field: the extreme's instant as the
 * value and the cell's text as the display, or `undefined` when the stored
 * value names no instant the cell can draw.
 */
function temporalAggregateOf(
  field: string,
  type: AggregationType,
  raw: unknown,
  temporal: TemporalAggregateFaces,
  face: TemporalCellFace,
): AggregationResult | undefined {
  const instant = temporalInstant(raw);
  const display = instant === undefined ? undefined : temporalCellText(face, raw, temporal.locale);
  if (instant === undefined || display === undefined) return undefined;
  return { field, type, value: instant, display };
}

/**
 * Compute aggregation results for a set of rows.
 *
 * A `min` / `max` over a date-family field (`temporal`) is the extreme
 * instant, drawn as the cell draws it, and `null` over a group with no time
 * in it (objectstack#32119); read as numbers, every stored time is dropped
 * as non-finite and the group drew `0`.
 *
 * An empty cell is no value, as in the footer and in the server's aggregate:
 * it neither lowers an `avg` nor wins a `min`, and a group with no number in
 * it answers `null`.
 */
function computeAggregations(
  rows: any[],
  configs: GroupAggregationConfig[],
  temporal: TemporalAggregateFaces | undefined,
): AggregationResult[] {
  return configs.flatMap(({ field, type }): AggregationResult[] => {
    if (type === 'count_distinct') {
      const set = new Set<unknown>();
      for (const r of rows) {
        const v = r[field];
        if (v != null && v !== '') set.add(v);
      }
      return [{ field, type, value: set.size }];
    }
    if (type === 'count') {
      // count includes nulls (row count for the bucket).
      return [{ field, type, value: rows.length }];
    }
    const face = temporal?.faces.get(field);
    if (face && (type === 'min' || type === 'max')) {
      const raw = temporalExtreme(rows.map((r) => r[field]), type);
      if (raw === undefined) return [{ field, type, value: null }];
      const result = temporalAggregateOf(field, type, raw, temporal!, face);
      return result ? [result] : [];
    }
    const nums = rows
      .map((r) => r[field])
      .filter((v) => !isEmptyValue(v))
      .map(Number)
      .filter((n) => Number.isFinite(n));
    if (nums.length === 0) return [{ field, type, value: null }];

    let value: number;
    switch (type) {
      case 'sum':
        value = nums.reduce((a, b) => a + b, 0);
        break;
      case 'avg':
        value = nums.reduce((a, b) => a + b, 0) / nums.length;
        break;
      case 'min':
        value = Math.min(...nums);
        break;
      case 'max':
        value = Math.max(...nums);
        break;
      default:
        value = 0;
    }

    return [{ field, type, value }];
  });
}

/**
 * Compare function that respects per-field sort order.
 */
function compareGroups(a: string, b: string, order: 'asc' | 'desc'): number {
  const cmp = a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  return order === 'desc' ? -cmp : cmp;
}

/**
 * Per grouping field, the field's DECLARED option order (objectui#11809):
 * `field → { key → position }`, each rank map as `@object-ui/core`'s
 * `buildCategoryRank(buildCategoryOrder(options))` builds it from the object
 * field's `options` — the ONE reading of a picklist's order the funnel already
 * uses. A field absent here has no option order and keeps label order.
 *
 * A package-internal hand-off: `ObjectGrid` holds the object definition and
 * builds it; the published {@link useGroupedData} carries none.
 */
export type GroupOptionRanks = ReadonlyMap<string, ReadonlyMap<string, number>>;

/** What one group is ordered by. */
interface SortableGroup {
  /** The group's value key — `''` is the empty group. */
  segment: string;
  /** The group's raw stored value (an array for a multi-value field). */
  raw: unknown;
  /** The header label, for the label-order arms. */
  label: string;
  /**
   * The value the group is placed by when its level names an `orderBy`
   * (objectstack#25786) — `null` when the group has none. Absent when the
   * level orders by its own key.
   */
  orderValue?: SortValue;
}

/**
 * The field a level's groups are ordered by when that is not the grouping
 * field itself (spec `GroupingFieldSchema.orderBy`, objectstack#25786), or
 * `undefined` when the level orders by its own key — `orderBy` absent, or
 * naming the grouping field, the same two cases the spec's
 * `listViewGroupOrderColumn` answers with the grouping field.
 */
export function groupOrderByOf(f: UsableGroupingField): string | undefined {
  return f.orderBy && f.orderBy !== f.field ? f.orderBy : undefined;
}

/**
 * One `orderBy` value reduced to what two groups compare by. `orderBy` names
 * a numeric, temporal or boolean field (the spec refuses the string classes),
 * and a numeric column can arrive as a numeric STRING — a driver's decimal —
 * which a string compare would order digit by digit, so it is read as the
 * number it spells.
 */
function orderValueOf(value: unknown): SortValue {
  const reduced = getSortValue(value);
  if (typeof reduced === 'string' && reduced.trim() !== '' && Number.isFinite(Number(reduced))) {
    return Number(reduced);
  }
  return reduced;
}

/**
 * The client-side twin of the header query's order node: over a group's rows,
 * the smallest `orderBy` value for `asc` and the largest for `desc`, so the
 * group sits where its first row would if the rows were sorted by `orderBy`.
 * Rows with no value there do not count; a group with none answers `null`.
 */
function groupOrderValueOfRows(rows: any[], orderBy: string, order: 'asc' | 'desc'): SortValue {
  let extreme: SortValue = null;
  for (const row of rows) {
    const value = orderValueOf(row?.[orderBy]);
    if (value === null) continue;
    const cmp = extreme === null ? 0 : compareSortValues(value, extreme);
    if (extreme === null || (order === 'desc' ? cmp > 0 : cmp < 0)) extreme = value;
  }
  return extreme;
}

/**
 * A group's place in its field's declared option order: one position per
 * stored value (a multi-value key ranks as the tuple of its members), or
 * `null` when any member is not a declared option.
 */
function optionRankOf(raw: unknown, ranks: ReadonlyMap<string, number>): number[] | null {
  const members = Array.isArray(raw) ? raw : [raw];
  if (members.length === 0) return null;
  const out: number[] = [];
  for (const member of members) {
    const rank = ranks.get(extractValueKey(member));
    if (rank === undefined) return null;
    out.push(rank);
  }
  return out;
}

/**
 * The group order for a field (objectui#11809). With a declared option order:
 * the options in that order (reversed for `desc`), then any value the options
 * do not declare, by label, then the empty group — empty and unknown values
 * sit last in both directions. Without one: label order, exactly as before.
 *
 * A level that names an `orderBy` (objectstack#25786) orders by each group's
 * `orderValue` first, ahead of both: in `order`, a group with no value last
 * in both directions, and equal values fall back to the key comparison above
 * in the same direction — what the spec states the consumer owes.
 */
function compareGroupEntries(
  a: SortableGroup,
  b: SortableGroup,
  order: 'asc' | 'desc',
  ranks: ReadonlyMap<string, number> | undefined,
): number {
  if (a.orderValue !== undefined && b.orderValue !== undefined) {
    const aValue = a.orderValue;
    const bValue = b.orderValue;
    if (aValue === null || bValue === null) {
      if (aValue !== bValue) return aValue === null ? 1 : -1;
    } else {
      const cmp = compareSortValues(aValue, bValue);
      if (cmp !== 0) return order === 'desc' ? -cmp : cmp;
    }
  }
  if (!ranks) return compareGroupLabels(a, b, order);
  const aEmpty = a.segment === '';
  const bEmpty = b.segment === '';
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1;
  const aRank = optionRankOf(a.raw, ranks);
  const bRank = optionRankOf(b.raw, ranks);
  if (aRank && bRank) {
    const shared = Math.min(aRank.length, bRank.length);
    let cmp = 0;
    for (let i = 0; i < shared && cmp === 0; i++) cmp = aRank[i] - bRank[i];
    if (cmp === 0) cmp = aRank.length - bRank.length;
    return order === 'desc' ? -cmp : cmp;
  }
  if (aRank || bRank) return aRank ? -1 : 1;
  return compareGroupLabels(a, b, order);
}

/**
 * Label order, with the empty group placed by its KEY rather than by its
 * heading: ahead of every label ascending and after every one descending,
 * where the untranslated `(empty)` heading always sorted, whatever the
 * heading reads in the reader's language.
 */
function compareGroupLabels(a: SortableGroup, b: SortableGroup, order: 'asc' | 'desc'): number {
  const aEmpty = a.segment === '';
  const bEmpty = b.segment === '';
  if (aEmpty !== bEmpty) return (aEmpty ? -1 : 1) * (order === 'desc' ? -1 : 1);
  return compareGroups(a.label, b.label, order);
}

/**
 * One entry of the spec's `grouping.fields[]` as AUTHORED — `field` plus the
 * optional `order` / `orderBy` / `collapsed`.
 *
 * ⚠️ NOT the same type as `@object-ui/components`' `GroupingFieldEntry`, which
 * is the grouping EDITOR's fully-populated value shape and requires `order`
 * and `collapsed`. This one is `z.input` of the spec schema, where both carry
 * defaults and are therefore optional, so the two are structurally different
 * and each keeps its own name (objectui#6273 — one authority per exported
 * name; a shared spelling for two shapes is the collision that gate exists to
 * catch).
 */
export type UsableGroupingField = NonNullable<GroupingConfig['fields']>[number];

/**
 * The `grouping.fields[]` entries a grid can actually group by (objectui#7217).
 *
 * ## Why this exists
 *
 * `grouping` is authored JSON and reaches the renderer unparsed — `ObjectGrid`
 * reads `schema.grouping` straight off its props and `@object-ui/core`'s
 * `validateSchema` is structural and never looks at the key. A `null` hole in
 * the array (a trailing comma, a sparse generator, an agent-written block) was
 * therefore dereferenced twice with no guard: once by `ObjectGrid`'s
 * `groupValueFormatter` memo and once by this hook's `buildLevel`. Both threw
 * `TypeError: Cannot read properties of null (reading 'field')` and took the
 * whole grid down during render.
 *
 * ## The admission rule is the harvester's, deliberately
 *
 * An entry is usable when it is an object carrying a non-empty string `field`
 * — exactly the entries `collectGroupingFieldRefs` (`@object-ui/core`) harvests
 * into the projection. Keeping the two sets equal is the point: an entry the
 * grid grouped by but the projection ignored would be fetched as `undefined`
 * on every row and bucket every record into one `(empty)` group, which is the
 * silent wrong answer objectui#7179 closed. This is a defensive normalizer,
 * NOT a lenient alias — no off-spec spelling is taught to mean anything here;
 * unusable entries are dropped, never coerced.
 *
 * ## Dropping the entry, not the grouping
 *
 * One bad entry must not flatten a working grouped view: the usable entries
 * still group, at the levels they still occupy.
 *
 * @param fields - `grouping.fields` in any authored state.
 * @returns The usable entries, in order, with their `order` / `collapsed`
 *   intact — the harvester answers with field NAMES, which is why this cannot
 *   simply route through it.
 */
export function usableGroupingFields(fields: unknown): UsableGroupingField[] {
  if (!Array.isArray(fields)) return [];
  return fields.filter((entry): entry is UsableGroupingField => {
    if (entry === null || typeof entry !== 'object') return false;
    const name = (entry as { field?: unknown }).field;
    return typeof name === 'string' && name.trim() !== '';
  });
}

/**
 * The server's answer for a grouped grid that owns its fetch (objectui#7189):
 * the group set and every header number, as the group header query answered
 * them. The rows inside each group are paged by the grid itself, per group,
 * so they are not part of this tree.
 */
export interface ServerGroupSource {
  /**
   * Index `d` holds the header rows of the depth-`d + 1` query — one row per
   * group at that level, every grouped field under its own name holding the
   * RAW stored value (`null` for the empty group), and `count`.
   */
  headers: ReadonlyArray<ReadonlyArray<ListViewGroupHeaderRow>>;
  /**
   * Display labels for keys that are not their own label (a lookup key is the
   * referenced record's id), per field, by the raw key.
   */
  keyLabels?: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/**
 * The grid's own `aggregations` vocabulary → the spec's `ColumnSummary`
 * members, so a per-group number rides the header query the spec compiles
 * (`compileListViewGroupQuery`) and is read back through the spec's
 * `deriveColumnSummary` — one mapping, both directions. `count` maps to the
 * summary that RIDES the group count (`COUNT(*)`), which is what this key has
 * always meant (a group's row count, whatever `field` names);
 * `count_distinct` is the spec's `count_unique`.
 */
const SERVER_SUMMARY: Readonly<Record<AggregationType, 'sum' | 'count' | 'avg' | 'min' | 'max' | 'count_unique'>> = {
  sum: 'sum',
  count: 'count',
  avg: 'avg',
  min: 'min',
  max: 'max',
  count_distinct: 'count_unique',
};

/** The spec summary member one grid aggregation type reads back through. */
export function serverSummaryOf(type: AggregationType): (typeof SERVER_SUMMARY)[AggregationType] | undefined {
  return Object.prototype.hasOwnProperty.call(SERVER_SUMMARY, type) ? SERVER_SUMMARY[type] : undefined;
}

/**
 * Read the grid's per-group aggregations off ONE header row. A configured
 * aggregation the header query carried no column for is left out rather than
 * reported as a number nobody computed, and so is one whose answer is not a
 * number (objectstack#32119): ⛔ never `NaN`.
 *
 * A `min` / `max` over a date-family field (`temporal`) answers the stored
 * value of the extreme, not a number: it is read as its instant and drawn as
 * the field's cell draws it.
 */
function readServerAggregations(
  row: ListViewGroupHeaderRow,
  configs: GroupAggregationConfig[] | undefined,
  temporal: TemporalAggregateFaces | undefined,
): AggregationResult[] {
  if (!configs || configs.length === 0) return [];
  const out: AggregationResult[] = [];
  for (const { field, type } of configs) {
    const summary = serverSummaryOf(type);
    if (!summary || typeof field !== 'string' || field === '') continue;
    // `unknown` by the spec's own declaration: `summary` may be `min` / `max`,
    // whose column holds the aggregated field's stored value (text for a
    // date-family field), not a number.
    const value = deriveColumnSummary(row, summary, field);
    if (value === undefined) continue;
    if (value === null) {
      out.push({ field, type, value: null });
      continue;
    }
    const face = temporal?.faces.get(field);
    if (face && (type === 'min' || type === 'max')) {
      const result = temporalAggregateOf(field, type, value, temporal!, face);
      if (result) out.push(result);
      continue;
    }
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) continue;
    out.push({ field, type, value: numeric });
  }
  return out;
}

/** Two raw group keys name the same group (a stored value, or both empty). */
function sameGroupKey(a: unknown, b: unknown): boolean {
  const aEmpty = a === null || a === undefined;
  const bEmpty = b === null || b === undefined;
  if (aEmpty || bEmpty) return aEmpty && bEmpty;
  return a === b || String(a) === String(b);
}

/**
 * Hook that groups a grid's rows by the fields specified in GroupingConfig.
 *
 * Supports multi-level grouping, per-field sort order, and per-field default
 * collapsed state.  Collapse state is managed internally so the consumer only
 * needs to wire `toggleGroup` to the UI.
 *
 * Two sources, one tree (objectui#7189, maintainer ruling A):
 *
 *   - `server` given — the grid owns its fetch, and the group set, every
 *     count and every aggregation come from the server's header query. `data`
 *     is not read: grouping a fetched page is exactly the answer the ruling
 *     retired, since a group whose rows all fall past the page would not
 *     appear at all and every count would be a page slice.
 *   - `server` absent — the rows in `data` are grouped here. That is exact
 *     when they are every row, which is what the grid takes rows a host hands
 *     it to be (inline rows, a host's whole result set). A grid that fetches
 *     its own rows never groups them here: over a data source with no header
 *     query it refuses grouping instead (objectui#10881, ruling F). A host
 *     that DECLARES the rows one page of more (`manualPagination`,
 *     `onPageChange` and a larger `rowCount`) is refused too; one that hands in a window without
 *     saying so gets that window grouped. `ListView` hands a grouped grid no
 *     window over a source that answers the header query, a toolbar search
 *     included: it hands the term instead (objectui#11021).
 *
 * @param config        - GroupingConfig from the grid schema (optional)
 * @param data          - flat data rows (grouped only when `server` is absent)
 * @param aggregations  - optional aggregation definitions to compute per group
 * @param formatValue   - optional per-field formatter that maps raw values to
 *                        display labels (e.g. resolves select option codes
 *                        to their human-readable labels)
 * @param server        - the server's header rows and per-group row pages
 */
export function useGroupedData(
  config: GroupingConfig | undefined,
  data: any[],
  aggregations?: GroupAggregationConfig[],
  formatValue?: GroupValueFormatter,
  server?: ServerGroupSource,
): UseGroupedDataResult {
  return useGroupedDataInOptionOrder(config, data, aggregations, formatValue, server, undefined);
}

/**
 * {@link useGroupedData}, with each select grouping field's groups in the
 * field's declared option order (objectui#11809) — what `ObjectGrid`, which
 * holds the object definition, calls. A field `optionRanks` does not name keeps
 * label order.
 *
 * @param optionRanks - per grouping field, its declared option order
 * @param temporalAggregates - per aggregated field, its date-family cell face
 * @param aggregationsByDepth - per nesting depth (index 0 = top level), the
 *   aggregations a group at that depth draws, in place of `aggregations`: a
 *   measure aggregate over a `record`-mode amount or quantity stands only from
 *   the depth that groups by its unit or currency field down
 *   (`honestGroupAggregationsByDepth`, objectstack#36276)
 * @param labelAggregation - writes each result's chip text as the column's
 *   footer writes the same figure (#42846); absent, results carry none
 */
export function useGroupedDataInOptionOrder(
  config: GroupingConfig | undefined,
  data: any[],
  aggregations: GroupAggregationConfig[] | undefined,
  formatValue: GroupValueFormatter | undefined,
  server: ServerGroupSource | undefined,
  optionRanks: GroupOptionRanks | undefined,
  temporalAggregates?: TemporalAggregateFaces,
  aggregationsByDepth?: ReadonlyArray<GroupAggregationConfig[] | undefined>,
  labelAggregation?: AggregationLabeller,
): UseGroupedDataResult {
  // [objectui#7217] The SAME normalized list `ObjectGrid`'s formatter memo
  // reads. Memoized on the raw array rather than on `config`: hosts rebuild
  // the `{ grouping }` object literal every render, so keying on `config`
  // would hand `groups` a fresh array identity on every render.
  const rawFields = config?.fields;
  const fields = useMemo(() => usableGroupingFields(rawFields), [rawFields]);
  const isGrouped = fields.length > 0;
  // The empty group's heading: the level's own `nullLabel` where it declares
  // one (`GroupingFieldSchema.nullLabel`), else the grid's own empty-value
  // string.
  const { t } = useGridTranslation();
  const emptyLabel = t('grid.empty');
  const displayLocale = useDisplayLocale();

  // Track which group keys have been explicitly toggled by the user.
  const [toggledKeys, setToggledKeys] = useState<Record<string, boolean>>({});

  const groups: GroupEntry[] = useMemo(() => {
    if (!isGrouped) return [];
    const aggregationsAt = (depth: number): GroupAggregationConfig[] | undefined =>
      (aggregationsByDepth ? aggregationsByDepth[depth] : aggregations);
    const labelled = (
      results: AggregationResult[],
      keyValues: Record<string, unknown>,
      rows: any[] | undefined,
    ): AggregationResult[] => (labelAggregation
      ? results.map((result): LabelledAggregationResult => ({ ...result, label: labelAggregation(result, keyValues, rows) }))
      : results);

    if (server) {
      /**
       * One level of the server tree: the depth-`depth` header rows whose
       * outer keys are `prefix`, each becoming one group whose `count` and
       * aggregations are the row's own — never recomputed from rows.
       */
      const buildServerLevel = (
        depth: number,
        parentKey: string,
        prefix: Record<string, unknown>,
      ): GroupEntry[] => {
        if (depth >= fields.length) return [];
        const f = fields[depth];
        const outer = fields.slice(0, depth);
        const rowsAtDepth = (server.headers[depth] ?? []).filter((row) =>
          outer.every((pf) => sameGroupKey(row[pf.field], prefix[pf.field])),
        );
        // [objectstack#25786] A level ordered by another field reads each
        // group's order value off the column the spec names for it — never a
        // re-derived alias. Asked only over an answered header set: one was
        // compiled from this same grouping, so the spec accepted its `orderBy`.
        const orderColumn = groupOrderByOf(f) !== undefined && rowsAtDepth.length > 0
          ? listViewGroupOrderColumn({ fields } as Parameters<typeof listViewGroupOrderColumn>[0], depth)
          : undefined;
        const entries = rowsAtDepth.map((row) => {
          const raw = row[f.field] ?? null;
          const resolved = raw === null ? undefined : server.keyLabels?.[f.field]?.[String(raw)];
          return {
            row,
            raw,
            segment: extractValueKey(raw),
            label: resolved ?? buildSegmentLabel(raw, f.field, formatValue, groupingLevelEmptyLabel(f, displayLocale, emptyLabel)),
            ...(orderColumn !== undefined ? { orderValue: orderValueOf(row[orderColumn]) } : {}),
          };
        });
        const order = f.order ?? 'asc';
        const ranks = optionRanks?.get(f.field);
        entries.sort((a, b) => compareGroupEntries(a, b, order, ranks));

        return entries.map(({ row, raw, segment, label }) => {
          const compositeKey = parentKey ? `${parentKey}__${depth}:${segment}` : `${depth}:${segment}`;
          const collapsedDefault = !!f.collapsed;
          const collapsed =
            compositeKey in toggledKeys ? toggledKeys[compositeKey] : collapsedDefault;
          const keyValues = { ...prefix, [f.field]: raw };
          const isLeaf = depth + 1 >= fields.length;
          const count = Number(row.count);
          return {
            key: compositeKey,
            label,
            field: f.field,
            depth,
            rows: [],
            count: Number.isFinite(count) ? count : 0,
            keyValues,
            collapsed,
            aggregations: labelled(readServerAggregations(row, aggregationsAt(depth), temporalAggregates), keyValues, undefined),
            subgroups: isLeaf ? [] : buildServerLevel(depth + 1, compositeKey, keyValues),
          };
        });
      };
      return buildServerLevel(0, '', {});
    }

    /**
     * Recursively build a tree of groups for the slice of rows at the current
     * nesting depth. Each level partitions rows by `fields[depth]` and then
     * recurses into the next field.  When all fields are consumed we stop and
     * the rows attached to the leaf entry become the data table input.
     */
    const buildLevel = (
      rowsAtLevel: any[],
      depth: number,
      parentKey: string,
      prefix: Record<string, unknown>,
    ): GroupEntry[] => {
      if (depth >= fields.length) return [];
      const f = fields[depth];

      const map = new Map<string, { label: string; rows: any[] }>();
      const keyOrder: string[] = [];

      for (const row of rowsAtLevel) {
        const segment = buildSegmentKey(row, f.field);
        if (!map.has(segment)) {
          map.set(segment, {
            label: buildSegmentLabel(row[f.field], f.field, formatValue, groupingLevelEmptyLabel(f, displayLocale, emptyLabel)),
            rows: [],
          });
          keyOrder.push(segment);
        }
        map.get(segment)!.rows.push(row);
      }

      const order = f.order ?? 'asc';
      const ranks = optionRanks?.get(f.field);
      // [objectstack#25786] Each group's order value, folded from its rows
      // once, before the sort.
      const orderBy = groupOrderByOf(f);
      const sortables = new Map<string, SortableGroup>();
      for (const segment of keyOrder) {
        const entry = map.get(segment)!;
        sortables.set(segment, {
          segment,
          raw: entry.rows[0]?.[f.field],
          label: entry.label,
          ...(orderBy !== undefined ? { orderValue: groupOrderValueOfRows(entry.rows, orderBy, order) } : {}),
        });
      }
      keyOrder.sort((a, b) => compareGroupEntries(sortables.get(a)!, sortables.get(b)!, order, ranks));

      return keyOrder.map((segment) => {
        const entry = map.get(segment)!;
        const compositeKey = parentKey ? `${parentKey}__${depth}:${segment}` : `${depth}:${segment}`;
        const collapsedDefault = !!f.collapsed;
        const collapsed =
          compositeKey in toggledKeys ? toggledKeys[compositeKey] : collapsedDefault;
        const levelAggregations = aggregationsAt(depth);
        const keyValues = { ...prefix, [f.field]: entry.rows[0]?.[f.field] ?? null };
        const agg = levelAggregations && levelAggregations.length > 0
          ? labelled(computeAggregations(entry.rows, levelAggregations, temporalAggregates), keyValues, entry.rows)
          : [];
        const subgroups = depth + 1 < fields.length
          ? buildLevel(entry.rows, depth + 1, compositeKey, keyValues)
          : [];
        return {
          key: compositeKey,
          label: entry.label,
          field: f.field,
          depth,
          rows: entry.rows,
          count: entry.rows.length,
          keyValues,
          collapsed,
          aggregations: agg,
          subgroups,
        };
      });
    };

    return buildLevel(data, 0, '', {});
  }, [data, fields, isGrouped, toggledKeys, aggregations, aggregationsByDepth, formatValue, server, optionRanks, temporalAggregates, labelAggregation, emptyLabel, displayLocale]);

  const toggleGroup = useCallback((key: string) => {
    setToggledKeys((prev) => {
      // Determine the per-level default: the leading "<depth>:..." segment of
      // the composite key tells us which grouping field (and its `collapsed`
      // flag) to honor when the user has not explicitly toggled this group.
      const lastSegment = key.split('__').pop() || '';
      const depthMatch = /^(\d+):/.exec(lastSegment);
      const depth = depthMatch ? Number(depthMatch[1]) : 0;
      const fieldDefault = !!fields[depth]?.collapsed;
      return {
        ...prev,
        [key]: prev[key] !== undefined ? !prev[key] : !fieldDefault,
      };
    });
  }, [fields]);

  return { groups, isGrouped, toggleGroup };
}
