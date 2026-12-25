// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { filterValuesNotAnOption, notAnOptionMembers, type FilterFieldDefinition } from '@objectstack/core';
import { declaresOptions } from '@objectstack/formula';
import type { McpDataBridge } from './mcp-http-tools.js';

/**
 * The words an object read answer names a stored value by, in the caller's
 * language: the `aggregate_records` groups and the `query_records` rows carry
 * each option field's label beside its stored value, and the `source` line
 * names the object and its fields by the labels the caller reads in the
 * console.
 *
 * ## One translation path
 *
 * The labels are read off the object AS THE CALLER IS SERVED IT, in the
 * caller's locale ({@link McpDataBridge.localizedObjectDefinitionOf}): the
 * `/meta` object door's translation, the one `describe_object` and the
 * console read (`translateMetaList`, `@objectstack/rest`). ⛔ No key is spelled
 * here and no second lookup is made, so an option the console shows as
 * `客户` is `客户` in the answer too. A bridge without that member, or a read
 * that fails, leaves the labels the caller's served definition declares, the
 * answer the tools gave before.
 *
 * ## Beside the value, never instead of it
 *
 * The stored value stays where it was, under its own name: a caller filters
 * on it (`where: { type: 'customer' }`), so an answer that named the group by
 * its label alone would hand back a value no filter matches. The label rides
 * beside it in `<key>__label`, the member `aggregate_records` already names a
 * lookup group's record in, so one rule reads both.
 */

/** The member beside a value that names it: `<key>__label`. */
export const VALUE_LABEL_SUFFIX = '__label';

/**
 * The object `objectName` as this caller is served it in their locale, or
 * the served definition when the bridge cannot localize it, or `undefined`.
 * ⛔ Never fails the answer it annotates: a member that is absent or throws
 * leaves the definition the tools read before.
 */
export async function localizedDefinitionOf(
  bridge: McpDataBridge,
  objectName: string,
  served: Record<string, unknown> | undefined,
): Promise<Record<string, unknown> | undefined> {
  if (typeof bridge.localizedObjectDefinitionOf !== 'function') return served;
  try {
    return (await bridge.localizedObjectDefinitionOf(objectName)) ?? served;
  } catch {
    return served;
  }
}

/** Each option field of `def` with its stored values' labels, by field name. */
export type OptionLabels = ReadonlyMap<string, ReadonlyMap<string, string>>;

/**
 * The option labels a definition shows: for each field that declares options
 * (`declaresOptions`, `@objectstack/formula`, read on the served object where
 * a picklist-bound field carries its resolved list), each option's non-blank
 * label by its stored value as text. A field the caller is not served is not
 * in the definition, so it is not here.
 */
export function optionLabelsOf(def: Record<string, unknown> | undefined): OptionLabels {
  const out = new Map<string, Map<string, string>>();
  const fields = def?.fields;
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) return out;
  for (const [name, field] of Object.entries(fields as Record<string, unknown>)) {
    if (!declaresOptions(field)) continue;
    const labels = new Map<string, string>();
    for (const option of (field as { options: unknown[] }).options) {
      if (option === null || typeof option !== 'object') continue;
      const { value, label } = option as { value?: unknown; label?: unknown };
      if ((typeof value !== 'string' && typeof value !== 'number') || typeof label !== 'string' || label.trim() === '') continue;
      if (!labels.has(String(value))) labels.set(String(value), label);
    }
    if (labels.size > 0) out.set(name, labels);
  }
  return out;
}

/**
 * The label of one stored value: a scalar's own, or for a list (a
 * multi-option value) the label of each entry, when every entry has one.
 * `undefined` for a value no option declares, a null among them.
 */
function labelOfValue(value: unknown, labels: ReadonlyMap<string, string>): string | string[] | undefined {
  if (typeof value === 'string' || typeof value === 'number') return labels.get(String(value));
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const each: string[] = [];
  for (const entry of value) {
    const label = typeof entry === 'string' || typeof entry === 'number' ? labels.get(String(entry)) : undefined;
    if (label === undefined) return undefined;
    each.push(label);
  }
  return each;
}

/**
 * `rows` with `<column>__label` beside each column `fieldByColumn` maps to an
 * option field of `labels`, holding the label of the row's value there. A
 * value no option declares carries no label. A member the row already
 * carries is never overwritten, and a column whose label member names a field
 * of the object (`reserved`) is never labelled, so no label is read as that
 * field's value. Rows with nothing to label come back as they came.
 */
export function withOptionValueLabels(
  rows: readonly unknown[],
  fieldByColumn: ReadonlyMap<string, string>,
  labels: OptionLabels,
  reserved: ReadonlySet<string>,
): unknown[] {
  const columns = new Map<string, ReadonlyMap<string, string>>();
  for (const [column, field] of fieldByColumn) {
    const optionLabels = labels.get(field);
    if (optionLabels !== undefined && !reserved.has(`${column}${VALUE_LABEL_SUFFIX}`)) columns.set(column, optionLabels);
  }
  if (columns.size === 0) return [...rows];
  return rows.map((row) => {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) return row;
    const source = row as Record<string, unknown>;
    let labelled: Record<string, unknown> | undefined;
    for (const [column, optionLabels] of columns) {
      if (!Object.prototype.hasOwnProperty.call(source, column)) continue;
      const member = `${column}${VALUE_LABEL_SUFFIX}`;
      if (Object.prototype.hasOwnProperty.call(source, member)) continue;
      const label = labelOfValue(source[column], optionLabels);
      if (label === undefined) continue;
      labelled ??= {};
      labelled[column] = label;
    }
    if (labelled === undefined) return row;
    // Each label sits right after its value, in the row's own member order.
    const out: Record<string, unknown> = {};
    for (const [member, value] of Object.entries(source)) {
      out[member] = value;
      if (Object.prototype.hasOwnProperty.call(labelled, member)) out[`${member}${VALUE_LABEL_SUFFIX}`] = labelled[member];
    }
    return out;
  });
}

/** The field names a definition declares, for {@link withOptionValueLabels}' `reserved`. */
export function declaredFieldNamesOf(def: Record<string, unknown> | undefined): ReadonlySet<string> {
  const fields = def?.fields;
  return fields !== null && typeof fields === 'object' && !Array.isArray(fields)
    ? new Set(Object.keys(fields as Record<string, unknown>))
    : new Set();
}

/**
 * The aggregate's option-labelled columns: each group key that is not
 * bucketed by date, by its column (the key's alias when it has one) → field.
 */
export function groupKeyColumnsOf(
  groupBy: ReadonlyArray<string | { field?: unknown; alias?: unknown; dateGranularity?: unknown }> | undefined,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const entry of groupBy ?? []) {
    const item = typeof entry === 'string' ? { field: entry } : entry;
    if (item.dateGranularity !== undefined || typeof item.field !== 'string') continue;
    out.set(typeof item.alias === 'string' ? item.alias : item.field, item.field);
  }
  return out;
}

/**
 * `answer` (a `query_records` page, `{ records, … }`) with each record's
 * option values labelled ({@link withOptionValueLabels}) by the record's own
 * members of the same name. Anything that is not a page is served as it came.
 */
export function pageWithOptionValueLabels(
  answer: unknown,
  labels: OptionLabels,
  reserved: ReadonlySet<string>,
): unknown {
  if (labels.size === 0 || answer === null || typeof answer !== 'object' || Array.isArray(answer)) return answer;
  const records = (answer as { records?: unknown }).records;
  if (!Array.isArray(records)) return answer;
  const columns = new Map<string, string>([...labels.keys()].map((name) => [name, name]));
  return { ...(answer as Record<string, unknown>), records: withOptionValueLabels(records, columns, labels, reserved) };
}

/**
 * [#45413] `answer` with `notAnOption` and `ifNotAnOption` beside its members
 * when one of `filters` compares a choice field with a value that is none of
 * its options (`filterValuesNotAnOption`, `@objectstack/core`, the reading
 * `query_dataset` makes too), else `answer` itself. `def` is the object as the
 * caller is served it in their locale, so a field it leaves out is not named.
 * `locales` is asked only when there is something to say.
 */
export async function withNotAnOption(
  answer: unknown,
  filters: readonly unknown[],
  def: Record<string, unknown> | undefined,
  locales: () => Promise<readonly string[]>,
): Promise<unknown> {
  const fields = def?.fields;
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) return answer;
  if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) return answer;
  const entries = filterValuesNotAnOption(filters, (name) => (
    Object.prototype.hasOwnProperty.call(fields, name) ? (fields as Record<string, FilterFieldDefinition | null>)[name] : undefined
  ));
  return entries.length > 0 ? { ...answer, ...notAnOptionMembers(entries, await locales()) } : answer;
}
