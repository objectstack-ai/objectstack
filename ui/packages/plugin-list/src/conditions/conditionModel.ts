/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The pure half of the list's condition row (filter and sort chips): which
 * value control a field takes, what a quick pick writes into the filter group,
 * how a condition reads as a chip, and how the sort array is reordered.
 *
 * Nothing here invents a storage shape. A quick pick writes ordinary rows of
 * the advanced panel's own group (`FilterBuilderRowGroup`, the operators of
 * `FILTER_BUILDER_OPERATORS`), so the host stores, persists and lowers them
 * exactly as it stores a row written in the advanced panel; a sort chip edits
 * the same `SortItem[]` the sort panel and the column header write.
 */

import {
  FILTER_DATE_LIKE_TYPES,
  FILTER_LOOKUP_LIKE_TYPES,
  FILTER_NUMBER_LIKE_TYPES,
  FILTER_SELECT_LIKE_TYPES,
} from '@object-ui/types';
import { jsonColumnFilterOperators } from '@object-ui/components';
import { relatedConditionRow } from '@object-ui/core';
import { isCountryCodeField } from '@object-ui/fields';
import { VIEW_FILTER_FIELD_COMPARISON_OPERATORS, isPlainRecord, isViewFilterFieldReference } from '@objectstack/spec/browser-safe';
import type { FilterBuilderRow, FilterBuilderRowGroup, SortItem } from '@object-ui/components';

/** One field the condition controls can name: the shape the list's field lists already carry. */
export interface ConditionField {
  value: string;
  label: string;
  type?: string;
  /** The field's declared `multiple` flag: with the type, whether its value is a list. */
  multiple?: boolean;
  options?: ReadonlyArray<{ value: string | number | boolean; label: string; color?: string }>;
  referenceTo?: string;
  displayField?: string;
  idField?: string;
  /** The list a text value is taken from: a country code is picked and read by the country's name. */
  valueDomain?: string;
  /** Named but not choosable anew: a sort kept only because it is in use, a computed field in the filter. */
  disabled?: boolean;
  /**
   * Set on a field of a related record, whose `value` is the path
   * `<lookup>.<field>`. Its type, options and `multiple` are the related
   * field's own, so it takes the operators and the value control that field
   * takes in a list of its own object.
   */
  related?: RelatedConditionField;
  /** Set on a lookup while the fields of the record it points at are being read. */
  relatedPending?: boolean;
  /**
   * The reader may not use this field (objectstack#46825). Listed only because
   * a held condition names it, under a neutral `label`; see `closedConditions`.
   */
  closed?: boolean;
  /** Set with `closed` while the definition that answers for the field is being read: nothing is said yet. */
  unread?: boolean;
  /** Set with `closed` on a sort or group level a shared view stores: the reader cannot remove it (`closedLevels`). */
  locked?: boolean;
}

/** What a related field adds to a {@link ConditionField}. */
export interface RelatedConditionField {
  /** The reference field of the listed object. */
  lookup: string;
  /** The lookup's own label, for the words about records that have none. */
  lookupLabel: string;
  /** The field's label without its lookup, as the open lookup lists it. */
  shortLabel: string;
  /** Offered for a new condition. `false`: listed only because a condition names it. */
  offered: boolean;
  /**
   * No condition can name it any more: the related object has no such field,
   * or this reader may not read it. Both read the same, and the list leaves
   * the condition out.
   */
  gone?: boolean;
}

/** The value control a field's type takes in the quick filter. */
export type QuickFilterFamily = 'option' | 'lookup' | 'text' | 'number' | 'date' | 'boolean';

const NUMBER_TYPES: ReadonlySet<string> = new Set<string>(FILTER_NUMBER_LIKE_TYPES);
const DATE_TYPES: ReadonlySet<string> = new Set<string>(FILTER_DATE_LIKE_TYPES);
const SELECT_TYPES: ReadonlySet<string> = new Set<string>(FILTER_SELECT_LIKE_TYPES);
const LOOKUP_TYPES: ReadonlySet<string> = new Set<string>(FILTER_LOOKUP_LIKE_TYPES);

export function quickFilterFamily(field: Pick<ConditionField, 'type' | 'options'> | undefined): QuickFilterFamily {
  const type = field?.type ?? 'text';
  if (type === 'boolean') return 'boolean';
  if (NUMBER_TYPES.has(type)) return 'number';
  if (DATE_TYPES.has(type)) return 'date';
  if (LOOKUP_TYPES.has(type)) return field?.options?.length ? 'option' : 'lookup';
  if (SELECT_TYPES.has(type) || (field?.options?.length ?? 0) > 0) return 'option';
  return 'text';
}

const WHOLE_VALUE_OPERATORS: ReadonlySet<string> = new Set(['in', 'not_in', 'equals', 'not_equals']);

/**
 * The value control one held row takes. It is its field's, except on a country
 * code: a saved row that searches part of the text (`contains "F"`) holds text,
 * which the country list cannot show.
 */
export function quickRowFamily(field: ConditionField | undefined, row: { operator: string }): QuickFilterFamily {
  const searchesText = isCountryCodeField(field) && !isValuelessOperator(row.operator) && !WHOLE_VALUE_OPERATORS.has(row.operator);
  return searchesText ? 'text' : quickFilterFamily(field);
}

/**
 * The value a held row takes when its operator changes. Searched text that
 * names no listed country is dropped on the way to the country list.
 */
export function valueForOperator(field: ConditionField, row: FilterBuilderRow, operator: string): FilterBuilderRow['value'] {
  const leavesText = quickRowFamily(field, row) === 'text' && quickRowFamily(field, { operator }) === 'option';
  const listed = !leavesText || field.options?.some((option) => option.value === row.value);
  return seedValueFor(operator, listed ? row.value : undefined);
}

/**
 * The operators the quick filter offers per family, first one the default.
 * Every id is one the advanced panel draws for the same type and one the
 * list's query lowering maps, so a quick row reopens in the advanced panel as
 * the same row.
 */
export const QUICK_FILTER_OPERATORS: Readonly<Record<QuickFilterFamily, readonly FilterBuilderRow['operator'][]>> = {
  option: ['in', 'not_in', 'is_empty', 'is_not_empty'],
  lookup: ['in', 'not_in', 'is_empty', 'is_not_empty'],
  text: ['contains', 'not_contains', 'equals', 'starts_with', 'is_empty', 'is_not_empty'],
  number: ['greater_than_or_equal', 'less_than_or_equal', 'equals', 'between'],
  date: ['between', 'before', 'after', 'is_empty', 'is_not_empty'],
  boolean: ['equals'],
};

/**
 * The operators the quick filter offers for one field, first one the default.
 *
 * A field stored as a JSON column (a multi-value field, or a structured-JSON
 * type) takes the advanced panel's own JSON-column set,
 * `jsonColumnFilterOperators` — the one helper both surfaces read, so the
 * quick filter never offers an operator the server refuses on such a field
 * (`等于` / `属于` on a multi-select answer `400 INVALID_FILTER`). Every other
 * field takes its family's list.
 */
export function quickFilterOperators(
  field: Pick<ConditionField, 'type' | 'options' | 'multiple'> | undefined,
): readonly FilterBuilderRow['operator'][] {
  return jsonColumnFilterOperators(field) ?? QUICK_FILTER_OPERATORS[quickFilterFamily(field)];
}

const FIELD_COMPARISON_OPERATORS: ReadonlySet<string> = new Set(VIEW_FILTER_FIELD_COMPARISON_OPERATORS);

/**
 * The operators the quick filter shows for one held row, its own always among
 * them: a row whose operator the field no longer offers (a saved `equals` on a
 * multi-value field) still reads and can be changed. A row that compares with
 * another field (objectstack#45477) takes only the operators that do.
 */
export function quickOperatorsForRow(
  field: ConditionField | undefined,
  row: Pick<FilterBuilderRow, 'operator' | 'value'>,
): readonly FilterBuilderRow['operator'][] {
  const all = quickFilterOperators(field);
  const offered = isViewFilterFieldReference(row.value) ? all.filter((op) => FIELD_COMPARISON_OPERATORS.has(op)) : all;
  return offered.includes(row.operator) ? offered : [row.operator, ...offered];
}

export function defaultQuickOperator(field: ConditionField | undefined): FilterBuilderRow['operator'] {
  return quickFilterOperators(field)[0];
}

const VALUELESS: ReadonlySet<string> = new Set(['is_empty', 'is_not_empty', 'is_null', 'is_not_null']);

export function isValuelessOperator(operator: string): boolean {
  return VALUELESS.has(operator);
}

/** The value a row on `operator` starts from when the operator changes. */
export function seedValueFor(operator: string, previous: FilterBuilderRow['value']): FilterBuilderRow['value'] {
  if (isValuelessOperator(operator)) return undefined;
  // Another field is no value of a list or a range (objectstack#45477).
  if (isViewFilterFieldReference(previous) && !FIELD_COMPARISON_OPERATORS.has(operator)) return seedValueFor(operator, undefined);
  const list = operator === 'in' || operator === 'not_in';
  const pair = operator === 'between';
  if (list) return Array.isArray(previous) ? previous : previous === undefined || previous === null || previous === '' ? [] : [previous as string];
  if (pair) return Array.isArray(previous) && previous.length === 2 ? previous : [];
  if (Array.isArray(previous)) return previous.length === 1 ? previous[0] : '';
  return previous ?? '';
}

const LEAVES_OUT_EMPTY_LOOKUP: ReadonlySet<string> = new Set([
  'not_in', 'not_equals', 'not_contains', 'is_empty', 'is_null',
]);

/**
 * Does a condition on a related field read as if it kept the records whose
 * lookup is empty, which it leaves out? 「Industry is not Technology」 selects
 * records whose account exists and has another industry, so the panel says so.
 */
export function leavesOutEmptyLookup(operator: string): boolean {
  return LEAVES_OUT_EMPTY_LOOKUP.has(operator);
}

let rowCounter = 0;
/** A row id unique within the session; the advanced panel keys its rows on it. */
export function newConditionId(): string {
  rowCounter += 1;
  const random = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${rowCounter}`;
  return `quick-${random}`;
}

/** Every field the rows read: the one each is on, and the second one it compares with, if any. */
export function fieldNamesOf(rows: ReadonlyArray<FilterBuilderRow> | undefined): Set<string> {
  return new Set((rows ?? []).flatMap((c) => (isViewFilterFieldReference(c.value) ? [c.field, c.value.$field] : [c.field])));
}

/**
 * The row a pick of `field` opens for its value, if the group holds one. A row
 * that compares the field with another one is not it: it holds no value to pick.
 */
export function valueRowOn(rows: ReadonlyArray<FilterBuilderRow>, field: string): FilterBuilderRow | undefined {
  return rows.find((c) => c.field === field && !isViewFilterFieldReference(c.value));
}

/**
 * The label of the field a condition on `field` compares with, or its raw name
 * when none of `fields` is it. On a related record's field the second one is a
 * field of that record too.
 */
export function comparedFieldLabel(field: ConditionField | undefined, name: string, fields: ReadonlyArray<ConditionField>): string {
  const path = field?.related ? `${field.related.lookup}.${name}` : name;
  const hit = fields.find((f) => f.value === path);
  return hit?.related?.shortLabel ?? hit?.label ?? name;
}

/** The group with one row replaced (by id), or appended when no row has that id. */
export function upsertCondition(group: FilterBuilderRowGroup, row: FilterBuilderRow): FilterBuilderRowGroup {
  const rows = group.conditions ?? [];
  const at = rows.findIndex((c) => c.id === row.id);
  const conditions = at === -1 ? [...rows, row] : rows.map((c, i) => (i === at ? row : c));
  return { ...group, conditions };
}

export function removeCondition(group: FilterBuilderRowGroup, id: string): FilterBuilderRowGroup {
  return { ...group, conditions: (group.conditions ?? []).filter((c) => c.id !== id) };
}

/** The group with `row` at place `at` among its rows, moved there when the group holds it already. */
export function placeCondition(group: FilterBuilderRowGroup, row: FilterBuilderRow, at: number): FilterBuilderRowGroup {
  const others = (group.conditions ?? []).filter((c) => c.id !== row.id);
  return { ...group, conditions: [...others.slice(0, at), row, ...others.slice(at)] };
}

/**
 * Can each row of the group be drawn as its own chip? Only when the rows are
 * ANDed (or there is one): an OR group means the rows only hold together, so
 * the row draws them as one chip that opens the advanced panel.
 */
export function chipsAreIndependent(group: FilterBuilderRowGroup): boolean {
  return (group.conditions ?? []).length <= 1 || (group.logic ?? 'and') === 'and';
}

/** Move one entry of the sort array; priority is array order. */
export function moveSortItem(items: readonly SortItem[], from: number, to: number): SortItem[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return [...items];
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/**
 * Add a sort level on `field`, or — when the field already sorts the list —
 * set that level's direction. A field never sorts twice.
 */
export function addSortLevel(items: readonly SortItem[], field: string, order: 'asc' | 'desc', id: string): SortItem[] {
  const at = items.findIndex((item) => item.field === field);
  if (at !== -1) return items.map((item, i) => (i === at ? { ...item, order } : item));
  return [...items, { id, field, order }];
}

/**
 * The words for one sort direction on a field of `type`: time for the date
 * family, size for the numeric family and `boolean`, the alphabet otherwise.
 * The phone sort sheet's levels read it.
 *
 * Twin: `sortWording` / `sortDirectionLabel` in
 * `ui/packages/components/src/custom/sort-builder.tsx` word `SortBuilder`'s
 * levels by the same three-way rule over the same `listConditions.sort.*`
 * rows. That copy stays module-local because sharing it would add a published
 * export to `@object-ui/components`; change both together.
 */
export function sortDirectionLabel(
  type: string | undefined,
  order: 'asc' | 'desc',
  t: (key: string) => string,
): string {
  if (type && DATE_TYPES.has(type)) {
    return order === 'asc' ? t('listConditions.sort.time_asc') : t('listConditions.sort.time_desc');
  }
  if (type && (NUMBER_TYPES.has(type) || type === 'boolean')) {
    return order === 'asc' ? t('listConditions.sort.size_asc') : t('listConditions.sort.size_desc');
  }
  return order === 'asc' ? t('listConditions.sort.alphabet_asc') : t('listConditions.sort.alphabet_desc');
}

/** One condition of the view's own filter, read for a locked chip. */
export interface ViewConditionChip {
  key: string;
  /**
   * The field the condition compares. A condition on a related record's field
   * (the nested-relation form) names it as a path, `<lookup>.<field>`; see
   * {@link relationPathOf}.
   */
  field?: string;
  operator?: string;
  value?: unknown;
  /** Set when the element is an any-of group: its members, read the same way. */
  anyOf?: ViewConditionChip[];
}

/**
 * The view's own filter as locked chips, one per element of its list.
 *
 * A rule `{ field, operator, value }` and a triple `[field, op, value]` are
 * one chip each; an any-of group `{ or: [...] }` is one chip of its members.
 *
 * A condition on one field of a related record, the nested-relation form
 * `{ <lookup>: { <field>: V } }`, is one chip on the path `<lookup>.<field>`:
 * the very row the filter panel writes for it (`relatedConditionRow`). It
 * reaches the list either as written, or lowered to the triple
 * `[<lookup>, '=', { <field>: V }]` (`toFilterNode` lowers the nested form to
 * that equality, and a drill's base filter arrives that way).
 *
 * Any other shape (a MongoDB-style object, an `and` / `or` AST node, a nested
 * condition on more than one field or under several operators) is one chip
 * with no field, which the row names as the view's condition: what the view
 * filters is still shown to be there, and nothing is guessed about it.
 */
export function readViewConditions(filter: unknown): ViewConditionChip[] {
  if (filter === null || filter === undefined) return [];
  if (!Array.isArray(filter)) {
    if (typeof filter === 'object' && Object.keys(filter as object).length === 0) return [];
    return [nestedRelationChip(filter, 'view-0') ?? { key: 'view-0' }];
  }
  if (filter.length === 0) return [];
  // A single triple at the top: `['status', '=', 'open']`.
  if (isTriple(filter)) return [tripleChip(filter, 'view-0')];
  // A whole AST node at the top: `['and', [...], [...]]`.
  if (typeof filter[0] === 'string') return [{ key: 'view-0' }];
  return filter.map((element, index) => readElement(element, `view-${index}`));
}

function isTriple(value: unknown): value is [string, string, unknown] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    typeof value[0] === 'string' &&
    typeof value[1] === 'string' &&
    value[0] !== 'and' &&
    value[0] !== 'or'
  );
}

function tripleChip(triple: [string, string, unknown], key: string): ViewConditionChip {
  // Another field of the record in the value slot is the value itself (objectstack#45477).
  // One moved by `addDays` is not named: its label alone would say another condition.
  if (isViewFilterFieldReference(triple[2]) && Object.keys(triple[2]).length === 1) return { key, field: triple[0], operator: triple[1], value: triple[2] };
  // A record in the value slot is a condition on the related record, never a
  // value to print: the nested-relation equality, or a field-less chip.
  if (isPlainRecord(triple[2])) {
    return (triple[1] === '=' ? relationChip(triple[0], triple[2], key) : undefined) ?? { key };
  }
  return { key, field: triple[0], operator: triple[1], value: triple[2] };
}

function readElement(element: unknown, key: string): ViewConditionChip {
  if (isTriple(element)) return tripleChip(element, key);
  if (isPlainRecord(element)) {
    const record = element;
    if (Array.isArray(record.or)) {
      return { key, anyOf: record.or.map((member, i) => readElement(member, `${key}-${i}`)) };
    }
    if (typeof record.field === 'string' && typeof record.operator === 'string') {
      return { key, field: record.field, operator: record.operator, value: record.value };
    }
    const nested = nestedRelationChip(record, key);
    if (nested) return nested;
  }
  return { key };
}

/** The nested-relation form as written, `{ <lookup>: { <field>: V } }`, as a path chip. */
function nestedRelationChip(filter: unknown, key: string): ViewConditionChip | undefined {
  if (!isPlainRecord(filter)) return undefined;
  const entries = Object.entries(filter);
  if (entries.length !== 1) return undefined;
  const [lookup, condition] = entries[0];
  return isPlainRecord(condition) ? relationChip(lookup, condition, key) : undefined;
}

/** A condition on the record `<lookup>` points at, as the chip of the row that says it. */
function relationChip(lookup: string, condition: Record<string, unknown>, key: string): ViewConditionChip | undefined {
  const row = relatedConditionRow(lookup, condition);
  return row && { key, ...row };
}

/**
 * A chip field that names a related record's field, `<lookup>.<field>`, split
 * into its two names; `undefined` for a field of the list's own object.
 */
export function relationPathOf(field: string | undefined): { lookup: string; field: string } | undefined {
  if (!field) return undefined;
  const at = field.indexOf('.');
  if (at <= 0 || at === field.length - 1 || field.indexOf('.', at + 1) !== -1) return undefined;
  return { lookup: field.slice(0, at), field: field.slice(at + 1) };
}
