/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * URL persistence for a list's end-user state (ADR-0047) — the ONE module that
 * owns the `uf_` search-param family.
 *
 * Quick-filter selections live in `uf_<field>` search params (comma-joined
 * values, each URI-encoded so literal commas survive); the active tab preset is
 * carried as `uf__tab=<tabId>` via the reserved `_tab` key. Mirroring the state
 * into the URL makes filter selections survive a reload and makes filtered
 * lists shareable as links — Airtable Interfaces parity.
 *
 * objectui#11860 extends the same family, under four more reserved keys, to
 * the rest of the list toolbar's state — the maintainer's contract for the list
 * surface: views, filters, sort and grouping go into the URL, transient panels
 * and dialogs do not. Each value is a spec shape serialized as JSON, never a
 * grammar of this module's own:
 *
 * | Param        | Carries                                   | Shape                                   |
 * |--------------|-------------------------------------------|-----------------------------------------|
 * | `uf__filter` | the Filter panel's conditions             | `{ logic, conditions }`, each condition one spec `ViewFilterRule` |
 * | `uf__search` | the search term                           | the term itself                         |
 * | `uf__sort`   | the sort                                  | the spec `ListViewSchema.sort` array    |
 * | `uf__group`  | the toolbar grouping                      | the spec `GroupingConfig`               |
 * | `uf__page`   | the page a paged list shows (objectstack#30850) | a whole number from 2 up; page 1 is no param |
 *
 * - `uf__filter` is the FilterBuilder group (`FilterBuilderRowGroup`, derived
 *   from `@object-ui/types`' `FilterGroup` — `logic` is its own key) with
 *   every row folded to the spec's `ViewFilterRule` (`{ field, operator, value }`) through
 *   `foldFilterGroupToSpecRules`, the fold "save as view" uses: blank and
 *   unfinished rows are not written, row ids are stripped, operators are
 *   canonical. The rule list alone is the shape `ListViewSchema.filter`
 *   stores, and it is AND-only; the panel also offers OR, so `logic` travels
 *   beside it. The filter AST (`@objectstack/spec/data`) was measured and
 *   refused for this: it is the query dialect, and a round trip through it
 *   loses the row the user built (`before` comes back as `less_than`, an `in`
 *   row comes back expanded into an OR of equalities).
 * - Reading is strict and quiet: a value that does not parse, a condition the
 *   spec's `ViewFilterRuleSchema` refuses, a sort entry `ListViewSchema.sort`
 *   refuses, a grouping level or envelope `GroupingConfigSchema` refuses, and
 *   an entry naming a field the caller does not accept are each DROPPED, and
 *   the list still opens. Nothing here throws.
 * - `uf__group` has no empty form: the spec's `GroupingConfig` requires at
 *   least one level, so a cleared grouping deletes the param, and a list
 *   opened without it shows the grouping its view declares.
 * - `uf__page` is the reader's place in the list, not part of the query: it is
 *   read on every render rather than seeded once ({@link parseListPageParam}),
 *   it is left out of {@link userFilterParamsKey}, so a page alone never makes
 *   an address read as a link that carries list state, and the list's own
 *   reset to page 1 deletes it. A value that is not a whole number from 1 up
 *   is dropped, and the list opens on page 1.
 */

import { isViewFilterFieldReference } from '@objectstack/spec/browser-safe';
import type { GroupingConfig, ViewFilterRule } from '@objectstack/spec/ui';
import type { SpecUiRenderSchemas } from '@object-ui/react';
import type { FilterBuilderRowGroup } from '@object-ui/components';
import { parentRelationshipFieldDef, parseRelatedColumn, readWithheldFieldNames, servedFieldTest, type FieldContainerLike } from '@object-ui/core';
import type { usePermissions } from '@object-ui/permissions';
import { toFilterGroup } from '@object-ui/plugin-view/core';
import { foldFilterGroupToSpecRules } from './viewFilterFold.js';

const PREFIX = 'uf_';

/** The Filter panel's conditions (objectui#11860). */
export const LIST_FILTER_PARAM = `${PREFIX}_filter`;
/** The list's search term (objectui#11860). */
export const LIST_SEARCH_PARAM = `${PREFIX}_search`;
/** The list's sort (objectui#11860). */
export const LIST_SORT_PARAM = `${PREFIX}_sort`;
/** The list's toolbar grouping (objectui#11860). */
export const LIST_GROUP_PARAM = `${PREFIX}_group`;
/** The page a paged list shows (objectstack#30850). */
export const LIST_PAGE_PARAM = `${PREFIX}_page`;

/**
 * The reserved keys that are list state, not quick-filter selections. Kept out
 * of {@link parseUserFilterParams}, whose result is handed to `UserFilters` as
 * `initialSelections` — a field-keyed map with `_tab` as its only reserved key.
 */
const LIST_STATE_PARAMS: ReadonlySet<string> = new Set([
  LIST_FILTER_PARAM,
  LIST_SEARCH_PARAM,
  LIST_SORT_PARAM,
  LIST_GROUP_PARAM,
  LIST_PAGE_PARAM,
]);

/** Read `uf_*` params into the UserFilters `initialSelections` shape. */
export function parseUserFilterParams(
  searchParams: URLSearchParams,
): Record<string, string[]> | undefined {
  const out: Record<string, string[]> = {};
  searchParams.forEach((value, key) => {
    if (key.startsWith(PREFIX) && value !== '' && !LIST_STATE_PARAMS.has(key)) {
      const field = key.slice(PREFIX.length);
      out[field] = value.split(',').map(v => {
        try { return decodeURIComponent(v); } catch { return v; }
      });
    }
  });
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Mirror a selections payload into a copy of the given params. Only the
 * fields present in `selections` are touched — empty value lists delete
 * their param. Returns the next URLSearchParams (caller decides replace).
 */
export function applyUserFilterParams(
  prev: URLSearchParams,
  selections: Record<string, Array<string | number | boolean>>,
): URLSearchParams {
  const next = new URLSearchParams(prev);
  for (const [field, values] of Object.entries(selections)) {
    const key = PREFIX + field;
    if (values && values.length > 0) {
      next.set(key, values.map(v => encodeURIComponent(String(v))).join(','));
    } else {
      next.delete(key);
    }
  }
  return next;
}

/**
 * The `uf_*` params of a URL, serialized in their order — every piece of list
 * state the URL carries, quick filters included. Empty when it carries none.
 *
 * A host compares two of these to tell list state it wrote itself from list
 * state that arrived with the URL (an opened link). The page
 * ({@link LIST_PAGE_PARAM}) is not in it: it is where the reader is in the
 * list, not what the list shows.
 */
export function userFilterParamsKey(searchParams: URLSearchParams): string {
  const own = new URLSearchParams();
  searchParams.forEach((value, key) => {
    if (key.startsWith(PREFIX) && value !== '' && key !== LIST_PAGE_PARAM) own.append(key, value);
  });
  return own.toString();
}

/**
 * A copy of the given params without the `uf_` family: every piece of list
 * state this module owns, quick filters and the tab preset included. Every
 * other param is kept, in its order.
 *
 * The Console's signed-out guard composes the sign-in page's return link with
 * it: list state belongs to the person who left, and a filter value can be
 * sensitive, so it never rides into whoever signs in next (objectstack#29174).
 */
export function withoutListStateParams(searchParams: URLSearchParams): URLSearchParams {
  const kept = new URLSearchParams();
  searchParams.forEach((value, key) => {
    if (!key.startsWith(PREFIX)) kept.append(key, value);
  });
  return kept;
}

/** One sort entry, in the spec's `ListViewSchema.sort` element shape. */
export interface ListSortRule {
  field: string;
  order: 'asc' | 'desc';
}

/** The list state a URL carries, read by {@link parseListStateParams}. */
export interface ListUrlState {
  /** The Filter panel's group, ready for `ListView`'s `initialFilters`. */
  filters?: FilterBuilderRowGroup;
  /** The search term, ready for `ListView`'s `initialSearchTerm`. */
  search?: string;
  /** The sort, in the spec's `ListViewSchema.sort` shape. */
  sort?: ListSortRule[];
  /** The grouping, in the spec's `GroupingConfig` shape — ready for `schema.grouping`. */
  grouping?: GroupingConfig;
}

/**
 * Which fields a URL may name. A host answers from the object it renders: a
 * field the object does not declare (a stale link) or one the user cannot read
 * is refused, and the entry naming it is dropped.
 */
export type ListUrlFieldGate = (field: string, axis?: 'filter' | 'compared' | 'sort' | 'group') => boolean;

/** The part of the permission answer the gate reads. */
type GatePermissions = Pick<ReturnType<typeof usePermissions>, 'isLoaded' | 'checkField' | 'hasCapabilities'>;

/**
 * The gate over one object's fields for one reader: a field it declares and
 * the reader may read. A filter may also name a field of a related record
 * (`account.industry`), judged here by its lookup alone: whether the related
 * field is still there is for the list to say, which marks the condition
 * (objectstack#43834). No sort and no grouping reaches one.
 *
 * `sort` judges a sort where it differs (objectstack#46825): while a shared view
 * is designed `perms` answers for the definition, and a sort still follows the
 * reader's own answer. A field of `kept`, the sort the view itself stores, is
 * accepted: the list shows that level, and a save must not lose it.
 * `sort.keptGrouping` names the fields the view itself groups by: one missing
 * from the definition the reader is served is accepted the same way. One that
 * their answer closes is not, and `withUnservedLevels` keeps it.
 *
 * `keptFilter` names the fields the open view's own filter uses, where the
 * Filter panel holds that filter (one of the reader's own views). One of them
 * that is closed to the reader is accepted for a filter: the condition stays
 * under a neutral name, theirs to remove, and a save must not lose it.
 * `compared` is the field a condition compares with.
 *
 * A field of `kept`, `keptGrouping` or `keptFilter` that is missing from the definition served
 * to the reader (`servedFieldTest`) is accepted as a closed one is: it is taken
 * out of that definition because they may not use it, and nothing tells them so.
 */
export function listFieldGate(
  objectDef: { name: string; fields?: unknown },
  perms: GatePermissions,
  sort?: { perms: GatePermissions; kept: ReadonlySet<string>; keptGrouping?: ReadonlySet<string> },
  keptFilter?: ReadonlySet<string>,
): ListUrlFieldGate {
  const fields = objectDef.fields as FieldContainerLike;
  const unserved = (answer: GatePermissions, field: string) => !!fields && Object.keys(fields).length > 0
    && parentRelationshipFieldDef(fields, field.split('.')[0]) === undefined
    && !servedFieldTest({ fields }, answer)(field) && !readWithheldFieldNames(objectDef).has(field.split('.')[0]);
  return (field, axis) => {
    if ((axis === 'filter' || axis === 'compared') && keptFilter?.has(field)
      && (!perms.isLoaded || !perms.checkField(objectDef.name, field.split('.')[0], 'read') || unserved(perms, field))) return true;
    if (axis === 'sort' && sort?.kept.has(field) && unserved(sort.perms, field)) return true;
    if (axis === 'group' && sort?.keptGrouping?.has(field) && unserved(perms, field)) return true;
    const own = (axis === 'filter' && parseRelatedColumn(field, fields)?.lookup) || field;
    if (parentRelationshipFieldDef(fields, own) === undefined) return false;
    if (axis === 'sort' && sort?.kept.has(field)) return true;
    const answer = (axis === 'sort' && sort?.perms) || perms;
    return !answer.isLoaded || answer.checkField(objectDef.name, own, 'read');
  };
}

/**
 * Whether a filter rule names only fields the gate accepts: its own, and the
 * second one when it compares two fields of the record
 * (`value: { $field }`, objectstack#45477), which the server judges too.
 */
export function acceptsFilterRule(rule: { field: string; value?: unknown }, acceptField: ListUrlFieldGate): boolean {
  return acceptField(rule.field, 'filter')
    && (!isViewFilterFieldReference(rule.value) || acceptField(rule.value.$field, rule.field.includes('.') ? undefined : 'compared'));
}

/**
 * The spec schemas the URL's list state is judged by. They are handed in,
 * loaded on demand (`useSpecUiRenderSchemas`, #40029), so the spec's schema
 * graph stays off the console's first load; each piece is judged by the same
 * schema as before.
 */
export type ListUrlStateSchemas = Pick<
  SpecUiRenderSchemas,
  'GroupingConfigSchema' | 'ListViewSchema' | 'ViewFilterRuleSchema'
>;

/**
 * Do these params carry a piece that a spec schema judges (the Filter panel's
 * group, the sort or the grouping)? A render reads the schemas through
 * `useSpecUiRenderSchemasWhen` with this answer, so a list whose address
 * carries none draws without waiting for them (objectstack#42813).
 */
export function listUrlNeedsSchemas(searchParams: URLSearchParams): boolean {
  return [LIST_FILTER_PARAM, LIST_SORT_PARAM, LIST_GROUP_PARAM].some((param) => searchParams.has(param));
}

/**
 * The schemas a carried piece is judged with. A piece with no schema handed in
 * is a caller's mistake, thrown rather than read as a piece the address lacks.
 */
function requireSchemas(schemas: ListUrlStateSchemas | undefined): ListUrlStateSchemas {
  if (!schemas) {
    throw new Error(
      '[ObjectUI] userFilterUrlState: a filter, sort or grouping was carried, and no spec schemas were handed in to judge it.',
    );
  }
  return schemas;
}

function parseJson(raw: string | null): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function parseFilterParam(
  raw: string | null,
  acceptField: ListUrlFieldGate,
  schemas: ListUrlStateSchemas | undefined,
): FilterBuilderRowGroup | undefined {
  const parsed = parseJson(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const { logic, conditions } = parsed as { logic?: unknown; conditions?: unknown };
  if ((logic !== 'and' && logic !== 'or') || !Array.isArray(conditions)) return undefined;
  const rules: ViewFilterRule[] = [];
  for (const condition of conditions) {
    const rule = requireSchemas(schemas).ViewFilterRuleSchema.safeParse(condition);
    if (rule.success && acceptsFilterRule(rule.data, acceptField)) rules.push(rule.data);
  }
  if (rules.length === 0) return undefined;
  // The READ direction a stored view's filter already takes into the builder
  // (`toFilterGroup`, `@object-ui/plugin-view`): one row per rule, a fresh
  // row id each — ids are React keys, never carried in the URL.
  return { ...toFilterGroup(rules), logic };
}

function parseSortParam(
  raw: string | null,
  acceptField: ListUrlFieldGate,
  schemas: ListUrlStateSchemas | undefined,
): ListSortRule[] | undefined {
  const parsed = parseJson(raw);
  if (!Array.isArray(parsed)) return undefined;
  const sortEntrySchema = requireSchemas(schemas).ListViewSchema.shape.sort.unwrap().element;
  const sort: ListSortRule[] = [];
  for (const entry of parsed) {
    const item = sortEntrySchema.safeParse(entry);
    if (item.success && acceptField(item.data.field, 'sort')) {
      sort.push({ field: item.data.field, order: item.data.order });
    }
  }
  // An EMPTY array is a sort the user cleared, and it is kept: on a view that
  // declares a default sort, "no sort" and "the view's sort" differ. A param
  // whose every entry was dropped carries no sort at all.
  return parsed.length === 0 || sort.length > 0 ? sort : undefined;
}

function parseGroupingParam(
  raw: string | null,
  acceptField: ListUrlFieldGate,
  schemas: ListUrlStateSchemas | undefined,
): GroupingConfig | undefined {
  const parsed = parseJson(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const { fields } = parsed as { fields?: unknown };
  if (!Array.isArray(fields)) return undefined;
  // Level by level, as the sort is read entry by entry: a level the spec
  // refuses, or one naming a field the caller does not accept, is dropped and
  // the levels around it keep their order.
  const { GroupingConfigSchema } = requireSchemas(schemas);
  const levelSchema = GroupingConfigSchema.shape.fields.element;
  const levels: GroupingConfig['fields'] = [];
  for (const entry of fields) {
    const level = levelSchema.safeParse(entry);
    if (level.success && acceptField(level.data.field, 'group')) levels.push(level.data);
  }
  if (levels.length === 0) return undefined;
  // The envelope is the spec's too: a key `GroupingConfigSchema` does not
  // declare beside `fields` drops the whole value.
  const config = GroupingConfigSchema.safeParse({ ...parsed, fields: levels });
  return config.success ? config.data : undefined;
}

/**
 * objectstack#35955 — a grouping held outside the address (the list's draft)
 * through the same level-by-level checks the `uf__group` param gets.
 */
export function acceptGroupingConfig(
  value: unknown,
  acceptField: ListUrlFieldGate,
  schemas: ListUrlStateSchemas | undefined,
): GroupingConfig | undefined {
  return value ? parseGroupingParam(JSON.stringify(value), acceptField, schemas) : undefined;
}

/**
 * Read the list state a URL carries. Each piece is `undefined` when the URL
 * does not carry it, or when nothing in it survives the checks above. The
 * schemas are needed only when {@link listUrlNeedsSchemas}.
 */
export function parseListStateParams(
  searchParams: URLSearchParams,
  acceptField: ListUrlFieldGate,
  schemas: ListUrlStateSchemas | undefined,
): ListUrlState {
  const state: ListUrlState = {};
  const filters = parseFilterParam(searchParams.get(LIST_FILTER_PARAM), acceptField, schemas);
  if (filters) state.filters = filters;
  const search = searchParams.get(LIST_SEARCH_PARAM);
  if (search) state.search = search;
  const sort = parseSortParam(searchParams.get(LIST_SORT_PARAM), acceptField, schemas);
  if (sort) state.sort = sort;
  const grouping = parseGroupingParam(searchParams.get(LIST_GROUP_PARAM), acceptField, schemas);
  if (grouping) state.grouping = grouping;
  return state;
}

/**
 * The page a URL carries (objectstack#30850): a whole number from 1 up, and 1
 * when the URL carries none or a value that is not one. A page past the end
 * of the list is the list's to clamp, once its load says where the end is.
 */
export function parseListPageParam(searchParams: URLSearchParams): number {
  const raw = searchParams.get(LIST_PAGE_PARAM);
  if (!raw || !/^[1-9][0-9]*$/.test(raw)) return 1;
  const page = Number(raw);
  return Number.isSafeInteger(page) ? page : 1;
}

/** What a list reports to write: each piece present is written, `undefined` deletes. */
export interface ListStatePatch {
  filters?: FilterBuilderRowGroup | null;
  search?: string | null;
  sort?: ReadonlyArray<{ field: string; order: 'asc' | 'desc' }> | null;
  grouping?: GroupingConfig | null;
  /** The page; page 1 (or `null`) deletes the param, so a list on its first page carries none. */
  page?: number | null;
}

function serializeFilterGroup(group: FilterBuilderRowGroup | null | undefined): string | undefined {
  if (!group) return undefined;
  // Folded as AND so the fold judges the ROWS only; the group's own `logic`
  // travels beside them (see the module header).
  const folded = foldFilterGroupToSpecRules({ ...group, logic: 'and' });
  if (!folded.ok || folded.rules.length === 0) return undefined;
  return JSON.stringify({ logic: group.logic === 'or' ? 'or' : 'and', conditions: folded.rules });
}

/**
 * Write list state into a copy of the given params. Only the pieces present in
 * `patch` are touched; an empty piece deletes its param. Returns the next
 * URLSearchParams (caller decides replace).
 */
export function applyListStateParams(prev: URLSearchParams, patch: ListStatePatch): URLSearchParams {
  const next = new URLSearchParams(prev);
  const write = (key: string, value: string | undefined) => {
    if (value) next.set(key, value);
    else next.delete(key);
  };
  if ('filters' in patch) write(LIST_FILTER_PARAM, serializeFilterGroup(patch.filters));
  if ('search' in patch) write(LIST_SEARCH_PARAM, patch.search || undefined);
  if ('sort' in patch) {
    write(
      LIST_SORT_PARAM,
      patch.sort ? JSON.stringify(patch.sort.map(({ field, order }) => ({ field, order }))) : undefined,
    );
  }
  if ('grouping' in patch) {
    const levels = patch.grouping?.fields ?? [];
    write(
      LIST_GROUP_PARAM,
      levels.length > 0
        // A level's own heading and empty-group word (`label`, `nullLabel`)
        // ride along, so a regroup that round-trips through the address
        // keeps the view's authored text. The reader above parses each level
        // with the spec's level schema, which already accepts both.
        ? JSON.stringify({
          fields: levels.map(({ field, order, collapsed, label, nullLabel }) => ({
            field,
            order,
            collapsed,
            ...(label !== undefined ? { label } : {}),
            ...(nullLabel !== undefined ? { nullLabel } : {}),
          })),
        })
        : undefined,
    );
  }
  if ('page' in patch) write(LIST_PAGE_PARAM, patch.page && patch.page > 1 ? String(patch.page) : undefined);
  return next;
}
