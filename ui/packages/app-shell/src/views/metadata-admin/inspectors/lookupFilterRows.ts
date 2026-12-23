// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The rows of a lookup's `lookupFilters` editor, and which of them the field
 * stores.
 *
 * A row says which records the picker offers only once it names a field. The
 * record picker sends every stored entry as it stands, and the server refuses
 * a filter on `''`, so one entry without a field leaves the picker with no
 * record for anybody. "Add filter" therefore opens a row held here and never
 * in the draft: the row joins the draft when its field is picked, and any
 * other change to the list writes the finished rows only.
 */
import * as React from 'react';

export type LookupFilter = { field?: string; operator?: string; value?: unknown };

export interface LookupFilterRow {
  /** Names the row while others are added and removed around it. */
  id: number;
  filter: LookupFilter;
  /** The row was read from the field's definition, not added in this editor. */
  authored: boolean;
}

/** Whether the row names a field, so that it can be stored. */
export function namesField(filter: LookupFilter): boolean {
  return typeof filter?.field === 'string' && filter.field.trim() !== '';
}

/**
 * `value` in the form `operator` compares with. `in` and `notIn` take a list
 * and the others one value; the server refuses a list operator over a single
 * value, so a row whose operator changes changes its value with it. A value
 * already in that form, and a reference to the edited record, stay as they are.
 */
export function valueForOperator(operator: string, value: unknown): unknown {
  const wantsList = operator === 'in' || operator === 'notIn';
  if (Array.isArray(value)) return wantsList ? value : value.join(', ');
  if (!wantsList || (value !== null && typeof value === 'object')) return value;
  if (typeof value === 'string') return value.split(',').map((x) => x.trim()).filter(Boolean);
  return value == null ? [] : [value];
}

const finished = (rows: readonly LookupFilterRow[]): LookupFilter[] =>
  rows.map((r) => r.filter).filter(namesField);

interface RowsState {
  rows: LookupFilterRow[];
  nextId: number;
  /** The stored list these rows stand for, serialized. */
  storedKey: string;
}

/** Rows for `stored`, followed by the rows of `held` that only this editor knows. */
function seed(stored: readonly LookupFilter[], storedKey: string, held: readonly LookupFilterRow[], nextId: number): RowsState {
  const rows = stored.map((filter, i) => ({ id: nextId + i, filter, authored: true }));
  return { rows: [...rows, ...held], nextId: nextId + stored.length, storedKey };
}

/**
 * The editor's rows over the stored list. `write` receives the finished rows,
 * and only when they differ from what is stored: a row without a field is not
 * a change to the field.
 *
 * The caller mounts one instance per field (a `key`), so a row held for one
 * field never shows on another.
 */
export function useLookupFilterRows(stored: LookupFilter[], write: (next: LookupFilter[]) => void) {
  const storedKey = JSON.stringify(stored);
  const [saved, setState] = React.useState<RowsState>(() => seed(stored, storedKey, [], 0));
  let state = saved;
  // The definition changed from outside this editor (undo, a discard, a
  // reload): it leads, and the rows it never held stay open after it.
  if (state.storedKey !== storedKey) {
    state = seed(stored, storedKey, state.rows.filter((r) => !r.authored && !namesField(r.filter)), state.nextId);
    setState(state);
  }

  const commit = (rows: LookupFilterRow[], nextId = state.nextId) => {
    const next = finished(rows);
    const nextKey = JSON.stringify(next);
    if (nextKey !== storedKey) write(next);
    setState({ rows, nextId, storedKey: nextKey });
  };

  return {
    rows: state.rows,
    /** The definition itself still holds this row, though it names no field. */
    isStoredWithoutField: (row: LookupFilterRow) =>
      row.authored && !namesField(row.filter) && stored.some((f) => !namesField(f)),
    add: () =>
      commit(
        [...state.rows, { id: state.nextId, filter: { field: '', operator: 'eq', value: '' }, authored: false }],
        state.nextId + 1,
      ),
    patch: (id: number, patch: Partial<LookupFilter>) =>
      commit(state.rows.map((r) => (r.id === id ? { ...r, filter: { ...r.filter, ...patch } } : r))),
    remove: (id: number) => commit(state.rows.filter((r) => r.id !== id)),
  };
}
