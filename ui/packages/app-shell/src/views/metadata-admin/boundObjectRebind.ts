// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One Studio rule for every editor whose field pickers draw a bound object's
 * catalog (objectstack#41517): when the AUTHOR changes the bound object, a
 * picked field the new object does not have is cleared.
 *
 * The field pickers (`field-ref`, `field-multi`) offer the fields of the one
 * object the form is bound to ({@link boundObjectNameOf}). A value picked under
 * the previous object stays in the draft when the author binds another one;
 * the picker then shows it as "(not in object)" and the save door refuses it.
 * This clears it at the moment the author made it stale, once the new
 * object's catalog has loaded: a single value is removed, and a list keeps
 * only the fields the new object has. A field the new object also has stays.
 *
 * ⛔ Only after an edit, never on load (objectui#6247): a saved item opened in
 * the editor keeps every value it holds, stale or not, so the author sees what
 * is stored. The trigger is an edit of the bound object observed through the
 * editor's own edit channel ({@link boundObjectEdited}); loading a draft does
 * not go through it.
 *
 * A page block's own object follows the same rule
 * (`inspectors/blockObjectRebind.tsx`).
 */

import { declaredBoundObjectPath, objectNameAt } from './formBoundObject.js';

/** The widgets that draw the form's bound object's field catalog. */
const FIELD_PICKER_WIDGETS: ReadonlySet<string> = new Set(['field-ref', 'field-multi']);

interface FormRowLike {
  field?: unknown;
  widget?: unknown;
  type?: unknown;
  fields?: unknown;
}

function rowsOf(value: unknown): FormRowLike[] {
  return Array.isArray(value)
    ? value.filter((r): r is FormRowLike => !!r && typeof r === 'object')
    : [];
}

/**
 * The object the editor binds its field catalog to: the fixed draft paths
 * first (`interfaceConfig.source`, `data.object`, `object`, `objectName`),
 * then the path the type's form declares on its field-picker rows.
 */
export function boundObjectNameOf(draft: unknown, form: unknown): string | undefined {
  const d = (draft && typeof draft === 'object' ? draft : {}) as Record<string, any>;
  const pick = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  return (
    pick(d.interfaceConfig?.source)
    || pick(d.data?.object)
    || pick(d.object)
    || pick(d.objectName)
    || objectNameAt(draft, declaredBoundObjectPath(form))
  );
}

/** One field-picker row of the form: its draft path and whether it holds a list. */
export interface FieldPickerRow {
  path: string[];
  multi: boolean;
}

/**
 * The form's field-picker rows, by draft path. Composites are walked (a row
 * inside `writeBack` is at `writeBack.field`); a record's rows are not, and a
 * repeater's only in one shape: a repeater whose row holds a single-field
 * picker keyed `field` (an agent's `writeBack.fields`, objectstack#41535) is a
 * list at the repeater's path whose entries each name a field, so it is read
 * as one, and a row naming a field the new object lacks is dropped.
 */
export function fieldPickerRows(form: unknown): FieldPickerRow[] {
  const out: FieldPickerRow[] = [];
  const walk = (rows: FormRowLike[], prefix: string[]) => {
    for (const row of rows) {
      if (typeof row.field !== 'string' || !row.field) continue;
      if (typeof row.widget === 'string' && FIELD_PICKER_WIDGETS.has(row.widget)) {
        out.push({ path: [...prefix, row.field], multi: row.widget === 'field-multi' });
      } else if (row.type === 'composite') {
        walk(rowsOf(row.fields), [...prefix, row.field]);
      } else if (
        row.type === 'repeater'
        && rowsOf(row.fields).some((sub) => sub.field === 'field' && sub.widget === 'field-ref')
      ) {
        out.push({ path: [...prefix, row.field], multi: true });
      }
    }
  };
  const sections = (form as { sections?: unknown } | null | undefined)?.sections;
  for (const section of rowsOf(sections)) walk(rowsOf((section as { fields?: unknown }).fields), []);
  return out;
}

/** The object the author's edit rebinds the form to, or `undefined` when the edit leaves the bound object as it was. `null`: the edit unbinds it. */
export function boundObjectEdited(prev: unknown, next: unknown, form: unknown): string | null | undefined {
  const before = boundObjectNameOf(prev, form);
  const after = boundObjectNameOf(next, form);
  if (before === after) return undefined;
  return after ?? null;
}

function withoutAt(node: Record<string, unknown>, path: string[]): Record<string, unknown> {
  const [head, ...rest] = path;
  if (rest.length === 0) {
    const { [head]: _dropped, ...kept } = node;
    return kept;
  }
  const child = node[head];
  if (!child || typeof child !== 'object' || Array.isArray(child)) return node;
  return { ...node, [head]: withoutAt(child as Record<string, unknown>, rest) };
}

function withAt(node: Record<string, unknown>, path: string[], value: unknown): Record<string, unknown> {
  const [head, ...rest] = path;
  if (rest.length === 0) return { ...node, [head]: value };
  const child = node[head];
  if (!child || typeof child !== 'object' || Array.isArray(child)) return node;
  return { ...node, [head]: withAt(child as Record<string, unknown>, rest, value) };
}

function valueAt(node: unknown, path: string[]): unknown {
  let cur: unknown = node;
  for (const key of path) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/**
 * The field a list entry names: the entry itself when it is a name (a legacy
 * string sort's direction word is not part of it), else the `field` of an
 * object entry (a page's `columns` may hold `ListColumnSchema` objects).
 * `undefined` when the entry names none.
 */
function entryFieldName(entry: unknown): string | undefined {
  if (typeof entry === 'string') return entry.trim().split(/\s+/)[0];
  const field = entry && typeof entry === 'object' ? (entry as { field?: unknown }).field : undefined;
  return typeof field === 'string' && field ? field : undefined;
}

/**
 * The entries of `list` whose field the catalog has, each kept as stored; one
 * that names no field is kept too. A filter's any-of group (`{ or: [rule, …] }`)
 * is narrowed rule by rule and goes when none is left.
 */
function keptEntries(list: readonly unknown[], catalog: ReadonlySet<string>, onDrop?: (field: string) => void): unknown[] {
  return list.flatMap((entry) => {
    const group = entry && typeof entry === 'object' ? (entry as { or?: unknown }).or : undefined;
    if (Array.isArray(group)) {
      const rules = keptEntries(group, catalog, onDrop);
      if (rules.length === group.length) return [entry];
      return rules.length === 0 ? [] : [{ ...(entry as object), or: rules }];
    }
    const name = entryFieldName(entry);
    if (name === undefined || catalog.has(name)) return [entry];
    if (name) onDrop?.(name);
    return [];
  });
}

/**
 * The draft with every field-picker value the bound object's catalog lacks
 * cleared: a single value removed, a list narrowed to the entries whose field
 * the catalog has ({@link keptEntries}; removed when none is left). The same
 * object back when nothing changed. `onDrop` hears each field cleared (a blank
 * list row, which names nothing, goes unreported).
 */
export function clearFieldsMissingFrom(
  draft: Record<string, unknown>,
  rows: readonly FieldPickerRow[],
  catalog: ReadonlySet<string>,
  onDrop?: (field: string) => void,
): Record<string, unknown> {
  let next = draft;
  for (const row of rows) {
    const value = valueAt(next, row.path);
    if (typeof value === 'string' && value && !row.multi) {
      if (!catalog.has(value)) {
        onDrop?.(value);
        next = withoutAt(next, row.path);
      }
    } else if (row.multi && (Array.isArray(value) || (typeof value === 'string' && value))) {
      const list: unknown[] = Array.isArray(value) ? value : value.split(',').map((s) => s.trim()).filter(Boolean);
      const kept = keptEntries(list, catalog, onDrop);
      // An entry is the stored one unless a rule inside it went.
      if (kept.length === list.length && kept.every((entry, i) => entry === list[i])) continue;
      next = kept.length === 0 ? withoutAt(next, row.path) : withAt(next, row.path, kept);
    }
  }
  return next;
}
