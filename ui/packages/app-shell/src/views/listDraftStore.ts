// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#35955 — the list's DRAFT: what a reader changed on a Console list
 * and has not saved. It applies at once and is kept nowhere durable — not in
 * the reader's preferences, not in the view. The reader keeps it with Save
 * (into the open view, or as a view of their own) or drops it with Discard.
 *
 * What a draft holds: the sort, the Filter panel's group, the grouping, the
 * search term, the columns shown (hidden ones, added ones), the column order,
 * the footer's calculations (objectstack#36194), the Display panel's layout
 * and row colour, and a board's settings (objectstack#36370: its lane field,
 * lanes, card fields, card toggles and lane statistic). What it never holds: the column widths, the row height and
 * the view tab order, which are the reader's layout in this browser
 * (`./listLayoutStore.ts`).
 *
 * ## How long it lives
 *
 * ONE draft at a time, for one reader, object and view (its `scope`), in this
 * tab's memory:
 *
 * - opening a record (as a page or in the side panel) and coming back keeps
 *   it: the record page draws no list of this store, so nothing replaces it;
 * - opening another view or another object replaces it (`claimListDraft` with
 *   another scope), with no prompt;
 * - a reload loses it, the module's memory with it. When the reloaded page
 *   is the list itself, the address's `uf_*` copy of the toolbar state is
 *   dropped too (`pendingReloadAddress`, read by the list's seed), so the list
 *   opens as its view declares it. A reload of another page does not touch a
 *   list an in-app link opens later.
 *
 * Not React state: the list page unmounts while a record is open as a page,
 * and the draft must outlive it. Readers subscribe through
 * {@link useListDraft}.
 *
 * @module
 */

import { useCallback, useSyncExternalStore } from 'react';
import { columnIdentity } from '@object-ui/core';
import type { GroupingConfig } from '@objectstack/spec/ui';
import type { RowHeight } from '@object-ui/core';
import type { ListViewLayout } from './listLayoutStore.js';
import type { DraftColumnSummaries } from './columnSummaryWrite.js';

/** One sort level, as the list emits it (the builder's row `id` is not kept). */
export interface ListSortPreference {
  field: string;
  order: 'asc' | 'desc';
}

/** The Filter panel's group, kept verbatim so the panel can rehydrate it. */
export interface ListFilterGroupPreference {
  id?: string;
  logic?: string;
  conditions?: unknown[];
}

/** The grid's column layout: the order (a draft) and the widths (the reader's layout). */
export interface ListColumnStatePreference {
  order?: string[];
  widths?: Record<string, number>;
}

/**
 * The list on screen beyond its view's own body, in the shape the list relay
 * and the view builders read: the draft's parts, with the column widths and
 * the row height from the reader's layout (`./listLayoutStore.ts`). Built by
 * {@link listDraftPreference}; stored nowhere in this shape.
 */
export interface ListViewPreference {
  sort?: ListSortPreference[];
  filters?: ListFilterGroupPreference;
  columnState?: ListColumnStatePreference;
  /** The reader's row height, in the spec's `rowHeight` vocabulary. */
  rowHeight?: RowHeight;
  /**
   * The columns the reader hid: a SUBTRACTION from the columns the view
   * declares. An empty list is "show every column", which is not the view's
   * authored `hiddenFields`.
   */
  hiddenFields?: string[];
  /** The object's fields the reader added as columns: an ADDITION to the view's. */
  addedFields?: string[];
}

/** A list's unsaved changes. An absent part is the view's own. */
export interface ListDraft {
  sort?: ListSortPreference[];
  filters?: ListFilterGroupPreference;
  grouping?: GroupingConfig;
  search?: string;
  /**
   * The grid's column order, as the reader dragged it; absent once the columns
   * are back in the view's own ({@link nextColumnOrderDraft}).
   */
  columnOrder?: string[];
  /** The columns the reader hid: the whole list the Hide Fields popover emits. */
  hiddenFields?: string[];
  /** The object's fields the reader added as columns. */
  addedFields?: string[];
  /** The visualization the reader switched to (`ListView`'s layout control, `onViewChange`). */
  viewType?: string;
  /**
   * The row colour the reader picked (`ListView`'s `onRowColorChange`), or
   * `null` for "none" over a view that colours its rows.
   */
  rowColor?: { field: string; colors?: Record<string, string> } | null;
  /**
   * objectstack#36194 — the footer calculations the reader picked, by column
   * (`null` = None over a column the view sums). Only the columns that differ
   * from the view are held; picking the view's own again drops the column.
   */
  summaries?: DraftColumnSummaries;
  /**
   * objectstack#36370 — the keys of the view's `kanban` block the reader
   * changed, each differing from the view's own; `null` = the key leaves the
   * block (a lane field picked anew draws every lane: `lanes: null`). Laid
   * over a block by {@link layKanbanDraft}.
   */
  kanban?: KanbanDraft;
}

/** objectstack#36370 — a board's changed `kanban` keys (`null` = the key is dropped). */
export type KanbanDraft = Readonly<Record<string, unknown>>;

/** A `kanban` block with the draft's changed keys laid over it (`null` drops a key). */
export function layKanbanDraft(
  block: Readonly<Record<string, unknown>> | undefined,
  draft: KanbanDraft | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(block ?? {}) };
  for (const [key, value] of Object.entries(draft ?? {})) {
    if (value === null || value === undefined) delete out[key];
    else out[key] = value;
  }
  return out;
}

/**
 * The board's draft after `patch` (objectstack#36370): the keys changed so
 * far with `patch` laid on, each key that is the view's own again (`own`, the
 * view's block as the board draws it, `kanbanViewOptions`) left out.
 * `undefined` once nothing differs.
 */
export function nextKanbanDraft(
  current: KanbanDraft | undefined,
  patch: Readonly<Record<string, unknown>>,
  own: Readonly<Record<string, unknown>> | undefined,
): KanbanDraft | undefined {
  const merged: Record<string, unknown> = { ...(current ?? {}), ...patch };
  for (const [key, value] of Object.entries(merged)) {
    const ownValue = own?.[key];
    const sameAsOwn = value === null || value === undefined
      ? ownValue === undefined
      : JSON.stringify(value) === JSON.stringify(ownValue);
    if (sameAsOwn) delete merged[key];
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

/** The key of the grid's own actions column, reported with an order but no column of a view. */
const ROW_ACTIONS_COLUMN = '_actions';

/**
 * The column order the draft keeps after the list reported `order`
 * (objectstack#47152): `undefined` once the shown columns stand as they do
 * with no order at all, which is no change to the view.
 *
 * `own` is what that order comes from: the list's columns (the view's, then
 * the ones the reader added), the view's `fieldOrder`, and the hidden columns.
 * A hidden column has no place on screen, so it is not compared; the draft
 * keeps it behind the others (objectstack#47052). Nor is a column the report
 * leaves out (one the reader may not read). A pinned column is drawn at its
 * edge wherever the order puts it. An order that names a column the list does
 * not have cannot be judged, and is kept.
 */
export function nextColumnOrderDraft(
  order: readonly string[],
  own: {
    columns: readonly unknown[] | undefined;
    fieldOrder?: readonly string[] | undefined;
    hidden?: readonly string[] | undefined;
  },
): string[] | undefined {
  if (order.length === 0) return undefined;
  const hidden = own.hidden ?? [];
  const kept = [...order, ...hidden.filter((name) => !order.includes(name))];

  const edge = new Map<string, number>();
  for (const column of own.columns ?? []) {
    const name = columnIdentity(column);
    const pinned = (column as { pinned?: unknown } | null)?.pinned;
    if (name) edge.set(name, pinned === 'left' ? 0 : pinned === 'right' ? 2 : 1);
  }
  const reported = order.filter((name) => name !== ROW_ACTIONS_COLUMN && !hidden.includes(name));
  if (reported.some((name) => !edge.has(name))) return kept;

  const place = new Map((own.fieldOrder ?? []).map((name, i) => [name, i]));
  const at = (name: string) => place.get(name) ?? Number.MAX_SAFE_INTEGER;
  const drawn = (names: string[]) => names.sort((a, b) => edge.get(a)! - edge.get(b)!);
  const before = drawn([...edge.keys()].filter((name) => reported.includes(name)).sort((a, b) => at(a) - at(b)));
  return JSON.stringify(drawn(reported)) === JSON.stringify(before) ? undefined : kept;
}

/** A patch: a part set to `undefined` is dropped back to the view's own. */
export type ListDraftPatch = { [K in keyof ListDraft]?: ListDraft[K] | undefined };

interface Slot {
  scope: string;
  draft: ListDraft;
}

const EMPTY_DRAFT: ListDraft = Object.freeze({}) as ListDraft;
let slot: Slot = { scope: '', draft: EMPTY_DRAFT };
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/** The scope of one list's draft: the reader, the object and the view. */
export function listDraftScope(userId: string | null | undefined, objectName: string, viewId: string): string {
  return JSON.stringify([userId ?? '', objectName, viewId]);
}

/** The draft held for `scope`, else the empty draft. */
export function readListDraft(scope: string): ListDraft {
  return slot.scope === scope ? slot.draft : EMPTY_DRAFT;
}

/**
 * The list for `scope` is the one on screen now: a draft held for any other
 * list is dropped (another view or object was opened). Called once per list
 * identity, where the list takes its seed. Does not notify: the caller is
 * rendering, and a list that changed scope reads its own (empty) draft.
 */
export function claimListDraft(scope: string): void {
  if (slot.scope !== scope) slot = { scope, draft: EMPTY_DRAFT };
}

function isEmptyPart(value: unknown): boolean {
  return value === undefined;
}

/**
 * A part as the draft keeps it: a sort is its fields and directions (a grid
 * reports row ids beside them), and a filter group with no condition is no
 * filter (the Filter panel's "Clear all" reports an empty group).
 */
function normalizePart(key: string, value: unknown): unknown {
  if (key === 'sort' && Array.isArray(value)) {
    return value
      .filter((item): item is { field: string; order?: string } => !!item && typeof item.field === 'string' && !!item.field)
      .map((item) => ({ field: item.field, order: item.order === 'desc' ? 'desc' : 'asc' }));
  }
  if (key === 'filters') {
    const conditions = (value as { conditions?: unknown } | null | undefined)?.conditions;
    return Array.isArray(conditions) && conditions.length > 0 ? value : undefined;
  }
  if (key === 'summaries' || key === 'kanban') {
    return value && typeof value === 'object' && Object.keys(value).length > 0 ? value : undefined;
  }
  return value;
}

/** Lay `patch` over the draft of `scope`, claiming the scope when it is not held. */
export function patchListDraft(scope: string, patch: ListDraftPatch): void {
  const base = slot.scope === scope ? slot.draft : EMPTY_DRAFT;
  const next: Record<string, unknown> = { ...base };
  let changed = slot.scope !== scope;
  for (const [key, raw] of Object.entries(patch)) {
    const value = normalizePart(key, raw);
    const before = (base as Record<string, unknown>)[key];
    if (isEmptyPart(value)) {
      if (key in next) {
        delete next[key];
        changed = true;
      }
      continue;
    }
    if (JSON.stringify(before) !== JSON.stringify(value)) {
      next[key] = value;
      changed = true;
    }
  }
  if (!changed) return;
  slot = { scope, draft: next as ListDraft };
  emit();
}

/** Drop the draft of `scope` (Discard, or once it was saved). */
export function discardListDraft(scope: string): void {
  if (slot.scope !== scope || slot.draft === EMPTY_DRAFT) return;
  slot = { scope, draft: EMPTY_DRAFT };
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The draft of one list, and its writers. */
export function useListDraft(scope: string): {
  draft: ListDraft;
  patch: (patch: ListDraftPatch) => void;
  discard: () => void;
} {
  const draft = useSyncExternalStore(
    subscribe,
    () => readListDraft(scope),
    () => readListDraft(scope),
  );
  const patch = useCallback((p: ListDraftPatch) => patchListDraft(scope, p), [scope]);
  const discard = useCallback(() => discardListDraft(scope), [scope]);
  return { draft, patch, discard };
}

/**
 * Whether the reload that opened this document is dealt with: its list is on
 * screen under an address without the dropped state, or the reader went to
 * another list first. From then on every address is an opened link's.
 */
let reloadSettled = false;

/**
 * The address this document reloaded, until {@link settleDocumentReload}, else
 * `undefined` (a first load, a link, Back).
 *
 * A read and nothing more: a render asks it, and React may throw a render away
 * and ask again (Suspense, StrictMode), so asking never changes the answer.
 * Only a committed page settles it.
 */
export function pendingReloadAddress(): URL | undefined {
  if (reloadSettled) return undefined;
  try {
    const entry = typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function'
      ? (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)
      : undefined;
    return entry?.type === 'reload' ? new URL(entry.name) : undefined;
  } catch {
    return undefined;
  }
}

/** The document's reload is dealt with ({@link pendingReloadAddress}). For an effect, never a render. */
export function settleDocumentReload(): void {
  reloadSettled = true;
}

/**
 * The list's state in the shape the list relay and the view builders read
 * ({@link ListViewPreference}): the draft's sort, filters and columns, with the
 * reader's layout in this browser — the column widths and the row height.
 */
export function listDraftPreference(
  draft: ListDraft,
  layout: ListViewLayout | undefined,
): ListViewPreference | undefined {
  const widths = layout?.widths;
  const out: ListViewPreference = {};
  if (draft.sort) out.sort = draft.sort;
  if (draft.filters) out.filters = draft.filters;
  if (draft.hiddenFields) out.hiddenFields = draft.hiddenFields;
  if (draft.addedFields?.length) out.addedFields = draft.addedFields;
  if (draft.columnOrder || widths) {
    out.columnState = {
      ...(draft.columnOrder ? { order: draft.columnOrder } : {}),
      ...(widths ? { widths } : {}),
    };
  }
  if (layout?.rowHeight) out.rowHeight = layout.rowHeight;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Test seam: forget the held draft and the reload read. */
export function resetListDraftStoreForTests(): void {
  slot = { scope: '', draft: EMPTY_DRAFT };
  reloadSettled = false;
  emit();
}
