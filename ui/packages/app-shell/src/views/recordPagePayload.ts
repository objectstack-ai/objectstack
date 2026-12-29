/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record page's ONE read when it opens (objectstack#27627).
 *
 * A record page used to ask the server in two or three stages: the record, the
 * approval list, two access verdicts and every related list's definition went
 * out first; the approval lock and a `$top: 1` count probe per related list
 * (or a compact card's rows) went out once those answered. The page now asks
 * `DataSource.getRecordPage` once, before any reader's effect runs, and hands
 * each part of the answer to the reader that used to ask for it, as that
 * reader's read on the wire:
 *
 *   - the record → the page's own record state (`RecordDetailView`);
 *   - each related list's total and first rows → `RelatedCountStore.seed`, which
 *     a tab badge, a collapsed card, a rail card and a compact card join;
 *   - the `update` / `delete` verdicts → `seedRecordVerdict` (the header's and
 *     the details block's `useRecordEditable`);
 *   - the `transfer` decision → `seedQueueClaimDecision` (Claim);
 *   - the field projection → `seedRecordFieldAccess` (the in-place edit blocks);
 *   - the approval rows and lock → `seedRecordApprovals`;
 *   - the data layer's lock (`dataLock`, ADR-0162 D9) → `seedRecordApprovals`
 *     too, as the hook's `dataLock`, which the header's Edit and Delete read
 *     (objectstack#37773), so a closed record is known from the same request;
 *   - what lets the caller read the record (`readBasis`) → the page itself,
 *     which leaves out what a reader opened to by a waiting approval step alone
 *     is refused (`useRecordReadBasis`, objectstack#46763);
 *   - the attachments' count and newest rows → `RelatedCountStore.seed`, under
 *     the key the Attachments tab badge counts and the panel takes its rows
 *     from (objectstack#28470);
 *   - the discussion and the activity → the page's feed, which takes them
 *     from the payload (`recordPageComments` / `recordPageActivity`) instead
 *     of reading `sys_comment`, `sys_comment_reaction` and `sys_activity`
 *     (objectstack#28470);
 *   - the 动态 stream's count → the page's 动态 count (`recordPageTimeline`),
 *     so the page asks only the activity rows the 动态 panel draws
 *     (objectstack#28737).
 *
 * objectstack#41788 — the read goes out as two requests of the same route. The
 * first carries what the first paint waits on — the record, its field
 * projection, its data lock and its read basis (`recordPageFirstPaintRequestOf`) — and the
 * fields draw from its answer alone. The follow-up carries every other part
 * (`recordPageFollowUpRequestOf`) and is sent once the first answered, so the
 * first has the server and the link to itself. Each reader above joins the
 * answer that carries its part; the header's verdicts are pending until the
 * follow-up answers, and the header draws Edit and Delete disabled while they
 * are (`useRecordEditable`'s `'checking'`).
 *
 * Each related list names the lookups of its rows to resolve (`expand`), as
 * the list's own read does, so the rows carry the names the list draws and no
 * name lookup follows the payload (objectstack#28470). A list that names its
 * columns asks the lookups among them and no other, as its own read does
 * (objectstack#43151).
 *
 * Each part passed the permission, row-level and field-level filters of the
 * read it replaces, on the server. A part the server refused reaches its
 * reader as that read's refusal. Every reader still reads for itself after
 * the open: a refresh, a write or a change on the data-invalidation bus.
 *
 * ⛔ What the page cannot name stays its reader's own read: a list declared by
 * a list view (`listView`), a list whose declared filter carries a context
 * token (the reader resolves it against the session first), a list whose
 * filter cannot be lowered, a list the route does not key by this record's id
 * (`relationshipValueField` other than `id`, or a `dataSource` /
 * `parentDataSource` binding; objectstack#33609), a record pointer's list
 * the console derives (objectstack#40888: the route judges relationships that
 * reference this object, and a pointer is a text field), and the lists past
 * the fiftieth.
 */

import { useEffect, useRef } from 'react';
import { RelatedCountStore } from '@object-ui/components';
import { TABLE_ADAPTER_COLUMN_KEY, buildExpandFields, columnIdentity, isApiAccessDeniedError, toFilterNode } from '@object-ui/core';
import {
  COMPACT_RELATED_ROWS,
  RELATED_TAB_WINDOW,
  normalizeRelatedListSort,
  relatedCountTargetsIn,
  seedQueueClaimDecision,
  seedRecordFieldAccess,
  seedRecordVerdict,
} from '@object-ui/plugin-detail/core';
import type {
  RecordFieldAccess,
  RecordPageOperation,
  RecordPagePayload,
  RecordPagePartRefusal,
  RecordPageRequest,
} from '@object-ui/types';
import {
  dataRecordLockOf,
  seedRecordApprovals,
  type ApprovalRequestLite,
  type DataRecordLock,
} from '../hooks/useRecordApprovals.js';
import { SYS_APPROVAL_REQUEST_OBJECT } from './recordApprovalActions.js';

/** The most related lists one payload names (the route's own cap). */
const MAX_RELATED = 50;

/**
 * The activity window the record feed reads (`$top: 200`, objectstack#28470):
 * what the 动态 tab draws in full, and what a page asks when it opens on a
 * face that draws the whole stream. A page that opens on the 动态 panel asks
 * only the rows the panel draws, and the stream's count comes with it
 * (`timeline`, objectstack#28737); the 动态 tab reads this window when it
 * opens.
 */
export const RECORD_PAGE_ACTIVITY_ROWS = 200;

/** How many attachments the page asks: the Attachments panel's window (`$top: 100`). */
export const RECORD_PAGE_ATTACHMENT_ROWS = 100;

/**
 * The related-count store key the attachments of `objectName`'s records are
 * counted and held under: the synthetic relationship the Attachments tab
 * badge probes (`containers.tsx`), which the panel takes its rows from.
 */
export function recordAttachmentsCountField(objectName: string): string {
  return `attachments:${objectName}`;
}

/** One related list the page draws, by the related-count store's key. */
export interface RecordPageRelatedList {
  object: string;
  field: string;
  /** The list's declared scope, as authored (the store keys on it). */
  filter?: unknown;
  /** The most first rows any reader of the list takes. */
  top: number;
  /** The order of those rows; absent for the default order. */
  sort?: Array<{ field: string; order: 'asc' | 'desc' }>;
  /** The lookups of the rows to resolve, as the list's own read expands them. */
  expand?: string[];
}

/** A relation `deriveRelatedLists` derived, as the synthesized page lists it. */
interface DerivedRelation {
  childObject: string;
  referenceField: string;
  filter?: unknown;
  sort?: unknown;
  /** The list's columns (the parent's `relatedLists` entry). */
  columns?: readonly unknown[];
  /** objectstack#46178 — the lookup whose record a row leads to: read whether or not a column draws it. */
  recordLink?: { recordId?: unknown };
  /** objectstack#41414 — the columns of the table a field group places, in place of `columns`. */
  tableColumns?: readonly unknown[];
  /** objectstack#40888 — set on a record pointer's list: the sibling naming the pointed-at object. */
  pointerVia?: string;
}

const CONTEXT_TOKEN = /\{[A-Za-z_][\w.]*\}/;

const propsOf = (node: Record<string, any>): Record<string, any> =>
  node.properties && typeof node.properties === 'object' ? { ...node, ...node.properties } : node;

/**
 * Whether the one-request door can answer a `record:related_list` (its merged
 * props `p`), objectstack#33609. The route names a list by `{ object, field }`
 * and answers "the child records whose field holds this record's id"
 * (`RecordPageRelatedRequestSchema`, strict); a list keyed by another parent
 * field (`relationshipValueField`, e.g. a parent lookup) or bound to a data
 * source of its own is not that question, and the route refuses the WHOLE
 * request for it (400 `invalid_relationship`), which drew the page as
 * 「无法加载此记录」.
 *
 * ⛔ Not a second copy of the rule: it is the count prefetch's
 * (`relatedCountTargetOf`, plugin-detail), reached through the walker the
 * package exports, handed this one node as a bare `{ type, properties }`
 * with its child slots left out, so the walk answers for this node alone
 * (`[target]` or `[]`) and the walker's `visibleWhen` skip, which reads the
 * outer node only, keeps a gated list in the request as before. A list the
 * rule leaves out reads for itself through its block, as it did before the
 * payload.
 */
function pageAnswersRelatedList(p: Record<string, any>): boolean {
  const { children: _children, items: _items, ...own } = p;
  return relatedCountTargetsIn({ type: 'record:related_list', properties: own }).length === 1;
}

/**
 * objectstack#43151 — the lookups one reader of a list draws: of `expandable`
 * (every lookup the list could resolve), those its authored `columns` name, or
 * all of them where it names none (a rail entry declares no columns, so it
 * always asks all). The rule of the list's own read
 * (`RelatedList`'s `expandFields`), so the payload asks what that read would.
 * A column of the related record (`<lookup>.<field>`) draws its lookup's record.
 * The lookup a row leads to (`recordLink`, objectstack#46178) is asked beside
 * the columns, since it names the record.
 */
function drawnExpand(expandable: readonly string[], columns: unknown, recordLink?: { recordId?: unknown }): readonly string[] {
  const drawn = new Set<string>();
  for (const column of Array.isArray(columns) ? columns : []) {
    const key = typeof column === 'string' ? column : column?.[TABLE_ADAPTER_COLUMN_KEY] || columnIdentity(column);
    if (typeof key !== 'string' || key === '') continue;
    drawn.add(key);
    drawn.add(key.split('.')[0]);
  }
  if (drawn.size > 0 && typeof recordLink?.recordId === 'string') drawn.add(recordLink.recordId);
  return drawn.size === 0 ? expandable : expandable.filter((field) => drawn.has(field));
}

/**
 * The related lists a record page draws: the `record:related_list` nodes and
 * `record:reference_rail` entries of its schema, plus the lists the console
 * derives for a synthesized page. One entry per store key, in first-seen order.
 *
 * `expandOf` answers every lookup of a list the caller may resolve; each list
 * asks those its columns draw ({@link drawnExpand}). Several readers of one key
 * share its rows, so the key asks what any of them draws.
 *
 * `lineOrderOf` answers the order of a list of the record's own lines, asked
 * where the page's list declares no `sort` (objectstack#46624): the order the
 * list's block asks (`relatedLineOrder`).
 */
export function recordPageRelatedLists(
  page: unknown,
  derived?: ReadonlyArray<DerivedRelation>,
  expandOf?: (object: string, field: string) => readonly string[] | undefined,
  lineOrderOf?: (object: string, field: string) => RecordPageRelatedList['sort'],
): RecordPageRelatedList[] {
  const byKey = new Map<string, RecordPageRelatedList & { rail?: boolean; expandable?: readonly string[] }>();
  // objectstack#40888 — a record pointer's list (a text field declaring
  // `referenceVia`) is not a relationship that references this object, the
  // one question the route answers: it refuses the WHOLE request for one
  // (400 `invalid_relationship`). The list reads itself through its block,
  // the ordinary data path, with the pointer pair as its filter.
  const pointerKeys = new Set(
    (derived ?? []).filter((relation) => !!relation.pointerVia).map((relation) => JSON.stringify([relation.childObject, relation.referenceField])),
  );
  const add = (list: RecordPageRelatedList, rail: boolean, columns?: unknown, recordLink?: { recordId?: unknown }) => {
    if (pointerKeys.has(JSON.stringify([list.object, list.field]))) return;
    if (list.filter !== undefined) {
      if (CONTEXT_TOKEN.test(JSON.stringify(list.filter))) return;
      try {
        if (toFilterNode(list.filter) === undefined) return;
      } catch {
        return;
      }
    }
    const k = JSON.stringify([list.object, list.field, list.filter ?? null]);
    const prev = byKey.get(k);
    if (!prev) {
      const expandable = expandOf?.(list.object, list.field) ?? [];
      byKey.set(k, { ...list, rail, expandable, expand: [...drawnExpand(expandable, columns, recordLink)] });
      return;
    }
    prev.top = Math.max(prev.top, list.top);
    const drawn = new Set([...(prev.expand ?? []), ...drawnExpand(prev.expandable ?? [], columns, recordLink)]);
    prev.expand = (prev.expandable ?? []).filter((field) => drawn.has(field));
    // A rail card takes rows only in the default order, so a key a rail
    // shares asks for that order; a list's declared order then reads itself.
    if (rail || prev.rail) {
      prev.rail = true;
      delete prev.sort;
    }
  };
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const p = propsOf(node as Record<string, any>);
    if (p.type === 'record:related_list' && typeof p.objectName === 'string' && typeof p.relationshipField === 'string') {
      if ((typeof p.listView !== 'string' || p.listView === '') && pageAnswersRelatedList(p)) {
        const declared = normalizeRelatedListSort(p.sort);
        const sort = declared.length > 0 ? declared : lineOrderOf?.(p.objectName, p.relationshipField) ?? [];
        add({
          object: p.objectName,
          field: p.relationshipField,
          ...(p.filter === undefined || p.filter === null ? {} : { filter: p.filter }),
          top: COMPACT_RELATED_ROWS,
          ...(sort.length > 0 ? { sort } : {}),
        }, false, p.columns, p.recordLink);
      }
    } else if (p.type === 'record:reference_rail' && Array.isArray(p.entries)) {
      for (const entry of p.entries) {
        if (typeof entry?.objectName !== 'string' || typeof entry?.relationshipField !== 'string') continue;
        const limit = Number.isInteger(entry.limit) && entry.limit > 0 ? entry.limit : COMPACT_RELATED_ROWS;
        add({ object: entry.objectName, field: entry.relationshipField, top: limit }, true);
      }
    }
    for (const value of Object.values(node as Record<string, unknown>)) {
      if (value && typeof value === 'object') visit(value);
    }
  };
  visit(page);
  for (const relation of derived ?? []) {
    const sort = normalizeRelatedListSort(relation.sort as any);
    const list: RecordPageRelatedList = {
      object: relation.childObject,
      field: relation.referenceField,
      ...(relation.filter === undefined || relation.filter === null ? {} : { filter: relation.filter }),
      top: COMPACT_RELATED_ROWS,
      ...(sort.length > 0 ? { sort } : {}),
    };
    add(list, false, relation.columns, relation.recordLink);
    // The table a field group places draws its own columns; the list's tab and
    // card keep `columns`.
    if (relation.tableColumns && relation.tableColumns.length > 0) add(list, false, relation.tableColumns, relation.recordLink);
  }
  return Array.from(byKey.values())
    .slice(0, MAX_RELATED)
    .map(({ rail: _rail, expandable: _expandable, expand, ...list }) => (expand && expand.length > 0 ? { ...list, expand } : list));
}

/**
 * objectstack#42435 — the page's related lists, the one the page opens as a
 * tab asked at the tab's first window ({@link RELATED_TAB_WINDOW}) rather than
 * a compact card's rows, so the tab's first window joins the payload instead
 * of reading the same list again beside it. `tab` is the open tab's id
 * (`object.field`, as the tab row and `?related=` name a related list).
 * Unchanged when `tab` names no list of the plan, or several (the same
 * relationship under two filters: the id cannot say which one the tab draws).
 * A compact card and a badge of the same list keep their answer: the store
 * hands a card the first rows of the wider read, and the count is the list's
 * total either way.
 */
export function recordPageRelatedWithOpenTab(
  related: RecordPageRelatedList[],
  tab: string | null | undefined,
): RecordPageRelatedList[] {
  if (!tab) return related;
  const named = related.filter((list) => `${list.object}.${list.field}` === tab);
  if (named.length !== 1 || named[0].top >= RELATED_TAB_WINDOW) return related;
  return related.map((list) => (list === named[0] ? { ...list, top: RELATED_TAB_WINDOW } : list));
}

/**
 * objectstack#42435 — the tab the last open of each object's record page
 * showed, by face (a full page, or a pane / drawer, which lay their tabs out
 * differently). A pinned page shows its first tab without the address naming
 * it, and its follow-up is asked before the page has laid out, so the next
 * open of the same object asks what this one showed. In memory only: a
 * reload asks the compact rows again until the page has shown its tab once.
 */
const shownRecordPageTabs = new Map<string, string>();

const shownTabKey = (objectName: string, pane: boolean) => `${pane ? 'pane' : 'page'}|${objectName}`;

/** Remember the tab a record page of `objectName` shows (`RecordPageColumns`' `onShownTabChange`). */
export function rememberRecordPageShownTab(objectName: string, pane: boolean, tab: string): void {
  shownRecordPageTabs.set(shownTabKey(objectName, pane), tab);
}

/**
 * The tab a record page of `objectName` opens on, as far as the open can
 * know it before the page lays out: the address's (`?related=`), else the one
 * the last open of the object in the same face showed.
 */
export function recordPageOpenTabOf(objectName: string, pane: boolean, addressed: string | undefined): string | undefined {
  return addressed ?? shownRecordPageTabs.get(shownTabKey(objectName, pane));
}

/** Test seam: forget every remembered tab. */
export function _resetRecordPageShownTabs(): void {
  shownRecordPageTabs.clear();
  pendingFollowUps.clear();
}

/**
 * objectstack#42591 — the follow-ups of record opens whose first request has
 * not answered yet, by record: the lists each still asks can widen.
 */
const pendingFollowUps = new Map<string, Set<(tab: string) => void>>();

const pendingFollowUpKey = (objectName: string, recordId: string) => `${objectName}|${recordId}`;

/**
 * objectstack#42591 — an open's follow-up request (objectstack#41788), built
 * when it goes out (once the first request answered) rather than when the page
 * asked its payload. The first open of an object after a page load has no
 * remembered tab ({@link recordPageOpenTabOf}) when the page asks: the page
 * knows its tab only once it has laid out, which is after it asked (the payload
 * goes out in the commit that draws the loading skeleton). Where the page lays
 * the tab out while the first request is still out, {@link openRecordPageTab}
 * asks that list at the tab's window in the follow-up still to go and seeds the
 * store with it, so the tab joins the follow-up instead of reading its first
 * window beside it. The follow-up never waits for the layout: where the first
 * request answers before the page has laid out (a fast server, or a list that
 * asked it on the press), it goes out with the compact rows and the tab reads
 * its own window, as before.
 *
 * `parts` settles as the follow-up answers, or as the first does where the
 * plan asks nothing more (`null` for a record the first answered no row for).
 */
export function askRecordPageFollowUp(args: {
  objectName: string;
  recordId: string;
  plan: RecordPagePlan;
  /** The open's first request. */
  first: Promise<RecordPagePayload | null>;
  /** Sends a request of the record's page (`DataSource.getRecordPage`). */
  ask: (request: RecordPageRequest) => Promise<RecordPagePayload | null>;
}): Promise<RecordPagePayload | null> {
  const { objectName, recordId, plan, first, ask } = args;
  if (!recordPageFollowUpRequestOf(plan)) return first;
  let related = plan.related;
  const key = pendingFollowUpKey(objectName, recordId);
  let parts: Promise<RecordPagePayload | null> | null = null;
  const widen = (tab: string) => {
    const next = recordPageRelatedWithOpenTab(related, tab);
    if (next === related || !parts) return;
    const before = related;
    related = next;
    next.forEach((list, index) => {
      if (list !== before[index]) seedRecordPageRelatedList(parts!, recordId, list, index);
    });
  };
  const pending = pendingFollowUps.get(key) ?? new Set();
  pending.add(widen);
  pendingFollowUps.set(key, pending);
  const settle = () => {
    pending.delete(widen);
    if (pending.size === 0 && pendingFollowUps.get(key) === pending) pendingFollowUps.delete(key);
  };
  parts = first.then(
    (page) => {
      settle();
      return page ? ask(recordPageFollowUpRequestOf({ ...plan, related })!) : null;
    },
    (error) => {
      settle();
      throw error;
    },
  );
  return parts;
}

/**
 * objectstack#42591 — the page laid out on `tab` (an `object.field` related
 * list id, or any other tab id, which changes nothing): every open of the
 * record whose follow-up has not gone out asks that list at the tab's window.
 */
export function openRecordPageTab(objectName: string, recordId: string, tab: string): void {
  const pending = pendingFollowUps.get(pendingFollowUpKey(objectName, recordId));
  if (pending) for (const widen of Array.from(pending)) widen(tab);
}

/** The request body for a page's plan: its lists lowered to the route's filter syntax. */
export function recordPageRequestOf(plan: {
  expand: string[];
  related: RecordPageRelatedList[];
  explain: RecordPageOperation[];
  fieldAccess: boolean;
  approvals: boolean;
  /** The record's data lock (ADR-0162 D9, objectstack#37773). */
  dataLock?: boolean;
  /** What lets the caller read the record (objectstack#46763). */
  readBasis?: boolean;
  /** The record's discussion (objectstack#28470). */
  discussion?: boolean;
  /** How many activity rows, when the page draws the feed's activity. */
  activity?: number;
  /** How many attachments, when the page draws them. */
  attachments?: number;
  /** The sources the page's 动态 stream merges, when it draws the stream's count (objectstack#28737). */
  timeline?: { discussion: boolean; activity: boolean; fieldChanges: boolean };
}): RecordPageRequest {
  return {
    ...(plan.expand.length > 0 ? { expand: plan.expand } : {}),
    related: plan.related.map((list) => ({
      object: list.object,
      field: list.field,
      ...(list.filter === undefined ? {} : { filter: toFilterNode(list.filter) }),
      top: list.top,
      ...(list.sort ? { sort: list.sort } : {}),
      ...(list.expand && list.expand.length > 0 ? { expand: list.expand } : {}),
    })),
    // objectstack#41787 — the readers seeded from this part read a decision's
    // bottom line (`allowed`, `record.visible`) and, on a transfer, whether it
    // is a queue claim; the verdict form carries exactly those, a fraction of
    // the whole report.
    ...(plan.explain.length > 0 ? { explain: plan.explain, explainForm: 'verdict' as const } : {}),
    ...(plan.fieldAccess ? { fieldAccess: true } : {}),
    ...(plan.approvals ? { approvals: true } : {}),
    ...(plan.dataLock ? { dataLock: true } : {}),
    ...(plan.readBasis ? { readBasis: true } : {}),
    ...(plan.discussion ? { discussion: true } : {}),
    ...(plan.activity !== undefined ? { activity: { top: plan.activity } } : {}),
    ...(plan.attachments !== undefined ? { attachments: { top: plan.attachments } } : {}),
    ...(plan.timeline ? { timeline: plan.timeline } : {}),
  };
}

/** What a record page asks when it opens: the plan {@link recordPageRequestOf} lowers. */
export type RecordPagePlan = Parameters<typeof recordPageRequestOf>[0];

/**
 * objectstack#41788 — the open's FIRST request: what the page's first paint
 * waits on, and nothing else. The record with its `$expand`, the caller's
 * field projection of it (which fields the details block draws and which it
 * may edit in place), its data lock (whether it is closed) and what lets the
 * caller read it (objectstack#46763): on the server the cheapest reads, so the
 * fields paint without waiting on the slower parts. Every other part the plan asks is {@link recordPageFollowUpRequestOf}'s.
 */
export function recordPageFirstPaintRequestOf(plan: RecordPagePlan): RecordPageRequest {
  return recordPageRequestOf({
    expand: plan.expand,
    related: [],
    explain: [],
    fieldAccess: plan.fieldAccess,
    approvals: false,
    ...(plan.dataLock ? { dataLock: true } : {}),
    ...(plan.readBasis ? { readBasis: true } : {}),
  });
}

/** The field-level read verdict the record's `$expand` is gated by (`usePermissions`). */
export interface RecordExpandPermissions {
  isLoaded?: boolean;
  checkField(objectName: string, field: string, action: 'read'): boolean;
}

/**
 * The relations a record page asks its record with (`$expand`): every declared
 * reference of the object, less those the caller may not read once the
 * permission answer is in (objectui#7230; an unanswered policy filters
 * nothing). The record page's record-load effect and its first request read
 * it, and so does the record route's start of that request
 * ({@link recordRouteFirstPaintRequestOf}), so the two are one request.
 */
export function recordPageRecordExpandOf(
  objectName: string | undefined,
  objectDef: { fields?: Record<string, any> | null } | null | undefined,
  perms: RecordExpandPermissions | null | undefined,
): string[] {
  const expandable = buildExpandFields(objectDef?.fields);
  return !objectName || !perms?.isLoaded
    ? expandable
    : expandable.filter((f) => perms.checkField(objectName, f, 'read'));
}

/** Whether a record page asks its field projection with the record: the adapter can answer one. */
export function recordPageAsksFieldAccess(dataSource: unknown): boolean {
  return typeof (dataSource as { getRecordFieldAccess?: unknown } | null | undefined)?.getRecordFieldAccess === 'function';
}

/**
 * objectstack#41788 — the open's first request as the RECORD ROUTE starts it,
 * before the page mounts: the same request the page sends
 * ({@link recordPageFirstPaintRequestOf} over the same expand, field projection,
 * data lock and read basis), so the adapter's `getRecordPage` joins the route's
 * `prefetchRecordPage` and one request goes out. The route starts it once the
 * object's definition is in hand, without waiting for the page list the page
 * waits for. `null` where the page asks no payload: an approval request's
 * page (objectstack#28546), or an adapter without both doors.
 */
export function recordRouteFirstPaintRequestOf(args: {
  objectName: string;
  objectDef: { fields?: Record<string, any> | null } | null | undefined;
  perms: RecordExpandPermissions | null | undefined;
  dataSource: unknown;
}): RecordPageRequest | null {
  const { objectName, objectDef, perms, dataSource } = args;
  const host = dataSource as { getRecordPage?: unknown; prefetchRecordPage?: unknown } | null | undefined;
  if (!objectDef || objectName === SYS_APPROVAL_REQUEST_OBJECT) return null;
  if (typeof host?.getRecordPage !== 'function' || typeof host.prefetchRecordPage !== 'function') return null;
  return recordPageFirstPaintRequestOf({
    expand: recordPageRecordExpandOf(objectName, objectDef, perms),
    related: [],
    explain: [],
    fieldAccess: recordPageAsksFieldAccess(dataSource),
    approvals: false,
    dataLock: true,
    readBasis: true,
  });
}

type RecordPagePrefetchHost = {
  prefetchRecordPage(objectName: string, recordId: string, request: RecordPageRequest): void;
};

/**
 * objectstack#41788 — the record route starts its page's first request
 * itself, as soon as the route's object definition is in hand.
 *
 * A record route's slot waits for the route's metadata buckets (`object` and
 * `page`, `appRouteMetadataReads.ts`) and its object scope before
 * `RecordDetailView` mounts, and the page sent its first request (the record,
 * its field projection and its data lock) only once mounted. Measured under
 * 600 ms of latency, the request left about 720 ms after the click, behind
 * `GET /meta/page`, which the record itself does not need. So the route
 * (`AppContent`) asks it through the adapter's `prefetchRecordPage`, built by
 * {@link recordRouteFirstPaintRequestOf} over the definition, permission answer
 * and adapter the page reads, so it is the page's request byte for byte: the
 * page's `getRecordPage` takes it when it mounts, and one first request goes
 * out.
 *
 * The definition is one the console already holds, never an extra read: the
 * route's own objects (its scope, or the registry the route reads); the one
 * the read started beside the page list holds (`routeObject`, the scope's
 * pending arm); or the one an earlier route of the same app held (the list the
 * record is opened from). Until one is in hand the request waits for it, not
 * for the page list. Asked once per open: a re-render asks nothing again, and
 * a request the page already has on the wire is not asked twice (the adapter
 * joins it). A permission answer that narrows the expand after the ask asks
 * again with the narrowed request, as the page's own read does.
 */
export function useRecordRouteFirstPaint(args: {
  dataSource: unknown;
  /** The app the route is in: definitions held from earlier routes are this app's. */
  appKey: string | undefined;
  /** The record the route opens as a page (`recordPageRouteRecord`), or none. */
  record: { objectName: string; recordId: string } | undefined;
  /** The objects the route reads (`AppContent`'s `allObjects`). */
  objects: readonly any[];
  /** The scope's definition of the route's object, read before the scope settled. */
  routeObject?: unknown;
  perms: RecordExpandPermissions;
}): void {
  const { dataSource, appKey, record, objects, routeObject, perms } = args;
  // The definitions earlier routes of this app held, by name: the list a
  // record is opened from holds the record's object while the route waits.
  const held = useRef<{ app: string | undefined; byName: Map<string, unknown> }>({ app: undefined, byName: new Map() });
  useEffect(() => {
    if (held.current.app !== appKey) held.current = { app: appKey, byName: new Map() };
    for (const o of objects) if (typeof o?.name === 'string') held.current.byName.set(o.name, o);
  }, [appKey, objects]);
  type Definition = { name?: unknown; fields?: Record<string, any> | null };
  const objectName = record?.objectName;
  const recordId = record?.recordId;
  let objectDef: Definition | undefined;
  if (objectName) {
    objectDef =
      (objects.find((o) => o?.name === objectName) as Definition | undefined) ??
      ((routeObject as Definition | undefined)?.name === objectName ? (routeObject as Definition) : undefined) ??
      (held.current.app === appKey ? (held.current.byName.get(objectName) as Definition | undefined) : undefined);
  }
  const request = objectName && objectDef ? recordRouteFirstPaintRequestOf({ objectName, objectDef, perms, dataSource }) : null;
  // objectstack#42128 — asked while the route renders, never from an effect:
  // a route that can draw at once (the record page answered from the app
  // bundle) renders the whole record view in the same commit, and an effect
  // of the route runs only after that render, so the request left behind it.
  // Asked here, it leaves before the view renders. The ask is the adapter's
  // keyed, joined read, so a render React repeats or discards asks nothing
  // twice. A connected adapter's ask changes no state a component listens
  // to; an adapter still connecting announces its connection state, so its
  // ask waits for a microtask, after this render.
  // objectstack#46990 — asked once per open. An ask is forgotten once another
  // route is on screen, in an effect and never in a render: the way out of a
  // record renders in a transition while the record stays on screen, and an
  // update meanwhile renders the record's route again. Asked once more there,
  // the answer has no page to take it, and the record's next open would draw it.
  const asked = useRef(new Map<string, { opened: string; dataSource: unknown }>());
  const opened = objectName && recordId ? JSON.stringify([objectName, recordId]) : '';
  useEffect(() => {
    for (const [key, ask] of asked.current) if (ask.opened !== opened) asked.current.delete(key);
  }, [opened]);
  if (objectName && recordId && request) {
    const key = JSON.stringify([opened, request]);
    if (asked.current.get(key)?.dataSource !== dataSource) {
      asked.current.set(key, { opened, dataSource });
      const host = dataSource as RecordPagePrefetchHost & { getConnectionState?: () => string };
      const ask = () => host.prefetchRecordPage(objectName, recordId, request);
      if (host.getConnectionState?.() === 'connected') ask();
      else queueMicrotask(ask);
    }
  }
}

/**
 * objectstack#41788 — the open's FOLLOW-UP request: every part of the plan the
 * first paint does not wait on — the related lists, the header's verdicts, the
 * approval state and the record's streams — as one request, sent once the
 * first answered. `null` when the plan asks none of them. It names no
 * `$expand`: the route reads the record again as the read gate of the parts
 * (a record the caller cannot read refuses the whole request), and the page
 * draws the first request's record, so the cheapest read of it serves.
 */
export function recordPageFollowUpRequestOf(plan: RecordPagePlan): RecordPageRequest | null {
  const followUp: RecordPagePlan = {
    expand: [],
    related: plan.related,
    explain: plan.explain,
    fieldAccess: false,
    approvals: plan.approvals,
    ...(plan.discussion ? { discussion: true } : {}),
    ...(plan.activity !== undefined ? { activity: plan.activity } : {}),
    ...(plan.attachments !== undefined ? { attachments: plan.attachments } : {}),
    ...(plan.timeline ? { timeline: plan.timeline } : {}),
  };
  const asks = followUp.related.length > 0
    || followUp.explain.length > 0
    || followUp.approvals
    || followUp.discussion === true
    || followUp.activity !== undefined
    || followUp.attachments !== undefined
    || followUp.timeline !== undefined;
  return asks ? recordPageRequestOf(followUp) : null;
}

/** The record's streams a page asked when it opened (objectstack#30035): the feed's parts of its plan. */
export interface RecordPageStreamsAsk {
  discussion?: boolean;
  activity?: number;
  timeline?: { discussion: boolean; activity: boolean; fieldChanges: boolean };
}

/**
 * The request body for the feed's re-read after a change to the record
 * (objectstack#30035): the streams the open asked, as asked, and no other
 * part — no related list, verdict, projection or approval, which their own
 * readers read again on the same change. The route answers the record with
 * it, as its read gate.
 */
export function recordPageStreamsRequestOf(streams: RecordPageStreamsAsk): RecordPageRequest {
  return recordPageRequestOf({ expand: [], related: [], explain: [], fieldAccess: false, approvals: false, ...streams });
}

/** A refused part, thrown as the read it replaces throws its refusal. */
function refusal(error: RecordPagePartRefusal | undefined, fallback: string): Error {
  return Object.assign(new Error(error?.message ?? fallback), {
    status: error?.status ?? 404,
    code: error?.code ?? 'RECORD_NOT_FOUND',
  });
}

const isRefused = (part: unknown): part is { error: RecordPagePartRefusal } =>
  !!part && typeof part === 'object' && 'error' in (part as object);

/**
 * A stream part's refusal as its read's `find` answers it: the adapter reads a
 * bare 404 (a system table this deployment does not provision) as an empty
 * answer, never an object the API withholds (objectui#4408), so the part does
 * too — `null`. Anything else is the refusal, thrown.
 */
function streamRefusal(error: RecordPagePartRefusal, fallback: string): Error | null {
  const thrown = refusal(error, fallback);
  if (isApiAccessDeniedError(thrown)) return thrown;
  const notFound = error.status === 404 || error.code === 'OBJECT_NOT_FOUND' || error.code === 'RECORD_NOT_FOUND';
  return notFound ? null : thrown;
}

/** The discussion as the page's feed reads it (objectstack#28470). */
export interface RecordPageComments {
  /** The thread's comments, oldest first — the comment read's `data`. */
  data: Record<string, any>[];
  /**
   * The comments' reaction rows, oldest first; `null` when their read
   * refused (the comments show without reactions, as a failed reaction read
   * leaves them).
   */
  reactionRows: Record<string, any>[] | null;
}

/**
 * The payload's discussion as the comment read and its reaction read answer
 * it: rejects with the comment read's refusal. A payload with no record (the
 * record read's 404) holds no thread.
 */
export function recordPageComments(payload: Promise<RecordPagePayload | null>): Promise<RecordPageComments> {
  return payload.then((page) => {
    const part = page?.discussion;
    if (!page || !part) return { data: [], reactionRows: [] };
    if (isRefused(part)) {
      const thrown = streamRefusal(part.error, 'Comments refused');
      if (thrown) throw thrown;
      return { data: [], reactionRows: [] };
    }
    const reactions = part.reactions;
    let reactionRows: Record<string, any>[] | null;
    if (isRefused(reactions)) reactionRows = streamRefusal(reactions.error, 'Reactions refused') ? null : [];
    else reactionRows = reactions.records ?? [];
    return { data: part.comments ?? [], reactionRows };
  });
}

/**
 * The payload's activity as the record feed's activity read answers it
 * (`{ data }`), with how many rows the record holds (`total`), so the feed
 * knows whether it holds them all: rejects with that read's refusal.
 */
export function recordPageActivity(
  payload: Promise<RecordPagePayload | null>,
): Promise<{ data: Record<string, any>[]; total: number }> {
  return payload.then((page) => {
    const part = page?.activity;
    if (!page || !part) return { data: [], total: 0 };
    if (isRefused(part)) {
      const thrown = streamRefusal(part.error, 'Activity refused');
      if (thrown) throw thrown;
      return { data: [], total: 0 };
    }
    const data = part.records ?? [];
    return { data, total: typeof part.total === 'number' ? part.total : data.length };
  });
}

/**
 * The 动态 stream's count as the payload answers it (objectstack#28737):
 * `total`, and how many of its entries are the comments the payload's
 * discussion carried (`comments`) — the comment half the feed holds whole and
 * keeps current through its own writes, so the page's count is
 * `total - comments + the comments it holds`. `null` when the payload carries
 * no count or a read behind it was refused: the feed's own refusal says so.
 */
export function recordPageTimeline(
  payload: Promise<RecordPagePayload | null>,
): Promise<{ total: number; comments: number } | null> {
  return payload.then((page) => {
    const part = page?.timeline;
    if (!page || !part || isRefused(part)) return null;
    const discussion = page.discussion;
    const comments = discussion && !isRefused(discussion) ? (discussion.comments ?? []).length : 0;
    return { total: part.total, comments };
  }, () => null);
}

/** The answer `followUp` carries for the page's `index`th related list, as the store's read of that list. */
function seedRecordPageRelatedList(
  followUp: Promise<RecordPagePayload | null>,
  recordId: string,
  list: RecordPageRelatedList,
  index: number,
): void {
  const read = followUp.then((page) => {
    const answer = page?.related?.[index];
    if (!page || !answer || answer.error) throw refusal(answer?.error, `No answer for ${list.object}`);
    return { total: answer.total ?? 0, rows: answer.records ?? [] };
  });
  RelatedCountStore.seed(
    list.object,
    list.field,
    recordId,
    list.filter as any,
    list.top,
    read,
    list.sort ? JSON.stringify(list.sort) : undefined,
  );
}

/**
 * objectstack#45359 — hand the lists of an answer already here to the parts that
 * show them, as the reads those parts take next. Each badge takes its count from
 * it too. `lists` is what the answer was asked, in order.
 */
export function seedRecordPageRelatedLists(page: RecordPagePayload, recordId: string, lists: RecordPageRelatedList[]): void {
  const answered = Promise.resolve(page);
  lists.forEach((list, index) => seedRecordPageRelatedList(answered, recordId, list, index));
}

/**
 * objectstack#28470 — the Attachments tab badge's count and the panel's rows,
 * under the badge's key: the badge's probe joins the answer, and the panel takes
 * its rows on its next read. `top` is how many rows the answer was asked.
 */
export function seedRecordPageAttachments(
  answer: Promise<RecordPagePayload | null>,
  objectName: string,
  recordId: string,
  top: number,
): void {
  RelatedCountStore.seed(
    'sys_attachment',
    recordAttachmentsCountField(objectName),
    recordId,
    undefined,
    top,
    answer.then((page) => {
      const part = page?.attachments;
      if (!page || !part) return { total: 0, rows: [] };
      if (isRefused(part)) {
        const thrown = streamRefusal(part.error, 'Attachments refused');
        if (thrown) throw thrown;
        return { total: 0, rows: [] };
      }
      return { total: part.total ?? 0, rows: part.records ?? [] };
    }),
  );
}

/**
 * Hand each part of the payload to the reader that asks it. Call it before any
 * reader's effect runs (a layout effect of the page), so each reader joins its
 * part instead of reading. Idempotent for one payload. The record's field
 * projection and data lock are read off `payload`, every other part off
 * `followUp` (objectstack#41788).
 */
export function seedRecordPageReaders(args: {
  /** The answer that carries the record, its field projection and its data lock. */
  payload: Promise<RecordPagePayload | null>;
  /**
   * objectstack#41788 — the answer that carries every other part (the related
   * lists, the verdicts, the approvals and the attachments): the open's
   * follow-up request. Absent, `payload` carries them too.
   */
  followUp?: Promise<RecordPagePayload | null>;
  objectName: string;
  recordId: string;
  principal: string | null;
  related: RecordPageRelatedList[];
  explain: RecordPageOperation[];
  fieldAccess: boolean;
  approvals: boolean;
  /** Whether the payload asked the record's data lock (objectstack#37773). */
  dataLock?: boolean;
  /** How many attachments the payload asked, when it asked them. */
  attachments?: number;
}): void {
  const { payload, objectName, recordId, principal } = args;
  // objectstack#41788 — the parts the first paint does not wait on.
  const followUp = args.followUp ?? payload;
  // A seeded part nobody asks for (a reader already reading, or none mounted)
  // must not surface its refusal as an unhandled rejection; a reader that
  // joins it still sees the refusal.
  const quiet = <T,>(part: Promise<T>): Promise<T> => {
    part.catch(() => undefined);
    return part;
  };
  args.related.forEach((list, index) => seedRecordPageRelatedList(followUp, recordId, list, index));
  for (const operation of args.explain) {
    const decision = quiet(followUp.then((page) => {
      const answer = page?.explain?.[operation];
      return isRefused(answer) ? undefined : answer;
    }));
    // A transfer decision answers two readers: the queue Claim (its
    // `queue_claim` attribution) and Change Owner (its verdict,
    // objectstack#35403). Both join the one part of the payload.
    if (operation === 'transfer') seedQueueClaimDecision(principal, objectName, recordId, decision);
    seedRecordVerdict(principal, objectName, recordId, operation, decision);
  }
  if (args.fieldAccess) {
    seedRecordFieldAccess(objectName, recordId, quiet(payload.then((page): RecordFieldAccess | null => {
      const answer = page?.fieldAccess;
      if (!page || !answer) return null;
      if (isRefused(answer)) {
        // As `getRecordFieldAccess` answers: no answer for a 404 / 501.
        if (answer.error.status === 404 || answer.error.status === 501) return null;
        throw refusal(answer.error, 'Field access refused');
      }
      return answer;
    })));
  }
  if (args.attachments !== undefined) {
    seedRecordPageAttachments(followUp, objectName, recordId, args.attachments);
  }
  if (args.approvals) {
    seedRecordApprovals(objectName, recordId, quiet(followUp.then((page) => {
      const answer = page?.approvals;
      if (!page || !answer) throw refusal(undefined, 'No approvals answer');
      if (isRefused(answer)) throw refusal(answer.error, 'Approvals refused');
      return { requests: answer.requests as ApprovalRequestLite[], lock: answer.lock };
    })), args.dataLock ? quiet(payload.then((page): DataRecordLock | null => {
      // objectstack#37773 — the data lock rides the approvals read the hook
      // publishes, so the header's Edit and Delete never draw between the two.
      // objectstack#41788 — it is the first request's part, and the hook
      // publishes it with the follow-up's approvals answer.
      const answer = page?.dataLock;
      if (!page || !answer) return null;
      if (isRefused(answer)) throw refusal(answer.error, 'Data lock refused');
      return dataRecordLockOf(answer);
    })) : undefined);
  }
}
