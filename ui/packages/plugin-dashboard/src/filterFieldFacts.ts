/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The field definitions a dashboard filter is lowered against.
 *
 * A `select` / `lookup` dashboard filter bound to a field holding several
 * values (`multiple: true`, `multiselect`, …) must be sent as `$contains` per
 * member, never `=` / `$in`, which the server refuses on such a field
 * (`buildWidgetScopedFilter` in `@object-ui/core`). Whether the bound field is
 * one is a fact of the field's DEFINITION, so the dashboard reads it:
 *
 *  - a dataset-bound widget (ADR-0021) names a dataset; its base object is
 *    `Dataset.object`, read through the optional `DataSource.getDataset`;
 *  - a `provider: 'object'` widget names its object itself.
 *
 * The object's fields then come from `DataSource.getObjectSchema`, and the
 * operators a field takes from `jsonColumnFilterOperators`, the one helper
 * the list quick filter and the filter builder read as well.
 *
 * When the definition cannot be read, the filter keeps the `=` / `$in`
 * lowering and the dashboard says so once per filter and source with a
 * console warning, never silently.
 *
 * A filter that declares no `type` needs the same facts: its control and its
 * lowering follow the type of the field it is bound to
 * ({@link settleUntypedFilters}).
 */

import { useEffect, useState } from 'react';
import type { DashboardWidgetSchema, DataSource } from '@object-ui/types';
import {
  dashboardFiltersNotApplied,
  type DashboardFilterDef,
  type DashboardFilterJsonColumnOperators,
} from '@object-ui/core';
import {
  BOOLEAN_VALUE_TYPES,
  CALENDAR_DATE_TYPES,
  INSTANT_TYPES,
  MULTI_OPTION_TYPES,
  NUMERIC_VALUE_TYPES,
  SINGLE_OPTION_TYPES,
  isDateRangePresetName,
} from '@objectstack/spec/browser-safe';
import { jsonColumnFilterOperators, type FilterFieldStorageFacts } from '@object-ui/components';
import { isObjectProvider } from './utils';

/** Where a widget's object comes from: a dataset to resolve, or the object itself. */
export interface FilterFieldSource {
  /** Stable key: `dataset:NAME` or `object:NAME`. */
  key: string;
  kind: 'dataset' | 'object';
  name: string;
}

/** What the filters read of one field: how it is stored, and the choices it declares. */
export interface FilterFieldFact extends FilterFieldStorageFacts {
  options?: ReadonlyArray<{ value: string; label: string }>;
}

/** What the dashboard knows about one source's field definitions. */
export type FilterFieldFacts =
  | { status: 'pending' }
  | { status: 'ready'; object: string; fields: Readonly<Record<string, FilterFieldFact>> }
  | { status: 'unavailable'; reason: string };

/**
 * The object source of one widget arm, or `undefined` for a widget with no
 * query to scope (inline rows, a component node).
 *
 * The `provider: 'object'` read is the renderer's own (`widget.data` or
 * `options.data`), so the two cannot name different objects.
 */
export function filterFieldSource(widget: unknown): FilterFieldSource | undefined {
  if (!widget || typeof widget !== 'object') return undefined;
  const w = widget as { dataset?: unknown; data?: unknown; options?: { data?: unknown } };
  if (typeof w.dataset === 'string' && w.dataset) {
    return { key: `dataset:${w.dataset}`, kind: 'dataset', name: w.dataset };
  }
  const data = w.data || w.options?.data;
  if (isObjectProvider(data) && typeof data.object === 'string' && data.object) {
    return { key: `object:${data.object}`, kind: 'object', name: data.object };
  }
  return undefined;
}

/** The facts of every field an object schema declares. */
function readFieldFacts(objectSchema: unknown): Record<string, FilterFieldFact> {
  const fields = (objectSchema as { fields?: unknown } | null | undefined)?.fields;
  const out: Record<string, FilterFieldFact> = {};
  if (Array.isArray(fields)) {
    for (const f of fields) {
      const name = (f as { name?: unknown })?.name;
      if (typeof name === 'string' && name) out[name] = fieldFact(f);
    }
  } else if (fields && typeof fields === 'object') {
    for (const [name, f] of Object.entries(fields as Record<string, unknown>)) out[name] = fieldFact(f);
  }
  return out;
}

function fieldFact(field: unknown): FilterFieldFact {
  const f = (field ?? {}) as { type?: unknown; multiple?: unknown; options?: unknown };
  const options = (Array.isArray(f.options) ? f.options : []).flatMap((o) => {
    const { value, label } = (o ?? {}) as { value?: unknown; label?: unknown };
    return typeof value === 'string' && value !== '' && typeof label === 'string' ? [{ value, label }] : [];
  });
  return {
    ...(typeof f.type === 'string' ? { type: f.type } : {}),
    ...(f.multiple === true ? { multiple: true } : {}),
    ...(options.length > 0 ? { options } : {}),
  };
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

async function resolveFacts(
  dataSource: DataSource | undefined,
  source: FilterFieldSource,
  callerPackage: string | undefined,
): Promise<FilterFieldFacts> {
  let object = source.name;
  if (source.kind === 'dataset') {
    if (typeof dataSource?.getDataset !== 'function') {
      return { status: 'unavailable', reason: 'the data source cannot read a dataset definition (no getDataset)' };
    }
    let dataset: Awaited<ReturnType<NonNullable<DataSource['getDataset']>>>;
    try {
      dataset = await dataSource.getDataset(source.name, callerPackage ? { callerPackage } : undefined);
    } catch (error) {
      return { status: 'unavailable', reason: `reading dataset "${source.name}" failed: ${describeError(error)}` };
    }
    if (!dataset || typeof dataset.object !== 'string' || !dataset.object) {
      return { status: 'unavailable', reason: `no dataset "${source.name}" is served` };
    }
    object = dataset.object;
  }
  if (typeof dataSource?.getObjectSchema !== 'function') {
    return { status: 'unavailable', reason: 'the data source cannot read an object definition (no getObjectSchema)' };
  }
  try {
    const schema = await dataSource.getObjectSchema(object);
    return { status: 'ready', object, fields: readFieldFacts(schema) };
  } catch (error) {
    return { status: 'unavailable', reason: `reading object "${object}" failed: ${describeError(error)}` };
  }
}

/**
 * Why a source's definition can never be read from this data source, decided
 * without asking it; `undefined` when it can be asked.
 */
function unreadableReason(dataSource: DataSource | undefined, source: FilterFieldSource): string | undefined {
  if (source.kind === 'dataset' && typeof dataSource?.getDataset !== 'function') {
    return 'the data source cannot read a dataset definition (no getDataset)';
  }
  if (typeof dataSource?.getObjectSchema !== 'function') {
    return 'the data source cannot read an object definition (no getObjectSchema)';
  }
  return undefined;
}

function factsKey(callerPackage: string | undefined, sourceKey: string): string {
  return `${callerPackage ?? ''}\n${sourceKey}`;
}

/**
 * Read the field definitions behind every source in `sources`, once per
 * source and reader package, and answer them through the returned lookup. A
 * source the data source cannot be asked about answers `unavailable` at once;
 * one asked and not yet answered reads `pending`.
 *
 * The effect is keyed on the sources' KEYS joined to one string, never on an
 * array identity (`ui/AGENTS.md` #10), so a re-render with the same widgets
 * asks nothing again.
 */
export function useFilterFieldFacts(
  dataSource: DataSource | undefined,
  sources: readonly FilterFieldSource[],
  callerPackage: string | undefined,
): (source: FilterFieldSource) => FilterFieldFacts {
  const [answers, setAnswers] = useState<ReadonlyMap<string, FilterFieldFacts>>(() => new Map());
  const signature = Array.from(new Set(sources.map((s) => s.key))).sort().join('\n');

  useEffect(() => {
    if (!signature) return;
    let cancelled = false;
    for (const key of signature.split('\n')) {
      const kind = key.startsWith('dataset:') ? 'dataset' : 'object';
      const source: FilterFieldSource = { key, kind, name: key.slice(kind.length + 1) };
      if (unreadableReason(dataSource, source)) continue;
      void resolveFacts(dataSource, source, callerPackage).then((answer) => {
        if (cancelled) return;
        setAnswers((prev) => new Map(prev).set(factsKey(callerPackage, key), answer));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [dataSource, signature, callerPackage]);

  return (source) => {
    const reason = unreadableReason(dataSource, source);
    if (reason) return { status: 'unavailable', reason };
    return answers.get(factsKey(callerPackage, source.key)) ?? PENDING;
  };
}

const PENDING: FilterFieldFacts = { status: 'pending' };

/**
 * The per-field operator answer `buildWidgetScopedFilter` takes, for facts
 * that are ready; `undefined` otherwise (the `=` / `$in` lowering stays).
 */
export function jsonColumnOperatorsFor(
  facts: FilterFieldFacts | undefined,
): DashboardFilterJsonColumnOperators | undefined {
  if (facts?.status !== 'ready') return undefined;
  return (field) => (Object.prototype.hasOwnProperty.call(facts.fields, field)
    ? jsonColumnFilterOperators(facts.fields[field])
    : undefined);
}

/** The slice of a widget its filter bindings are read from. */
type FilterBoundWidget = Pick<DashboardWidgetSchema, 'id' | 'filterBindings'>;

/** One widget whose query the dashboard's filters reach, and where its fields come from. */
export interface FilterFieldSite {
  widget: FilterBoundWidget;
  source: FilterFieldSource;
}

/**
 * How a filter that declares no `type` is read over one field:
 *
 *  - `number`, `date`, `boolean`: the field is of a class that can never hold
 *    text, so the server refuses the `$contains` a text filter sends (or, for a
 *    dataset query over a numeric or boolean field, answers it with no rows).
 *    The filter compares the field instead: a number input, the date-range
 *    control, a Yes / No select.
 *  - `option`: a choice field that declares its options. The filter is a select
 *    over them: the field stores an option's value, so the label a viewer would
 *    type matches no record.
 *  - `text`: every other field. That is a field that holds text (a `lookup`, a
 *    free-form `tags` and a choice field with no options in its definition
 *    included, where `$contains` matches the stored value), a field no filter
 *    type compares (`time`, `json`, `formula`), and a field whose definition is
 *    not known.
 *
 * The classes are the spec's own sets, the ones its filter doors read a field
 * by, so this names no field type.
 */
export type UntypedFilterReading = 'text' | 'number' | 'date' | 'boolean' | 'option';

export function untypedFilterReading(fieldType: string | undefined): UntypedFilterReading {
  if (fieldType === undefined) return 'text';
  if (NUMERIC_VALUE_TYPES.has(fieldType)) return 'number';
  if (CALENDAR_DATE_TYPES.has(fieldType) || INSTANT_TYPES.has(fieldType)) return 'date';
  if (BOOLEAN_VALUE_TYPES.has(fieldType)) return 'boolean';
  return 'text';
}

/** The options of a field picked from a closed list; `undefined` when it is not one, or declares none. */
function choicesOf(fact: FilterFieldFact | undefined): FilterFieldFact['options'] {
  const type = fact?.type;
  if (type === undefined || type === 'tags') return undefined;
  return SINGLE_OPTION_TYPES.has(type) || MULTI_OPTION_TYPES.has(type) ? fact?.options : undefined;
}

/** {@link untypedFilterReading} for a field whose definition was read, or for none. */
function readingOf(fact: FilterFieldFact | undefined): UntypedFilterReading {
  return choicesOf(fact) ? 'option' : untypedFilterReading(fact?.type);
}

/** The declared filter type each reading draws and lowers as. */
const FILTER_TYPE_OF_READING = {
  text: 'text',
  number: 'number',
  date: 'date',
  boolean: 'select',
  option: 'select',
} as const satisfies Record<UntypedFilterReading, DashboardFilterDef['type']>;

/** The two stored values a boolean reading offers, spelled as a select holds them. */
const BOOLEAN_OPTION_OF_VALUE: ReadonlyMap<string, 'true' | 'false'> = new Map([
  ['true', 'true'],
  ['1', 'true'],
  ['false', 'false'],
  ['0', 'false'],
]);

const ISO_DATE_START = /^\d{4}-\d{2}-\d{2}(?=$|[T ])/;

function isUnset(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

/**
 * `value` in the shape the reading's control writes, or `undefined` when the
 * reading has no such value.
 *
 * The control writes that shape already. What needs reading is a value written
 * for the text reading: the authored default (`'5'`, `'last_7_days'`,
 * `'2026-01-15'`, `true`), and text typed in a box that serves fields of
 * several classes. A day becomes the range of that one day, the form the
 * date-range control shows.
 */
function readUntypedValue(reading: UntypedFilterReading, value: unknown): unknown {
  // An option is the stored string. A value no option carries is kept, so the
  // control shows it.
  if (reading === 'text' || reading === 'option' || isUnset(value)) return isUnset(value) ? undefined : value;
  switch (reading) {
    case 'number': {
      if (typeof value === 'string' && value.trim() === '') return undefined;
      const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : Number.NaN;
      return Number.isFinite(n) ? n : undefined;
    }
    case 'boolean':
      return BOOLEAN_OPTION_OF_VALUE.get(String(value));
    case 'date':
      if (typeof value === 'object') return value;
      if (typeof value !== 'string') return undefined;
      if (isDateRangePresetName(value)) return { preset: value };
      return ISO_DATE_START.test(value) && !Number.isNaN(Date.parse(value)) ? { from: value, to: value } : undefined;
  }
}

/** The field of `widget` that `def` filters, or `undefined` when it does not reach the widget. */
function boundFieldOf(widget: FilterBoundWidget, def: DashboardFilterDef): string | undefined {
  if (dashboardFiltersNotApplied(widget, [def]).length > 0) return undefined;
  const binding = widget.filterBindings?.[def.name];
  return typeof binding === 'string' && binding ? binding : def.field;
}

/** What the facts say about `field`; `undefined` when they do not name it. */
function factIn(facts: FilterFieldFacts | undefined, field: string): FilterFieldFact | undefined {
  if (facts?.status !== 'ready') return undefined;
  return Object.prototype.hasOwnProperty.call(facts.fields, field) ? facts.fields[field] : undefined;
}

/** The options of every choice field `def` is bound to, each value once, in declared order. */
function boundOptions(
  def: DashboardFilterDef,
  sites: readonly FilterFieldSite[],
  factsFor: (source: FilterFieldSource) => FilterFieldFacts,
): DashboardFilterDef['options'] {
  const out = new Map<string, { value: string; label: string }>();
  for (const { widget, source } of sites) {
    const field = boundFieldOf(widget, def);
    for (const o of (field !== undefined && choicesOf(factIn(factsFor(source), field))) || []) {
      if (!out.has(o.value)) out.set(o.value, o);
    }
  }
  return out.size > 0 ? [...out.values()] : undefined;
}

/**
 * The one reading of an untyped filter's control: the reading every field it
 * is bound to takes, and `text` when they differ, since text typed in a box
 * can be read for each of them ({@link settleUntypedFiltersForWidget}).
 * `undefined` while the answer still depends on a definition in flight.
 */
function controlReading(
  def: DashboardFilterDef,
  sites: readonly FilterFieldSite[],
  factsFor: (source: FilterFieldSource) => FilterFieldFacts,
): UntypedFilterReading | undefined {
  let reading: UntypedFilterReading | undefined;
  let pending = false;
  for (const { widget, source } of sites) {
    const field = boundFieldOf(widget, def);
    if (field === undefined) continue;
    const facts = factsFor(source);
    if (facts.status === 'pending') {
      pending = true;
      continue;
    }
    const own = readingOf(factIn(facts, field));
    if (own === 'text' || (reading !== undefined && reading !== own)) return 'text';
    reading = own;
  }
  return pending ? undefined : reading ?? 'text';
}

/** What {@link settleUntypedFilters} answers. */
export interface SettledFilters {
  /** The defs the filter bar draws. */
  defs: DashboardFilterDef[];
  /** The filter values, each in the shape its control reads and writes. */
  values: Record<string, unknown>;
  /** Untyped filters whose bound field is still being read: no control and no query for them yet. */
  settling: ReadonlySet<string>;
}

/**
 * Give every filter that declares no `type` the type of the field it is bound
 * to, for the filter bar and for the values both the bar and the widgets'
 * queries read. A filter that declares a type keeps it; a declared `select` with
 * no option source of its own is given the bound field's options.
 *
 * The filter variables are seeded before any definition is read, so a default
 * reaches this as authored; it is read here, once, so the control shows the
 * value the queries use. A default the field's type cannot read (`'abc'` over
 * a number) is not applied, and the console says so.
 */
export function settleUntypedFilters(
  defs: DashboardFilterDef[],
  values: Record<string, unknown>,
  sites: readonly FilterFieldSite[],
  factsFor: (source: FilterFieldSource) => FilterFieldFacts,
  booleanLabels: { yes: string; no: string },
): SettledFilters {
  const settling = new Set<string>();
  const readValues: Record<string, unknown> = {};
  const settled = defs.map((def): DashboardFilterDef => {
    if (def.type === 'select' && !def.options?.length && !def.optionsFrom) {
      // A declared select that names no option source would offer nothing.
      const options = boundOptions(def, sites, factsFor);
      return options ? { ...def, options } : def;
    }
    if (!def.untyped || def.awaitingSession) return def;
    const reading = controlReading(def, sites, factsFor);
    if (reading === undefined) {
      settling.add(def.name);
      return def;
    }
    if (reading === 'text') return def;
    const defaultValue = readUntypedValue(reading, def.defaultValue);
    if (defaultValue === undefined && !isUnset(def.defaultValue)) {
      warnUnreadableDefault(def.name, reading, def.defaultValue);
    }
    readValues[def.name] = readUntypedValue(reading, values[def.name]);
    return {
      ...def,
      type: FILTER_TYPE_OF_READING[reading],
      defaultValue,
      ...(reading === 'boolean' ? { options: booleanOptions(def.options, booleanLabels), optionsFrom: undefined } : {}),
      ...(reading === 'option' && !def.options?.length && !def.optionsFrom ? { options: boundOptions(def, sites, factsFor) } : {}),
    };
  });
  return { defs: settled, values: { ...values, ...readValues }, settling };
}

/** The author's options when they name exactly the two values, else Yes / No. */
function booleanOptions(
  authored: DashboardFilterDef['options'],
  labels: { yes: string; no: string },
): DashboardFilterDef['options'] {
  if (authored?.length && authored.every((o) => o.value === 'true' || o.value === 'false')) return authored;
  return [
    { value: 'true', label: labels.yes },
    { value: 'false', label: labels.no },
  ];
}

/**
 * The defs and values one widget's query is lowered from: each untyped filter
 * read by the type of the field it is bound to on THIS widget, so a
 * `filterBindings` re-target onto a field of another class compares that field.
 *
 * A value the field's type cannot read (`'abc'` typed over a number) keeps the
 * text lowering, so the server answers it as it did before; the filter is never
 * dropped, which would show the widget unfiltered.
 */
export function settleUntypedFiltersForWidget(
  widget: FilterBoundWidget,
  defs: DashboardFilterDef[],
  values: Record<string, unknown>,
  facts: FilterFieldFacts | undefined,
): { defs: DashboardFilterDef[]; values: Record<string, unknown> } {
  const readValues: Record<string, unknown> = {};
  const settled = defs.map((def): DashboardFilterDef => {
    if (!def.untyped) return def;
    const field = boundFieldOf(widget, def);
    const reading = field === undefined ? 'text' : readingOf(factIn(facts, field));
    if (reading === 'text') return def;
    const value = readUntypedValue(reading, values[def.name]);
    if (value === undefined) return def;
    // A value written for the text reading that is no option of this field keeps
    // the text lowering too.
    if (reading === 'option' && !choicesOf(factIn(facts, field as string))?.some((o) => o.value === value)) return def;
    readValues[def.name] = value;
    return { ...def, type: FILTER_TYPE_OF_READING[reading] };
  });
  return { defs: settled, values: { ...values, ...readValues } };
}

/** The untyped filters that hold a value and reach this widget: its query waits for its field's type. */
export function boundUntypedFilterNames(
  widget: FilterBoundWidget,
  defs: DashboardFilterDef[],
  values: Record<string, unknown>,
): string[] {
  return defs
    .filter((def) => def.untyped && !isUnset(values[def.name]) && boundFieldOf(widget, def) !== undefined)
    .map((def) => def.name);
}

/**
 * Warn-once memo for untyped filters whose authored default the bound field's
 * type cannot read: the renderer reaches this on every render.
 */
const warnedUnreadableDefaults = new Set<string>();

function warnUnreadableDefault(filterName: string, reading: UntypedFilterReading, value: unknown): void {
  const memo = `${filterName}\n${reading}\n${String(value)}`;
  if (warnedUnreadableDefaults.has(memo)) return;
  warnedUnreadableDefaults.add(memo);
  if (typeof console === 'undefined') return;
  console.warn(
    `[dashboard-filters] filter "${filterName}" declares no type and is bound to a ${reading} field: its ` +
      `defaultValue ${JSON.stringify(value)} is not a ${reading} value and is not applied. Write a default the ` +
      `field can be compared with, or declare the filter's type.`,
  );
}

/**
 * Warn-once memo for filters lowered without their field definition, keyed by
 * filter, source and reason: the renderer reaches this on every render.
 */
const warnedUnavailable = new Set<string>();

/** Reset the warn-once memo. Exported for tests. */
export function resetFilterFieldFactsWarnings(): void {
  warnedUnavailable.clear();
  warnedUnreadableDefaults.clear();
}

/**
 * Say, once, that `filterName` was lowered to `=` / `$in` without the bound
 * field's definition, naming the source and why it could not be read: on a
 * field holding several values the server refuses that query or answers it
 * with no rows.
 */
export function warnFilterLoweredWithoutFacts(filterName: string, source: FilterFieldSource, reason: string): void {
  const memo = `${filterName}\n${source.key}\n${reason}`;
  if (warnedUnavailable.has(memo)) return;
  warnedUnavailable.add(memo);
  if (typeof console === 'undefined') return;
  console.warn(
    `[dashboard-filters] filter "${filterName}" on ${source.kind} "${source.name}" is sent as = / $in ` +
      `without the bound field's definition: ${reason}. If that field holds several values ` +
      `(multiple: true, multiselect), the server refuses the query or answers it with no rows.`,
  );
}

/**
 * The same, for a filter that declares no `type`: without the bound field's
 * definition it stays a text filter, which the server refuses on a field that
 * holds no text.
 */
export function warnUntypedFilterWithoutFacts(filterName: string, source: FilterFieldSource, reason: string): void {
  const memo = `untyped\n${filterName}\n${source.key}\n${reason}`;
  if (warnedUnavailable.has(memo)) return;
  warnedUnavailable.add(memo);
  if (typeof console === 'undefined') return;
  console.warn(
    `[dashboard-filters] filter "${filterName}" declares no type and is read as text on ${source.kind} ` +
      `"${source.name}", without the bound field's definition: ${reason}. If that field holds a number, a date ` +
      `or a yes/no value, declare the filter's type.`,
  );
}
