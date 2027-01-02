// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The reader's own views of an object's list, My views (objectstack#29635).
 *
 * A personal view is a row of `sys_personal_view`, USER DATA and not view
 * metadata (`@objectstack/platform-objects`' docblock on the object says what
 * the row is and is not): its owner (`user_id`), the object it lists
 * (`object_name`), the name the owner gave it (`label`) and the list body
 * (`config`, spec's `ListView`, which the server validates on every save and
 * refuses with `400` when its `data.object` names another object).
 *
 * The doors, each the one the server offers a member for that act:
 * - **read, create, rename** through the data API as the owner
 *   (`dataSource.find` / `create` / `update` on `sys_personal_view`);
 * - **delete** through the owner's own-row door,
 *   `DELETE /api/v1/personal-views/:id` ({@link PERSONAL_VIEW_DELETE_PATH}).
 *   Never the data door's `delete`: no shipped set grants delete on the
 *   object, so it answers a member `403`.
 *
 * Which view opens by default is not stored here: the reader's existing
 * per-object pin (`LIST_PINNED_VIEW_PREFERENCE`) holds a view id, and a
 * personal view's id is one more value it can hold. The id is the engine's
 * record id, which never carries a `.`, so it is never read as the
 * `object.key` name of a package view.
 *
 * A reader the server grants nothing (an external member today) gets a
 * refused read: the group and Save as my view are then not offered, and no
 * error is drawn.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { CONFIGURED_SERVER_ORIGIN } from '../console/configuredServerOrigin.js';
import type { FilterBuilderRowGroup } from '@object-ui/components';
import { builderRulesOfSpecFilter } from '@object-ui/core';
import type { usePermissions } from '@object-ui/permissions';
import type { DataSource, ListColumn } from '@object-ui/types';
import { isViewFilterFieldReference } from '@objectstack/spec/browser-safe';
import { foldFilterGroupToSpecRules, type FilterFoldRefusal } from './viewFilterFold.js';
import { buildViewConfigSaveBody } from './objectViewTabs.js';
import { columnsWithSummaries, type DraftColumnSummaries } from './columnSummaryWrite.js';
import { foldToolbarConditions, withoutUserFilterDefaults, type ListToolbarFilters } from './listToolbarFilterFold.js';
import { acceptsFilterRule, type ListSortRule, type ListUrlFieldGate, type ListUrlState } from './userFilterUrlState.js';
import { layKanbanDraft, type KanbanDraft, type ListViewPreference } from './listDraftStore.js';

/** The object a personal view is a row of. */
export const PERSONAL_VIEW_OBJECT = 'sys_personal_view';

/**
 * The owner's own-row delete door, `DELETE` + `/:id` (plugin-auth's
 * `personal-view-routes.ts`). It removes the caller's own row only: another
 * member's id answers `404`, and it reads no body and refuses any query
 * parameter.
 */
export const PERSONAL_VIEW_DELETE_PATH = '/api/v1/personal-views';

const NO_VIEWS: PersonalView[] = [];

/** How many of the reader's views of one object the list reads. */
const PERSONAL_VIEW_READ_LIMIT = 200;

/** One of the reader's views, as the list reads it. */
export interface PersonalView {
  id: string;
  label: string;
  /** The stored `ListView` body. */
  config: Record<string, unknown>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** A lookup column arrives as the id, or as the expanded record. */
function refId(value: unknown): string | undefined {
  if (typeof value === 'string' && value) return value;
  if (isRecord(value) && typeof value.id === 'string' && value.id) return value.id;
  return undefined;
}

/** A JSON column can arrive as text (a driver round trip): read it as JSON. */
function jsonRecord(value: unknown): Record<string, unknown> | undefined {
  if (isRecord(value)) return value;
  if (typeof value !== 'string') return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The rows that are the reader's own views of this object, in the order read.
 * A row of another owner or another object is dropped: the platform
 * administrator's wildcard reads every member's rows, and this list is the
 * reader's own.
 */
export function readPersonalViewRows(rows: unknown, objectName: string, userId: string): PersonalView[] {
  if (!Array.isArray(rows)) return [];
  const views: PersonalView[] = [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    if (row.object_name !== objectName || refId(row.user_id) !== userId) continue;
    const config = jsonRecord(row.config);
    if (typeof row.id !== 'string' || !row.id || typeof row.label !== 'string' || !config) continue;
    views.push({ id: row.id, label: row.label, config });
  }
  return views;
}

/**
 * A personal view as an entry of the list's views: its stored body, keyed by
 * its row id and named by the name its owner gave it. A body that declares no
 * `type` is a grid, as `ListViewSchema` reads it.
 */
export function personalViewEntry(view: PersonalView): Record<string, any> {
  return {
    ...view.config,
    type: typeof view.config.type === 'string' ? view.config.type : 'grid',
    id: view.id,
    label: view.label,
  };
}

/**
 * A personal view's own conditions as Filter panel rows (objectstack#30073):
 * the view is the reader's own, so its conditions are shown and edited where
 * the reader filters, and a 保存 writes the panel back as the view's filter.
 *
 * `undefined` keeps the conditions where every other view keeps them, applied
 * under the list and not drawn as rows:
 * - the view declares no condition;
 * - the stored list is one the panel cannot hold (`builderRulesOfSpecFilter`
 *   reads `null`: an any-of group beside other conditions), or an element is
 *   not a flat rule naming a field;
 * - a condition names a field `acceptField` refuses (one the object no longer
 *   declares, where the reader is served the whole definition), as its own or
 *   as the second field it compares with. The list state the panel writes is
 *   read back through that same gate, which would drop the row, and the view
 *   would then select more records than it declares.
 *
 * The rows carry the stored operator and value as authored; the fold that
 * saves them (`foldFilterGroupToSpecRules`) writes them back unchanged.
 */
export function personalViewPanelFilters(
  config: Record<string, unknown> | undefined,
  acceptField: ListUrlFieldGate,
): FilterBuilderRowGroup | undefined {
  const stored = config?.filter;
  if (!Array.isArray(stored) || stored.length === 0) return undefined;
  const shown = builderRulesOfSpecFilter(stored);
  if (!shown || shown.rules.length === 0) return undefined;
  const conditions: FilterBuilderRowGroup['conditions'] = [];
  for (const [i, rule] of shown.rules.entries()) {
    if (!isRecord(rule) || typeof rule.field !== 'string' || !rule.field) return undefined;
    if (!acceptsFilterRule({ field: rule.field, value: rule.value }, acceptField)) return undefined;
    conditions.push({
      id: `view-${i}`,
      field: rule.field,
      operator: typeof rule.operator === 'string' ? rule.operator : 'equals',
      value: (rule.value ?? '') as FilterBuilderRowGroup['conditions'][number]['value'],
    } as FilterBuilderRowGroup['conditions'][number]);
  }
  return { id: 'root', logic: shown.logic, conditions };
}

/**
 * The fields a personal view's own conditions use, each one's own and the one
 * it compares with: what the list's field gate keeps for the panel when the
 * reader may not use them (`listFieldGate`, objectstack#46825).
 */
export function personalViewFilterFields(config: Record<string, unknown> | undefined): ReadonlySet<string> {
  const rows = personalViewPanelFilters(config, () => true)?.conditions ?? [];
  return new Set(rows.flatMap((row) => (isViewFilterFieldReference(row.value) ? [row.field, row.value.$field] : [row.field])));
}

/** What the list on screen holds beyond its view's own body. */
export interface PersonalViewListState {
  /** The toolbar state the address carries (`uf_*`); an absent part is the view's own. */
  url: Pick<ListUrlState, 'filters' | 'sort'> & {
    /** `null` is a grouping the reader removed (objectstack#43728), which the address cannot carry. */
    grouping?: ListUrlState['grouping'] | null;
  };
  /**
   * objectstack#43728 — the toolbar's quick filters as the list reports them
   * (the chips, the "In a queue" toggle), kept as conditions of the saved
   * view. Absent: the toolbar is as the view declares it.
   */
  toolbarFilters?: ListToolbarFilters;
  /** The list's draft with the reader's layout (`listDraftPreference`), if any. */
  preference?: ListViewPreference;
  /**
   * The open view's own conditions when the Filter panel holds them as rows
   * ({@link personalViewPanelFilters}): the panel is then the WHOLE filter,
   * the view's conditions included, and is not laid over them a second time.
   */
  panelFilters?: FilterBuilderRowGroup;
  /**
   * objectstack#36194 — the footer calculations the list's draft holds, laid
   * over the saved columns ({@link columnsWithSummaries}).
   */
  summaries?: DraftColumnSummaries;
  /**
   * objectstack#35955 — the Display panel's layout and row colour the list's
   * draft holds (`ListDraft.viewType` / `rowColor`). `viewType` retypes the
   * body; `rowColor: null` is "none" over a view that colours its rows. An
   * absent part is the view's own.
   *
   * objectstack#36370 — and a board's changed `kanban` keys
   * (`ListDraft.kanban`), laid over the view's block.
   */
  display?: {
    viewType?: string;
    rowColor?: { field: string; colors?: Record<string, string> } | null;
    kanban?: KanbanDraft;
  };
}

/** The column a `columns` entry names: a bare name, or an entry's `field`. */
function columnName(column: unknown): string | undefined {
  if (typeof column === 'string') return column;
  if (isRecord(column) && typeof column.field === 'string') return column.field;
  return undefined;
}

/** `columns` in the order a view's own `fieldOrder` draws them: the ones it does not name last. */
function inFieldOrder(columns: unknown[], fieldOrder: unknown): unknown[] {
  if (!Array.isArray(fieldOrder) || fieldOrder.length === 0) return columns;
  const rank = new Map(fieldOrder.map((name: unknown, i: number) => [name, i]));
  const at = (c: unknown) => rank.get(columnName(c)) ?? Number.MAX_SAFE_INTEGER;
  return columns
    .map((c, i) => ({ c, i }))
    .sort((a, b) => at(a.c) - at(b.c) || a.i - b.i)
    .map(({ c }) => c);
}

/**
 * `columns` in the order the reader left them in (objectstack#47052). `order`
 * is what they could arrange: the columns their list knows. A column it does
 * not name was not on their list (a field they may not read, one the object no
 * longer declares or a disabled package withholds), and they cannot know that
 * it is there, so it keeps its place among its neighbours:
 *
 * - the longest run of named columns still in their old order are the ones that
 *   stayed; the reader moved the others. Of several longest runs it is the one
 *   that keeps the earlier columns: of two columns that trade places, the first
 *   one stayed;
 * - an unnamed column stands directly behind the last column that stayed and
 *   stood before it, and at the front when there is none. One move therefore
 *   changes the place of the moved column alone;
 * - one that no named column stood behind is still last;
 * - several unnamed columns keep their order among themselves.
 */
function inReaderOrder(columns: unknown[], order: readonly string[] | undefined): unknown[] {
  if (!order || order.length === 0) return columns;
  const rank = new Map(order.map((name, i) => [name, i]));
  const isNamed = (c: unknown) => rank.has(columnName(c) ?? '');
  const named = columns
    .map((c, was) => ({ c, was }))
    .filter(({ c }) => isNamed(c))
    .sort((a, b) => rank.get(columnName(a.c)!)! - rank.get(columnName(b.c)!)! || a.was - b.was);
  // The named columns as they stood, each with the place it has now (1 is the
  // first) and the length of the longest run that starts with it.
  const stood = named.map(({ was }, i) => ({ was, now: i + 1, run: 1 })).sort((a, b) => a.was - b.was);
  for (let i = stood.length - 1; i >= 0; i -= 1) {
    for (const next of stood.slice(i + 1)) {
      if (next.now > stood[i].now) stood[i].run = Math.max(stood[i].run, next.run + 1);
    }
  }
  const stayed = new Map<number, number>();
  let left = Math.max(0, ...stood.map(({ run }) => run));
  let place = 0;
  for (const { was, now, run } of stood) {
    if (run !== left || now < place) continue;
    stayed.set(was, now);
    place = now;
    left -= 1;
  }
  // `behind[n]`: the unnamed columns that stand behind the first `n` named ones.
  const behind: unknown[][] = Array.from({ length: named.length + 1 }, () => []);
  const lastNamed = Math.max(-1, ...stood.map(({ was }) => was));
  place = 0;
  columns.forEach((c, was) => {
    if (isNamed(c)) place = stayed.get(was) ?? place;
    else behind[was > lastNamed ? named.length : place].push(c);
  });
  return behind.flatMap((unnamed, n) => (n === 0 ? unnamed : [named[n - 1].c, ...unnamed]));
}

/**
 * The grouping a save keeps (objectstack#46825): `chosen`, the levels the
 * reader has, with the view's own levels they were not shown (`isServed`
 * answers no: a field they may not read) put back as the view stores them,
 * where {@link inReaderOrder} puts a column. `null`, a grouping the reader
 * removed, keeps those levels alone; `undefined` is still the view's own.
 */
export function withUnservedLevels(
  stored: ListUrlState['grouping'],
  chosen: ListUrlState['grouping'] | null,
  isServed: (field: string) => boolean,
): ListUrlState['grouping'] | null {
  const own = stored?.fields ?? [];
  if (chosen === undefined || own.every((level) => isServed(level.field))) return chosen;
  const levels = chosen?.fields ?? [];
  const kept = own.filter((level) => !isServed(level.field) || levels.some((l) => l.field === level.field));
  const added = levels.filter((level) => !own.some((l) => l.field === level.field));
  const fields = (inReaderOrder([...kept, ...added], levels.map((level) => level.field)) as typeof own)
    .map((level) => levels.find((l) => l.field === level.field) ?? level);
  return { ...(chosen ?? stored!), fields };
}

/**
 * The `ListView` body Save as my view stores: the open view's own body with
 * the list on screen laid over it.
 *
 * - **filter**: the view's own conditions AND the Filter panel's, folded to
 *   spec rules by the one fold every explicit save uses
 *   (`foldFilterGroupToSpecRules`). A group it cannot fold losslessly (a
 *   nested group) refuses the save instead of storing another record set.
 *   When the panel holds the view's own conditions (`state.panelFilters`),
 *   the panel alone is the filter: the reader may have edited or removed one.
 *   The toolbar's quick filters follow as conditions of their own
 *   (`foldToolbarConditions`, objectstack#43728), so the saved view's Filter
 *   panel shows them; chips that differ from the ones the view turns on also
 *   take those authored defaults out of the saved view's chips.
 * - **sort** and **grouping**: the ones the address carries; absent there,
 *   the view's own. A grouping the reader removed stays removed.
 * - **columns**: the view's and the ones the reader added, in the reader's
 *   dragged order, without the columns they hid (so `hiddenFields` and
 *   `fieldOrder` are applied, not carried; a column declared `hidden: true`
 *   keeps its entry, and loses the mark once they showed it,
 *   objectstack#48000), with the footer calculations the
 *   draft holds (objectstack#36194). A column the reader's list did not draw
 *   keeps its place ({@link inReaderOrder}). **rowHeight**: the reader's density, else the view's.
 *
 * The body is narrowed to the keys spec's closed `ListViewSchema` declares and
 * bound to this object (`config.data.object`) by `buildViewConfigSaveBody`,
 * the shape the view config panel saves, so it is the body the server
 * validates. The search term is a session's, and not stored.
 */
export function buildPersonalViewConfig(
  objectName: string,
  view: Record<string, any>,
  state: PersonalViewListState,
): { ok: true; config: Record<string, unknown> } | { ok: false; reason: FilterFoldRefusal } {
  const laid = layListStateOverView(view, state);
  if (!laid.ok) return laid;
  return { ok: true, config: buildViewConfigSaveBody(objectName, laid.view).config };
}

/** A column entry the view declares `hidden: true`. */
function isDeclaredHidden(column: unknown): column is Record<string, unknown> {
  return isRecord(column) && column.hidden === true;
}

/** The fields a list of these columns draws: what a layout with a field list of its own starts from. */
function drawnColumnNames(columns: readonly unknown[]): string[] {
  return columns.filter((c) => !isDeclaredHidden(c)).map(columnName).filter((n): n is string => !!n);
}

function withoutHidden({ hidden: _hidden, ...rest }: Record<string, unknown>): Record<string, unknown> {
  return rest;
}

/**
 * The open view's own entry (the view tab's shape, the one the view config
 * panel saves) with the list on screen laid over it, as
 * {@link buildPersonalViewConfig} lays it: what 「Save to this view」 writes
 * into a shared view (objectstack#35955), and the body a personal view's
 * config is narrowed from. The layout and row colour of `state.display`
 * apply too; a retype to a type whose block lists fields of its own fills
 * that list from the columns when the block holds none, as
 * {@link buildInPlaceViewConfig} does.
 */
export function layListStateOverView(
  view: Record<string, any>,
  state: PersonalViewListState,
): { ok: true; view: Record<string, unknown> } | { ok: false; reason: FilterFoldRefusal } {
  const own: unknown[] = Array.isArray(view.filter) ? view.filter : [];
  let filter: unknown[];
  if (state.panelFilters && state.url.filters === undefined) {
    // The panel holds the view's own conditions and the reader has not
    // touched it: the stored list is kept as it is.
    filter = own;
  } else {
    const folded = foldFilterGroupToSpecRules(state.url.filters);
    if (!folded.ok) return { ok: false, reason: folded.reason };
    filter = state.panelFilters ? folded.rules : [...own, ...folded.rules];
  }
  if (state.toolbarFilters) {
    const chips = foldToolbarConditions(state.toolbarFilters.conditions);
    if (!chips) return { ok: false, reason: 'nested_group' };
    // A chip that repeats a condition already there adds no second row of it.
    const held = new Set(filter.map((element) => JSON.stringify(element)));
    filter = [...filter, ...chips.filter((element) => !held.has(JSON.stringify(element)))];
  }

  const pref = state.preference;
  const hidden = new Set<string>(pref?.hiddenFields ?? (Array.isArray(view.hiddenFields) ? view.hiddenFields : []));
  const order = pref?.columnState?.order;
  let columns: unknown[] | undefined = Array.isArray(view.columns) ? [...view.columns] : undefined;
  // objectstack#35955 — the fields the reader added as columns (objectstack#30077)
  // are columns of the saved view, after the view's own, in the same spelling.
  if (columns && pref?.addedFields?.length) {
    const names = new Set(columns.map(columnName).filter((n): n is string => !!n));
    const asObjects = columns.some((c) => typeof c !== 'string');
    for (const field of pref.addedFields) {
      if (!names.has(field)) columns.push(asObjects ? { field } : field);
    }
  }
  if (columns) {
    // A field added after the last move is not in the order yet: the list draws it last.
    columns = inReaderOrder(
      inFieldOrder(columns, view.fieldOrder),
      order?.length ? [...order, ...(pref?.addedFields ?? []).filter((field) => !order.includes(field))] : undefined,
    );
    // objectstack#48000 — a column the view declares `hidden: true` stays in
    // the body as it is, so its label and width are there when it is shown
    // again. The reader's choice is the whole list of hidden names: one it
    // leaves out is drawn in their list, and the body draws it too.
    columns = columns.flatMap((c) => {
      if (isDeclaredHidden(c)) return pref?.hiddenFields && !hidden.has(columnName(c) ?? '') ? [withoutHidden(c)] : [c];
      return hidden.has(columnName(c) ?? '') ? [] : [c];
    });
    // objectstack#36194 — and the footer calculations the reader picked, on
    // the columns the body keeps.
    columns = columnsWithSummaries(columns as Array<string | ListColumn>, state.summaries);
  }

  const sort: ListSortRule[] | undefined = state.url.sort ?? view.sort;
  const draft: Record<string, unknown> = {
    ...view,
    id: view.id,
    filter: filter.length > 0 ? filter : undefined,
    sort,
    grouping: state.url.grouping === null ? undefined : state.url.grouping ?? view.grouping,
    columns,
    hiddenFields: undefined,
    fieldOrder: undefined,
    rowHeight: pref?.rowHeight ?? view.rowHeight,
  };
  if (state.toolbarFilters?.chipsChanged) draft.userFilters = withoutUserFilterDefaults(view.userFilters);
  const display = state.display;
  if (display && 'rowColor' in display) draft.rowColor = display.rowColor ?? undefined;
  if (display?.viewType && display.viewType !== view.type) {
    draft.type = display.viewType;
    const mirrorKey = IN_PLACE_COLUMN_MIRRORS[display.viewType];
    const block = isRecord(view[display.viewType]) ? (view[display.viewType] as Record<string, unknown>) : undefined;
    if (mirrorKey && block && !(Array.isArray(block[mirrorKey]) && (block[mirrorKey] as unknown[]).length > 0)) {
      const names = drawnColumnNames(columns ?? []);
      if (names.length > 0) draft[display.viewType] = { ...block, [mirrorKey]: names };
    }
  }
  if (display?.kanban) {
    const base = isRecord(draft.kanban) ? (draft.kanban as Record<string, unknown>) : undefined;
    draft.kanban = layKanbanDraft(base, display.kanban);
  }
  return { ok: true, view: draft };
}

/** The read's state: `off` (nothing read), `loading`, `ready`, or `refused`. */
export type PersonalViewsStatus = 'off' | 'loading' | 'ready' | 'refused';

/** The server's own words for a refused door call, else its status. */
async function doorRefusal(res: Response): Promise<Error> {
  let message: string | undefined;
  try {
    const body: unknown = await res.json();
    const error = isRecord(body) ? body.error : undefined;
    if (isRecord(error) && typeof error.message === 'string') message = error.message;
    else if (isRecord(body) && typeof body.message === 'string') message = body.message;
  } catch {
    // No JSON body: the status says it.
  }
  return new Error(message ?? `HTTP ${res.status}`);
}

/** Every list on screen, told of a view written from outside its own hook. */
const storedViewListeners = new Set<(id: string, config: Record<string, unknown>) => void>();

/**
 * Changes the stored body of the reader's view `id`, whichever page is open
 * by then (objectstack#45521): the row is read again as it is stored now, and
 * the lists on screen hear of the write. Answers `false` when the row is gone.
 */
export async function changeStoredPersonalView(
  dataSource: DataSource,
  id: string,
  change: (config: Record<string, unknown>) => Record<string, unknown>,
): Promise<boolean> {
  const row: unknown = await dataSource.findOne(PERSONAL_VIEW_OBJECT, id);
  const stored = isRecord(row) ? jsonRecord(row.config) : undefined;
  if (!stored) return false;
  const config = change(stored);
  await dataSource.update(PERSONAL_VIEW_OBJECT, id, { config });
  for (const hear of storedViewListeners) hear(id, config);
  return true;
}

/**
 * The reader's own views of `objectName`, and the three writes on them.
 *
 * Read once per object and reader, and again after each of these writes and
 * {@link changeStoredPersonalView} (nothing else writes the reader's rows). Nothing is read without a signed-in reader, or when
 * the reader's loaded permissions refuse `read` on the object; a read the
 * server refuses reads as `refused`, never as an error on screen.
 */
export function usePersonalViews({
  dataSource,
  objectName,
  userId,
  perms,
}: {
  dataSource: DataSource;
  objectName: string | undefined;
  userId: string | undefined;
  perms: ReturnType<typeof usePermissions>;
}) {
  const readable =
    !!objectName
    && !!userId
    && typeof dataSource?.find === 'function'
    && !(perms.isLoaded && !perms.can(PERSONAL_VIEW_OBJECT, 'read'));
  const [generation, setGeneration] = useState(0);
  // The object and reader a read answers for, and the read itself (a refresh
  // or a write reads the same scope again).
  const scopeKey = readable ? JSON.stringify([objectName, userId]) : '';
  const readKey = readable ? JSON.stringify([objectName, userId, generation]) : '';
  const [read, setRead] = useState<{ scope: string; status: PersonalViewsStatus; views: PersonalView[] }>({
    scope: '',
    status: 'off',
    views: [],
  });

  useEffect(() => {
    if (!readKey) return;
    // A read of a new scope reads as `loading` until it lands (the derived
    // `status` below); a read again of the same scope keeps its views on
    // screen meanwhile.
    let cancelled = false;
    dataSource
      .find(PERSONAL_VIEW_OBJECT, {
        $filter: { object_name: objectName, user_id: userId },
        $orderby: { created_at: 'asc' },
        $top: PERSONAL_VIEW_READ_LIMIT,
      })
      .then((res: { data?: unknown } | undefined) => {
        if (cancelled) return;
        setRead({ scope: scopeKey, status: 'ready', views: readPersonalViewRows(res?.data, objectName!, userId!) });
      })
      .catch(() => {
        // A refused read (no grant on the object) hides the feature; it is
        // not the list's error.
        if (!cancelled) setRead({ scope: scopeKey, status: 'refused', views: [] });
      });
    return () => {
      cancelled = true;
    };
    // `readKey` carries every input the read is keyed on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readKey, dataSource]);

  // A read for another object or reader is not this one's answer.
  const status: PersonalViewsStatus = !readable ? 'off' : read.scope === scopeKey ? read.status : 'loading';
  const views = status === 'ready' ? read.views : NO_VIEWS;

  const authFetch = useMemo(
    () => createAuthenticatedFetch({ sameOriginOnly: true, trustedOrigin: CONFIGURED_SERVER_ORIGIN }),
    [],
  );
  /**
   * A write the server accepted shows at once (so the list can open a view
   * it just saved), then the rows are read again: the read is the answer.
   */
  const settle = useCallback(
    (change: (views: PersonalView[]) => PersonalView[]) => {
      setRead((prev) => (prev.scope === scopeKey && prev.status === 'ready' ? { ...prev, views: change(prev.views) } : prev));
      setGeneration((g) => g + 1);
    },
    [scopeKey],
  );
  useEffect(() => {
    const hear = (id: string, config: Record<string, unknown>) =>
      settle((views) => views.map((v) => (v.id === id ? { ...v, config } : v)));
    storedViewListeners.add(hear);
    return () => {
      storedViewListeners.delete(hear);
    };
  }, [settle]);

  /** Save a new view; resolves its row id. */
  const save = useCallback(
    async (label: string, config: Record<string, unknown>): Promise<string> => {
      const created: { id?: unknown } | undefined = await dataSource.create(PERSONAL_VIEW_OBJECT, {
        user_id: userId,
        object_name: objectName,
        label,
        config,
      });
      const id = created?.id;
      if (typeof id !== 'string' || !id) {
        settle((views) => views);
        throw new Error('The view was saved without an id, so it cannot be opened.');
      }
      settle((views) => [...views.filter((v) => v.id !== id), { id, label, config }]);
      return id;
    },
    [dataSource, objectName, userId, settle],
  );

  /**
   * Save the list on screen back into one of the reader's views (保存,
   * objectstack#30073): the row's `config` replaced by a body built the way
   * Save as my view builds one, so the stored shape is the same.
   */
  const update = useCallback(
    async (id: string, config: Record<string, unknown>): Promise<void> => {
      await dataSource.update(PERSONAL_VIEW_OBJECT, id, { config });
      settle((views) => views.map((v) => (v.id === id ? { ...v, config } : v)));
    },
    [dataSource, settle],
  );

  /** Rename one of the reader's views. */
  const rename = useCallback(
    async (id: string, label: string): Promise<void> => {
      await dataSource.update(PERSONAL_VIEW_OBJECT, id, { label });
      settle((views) => views.map((v) => (v.id === id ? { ...v, label } : v)));
    },
    [dataSource, settle],
  );

  /** Delete one of the reader's views, through the owner's own-row door. */
  const remove = useCallback(
    async (id: string): Promise<void> => {
      const res = await authFetch(
        `${import.meta.env?.VITE_SERVER_URL || ''}${PERSONAL_VIEW_DELETE_PATH}/${encodeURIComponent(id)}`,
        { method: 'DELETE', credentials: 'include' },
      );
      if (!res.ok) throw await doorRefusal(res);
      settle((views) => views.filter((v) => v.id !== id));
    },
    [authFetch, settle],
  );

  return { status, views, save, update, rename, remove };
}

/** What a new view created in place is made of (the switcher's create card). */
export interface InPlaceViewPicks {
  /** The new view's type. */
  type: string;
  /** The type's picks, the spec block under the type's key (e.g. `{ groupByField }`). */
  block?: Record<string, unknown>;
}

/**
 * The `ListView` body of a view created in place from the open view: the open
 * view's own body (its columns, filter, sort, grouping, row height) as the
 * starting point, retyped to the chosen type with the type's picks laid over
 * that type's block, and — when `state` is given, i.e. the reader kept 「include
 * the current filters and sort」 — the list on screen laid over it the way Save
 * as my view lays it ({@link buildPersonalViewConfig}). Without `state` only
 * the reader's column layout and row height carry over; their unsaved filter,
 * sort and grouping stay behind.
 *
 * One body for both scopes: it is what one of the reader's own views stores
 * as `config`, and what the add-view door creates a shared view from. The
 * fold refusal of Save as my view applies unchanged.
 *
 * A type whose block carries a field list of its own gets the body's columns
 * there when the block holds none, as the add-view door's builder does
 * (`buildNewViewSpec`): a kanban's `columns` (required by the spec), a
 * gallery's `visibleFields` (its card body).
 */
export function buildInPlaceViewConfig(
  objectName: string,
  view: Record<string, any>,
  picks: InPlaceViewPicks,
  state: PersonalViewListState | { preference?: ListViewPreference },
): { ok: true; config: Record<string, unknown> } | { ok: false; reason: FilterFoldRefusal } {
  const own = isRecord(view[picks.type]) ? (view[picks.type] as Record<string, unknown>) : {};
  const draft: Record<string, any> = {
    ...view,
    type: picks.type,
    ...(picks.block && Object.keys(picks.block).length > 0 ? { [picks.type]: { ...own, ...picks.block } } : {}),
  };
  const listState: PersonalViewListState = 'url' in state ? state : { url: {}, preference: state.preference };
  const built = buildPersonalViewConfig(objectName, draft, listState);
  if (!built.ok) return built;
  // A board's block that the view leaves beside another type: a stored view
  // names the lane field and the card fields in it or has none (objectstack#45521).
  const board = picks.type !== 'kanban' && isRecord(built.config.kanban) ? built.config.kanban : undefined;
  if (board && !(board.groupByField && Array.isArray(board.columns))) delete built.config.kanban;
  const mirrorKey = IN_PLACE_COLUMN_MIRRORS[picks.type];
  if (mirrorKey) {
    const block = isRecord(built.config[picks.type]) ? (built.config[picks.type] as Record<string, unknown>) : {};
    const held = block[mirrorKey];
    if (!Array.isArray(held) || held.length === 0) {
      const names = drawnColumnNames(Array.isArray(built.config.columns) ? built.config.columns : []);
      built.config[picks.type] = { ...block, [mirrorKey]: names };
    }
  }
  return built;
}

/** The view types whose spec block lists fields of its own, by that list's key. */
const IN_PLACE_COLUMN_MIRRORS: Record<string, string | undefined> = {
  kanban: 'columns',
  gallery: 'visibleFields',
};
