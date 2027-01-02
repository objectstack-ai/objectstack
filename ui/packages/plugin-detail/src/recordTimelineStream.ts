/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * The record page's 动态 stream: ONE stream (objectstack#27055, Target 3),
 * drawn as the first panel of the right column and in full in the 动态 tab
 * (objectstack#27524, Target 5).
 *
 * Three sources, one stream: the discussion (`sys_comment`, `enable.feeds`),
 * the activity (`sys_activity`, `enable.activities`) — both already merged by
 * the host's `DiscussionContext` — and the field changes (`sys_audit_log`,
 * `trackHistory`), which the host hands over through
 * {@link RecordFieldChangesContext}. This module is the pure part: the audit
 * rows as feed items, the merge (newest first, one action one row), and
 * the four filter chips 全部 / 事件 / 讨论 / 变更 (变更 = the audit's field
 * changes; every activity row is 事件).
 */

import * as React from 'react';
import { RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES, RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE } from '@objectstack/spec/browser-safe';
import type { FeedItem } from '@object-ui/types';
import {
  activityConnectedApp,
  composeConnectedAppActor,
  type ConnectedAppActorTemplates,
  type PerformerActorFacts,
} from './renderers/connectedAppActor';

/**
 * The record's field changes as feed items, from the host's audit read —
 * `null` while the host has none to give (no `trackHistory`, a read not made,
 * not answered or refused). Read by the timeline stream on the default record
 * page, and by the feed panels of an authored one (objectstack#33996).
 */
export const RecordFieldChangesContext = React.createContext<FeedItem[] | null>(null);

/**
 * The 动态 panel being drawn (objectstack#27524, Target 5): the first panel
 * of the record page's right column. The stream drawn inside it takes its
 * peek face — the one-line composer, the newest `entries` and
 * 「查看全部 N 条 →」 (`onViewAll`, the 动态 tab) — and reports how many
 * entries the whole stream holds (`onCount`, `null` while unknown) for the
 * panel's count chip. `null` anywhere else: the stream draws in full.
 */
export interface RecordTimelinePanel {
  /** How many of the newest entries the panel shows: 3, or 5 when wide. */
  entries: number;
  onViewAll?: () => void;
  onCount: (count: number | null) => void;
}

export const RecordTimelinePanelContext = React.createContext<RecordTimelinePanel | null>(null);

/** The most entries the 动态 panel shows (its wide face); 3 when narrow. */
export const RECORD_TIMELINE_PANEL_MAX_ENTRIES = 5;

/**
 * The whole 动态 stream's size as the host counts it (objectstack#28737): the
 * record page payload's `timeline` count, kept current by the host across its
 * own comment writes. The host then holds only the newest of the stream's
 * activity, so the count its rows would give is not the stream's: the panel's
 * count chip, its 「查看全部 N 条」, the 动态 tab's count and the tab row's
 * probe all name this one instead, as {@link timelineTotalShown} reads it for
 * this reader. `null` (no host count, or not yet answered): each counts the
 * stream it holds, as before. `'reading'` (objectstack#48131): the host is
 * still reading the record's field changes, which move the count, so each
 * names no number until they land.
 */
export const RecordTimelineTotalContext = React.createContext<number | 'reading' | null>(null);

/**
 * The stream's 「看审批」 on an approval entry (objectstack#35723): open the
 * record's approvals — the record page's 审批 tab. The host that draws the
 * approvals supplies it, as it does for the approval tag in the record header.
 * `null` (no host, or a host with no approvals to open): the entry is its one
 * line with no link, as `RecordActivityTimeline`'s `onViewApprovals` reads it.
 */
export const RecordViewApprovalsContext = React.createContext<(() => void) | null>(null);

/**
 * Where the 动态 stream drawn in full — the 动态 tab — reports how many
 * entries it holds, for the tab's count chip on the record page's tab row
 * (objectstack#27524, Target 8). Reported while the 全部 chip is on, the
 * whole stream; `null` while unknown. `null` anywhere else: nothing reports.
 */
export const RecordTimelineCountContext = React.createContext<((count: number | null) => void) | null>(null);

/**
 * Whether the record's comments live outside its 动态 stream: in its comment
 * panel (objectstack#36075), which the host draws beside the default record
 * page, or on the full page, for a record the host draws in a side preview
 * (objectstack#36225). The page's 动态 stream — its tab and its peek — then
 * draws the system entries alone: no comment, no composer, no filter chips,
 * and its count names those entries only. `false` (an authored page, no host
 * saying): the stream carries the discussion as before.
 */
export const RecordCommentsInPanelContext = React.createContext(false);

/** One audit-log entry as the host enriches it (`RecordDetailView`'s history read). */
export interface AuditEntryLike {
  id?: string | number;
  created_at?: string | number | Date;
  action?: string;
  user_name?: string | null;
  user_avatar?: string | null;
  summary?: string | null;
  /** Who wrote the entry, as `sys_audit_log.user_id`: the same id `sys_activity.actor_id` holds. */
  user_id?: string | number | null;
  changes?: Array<{ field: string; label?: string; from?: unknown; to?: unknown }>;
  /**
   * `sys_audit_log.metadata` as served, the JSON text: it names the connected
   * application that made the change for the person (objectstack#42850), in the
   * keys the activity row of the same change carries.
   */
  metadata?: unknown;
  /** The ledger served the entry without its recorded values (`auditRowDetailsWithheld`, `@object-ui/core`). */
  detailsWithheld?: boolean;
}

/**
 * What an audit feed item carries beyond {@link FeedItem}, for the pairing in
 * {@link mergeTimelineStream} (objectstack#30122): the ledger's `action` and
 * its `user_id`. Package-local: written by {@link auditEntriesToFeedItems},
 * read here, never authored.
 */
interface AuditFeedFacts {
  auditAction?: string;
  auditUserId?: string | number | null;
}

/**
 * A stream item as {@link mergeTimelineStream} hands it on: an activity row
 * that one action also wrote to the audit log carries that audit item as
 * `fieldHistory`, so the action reads as ONE row with its before and after
 * values (objectstack#30122). Package-local hand-off, never authored.
 */
export type TimelineStreamItem = FeedItem & { fieldHistory?: FeedItem };

/** The audit item paired onto an activity row, if any. */
export function fieldHistoryOf(item: FeedItem): FeedItem | undefined {
  return (item as TimelineStreamItem).fieldHistory;
}

const displayOf = (value: unknown): string | undefined =>
  value === null || value === undefined || value === '' ? undefined : String(value);

/**
 * Audit entries as `field_change` feed items. Only an entry that changed a
 * field becomes one, or one whose values were not served
 * ({@link AuditEntryLike.detailsWithheld}): it carries no changes and reads
 * "Details not shown for now", so the write is not dropped from the stream; or
 * a restore from the recycle bin, which carries no values
 * ({@link isRecordRestoreEntry}). Any other entry with no change to draw is
 * left out. The record's creation is the activity stream's own
 * `created` row, so it is not said twice: its audit entry (the values the
 * record was created with) pairs onto that row ({@link mergeTimelineStream}),
 * and where it stands alone (the 变更 chip, or no activity row to pair with)
 * it is one row of its own, never one more edit ({@link isRecordCreationEntry}).
 *
 * A change a connected application made reads the line its activity row reads
 * (objectstack#42850), by the same two functions: the application beside
 * `user_name`, which already names the administrator of an impersonation
 * session. `labels.app` / `labels.unnamedApp` are its translated texts. An AI
 * employee's entry keeps the person alone: the ledger holds the agent's
 * machine name and no label.
 */
export function auditEntriesToFeedItems(
  entries: readonly AuditEntryLike[] | null | undefined,
  labels: { unknownUser: string } & ConnectedAppActorTemplates,
): FeedItem[] {
  const out: FeedItem[] = [];
  const undrawn: UndrawnWrites = { updates: 0, any: false };
  for (const entry of entries ?? []) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    const withheld = entry?.detailsWithheld === true;
    // A restore carries no values by design: that it happened is what it says.
    const restored = entry?.action === RESTORE_ACTION;
    if (changes.length === 0 && !withheld && !restored) {
      if (entry?.action === 'update') undrawn.updates += 1;
      if (foldedActivityTypeOf(entry?.action) || entry?.action === 'update') undrawn.any = true;
      continue;
    }
    const at = entry.created_at instanceof Date ? entry.created_at.toISOString() : entry.created_at;
    const recordedAs = entry.user_name || labels.unknownUser;
    const app = activityConnectedApp({ metadata: entry.metadata });
    out.push({
      id: `audit:${entry.id ?? out.length}`,
      type: 'field_change',
      actor: app ? composeConnectedAppActor(labels, app, recordedAs) : recordedAs,
      ...(app ? { actorNamesPerformer: true } : {}),
      ...(entry.user_avatar ? { actorAvatarUrl: entry.user_avatar } : {}),
      body: entry.summary ?? '',
      createdAt: at == null ? '' : String(at),
      fieldChanges: changes.map((change) => ({
        field: change.field,
        fieldLabel: change.label ?? change.field,
        oldValue: change.from,
        newValue: change.to,
        ...(displayOf(change.from) !== undefined ? { oldDisplayValue: displayOf(change.from) } : {}),
        ...(displayOf(change.to) !== undefined ? { newDisplayValue: displayOf(change.to) } : {}),
      })),
      source: 'sys_audit_log',
      ...(withheld && changes.length === 0 ? { detailsWithheld: true } : {}),
      ...(entry.action ? { auditAction: entry.action } : {}),
      auditUserId: entry.user_id ?? null,
    } as FeedItem & AuditFeedFacts & PerformerActorFacts);
  }
  if (undrawn.any) undrawnWritesOf.set(out, undrawn);
  return out;
}

/** The `sys_audit_log.action` of a record restored from the recycle bin. */
const RESTORE_ACTION = 'restore';

/** The ledger writes of one read the stream draws no entry for: none of their changes is there to draw. */
interface UndrawnWrites {
  updates: number;
  /** Whether any create, update or delete is among them. */
  any: boolean;
}

/**
 * What {@link auditEntriesToFeedItems} left out of a list, kept beside the
 * list and never in it (objectstack#48103): {@link timelineTotalShown} takes
 * it off the host's count, and no caller holds an entry it could draw.
 */
const undrawnWritesOf = new WeakMap<readonly FeedItem[], UndrawnWrites>();

/** Whether an item is the record's restore from the recycle bin (objectstack#48103). */
export function isRecordRestoreEntry(item: FeedItem): boolean {
  return item.source === 'sys_audit_log' && (item as FeedItem & AuditFeedFacts).auditAction === RESTORE_ACTION;
}

/**
 * The whole stream's size as this reader is shown it (objectstack#48103),
 * from the host's count of it ({@link RecordTimelineTotalContext}).
 *
 * The host counts the ledger's create, update and delete rows, drawn or not,
 * and no restore. So an update with no change to draw comes off and a restore
 * goes on. A create or a delete with none stays counted: the
 * activity row of the same action is drawn. While no field change is drawn,
 * the `updated` rows the host set aside for the ledger's are drawn too
 * ({@link mergeTimelineStream}).
 */
export function timelineTotalShown(
  hostTotal: number,
  feed: readonly FeedItem[] | null | undefined,
  fieldChanges: readonly FeedItem[] | null | undefined,
): number {
  if (!fieldChanges) return hostTotal;
  const undrawn = undrawnWritesOf.get(fieldChanges);
  const restores = fieldChanges.filter(isRecordRestoreEntry).length;
  const updatesDrawn = undrawn && restores === fieldChanges.length
    ? (feed ?? []).filter((item) => item.activityType === RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE).length
    : 0;
  return Math.max(0, hostTotal - (undrawn?.updates ?? 0) + restores + updatesDrawn);
}

const timeOf = (item: FeedItem): number => {
  const t = Date.parse(item.createdAt);
  return Number.isFinite(t) ? t : 0;
};

/**
 * How far apart an activity row and an audit entry may be stamped and still
 * be one action (objectstack#30122). plugin-audit writes both in one call,
 * in either order, so they land milliseconds apart; the window allows a
 * driver that keeps whole seconds.
 */
export const TIMELINE_PAIR_WINDOW_MS = 5000;

/**
 * The activity type the ledger write action `action` writes, or undefined for
 * an action the spec does not fold (`restore`, an unknown action, a prototype
 * key such as `toString`). The pairs are the spec's
 * `RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES`, the same set the server's
 * `timeline` count steps aside, so the badge and the drawn rows fold alike.
 */
function foldedActivityTypeOf(action: string | undefined): string | undefined {
  if (!action || !Object.prototype.hasOwnProperty.call(RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES, action)) return undefined;
  return RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES[action as keyof typeof RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES];
}

/** One actor on both sides: the same user id, or, where neither names one, the same name. */
function sameActor(activity: FeedItem, audit: FeedItem & AuditFeedFacts): boolean {
  const activityId = activity.actorId ?? null;
  const auditId = audit.auditUserId ?? null;
  if (activityId !== null && auditId !== null) return String(activityId) === String(auditId);
  if (activityId !== null || auditId !== null) return false;
  return activity.actor === audit.actor;
}

/**
 * Whether `activity` may be the row that wrote the same action as `audit`:
 * the activity type the audit action writes, the same actor, stamped within
 * {@link TIMELINE_PAIR_WINDOW_MS} (both are read for this one record). The gap
 * in ms, or -1.
 */
function pairGap(activity: FeedItem, audit: FeedItem & AuditFeedFacts): number {
  const activityType = foldedActivityTypeOf(audit.auditAction);
  if (!activityType || activity.activityType !== activityType || activity.parentId) return -1;
  if (!sameActor(activity, audit)) return -1;
  const gap = Math.abs(timeOf(activity) - timeOf(audit));
  return gap <= TIMELINE_PAIR_WINDOW_MS ? gap : -1;
}

/**
 * The pairs, activity index to audit index: every candidate pair taken
 * nearest in time first, each row and each entry at most once.
 */
function pairActions(activity: readonly FeedItem[], changes: ReadonlyArray<FeedItem & AuditFeedFacts>): Map<number, number> {
  const candidates: Array<{ a: number; c: number; gap: number }> = [];
  changes.forEach((audit, c) =>
    activity.forEach((item, a) => {
      const gap = pairGap(item, audit);
      if (gap >= 0) candidates.push({ a, c, gap });
    }),
  );
  candidates.sort((x, y) => x.gap - y.gap || x.c - y.c || x.a - y.a);
  const pairs = new Map<number, number>();
  const usedChanges = new Set<number>();
  for (const { a, c } of candidates) {
    if (pairs.has(a) || usedChanges.has(c)) continue;
    pairs.set(a, c);
    usedChanges.add(c);
  }
  return pairs;
}

/**
 * The one stream: the host's discussion + activity items and the field
 * changes, newest first. One action that wrote both an activity row and an
 * audit entry reads as ONE row (objectstack#30122): the activity row, with
 * the audit entry as its `fieldHistory`, so it keeps its actor and summary
 * and gains the before and after values. An audit entry no activity row
 * pairs with is its own row, as before; with field changes present, an
 * unpaired `updated` row still steps aside, as before.
 */
export function mergeTimelineStream(
  feed: readonly FeedItem[] | null | undefined,
  fieldChanges: readonly FeedItem[] | null | undefined,
): TimelineStreamItem[] {
  return byTime(pairedStream(feed, fieldChanges), -1);
}

/**
 * The feed of a panel drawn off the default record page's stream: an authored
 * `record:discussion` / `record:chatter` / `record:activity` (objectstack#33996).
 * The same items and the same pairing as {@link mergeTimelineStream}, oldest
 * first, the order such a panel reads. No field changes: `feed` itself, so a
 * page without field history draws what it drew before.
 */
export function mergeFieldHistoryIntoFeed(
  feed: readonly FeedItem[],
  fieldChanges: readonly FeedItem[] | null | undefined,
): readonly FeedItem[] {
  if (!fieldChanges || fieldChanges.length === 0) return feed;
  return byTime(pairedStream(feed, fieldChanges), 1);
}

/** The items sorted by time, `1` oldest first, `-1` newest first; ties keep their order. */
function byTime(items: TimelineStreamItem[], direction: 1 | -1): TimelineStreamItem[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => direction * (timeOf(a.item) - timeOf(b.item)) || a.index - b.index)
    .map(({ item }) => item);
}

/** The feed with the field changes paired in (objectstack#30122), unsorted. */
function pairedStream(
  feed: readonly FeedItem[] | null | undefined,
  fieldChanges: readonly FeedItem[] | null | undefined,
): TimelineStreamItem[] {
  const changes = (fieldChanges ?? []) as ReadonlyArray<FeedItem & AuditFeedFacts>;
  const activity = feed ?? [];
  const pairs = pairActions(activity, changes);
  const paired = new Set(pairs.values());
  const unpaired = changes.filter((_, c) => !paired.has(c));
  // A restore says nothing about the fields, so no update steps aside for it.
  const anyFieldChange = changes.some((change) => !isRecordRestoreEntry(change));
  const base: TimelineStreamItem[] = [];
  activity.forEach((item, index) => {
    const c = pairs.get(index);
    if (c !== undefined) {
      base.push({ ...item, fieldHistory: changes[c] });
      return;
    }
    if (anyFieldChange && item.activityType === RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE) return;
    base.push(item);
  });
  return [...base, ...unpaired];
}

/** The stream's filter chips: 全部 / 事件 / 讨论 / 变更. */
export type TimelineStreamFilter = 'all' | 'activity' | 'discussion' | 'changes';

export const TIMELINE_STREAM_FILTERS: readonly TimelineStreamFilter[] = ['all', 'activity', 'discussion', 'changes'];

/** The chips while the record's field history is not shown: no 变更. */
const TIMELINE_STREAM_FILTERS_WITHOUT_HISTORY: readonly TimelineStreamFilter[] = TIMELINE_STREAM_FILTERS.filter(
  (filter) => filter !== 'changes',
);

/**
 * Whether the record page shows the record's field history (objectstack#30074):
 * the host's `enable.trackHistory` gate, the one that decides whether it reads
 * the audit log for {@link RecordFieldChangesContext}. While it is `false` the
 * stream offers no 变更 chip. No host saying: `true`, every chip draws.
 */
export const RecordFieldHistoryContext = React.createContext<boolean>(true);

/**
 * The stream's chips, given whether the record's field history is shown and
 * whether the object takes comments at all (`enable.feeds`): without them the
 * 讨论 chip would only ever show an empty list (objectstack#46632).
 */
export function timelineStreamFilters(fieldHistory: boolean, discussion = true): readonly TimelineStreamFilter[] {
  const offered = fieldHistory ? TIMELINE_STREAM_FILTERS : TIMELINE_STREAM_FILTERS_WITHOUT_HISTORY;
  return discussion ? offered : offered.filter((filter) => filter !== 'discussion');
}

/** Whether an item is a system entry — drawn as one compact muted line. */
export function isSystemStreamEntry(item: FeedItem): boolean {
  return item.type === 'field_change' || item.type === 'system';
}

/**
 * Whether an item is a field-history entry: a field change with its before and
 * after values, read from the audit log ({@link auditEntriesToFeedItems}
 * stamps `source: 'sys_audit_log'`). The 变更 chip, and the panel's
 * `changes_only`, hold these and nothing else (objectstack#30074, ruling C).
 * An activity row (`created` / `updated` / `deleted` / `assigned` / `shared`)
 * shares the `field_change` presentation but is an event, so it is judged by
 * its source and sits under 事件, whatever the history flag.
 */
export function isFieldHistoryEntry(item: FeedItem): boolean {
  return item.type === 'field_change' && item.source === 'sys_audit_log' && !isRecordRestoreEntry(item);
}

/**
 * Whether an item is the audit entry of the record's creation: a
 * field-history entry written by the ledger's `create` action, the one the
 * spec pairs with the `created` activity row. It is the record's creation,
 * said once: never one more edit folded into a run of field changes
 * (objectstack#35788).
 */
export function isRecordCreationEntry(item: FeedItem): boolean {
  return (
    isFieldHistoryEntry(item)
    && foldedActivityTypeOf((item as FeedItem & AuditFeedFacts).auditAction) === RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES.create
  );
}

/**
 * The field-history entries of a stream, each on its own: an unpaired audit
 * entry as it is, and the audit entry an activity row carries
 * ({@link fieldHistoryOf}). The 变更 chip and the panel's `changes_only`
 * show these (objectstack#30074 ruling C; objectstack#30122).
 */
export function fieldHistoryEntriesOf(items: readonly FeedItem[]): FeedItem[] {
  return items.flatMap((item) => {
    if (isFieldHistoryEntry(item)) return [item];
    const paired = fieldHistoryOf(item);
    return paired ? [paired] : [];
  });
}

/** The items a chip shows: discussion = comments; changes = field-history entries; activity = the rest. */
export function filterTimelineStream(items: readonly FeedItem[], filter: TimelineStreamFilter): FeedItem[] {
  switch (filter) {
    case 'discussion':
      return items.filter((item) => item.type === 'comment');
    case 'changes':
      return fieldHistoryEntriesOf(items);
    case 'activity':
      return items.filter((item) => item.type !== 'comment' && !isFieldHistoryEntry(item));
    default:
      return [...items];
  }
}
