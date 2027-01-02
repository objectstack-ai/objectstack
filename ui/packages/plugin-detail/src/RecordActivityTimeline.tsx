/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { cn, Button, Select, SelectTrigger, SelectValue, SelectContent, SelectItem, DataEmptyState } from '@object-ui/components';
import {
  Activity,
  Edit,
  PlusCircle,
  Trash2,
  MessageSquare,
  Calendar,
  CheckSquare,
  Zap,
  Mail,
  Phone,
  ChevronDown,
  Loader2,
  StickyNote,
  FileText,
  Share2,
  BadgeCheck,
  Lock,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import type { FeedItem, FeedItemType, FieldChangeEntry, RecordActivityComponentProps, RecordSubscription } from '@object-ui/types';
import type { FeedFilterMode } from '@objectstack/spec/data';
import { ReactionPicker } from './ReactionPicker';
import { ThreadedReplies } from './ThreadedReplies';
import { SubscriptionToggle } from './SubscriptionToggle';
import { RichTextCommentInput } from './RichTextCommentInput';
import { CommentAttachment, type Attachment } from './CommentAttachment';
import { CommentBody } from './CommentAuthorControls';
import { CommentMentionLabelsContext, commentLine, knownMentionLabels } from './comments/CommentText';
import { formatDate, getRecordDisplayName, toDisplayDate, toDisplayDay } from '@object-ui/core';
import { useDisplayLocale, useLocalization, useObjectLabel } from '@object-ui/i18n';
import { AgentRunLinkContext, useRecordContext } from '@object-ui/react';
import { useDetailTranslation } from './useDetailTranslation';
import { formatCommentTime } from './comments/commentTime';
import { CommentAuthorAvatar } from './CommentAuthorAvatar';
import { FieldChangeItem } from './FieldChangeItem';
import { PerformerPeekRow, PerformerStreamRow } from './PerformerRow';
import { useNamedCompanyChange } from './companyChange';
import { useFieldChangeWording } from './fieldChangeText';
import {
  foldFeedItems,
  readerRecordNameOf,
  withReaderRecordName,
  type CompanyChangeFact,
  type ActivityTimelineEntry,
} from './renderers/recordActivityFeed';
import { actorNamesPerformer } from './renderers/connectedAppActor';
import {
  RecordFieldHistoryContext,
  TIMELINE_STREAM_FILTERS,
  fieldHistoryEntriesOf,
  fieldHistoryOf,
  isFieldHistoryEntry,
  isRecordCreationEntry,
  isRecordRestoreEntry,
  filterTimelineStream,
  isSystemStreamEntry,
  timelineStreamFilters,
  type TimelineStreamFilter,
} from './recordTimelineStream';

/**
 * Which slice of the record feed the timeline shows.
 *
 * Re-exported from `@objectstack/spec/data`, not restated (objectui#3161,
 * objectstack#4115 ledger batch 7). It was a hand copy of the spec's four
 * members under the spec's own name — in a file that already imports
 * `FeedItemType` from the spec vocabulary two lines up, so the correct pattern
 * was sitting next to it. The copy happened to be in sync; the point is that
 * nothing made it stay so. `getFilterOptions` below renders one `<SelectItem>`
 * per member, so a member the spec adds is a filter the user cannot pick and a
 * member it retires is a dead menu entry — neither is reportable while the
 * union is written out here. (`normalizeFilterMode` already reads the spec enum
 * at RUNTIME; the type was the half still on a copy.)
 */
export type { FeedFilterMode };

export interface RecordActivityTimelineProps {
  /** Feed items to display */
  items: FeedItem[];
  /** Activity configuration from RecordActivityComponentProps */
  config?: RecordActivityComponentProps;
  /** Filter mode for the timeline */
  filterMode?: FeedFilterMode;
  /** Called when filter mode changes */
  onFilterChange?: (mode: FeedFilterMode) => void;
  /** Whether there are more items to load */
  hasMore?: boolean;
  /** Called when user wants to load more items */
  onLoadMore?: () => void | Promise<void>;
  /** Whether the feed is still being fetched. While true and nothing is on
   *  screen yet, the timeline shows a loading row instead of the empty state
   *  — "still fetching" is not "no activity" (objectui#3205). */
  loading?: boolean;
  /**
   * Called when a comment is submitted. A returned promise that REJECTS means
   * the comment was not written: the composer keeps the draft, and reporting
   * the failure is the host's job.
   */
  onAddComment?: (text: string, attachments?: Attachment[]) => void | Promise<void>;
  /**
   * Whether the feed this timeline draws can show a comment at all
   * (objectstack#34371). `false` — a `types` allow-list that leaves out
   * `comment` — withdraws the comment composer and the Comments-only filter, so
   * the timeline never offers a post it would then filter out of view. Absent
   * means `true`.
   */
  commentsShown?: boolean;
  /** Called when a reply is submitted — a rejection keeps the reply draft, as above. */
  onAddReply?: (parentId: string | number, text: string) => void | Promise<void>;
  /** Called when user toggles a reaction */
  onToggleReaction?: (itemId: string | number, emoji: string) => void | Promise<void>;
  /**
   * Stores a new text for a comment the viewer wrote (objectui#12268). Offered
   * on a `comment` row, or a reply, whose `authoredByViewer` the host set; the
   * timeline never decides authorship itself. A rejection means the edit was
   * not stored: the editor keeps the draft, and reporting why is the host's job.
   */
  onEditComment?: (itemId: string | number, text: string) => void | Promise<void>;
  /**
   * Deletes a comment the viewer wrote (objectui#12268), offered on the same
   * rows. The host asks for confirmation first; a rejection means nothing was
   * deleted.
   */
  onDeleteComment?: (itemId: string | number) => void | Promise<void>;
  /** Subscription state */
  subscription?: RecordSubscription;
  /** Called when user toggles subscription */
  onToggleSubscription?: (subscribed: boolean) => void | Promise<void>;
  /** When true, collapse to only the comment input when there are no items */
  collapseWhenEmpty?: boolean;
  /** Optional list of mention suggestions for the rich comment input. */
  mentionSuggestions?: Array<{ id: string; label: string; avatarUrl?: string }>;
  /** Called on the comment input's focus, for the host to read {@link mentionSuggestions} (objectstack#28470). */
  onMentionSuggestionsWanted?: () => void;
  /** Optional uploader for comment attachments. When provided, the composer
   *  exposes a drag-and-drop file panel. */
  onUploadAttachments?: (files: FileList) => Promise<Attachment[]>;
  /** Override the panel title (defaults to t('detail.activity')). It is both
   *  the visible heading's title and the panel landmark's accessible name
   *  (objectui#9998). */
  titleLabel?: string;
  /** Override the empty state copy (defaults to t('detail.noActivity')) */
  emptyLabel?: string;
  /**
   * The feed's activity read was REFUSED (401 / 403, or a permission
   * envelope). The timeline then says the reader may not see the activity,
   * instead of claiming there is none (objectui#11195). The host that owns the
   * read decides this; the timeline never guesses it.
   */
  activityDenied?: boolean;
  /** The same, for the feed's comment read. */
  commentsDenied?: boolean;
  /**
   * The feed's activity read FAILED: a 5xx or a network failure, not a
   * refusal (objectstack#29188). The timeline then says the activity could
   * not be loaded, with a Retry, instead of claiming there is none. The host
   * that owns the read decides this.
   */
  activityFailed?: boolean;
  /** The same, for the feed's comment read. */
  commentsFailed?: boolean;
  /** Read the failed feed reads again; the load-failure notice's Retry calls it. */
  onRetryFeed?: () => void;
  /**
   * objectstack#27055, Target 3 — `stream` is the record page's 动态 stream
   * in full (the 动态 tab): the filter chips 全部 / 事件 / 讨论 / 变更 on the
   * title row instead of the dropdown, system entries (field changes, system
   * events) as one compact muted line each, and paging at the foot.
   * objectstack#27524, Target 5 — `peek` is the body of the 动态 panel, the
   * first panel of the right column: a one-line composer that opens the full
   * one when pressed, the entries it is handed as one line each, and
   * 「查看全部 N 条 →」 (`onViewAll`); no chips, no title — the panel draws
   * the header. `panel` (the default) is the block as it has always been.
   */
  variant?: 'panel' | 'stream' | 'peek';
  /** The stream's chip (controlled); `all` when absent. */
  streamFilter?: TimelineStreamFilter;
  /** The chips the stream offers, in order; all four when absent (objectstack#30074). */
  streamFilters?: readonly TimelineStreamFilter[];
  onStreamFilterChange?: (filter: TimelineStreamFilter) => void;
  /**
   * How many entries the whole stream holds, for the peek's 「查看全部 N 条 →」
   * and the stream's heading. `null`: not known yet, so the heading names no
   * number (objectstack#48524). Absent: the entries handed over are counted.
   */
  totalCount?: number | null;
  /** The peek's 「查看全部 N 条 →」: open the 动态 tab. Absent: not drawn. */
  onViewAll?: () => void;
  /**
   * The stream's 「看审批」 on an approval entry: open the record's approvals.
   * Absent: the entry is its one line with no link.
   */
  onViewApprovals?: () => void;
  className?: string;
}

/** The stream chips' copy (objectstack#27055): 全部 / 事件 / 讨论 / 变更. */
/** A comment's avatar cell: the author's 20 px avatar, centred on its first line. */
const COMMENT_AVATAR_CELL = 'shrink-0 flex h-[30px] w-5 items-center justify-center';
/** A comment's header line: who, then when, 30 px tall, wrapping between pieces. */
const STREAM_COMMENT_HEADER = 'flex min-h-[30px] flex-wrap items-center gap-x-2 text-sm';
/**
 * A comment's actions, drawn on hover or keyboard focus within its row, and
 * always on a touch screen, which has no hover.
 */
const ROW_ACTIONS_REVEAL =
  'opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100';

const STREAM_FILTER_KEYS: Record<TimelineStreamFilter, { key: string; fallback: string }> = {
  all: { key: 'detail.streamAll', fallback: 'All' },
  activity: { key: 'detail.streamActivity', fallback: 'Events' },
  discussion: { key: 'detail.streamDiscussion', fallback: 'Discussion' },
  changes: { key: 'detail.streamChanges', fallback: 'Changes' },
};

// Total over `FeedItemType`, so a feed kind the spec adds cannot reach the
// timeline without an icon (objectstack#4115): the six entries
// below `call` were missing for as long as the local union was a 7-member
// hand copy of the spec's 13.
const FEED_TYPE_ICONS: Record<FeedItemType, React.ElementType> = {
  comment: MessageSquare,
  field_change: Edit,
  task: CheckSquare,
  event: Calendar,
  system: Zap,
  email: Mail,
  call: Phone,
  note: StickyNote,
  file: FileText,
  sharing: Share2,
  record_create: PlusCircle,
  record_delete: Trash2,
  approval: BadgeCheck,
};

/**
 * Whether a stream entry is one person's field change, the kind
 * {@link foldStreamChanges} folds: an audit entry or an `updated` activity
 * row, not a milestone (`activityKind`), not a reply and not one served
 * without its details (`detailsWithheld`). The audit entry of
 * the record's creation is not an edit: it stands as its own row, so a fold
 * counts the edits alone, under 全部 and 变更 alike (objectstack#35788).
 */
function isStreamFieldChange(item: FeedItem): boolean {
  return (
    item.type === 'field_change'
    && ((isFieldHistoryEntry(item) && !isRecordCreationEntry(item)) || item.activityType === 'updated')
    && item.activityKind === undefined
    && !item.parentId
    // An entry served without its details names no field: it stands alone.
    && !item.detailsWithheld
  );
}

/** The key of the calendar day a `toDisplayDay` value names (`YYYY-M-D`). */
function keyOfDay(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/**
 * The calendar day an entry was written on, in `timeZone` (the display zone
 * when absent), or '' when unparseable.
 */
function dayKeyOf(createdAt: string | undefined, timeZone?: string): string {
  const date = createdAt ? toDisplayDate(createdAt) : null;
  return !date || Number.isNaN(date.getTime()) ? '' : keyOfDay(toDisplayDay(date, timeZone));
}

/**
 * The stream's display grouping: consecutive field changes by one person
 * (the same `actorId` and display name) on one day become ONE fold row, which
 * expands to each change. Every entry stays in the stream, in order; nothing
 * is merged in the data. A run of one is an ordinary row. The day is the one
 * in `timeZone`, the display zone when absent.
 */
export function foldStreamChanges(items: readonly FeedItem[], timeZone?: string): ActivityTimelineEntry[] {
  const entries: ActivityTimelineEntry[] = [];
  let run: FeedItem[] = [];
  const flush = () => {
    if (run.length > 1) entries.push({ kind: 'fold', id: `fold:${String(run[0].id)}`, items: run });
    else if (run.length === 1) entries.push({ kind: 'item', item: run[0] });
    run = [];
  };
  for (const item of items) {
    if (!isStreamFieldChange(item)) {
      flush();
      entries.push({ kind: 'item', item });
      continue;
    }
    const prev = run[run.length - 1];
    if (
      prev
      && ((prev.actorId ?? null) !== (item.actorId ?? null)
        || prev.actor !== item.actor
        || dayKeyOf(prev.createdAt, timeZone) !== dayKeyOf(item.createdAt, timeZone))
    ) {
      flush();
    }
    run.push(item);
  }
  flush();
  return entries;
}

/** The fields a stream field change names: its own list, its changes, or its paired audit entry's. */
function streamChangedFieldsOf(item: FeedItem): string[] {
  if (item.changedFields && item.changedFields.length > 0) return item.changedFields;
  const changes = fieldHistoryOf(item)?.fieldChanges ?? item.fieldChanges ?? [];
  return changes.map((change) => change.field);
}

/**
 * The changed fields an entry draws one line each for, under its row
 * (objectstack#36290): its own changes (an activity row's served change code,
 * or an audit entry's), else those of the audit entry paired onto it. `null`
 * for an entry with none, and for the record's creation, which stays one row
 * with its values beside the summary. Only what the server served is here:
 * a field the reader may not read has no change in the list, so it draws no
 * line.
 */
export function fieldChangeLinesOf(item: FeedItem): readonly FieldChangeEntry[] | null {
  if (isRecordCreationEntry(item)) return null;
  if (item.fieldChanges && item.fieldChanges.length > 0) return item.fieldChanges;
  const paired = fieldHistoryOf(item);
  if (paired && !isRecordCreationEntry(paired) && paired.fieldChanges && paired.fieldChanges.length > 0) {
    return paired.fieldChanges;
  }
  return null;
}

/**
 * The dropdown's options, given whether the record's field history is shown
 * (`RecordFieldHistoryContext`): `changes_only` is offered exactly when the
 * stream offers its 变更 chip — the one rule, `timelineStreamFilters`
 * (objectstack#30074, objectstack#30344). `comments_only` is offered exactly
 * when the feed can show a comment (`commentsShown`, objectstack#34371).
 */
function getFilterOptions(
  t: (key: string) => string,
  fieldHistory: boolean,
  commentsShown: boolean,
): { value: FeedFilterMode; label: string }[] {
  const changesOffered = timelineStreamFilters(fieldHistory).includes('changes');
  return [
    { value: 'all', label: t('detail.allActivity') },
    // A feed that cannot show a comment offers no filter for them (objectstack#34371).
    ...(commentsShown ? [{ value: 'comments_only' as const, label: t('detail.commentsOnly') }] : []),
    ...(changesOffered ? [{ value: 'changes_only' as const, label: t('detail.fieldChangesFilter') }] : []),
    { value: 'tasks_only', label: t('detail.tasksOnly') },
  ];
}

/**
 * Whether a feed row can store a reaction (objectui#11035).
 *
 * A reaction is stored in `sys_comment.reactions`, and `comment` is the one feed
 * kind built from a `sys_comment` row (the record page's `sys_comment` read and
 * the rows its composer adds). Every other kind comes from a source with no
 * reaction store: a `sys_activity` row reaches the feed through
 * `activityRowToFeedItem`, whose kinds never include `comment`. So only a
 * comment row offers the reaction control. Before this gate an activity row's
 * Add reaction handed the host the activity's id, and the record page wrote
 * `sys_comment` by it. Reactions a host hands on any other row still show, as
 * chips that cannot be clicked. Pinned by
 * `RecordActivityTimeline.reactionsCommentRowsOnly-11035.test.tsx`.
 */
function canStoreReaction(item: FeedItem): boolean {
  return item.type === 'comment';
}

/**
 * Whether a feed row can take a reply (objectui#12144).
 *
 * A reply is a `sys_comment` row whose `parent_id` names the comment it
 * answers, so only a `comment` row offers the reply input. A row read from
 * `sys_activity` offers none: a reply there would store a comment whose parent
 * is an activity, which no read shows under it. Same reasoning as
 * {@link canStoreReaction}.
 */
function canTakeReply(item: FeedItem): boolean {
  return item.type === 'comment';
}

/** The reply list a row shows while its `replyCount` is zero (objectui#12144). */
const NO_REPLIES: FeedItem[] = [];

function filterItems(items: FeedItem[], mode: FeedFilterMode): FeedItem[] {
  switch (mode) {
    case 'comments_only':
      return items.filter((i) => i.type === 'comment');
    // The stream's 变更 rule (objectstack#30074, ruling C): the audit's field
    // changes only, so the panel and the stream agree on what a change is.
    case 'changes_only':
      return fieldHistoryEntriesOf(items);
    case 'tasks_only':
      return items.filter((i) => i.type === 'task');
    default:
      return items;
  }
}

/** The distinct changed fields of a run, in first-seen order. */
function changedFieldsOf(items: readonly FeedItem[]): string[] {
  const seen = new Set<string>();
  for (const item of items) {
    for (const field of item.changedFields ?? []) seen.add(field);
  }
  return Array.from(seen);
}

/** How many field labels a folded row names before it says "+N". */
const FOLD_FIELDS_SHOWN = 3;

/**
 * RecordActivityTimeline — Unified timeline renderer for Airtable-style activity feeds.
 *
 * Renders different feed item types (comment, field_change, task, event, system, etc.)
 * in a unified timeline. Supports filtering, pagination, reactions, and threading.
 *
 * Aligned with @objectstack/spec RecordActivityProps.
 */
export const RecordActivityTimeline: React.FC<RecordActivityTimelineProps> = ({
  items: handedItems,
  config,
  filterMode: controlledFilter,
  onFilterChange,
  hasMore = false,
  onLoadMore,
  loading = false,
  onAddComment,
  commentsShown = true,
  onAddReply,
  onToggleReaction,
  onEditComment,
  onDeleteComment,
  subscription,
  onToggleSubscription,
  collapseWhenEmpty = false,
  mentionSuggestions,
  onMentionSuggestionsWanted,
  onUploadAttachments,
  titleLabel,
  emptyLabel,
  activityDenied = false,
  commentsDenied = false,
  activityFailed = false,
  commentsFailed = false,
  onRetryFeed,
  variant = 'panel',
  streamFilter = 'all',
  streamFilters = TIMELINE_STREAM_FILTERS,
  onStreamFilterChange,
  totalCount,
  onViewAll,
  onViewApprovals,
  className,
}) => {
  const isPeek = variant === 'peek';
  const isStream = variant === 'stream' || isPeek;
  const { t } = useDetailTranslation();
  // The BCP-47 tag the absolute-date tail formats with (objectui#9786).
  const displayLocale = useDisplayLocale();
  // The display zone, read here so the folded days regroup when it arrives.
  const { timezone } = useLocalization();
  const [internalFilter, setInternalFilter] = React.useState<FeedFilterMode>('all');
  const [commentText, setCommentText] = React.useState('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [isLoadingMore, setIsLoadingMore] = React.useState(false);
  const [pendingAttachments, setPendingAttachments] = React.useState<Attachment[]>([]);
  const [isUploading, setIsUploading] = React.useState(false);
  // The peek's composer is one line until the reader presses it.
  const [composerOpen, setComposerOpen] = React.useState(false);
  // ONE value for the visible heading's title AND the landmark's name — see the
  // `<section>` below (objectui#9998).
  const title = titleLabel ?? t('detail.activity');

  // The page's record (`RecordContextProvider`): its object schema labels a
  // changed field below, and its name is the one the summaries say.
  const recordContext = useRecordContext();
  // Where an AI employee run opens, for this reader (objectstack#41776).
  const agentRunLink = React.useContext(AgentRunLinkContext);
  // objectstack#29962 — an activity summary names the record as its WRITER
  // read it, stored when the write happened. For an object whose name field is
  // a formula (`label(record.FIELD)`) that is the writer's language, so each
  // row of this record names it as this reader reads it: the H1's name. Every
  // place below that draws a summary reads these items.
  const readerName = readerRecordNameOf(recordContext?.objectSchema, recordContext?.data, recordContext?.recordId);
  const readerRecordId = readerName?.recordId;
  const readerRecordName = readerName?.name;
  // objectstack#44086 — a move to another company carries both by id; the line
  // is drawn once this reader's names for them are read.
  const companyChanges = handedItems.flatMap((item) => (item as CompanyChangeFact).companyChange ?? []);
  const namedCompanyChange = useNamedCompanyChange(recordContext?.dataSource, companyChanges);
  const items = React.useMemo(
    () =>
      withReaderRecordName(
        handedItems,
        readerRecordId !== undefined && readerRecordName !== undefined
          ? { recordId: readerRecordId, name: readerRecordName }
          : null,
      ).map((item) => {
        const { companyChange } = item as CompanyChangeFact;
        const named = companyChange && namedCompanyChange(companyChange);
        return named ? { ...item, fieldChanges: [...(item.fieldChanges ?? []), named] } : item;
      }),
    [handedItems, readerRecordId, readerRecordName, namedCompanyChange],
  );
  // The people a comment here may name whole (objectstack#43734).
  const mentionLabels = React.useMemo(() => knownMentionLabels(mentionSuggestions, items), [mentionSuggestions, items]);

  // objectui#11195: which of the feed's reads the server REFUSED, one line per
  // refused source. It renders in place of the empty state when there are no
  // rows, and above the rows when there are some. Visually distinct from the
  // empty state on purpose: a lock and a left-aligned sentence, not the
  // centred inbox glyph `DataEmptyState` draws.
  const deniedNotice =
    activityDenied || commentsDenied ? (
      <div
        role="status"
        data-testid="activity-access-denied"
        className="flex flex-col gap-2 py-4 text-sm text-muted-foreground"
      >
        {activityDenied && (
          <p data-denied-source="activity" className="flex items-center gap-2">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('detail.activityAccessDenied')}</span>
          </p>
        )}
        {commentsDenied && (
          <p data-denied-source="comments" className="flex items-center gap-2">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('detail.commentsAccessDenied')}</span>
          </p>
        )}
      </div>
    ) : null;

  // objectstack#29188: which of the feed's reads FAILED (a 5xx or a network
  // failure), one line per failed source, and a Retry when the host offers
  // one. Placed where the refusal notice is: in place of the empty state with
  // no rows, above the rows with some. A failed read is not "nothing here",
  // and only the i18n sentence is rendered: no status code, no server text.
  const failedNotice =
    activityFailed || commentsFailed ? (
      <div
        role="alert"
        data-testid="activity-load-failed"
        className="flex flex-col items-start gap-2 py-4 text-sm text-muted-foreground"
      >
        {activityFailed && (
          <p data-failed-source="activity" className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('detail.activityLoadFailed')}</span>
          </p>
        )}
        {commentsFailed && (
          <p data-failed-source="comments" className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('detail.commentsLoadFailed')}</span>
          </p>
        )}
        {onRetryFeed && (
          <Button type="button" variant="outline" size="sm" onClick={onRetryFeed} disabled={loading} data-feed-retry="">
            <RefreshCw className="me-1 h-4 w-4" aria-hidden="true" />
            {t('detail.retryLoadFeed')}
          </Button>
        )}
      </div>
    ) : null;
  // A read that did not answer, refused or failed: the rows on screen (if
  // any) are not the whole story, and the count is unknown.
  const readUnanswered = activityDenied || commentsDenied || activityFailed || commentsFailed;
  const readNotice = readUnanswered ? (
    <>
      {deniedNotice}
      {failedNotice}
    </>
  ) : null;

  // A filter the dropdown does not offer filters nothing: it reads as `all`,
  // as the stream's chips do.
  const filterOptions = getFilterOptions(t, React.useContext(RecordFieldHistoryContext), commentsShown);
  const chosenFilter = controlledFilter ?? internalFilter;
  const activeFilter: FeedFilterMode = filterOptions.some((opt) => opt.value === chosenFilter) ? chosenFilter : 'all';
  const showFilter = config?.showFilterToggle !== false;
  const showCommentInput = config?.showCommentInput !== false && !!onAddComment && commentsShown;
  const enableReactions = config?.enableReactions ?? false;
  const enableThreading = config?.enableThreading ?? false;
  const showSubscription = config?.showSubscriptionToggle ?? false;

  const filtered = React.useMemo(
    () => (isStream ? filterTimelineStream(items, streamFilter) : filterItems(items, activeFilter)),
    [items, activeFilter, isStream, streamFilter],
  );
  // The stream's heading names the host's count, as its tab does: the entries
  // here are the first page of them (objectstack#48524).
  const headingCount = isStream && totalCount !== undefined ? totalCount : filtered.length;

  // Group replies by parentId.
  //
  // A reply nests under its parent only when the feed holds that parent. One
  // whose `parentId` names no item here is a row of its own, in its place
  // (objectui#12268): its parent was deleted (the server keeps the replies),
  // or it lies before the current page and "Load more" has not brought it in.
  // Before, such a reply was dropped from the roots and nested under nothing,
  // so deleting a comment hid every reply to it, another member's included.
  // "Holds" is decided on `items`, by the identity the nesting below keys on
  // (a `Map` key, SameValueZero). Who may delete what is not decided here:
  // the server stays the authority, and the client cascades nothing.
  const rootItems = React.useMemo(() => {
    if (!enableThreading) return filtered;
    const held = new Set<string | number>(items.map((i) => i.id));
    return filtered.filter((i) => !i.parentId || !held.has(i.parentId));
  }, [filtered, items, enableThreading]);

  const repliesByParent = React.useMemo(() => {
    if (!enableThreading) return new Map<string | number, FeedItem[]>();
    const map = new Map<string | number, FeedItem[]>();
    for (const item of filtered) {
      if (item.parentId) {
        const existing = map.get(item.parentId) ?? [];
        existing.push(item);
        map.set(item.parentId, existing);
      }
    }
    return map;
  }, [filtered, enableThreading]);

  // Runs of consecutive updates by one actor, folded into one row each
  // (objectstack#25959). Folded at render from the rows the reader sees; the
  // feed itself keeps every entry.
  // The stream folds a run of one person's field changes on one day into one
  // expandable row ({@link foldStreamChanges}): display grouping only.
  const timelineEntries = React.useMemo(
    (): ActivityTimelineEntry[] => (isStream ? foldStreamChanges(rootItems, timezone) : foldFeedItems(rootItems)),
    [rootItems, isStream, timezone],
  );
  // Which folded rows the reader has expanded, by the fold's id.
  const [expandedFolds, setExpandedFolds] = React.useState<ReadonlySet<string>>(() => new Set());
  const toggleFold = React.useCallback((id: string) => {
    setExpandedFolds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  // Which comments the reader opened the reply input under, by the comment's id.
  const [openReplies, setOpenReplies] = React.useState<ReadonlySet<string | number>>(() => new Set());
  const toggleReply = React.useCallback((id: string | number) => {
    setOpenReplies((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // A changed field's label and each side of it as this reader reads it, from
  // the object schema the page has (`RecordContextProvider`); the machine name
  // and the served text otherwise. One wording with a field's change-history
  // card (`useFieldChangeWording`).
  const { labelOfField, changeSideText, changeLineText } = useFieldChangeWording(
    recordContext?.objectName,
    recordContext?.objectSchema,
  );

  const handleFilterChange = React.useCallback(
    (mode: FeedFilterMode) => {
      if (onFilterChange) {
        onFilterChange(mode);
      } else {
        setInternalFilter(mode);
      }
    },
    [onFilterChange],
  );

  const handleAddComment = React.useCallback(async () => {
    const text = commentText.trim();
    if (!onAddComment) return;
    // Allow attachment-only comments when at least one file is attached.
    if (!text && pendingAttachments.length === 0) return;
    setIsSubmitting(true);
    try {
      await onAddComment(
        text,
        pendingAttachments.length > 0 ? pendingAttachments : undefined,
      );
      setCommentText('');
      setPendingAttachments([]);
      setComposerOpen(false);
    } catch {
      // A rejection means the comment was NOT written (objectui#10899). The
      // host reports why; the composer's part is to keep the draft and its
      // attachments so the user can retry without retyping.
    } finally {
      setIsSubmitting(false);
    }
  }, [commentText, pendingAttachments, onAddComment]);

  const handleUpload = React.useCallback(
    async (files: FileList) => {
      if (!onUploadAttachments || files.length === 0) return;
      setIsUploading(true);
      try {
        const uploaded = await onUploadAttachments(files);
        if (Array.isArray(uploaded) && uploaded.length > 0) {
          setPendingAttachments((prev) => [...prev, ...uploaded]);
        }
      } finally {
        setIsUploading(false);
      }
    },
    [onUploadAttachments],
  );

  const handleRemoveAttachment = React.useCallback((id: string) => {
    setPendingAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const handleLoadMore = React.useCallback(async () => {
    if (!onLoadMore) return;
    setIsLoadingMore(true);
    try {
      await onLoadMore();
    } finally {
      setIsLoadingMore(false);
    }
  }, [onLoadMore]);

  // One feed item's row. A folded run renders each of its entries with this
  // same function when expanded (objectstack#25959).
  // objectstack#27055 — a system entry of the stream: ONE muted line, the
  // change itself, then who and when. 「状态 新建 → 已联系 · Dev Admin · 昨天」.
  // Each change reads as its line under a row does (objectstack#36290): the
  // same label, the same sides, the same word for empty.
  const changesText = (item: FeedItem): string => (item.fieldChanges ?? []).map((change) => changeLineText(change)).join('; ');
  // The record's restore from the recycle bin (objectstack#48103), in the
  // words the restore itself was confirmed with. The ledger row names no
  // record: it is the page's, named as this reader is served it.
  const { objectLabel } = useObjectLabel();
  const restoredText = (): string => {
    const schema = recordContext?.objectSchema as { label?: string } | undefined;
    const object = recordContext?.objectName ?? '';
    const label = objectLabel({ name: object, label: schema?.label ?? object });
    const record = recordContext?.data as Record<string, unknown> | undefined;
    const name = record ? getRecordDisplayName(schema, record, { fallback: '' }) : '';
    return name && name !== `Record #${recordContext?.recordId}`
      ? t('objectActions.restoredNamed', { label, name, defaultValue: `${label} "${name}" restored` })
      : t('objectActions.restoreSuccess', { label, defaultValue: `${label} restored` });
  };
  // An activity row paired with its audit entry (objectstack#30122) reads as
  // its own summary; the before and after values sit on the same row.
  const systemLineText = (item: FeedItem): string => {
    if (isRecordRestoreEntry(item)) return restoredText();
    const changes = fieldHistoryOf(item) ? '' : changesText(item);
    return changes
      ? changes
      // A record write served without its recorded details: say so, never
      // a guessed "updated" (`detailsWithheld`, set by the mappers).
      : item.detailsWithheld
        ? t('common.detailsNotShown')
      : item.body && item.body.trim()
        ? item.body
        : item.changedFields && item.changedFields.length > 0
          ? t('detail.foldedUpdates', {
              fields: item.changedFields.map(labelOfField).join(t('validation.formInvalidJoiner')),
            })
          : t('detail.activityUpdated');
  };
  // The stream's dense row (the record page's 动态 tab): a small icon, who,
  // what, and the time at the right, on ONE 30 px line. The what truncates
  // (its whole text is the row's title) and the time never breaks
  // (objectstack#34614), so a narrow drawer keeps one line per entry.
  // Who acted, capped at 40% of the line. A line that names a performer beside
  // the person (a connected application, an AI employee) is not cut: its row is
  // `./PerformerRow`'s, which gives the actor a line of its own past that cap.
  const actorCell = (item: FeedItem, className: string, marker: string): React.ReactNode => (
    <span className={cn('max-w-[40%] shrink-0 truncate', className)} {...{ [marker]: '' }}>
      {item.actor}
    </span>
  );
  // An AI employee's run, drawn after the actor as its own piece
  // (objectstack#41776), a link where the host offers one.
  const runCell = (item: FeedItem, className: string): React.ReactNode =>
    item.agentRun ? (
      <span className={cn('max-w-[80%] shrink-0 truncate whitespace-nowrap', className)} data-stream-agent-run="">
        {'· '}
        {agentRunLink?.(item.agentRun, item.agentRun.runText) ?? item.agentRun.runText}
      </span>
    ) : null;
  const streamRow = (
    item: FeedItem,
    Icon: React.ElementType,
    what: React.ReactNode,
    whatTitle: string,
    extra?: React.ReactNode,
    rowProps?: Record<string, string>,
    below?: React.ReactNode,
  ): React.ReactNode => {
    const when = formatCommentTime(item.createdAt, t, displayLocale);
    const lineProps = {
      title: `${item.actor} · ${whatTitle} · ${when}`,
      ...(below ? { 'data-stream-line': '' } : { 'data-stream-row': '', ...rowProps }),
    };
    const icon = <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />;
    const rest = (
      <>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{what}</span>
        {/* Reactions a non-comment row carries stay readable, as chips that
            cannot be toggled: only a comment can store one (objectui#11035). */}
        {enableReactions && item.reactions && item.reactions.length > 0 && (
          <ReactionPicker reactions={item.reactions} className="shrink-0" />
        )}
        {extra}
        <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground tabular-nums" data-stream-when="">
          {when}
        </span>
      </>
    );
    const line = actorNamesPerformer(item) ? (
      <PerformerStreamRow
        key={item.id}
        icon={icon}
        item={item}
        run={runCell(item, 'font-medium text-foreground')}
        rowProps={lineProps}
      >
        {rest}
      </PerformerStreamRow>
    ) : (
      <div key={item.id} className="flex min-h-[30px] items-center gap-2 text-sm leading-[18px]" {...lineProps}>
        {icon}
        {actorCell(item, 'font-medium text-foreground', 'data-stream-actor')}
        {rest}
      </div>
    );
    if (!below) return line;
    // The row is its line and what sits under it: the row's markers go on the
    // whole, so a reader of the row reads both.
    return (
      <div key={item.id} data-stream-row="" {...rowProps}>
        {line}
        {below}
      </div>
    );
  };
  // One line per changed field under the entry's row (objectstack#36290):
  // `Label: old → new`, an empty side as the pack's word for empty, each side
  // cut to the line with a control that shows it in full. Indented to the
  // row's text, past its icon.
  const renderFieldChangeLines = (changes: readonly FieldChangeEntry[]): React.ReactNode => (
    <ul className="flex flex-col gap-0.5 pb-1 ps-[22px]" data-stream-field-changes="">
      {changes.map((change, index) => (
        <li key={`${change.field}:${index}`} className="min-w-0" data-stream-field-change="">
          <FieldChangeItem
            change={change}
            label={t('detail.fieldChangeLabel', { field: change.fieldLabel || labelOfField(change.field) })}
            oldText={changeSideText(change, 'old')}
            newText={changeSideText(change, 'new')}
            emptyLabel={t('detail.fieldChangeEmpty')}
            expandLabel={t('detail.fieldChangeExpand')}
            collapseLabel={t('detail.fieldChangeCollapse')}
          />
        </li>
      ))}
    </ul>
  );
  const renderSystemLine = (item: FeedItem): React.ReactNode => {
    const Icon = FEED_TYPE_ICONS[item.type] || Zap;
    const lines = fieldChangeLinesOf(item);
    if (lines) {
      // The values are the lines under the row. An entry whose own changes
      // they are names the fields it changed (its stored summary would say the
      // lines again); an activity row carrying its paired audit entry keeps its
      // own summary.
      const what = lines === item.fieldChanges
        ? t('detail.foldedUpdates', {
            fields: Array.from(new Set(lines.map((change) => change.fieldLabel || labelOfField(change.field)))).join(
              t('validation.formInvalidJoiner'),
            ),
          })
        : systemLineText(item);
      return streamRow(
        item,
        Icon,
        <span className="text-foreground/80" data-stream-change="">{what}</span>,
        what,
        undefined,
        { 'data-stream-system-row': '' },
        renderFieldChangeLines(lines),
      );
    }
    const what = systemLineText(item);
    const paired = fieldHistoryOf(item);
    // The paired audit entry's values were not served: the row says so where
    // its before and after values would sit.
    const diff = paired ? (paired.detailsWithheld ? t('common.detailsNotShown') : changesText(paired)) : '';
    return streamRow(
      item,
      Icon,
      <>
        <span className="text-foreground/80" data-stream-change="">{what}</span>
        {paired && (
          <>
            <span aria-hidden>{' · '}</span>
            <span data-stream-change-diff="">{diff}</span>
          </>
        )}
      </>,
      diff ? `${what} · ${diff}` : what,
      undefined,
      { 'data-stream-system-row': '' },
    );
  };
  // An approval entry is one line; its progress lives on the approvals tab,
  // which 「看审批」 opens (the epic's direction: no approval detail here).
  const renderApprovalLine = (item: FeedItem): React.ReactNode => {
    const what = (item.body ?? '').replace(/\s+/g, ' ').trim() || t('detail.activityUpdated');
    return streamRow(
      item,
      FEED_TYPE_ICONS.approval,
      what,
      what,
      onViewApprovals ? (
        <button
          type="button"
          className="shrink-0 text-xs text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={onViewApprovals}
          data-stream-view-approval=""
        >
          {t('detail.viewApproval', { defaultValue: 'View approval' })}
        </button>
      ) : undefined,
      { 'data-stream-approval-row': '' },
    );
  };

  const renderItem = (item: FeedItem): React.ReactNode => {
    if (isSystemStreamEntry(item)) return renderSystemLine(item);
    if (item.type === 'approval') return renderApprovalLine(item);
    const Icon = FEED_TYPE_ICONS[item.type] || Zap;
    // Every entry but a comment is its one line: what it says, and a link to
    // its source record where it has one (ADR-0052 ActivityPointer).
    if (item.type !== 'comment') {
      const what = (item.body ?? '').replace(/\s+/g, ' ').trim() || t('detail.activityUpdated');
      return streamRow(
        item,
        Icon,
        what,
        what,
        item.sourceObject && item.sourceId != null ? (
          <a
            href={`/objects/${item.sourceObject}/${item.sourceId}`}
            className="shrink-0 text-xs text-primary hover:underline"
            data-testid="activity-source-link"
          >
            {t('detail.viewSource')}
          </a>
        ) : undefined,
      );
    }
    // Threading (objectui#12144). The reply LIST shows only under a
    // `replyCount` above zero, the one threading gate: the host that read the
    // rows sets it. The reply INPUT does not wait for a first reply: a comment
    // offers it wherever the host hands over `onAddReply`, behind 「回复」.
    const replies =
      (item.replyCount ?? 0) > 0 ? (repliesByParent.get(item.id) ?? NO_REPLIES) : NO_REPLIES;
    const offersReply = !!onAddReply && canTakeReply(item);
    const replyOpen = offersReply && openReplies.has(item.id);
    // Undefined on a row that cannot store a reaction: no Add reaction button,
    // and its chips render disabled (objectui#11035).
    const toggleReaction =
      enableReactions && onToggleReaction && canStoreReaction(item)
        ? (emoji: string) => onToggleReaction(item.id, emoji)
        : undefined;

    // A comment is the row with what they wrote under it: the author avatar, who
    // and when on one 30 px line, the comment, and the row's actions (react,
    // reply, the author's edit and delete) revealed on hover or focus.
    return (
      <div key={item.id} className="group" data-stream-comment-row="">
        <div className="relative flex gap-2">
          {/* The author's 20 px avatar, or their initials (objectstack#36070),
              centred on the 30 px header line. */}
          <div className={COMMENT_AVATAR_CELL}>
            <CommentAuthorAvatar name={item.actor} avatarUrl={item.actorAvatarUrl} />
          </div>
          {/* Content: 13 px on a 20 px line, so the comment is one line under the row */}
          <div className="flex-1 min-w-0 text-sm leading-5">
            {/* The row wraps between its pieces and the time is one
                unbreakable piece (objectstack#34614): in a narrow drawer the
                time moves to the next line instead of breaking per word. */}
            <div className={STREAM_COMMENT_HEADER}>
              <span className="text-sm font-medium">{item.actor}</span>
              {item.source && (
                <span className="text-xs text-muted-foreground">
                  {t('detail.via', { source: item.source })}
                </span>
              )}
              {item.edited && (
                <span className="text-xs text-muted-foreground italic">{t('detail.edited')}</span>
              )}
              {item.pinned && (
                <span className="text-xs text-amber-600">📌 {t('detail.pinned')}</span>
              )}
              {/* The time sits on the right like every other row; the hover
                  actions come in just before it. */}
              <span className="ms-auto flex items-center gap-2">
                {(toggleReaction && (!item.reactions || item.reactions.length === 0)) || offersReply ? (
                  <span className={cn('flex items-center gap-1', ROW_ACTIONS_REVEAL)}>
                    {toggleReaction && (!item.reactions || item.reactions.length === 0) && (
                      <ReactionPicker reactions={[]} onToggleReaction={toggleReaction} />
                    )}
                    {offersReply && (
                      <button
                        type="button"
                        className="h-6 rounded-sm px-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-expanded={replyOpen}
                        onClick={() => toggleReply(item.id)}
                        data-feed-reply-toggle=""
                      >
                        {t('detail.replyToComment', { defaultValue: 'Reply' })}
                      </button>
                    )}
                  </span>
                ) : null}
                <span className="text-xs text-muted-foreground whitespace-nowrap" data-feed-when="">
                  {formatCommentTime(item.createdAt, t, displayLocale)}
                </span>
              </span>
            </div>

            {/* Body text, and the author's Edit and Delete on their own
                comment (objectui#12268). The host decides whose
                comment it is (`authoredByViewer`) and hands each
                handler over under the caller's grant; a row that
                offers neither renders the comment alone.
                The body is what the author wrote, so it reads in the
                foreground colour; the muted grey belongs to the meta line
                above it (objectstack#27520 row 14). */}
            <CommentBody
              item={item}
              onEditComment={onEditComment}
              onDeleteComment={onDeleteComment}
              bodyClassName="inline text-sm leading-5 whitespace-pre-wrap break-words text-foreground"
              controlsClassName={cn('ms-1 inline-flex h-5 items-center gap-0.5 align-top [&_button]:h-5 [&_button]:w-5', ROW_ACTIONS_REVEAL)}
            />

            {/* Drill to source rich entity (ADR-0052 ActivityPointer) */}
            {item.sourceObject && item.sourceId != null && (
              <a
                href={`/objects/${item.sourceObject}/${item.sourceId}`}
                className="ms-2 inline-flex items-center gap-1 text-xs text-primary hover:underline"
                data-testid="activity-source-link"
              >
                {t('detail.viewSource')}
                <span aria-hidden className="rtl:-scale-x-100">→</span>
              </a>
            )}

            {/* Reactions */}
            {enableReactions && item.reactions && item.reactions.length > 0 && (
              <div className="mt-1">
                <ReactionPicker reactions={item.reactions} onToggleReaction={toggleReaction} />
              </div>
            )}
          </div>
        </div>

        {/* Threading */}
        {enableThreading && (replies.length > 0 || replyOpen) && (
          <ThreadedReplies
            parentItem={item}
            replies={replies}
            onAddReply={onAddReply}
            showReplyInput={replyOpen}
            focusReplyOnOpen
            onEditComment={onEditComment}
            onDeleteComment={onDeleteComment}
          />
        )}
      </div>
    );
  };

  // A run of consecutive updates by one actor, as one row (objectstack#25959):
  // who, when the latest entry was written, how many entries, and the fields
  // they changed. The chevron expands the run to its entries, each drawn as
  // its own row.
  const renderFold = (entry: Extract<ActivityTimelineEntry, { kind: 'fold' }>): React.ReactNode => {
    const latest = entry.items.reduce((a, b) => (Date.parse(b.createdAt) > Date.parse(a.createdAt) ? b : a));
    const count = entry.items.length;
    const labels = (isStream
      ? Array.from(new Set(entry.items.flatMap(streamChangedFieldsOf)))
      : changedFieldsOf(entry.items)
    ).map(labelOfField);
    const shown = labels.slice(0, FOLD_FIELDS_SHOWN);
    const rest = labels.length - shown.length;
    const named = rest > 0 ? [...shown, t('detail.foldedMoreFields', { count: rest })] : shown;
    // No field named on any entry (an unstamped row, or a reader served none
    // of the fields) still reads as updates, and still counts.
    // Joined with the pack's list punctuation, the key the form's field lists
    // use: `Intl.ListFormat` was measured and rejected there, because its
    // `unit` styles join zh and ru with no separator at all.
    const summary = named.length > 0
      ? t('detail.foldedUpdates', { fields: named.join(t('validation.formInvalidJoiner')) })
      : t('detail.activityUpdated');
    const expanded = expandedFolds.has(entry.id);
    return (
      <div key={entry.id} data-testid="activity-fold" data-fold-count={count}>
        {streamRow(
          latest,
          FEED_TYPE_ICONS.field_change,
          summary,
          summary,
          <>
            <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground" data-testid="activity-fold-count">
              {t('detail.foldedUpdateCount', { count })}
            </span>
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={expanded ? t('detail.collapseFolded') : t('detail.expandFolded')}
              onClick={() => toggleFold(entry.id)}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', expanded && 'rotate-180')} aria-hidden="true" />
            </button>
          </>,
          { 'data-stream-fold-row': '' },
        )}
        {expanded && (
          <div className="ms-1.5 border-s border-border ps-3" data-testid="activity-fold-entries">
            {entry.items.map((item) => renderItem(item))}
          </div>
        )}
      </div>
    );
  };

  const composer = (
    <RichTextCommentInput
      value={commentText}
      onChange={setCommentText}
      onSubmit={handleAddComment}
      mentionSuggestions={mentionSuggestions}
      onMentionSuggestionsWanted={onMentionSuggestionsWanted}
      placeholder={t('detail.leaveCommentPlaceholder')}
      disabled={isSubmitting}
      canSubmitEmpty={pendingAttachments.length > 0}
      autoFocus={isPeek}
      compact={!isPeek}
      extraSlot={
        onUploadAttachments ? (
          <CommentAttachment
            attachments={pendingAttachments}
            onUpload={handleUpload}
            onRemove={handleRemoveAttachment}
            readOnly={isSubmitting || isUploading}
          />
        ) : pendingAttachments.length > 0 ? (
          <CommentAttachment
            attachments={pendingAttachments}
            onRemove={handleRemoveAttachment}
            readOnly={isSubmitting}
          />
        ) : undefined
      }
    />
  );

  // The peek's composer: ONE line until the reader presses it (or a draft is
  // held), then the full composer, focused. The panel and the stream draw the
  // composer itself, one line until focused (`compact`).
  const composerLine =
    composerOpen || commentText || pendingAttachments.length > 0 ? (
      composer
    ) : (
      <button
        type="button"
        className="flex h-11 sm:h-8 w-full items-center rounded-md border border-input bg-background px-2.5 text-start text-sm text-muted-foreground transition-colors hover:border-ring/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setComposerOpen(true)}
        data-record-timeline-composer=""
      >
        <span className="truncate">{t('detail.timelineComposer', { defaultValue: 'Write a note… @ to mention' })}</span>
      </button>
    );

  // The day header over its entries: 今天, 昨天, then the date.
  const dayLabelOf = (createdAt: string | undefined): string => {
    const key = dayKeyOf(createdAt);
    if (!key || !createdAt) return '';
    const day = toDisplayDay();
    if (key === keyOfDay(day)) return t('detail.streamToday', { defaultValue: 'Today' });
    day.setDate(day.getDate() - 1);
    if (key === keyOfDay(day)) return t('detail.streamYesterday', { defaultValue: 'Yesterday' });
    return formatDate(createdAt, undefined, { locale: displayLocale });
  };
  const firstItemOf = (entry: ActivityTimelineEntry): FeedItem => (entry.kind === 'fold' ? entry.items[0] : entry.item);
  const renderDays = (): React.ReactNode => {
    const days: { key: string; label: string; entries: ActivityTimelineEntry[] }[] = [];
    for (const entry of timelineEntries) {
      const createdAt = firstItemOf(entry).createdAt;
      const key = dayKeyOf(createdAt);
      const last = days[days.length - 1];
      if (last && last.key === key) last.entries.push(entry);
      else days.push({ key, label: dayLabelOf(createdAt), entries: [entry] });
    }
    return (
      <CommentMentionLabelsContext.Provider value={mentionLabels}>
        <div data-stream-list="">
          {days.map((day, index) => (
            <div key={`${day.key}:${index}`} data-stream-day={day.key}>
              {day.label && (
                <div className="pb-0.5 pt-2 text-xs font-medium text-muted-foreground" data-stream-day-label="">
                  {day.label}
                </div>
              )}
              {day.entries.map((entry) => (entry.kind === 'fold' ? renderFold(entry) : renderItem(entry.item)))}
            </div>
          ))}
        </div>
      </CommentMentionLabelsContext.Provider>
    );
  };

  // objectstack#27524, Target 5 — the 动态 panel's body. The panel around it
  // draws the header (「动态」 and the count); here: the composer, one line
  // until pressed, then the entries this block was handed (the newest, roots
  // only) as one line each — what, then when — and 「查看全部 N 条 →」 to the
  // 动态 tab when the stream holds more than are drawn.
  if (isPeek) {
    const total = totalCount ?? filtered.length;
    const peekLine = (item: FeedItem): React.ReactNode => {
      const Icon = item.type === 'comment' ? MessageSquare : isSystemStreamEntry(item) ? Edit : FEED_TYPE_ICONS[item.type] || Zap;
      // A comment's words without its marks (objectstack#43734); any other
      // entry's text is no comment, and reads as it is stored.
      const body = item.type === 'comment' ? commentLine(item.body ?? '') : (item.body ?? '').replace(/\s+/g, ' ').trim();
      const what = isSystemStreamEntry(item) ? systemLineText(item) : body || item.actor;
      const when = formatCommentTime(item.createdAt, t, displayLocale);
      const title = `${what} · ${item.actor} · ${when}`;
      const icon = <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />;
      if (actorNamesPerformer(item)) {
        return (
          <PerformerPeekRow
            key={item.id}
            icon={icon}
            item={item}
            run={runCell(item, 'text-xs text-muted-foreground')}
            what={what}
            when={when}
            title={title}
          />
        );
      }
      return (
        <div
          key={item.id}
          className="flex h-8 items-center gap-2 border-t border-border px-3 text-sm"
          title={title}
          data-record-timeline-peek-row=""
        >
          {icon}
          <span className="min-w-0 flex-1 truncate">{what}</span>
          {/* Every row says who (objectstack#30122). */}
          {actorCell(item, 'text-xs text-muted-foreground', 'data-record-timeline-peek-actor')}
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{when}</span>
        </div>
      );
    };
    return (
      <div className={className} data-record-timeline-peek="">
        {showCommentInput && (
          <div className="border-t border-border px-3 py-2">
            {composerLine}
          </div>
        )}
        {filtered.length > 0 && readNotice && <div className="border-t border-border px-3">{readNotice}</div>}
        {loading && filtered.length === 0 ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="activity-loading"
            className="flex items-center gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground"
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>{t('detail.loading')}</span>
          </div>
        ) : readUnanswered && filtered.length === 0 ? (
          <div className="border-t border-border px-3">{readNotice}</div>
        ) : filtered.length === 0 ? (
          <div className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
            {emptyLabel ?? t('detail.noActivity')}
          </div>
        ) : (
          rootItems.map(peekLine)
        )}
        {onViewAll && total > rootItems.length && (
          <button
            type="button"
            className="flex h-8 w-full items-center border-t border-border px-3 text-start text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            onClick={onViewAll}
            data-record-timeline-view-all=""
          >
            {t('detail.viewAllEntries', { count: total, defaultValue: 'View all {{count}} →' })}
          </button>
        )}
      </div>
    );
  }

  return (
    <section
      // De-boxed: render as a naked section with a top divider instead of
      // the previous bordered Card. This keeps the discussion panel
      // visually consistent with the rest of the record-detail page
      // (highlights + tabs are also naked). When the chatter panel is
      // pinned to the right rail it wraps this with its own border, so
      // we don't double up.
      className={cn(
        'border-t border-border/60 pt-3',
        className,
      )}
      // Named with the heading's own title value, not a second string
      // (objectui#9998). This used to be a fixed `t('detail.discussion')`
      // while the heading read `titleLabel ?? t('detail.activity')`, so a
      // `record:activity` mount (no `titleLabel`) was a region spoken
      // "Discussion" under a heading reading "Activity (N)". The repo's own
      // rule is objectui#4118's: a speech-input user says what they see, so
      // the landmark's spoken name must be the heading, not a paraphrase.
      // The `(N)` count stays out of the name: it is live status that moves
      // with the filter, not what anyone says to name the panel.
      // ⛔ Not `aria-labelledby` + `React.useId()`: two timelines can share a
      // page, so the id must be per instance, and a `useId` value differs on
      // every mount. `record-block-record-reach.test.tsx` (apps/console) and
      // `palette-discussion-alias.test.tsx` (app-shell) both compare two
      // mounts' HTML byte for byte, and both went red on that id.
      aria-label={title}
    >
      <header className="mb-2">
        {/* Wraps: in a 320 px foot card the stream's chips go under the title
            rather than past the card's edge (objectstack#27055). */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-medium leading-none tracking-tight">
            <Activity className="h-4 w-4" />
            {title}
            {/* A refused read leaves the count unknown, not zero: the rows
                the reader may not see are not in `filtered`, so a number here
                would state what the server withheld. */}
            {!readUnanswered && headingCount !== null && (
              <span className="text-sm font-normal text-muted-foreground" data-testid="activity-count">
                ({headingCount})
              </span>
            )}
          </h2>
          <div className="flex items-center gap-1">
            {isStream && streamFilters.length > 0 && (
              <div
                role="group"
                aria-label={t('detail.filterActivity')}
                className="flex flex-wrap items-center gap-1"
                data-stream-filters=""
              >
                {streamFilters.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    aria-pressed={streamFilter === chip}
                    onClick={() => onStreamFilterChange?.(chip)}
                    data-stream-filter={chip}
                    className={cn(
                      'h-11 min-w-11 sm:h-6 sm:min-w-0 rounded-md px-2 text-xs font-normal transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      streamFilter === chip ? 'bg-primary/10 text-primary' : 'bg-muted text-foreground hover:bg-muted/70',
                    )}
                  >
                    {t(STREAM_FILTER_KEYS[chip].key, { defaultValue: STREAM_FILTER_KEYS[chip].fallback })}
                  </button>
                ))}
              </div>
            )}
            {/* The filter: a quiet text button at the right of the title
                row (「全部动态 ▾」) — the stream has its chips instead. */}
            {showFilter && !isStream && (
              <Select
                value={activeFilter}
                onValueChange={(v) => handleFilterChange(v as FeedFilterMode)}
              >
                <SelectTrigger
                  aria-label={t('detail.filterActivity')}
                  className="h-11 sm:h-7 w-auto gap-1 border-0 bg-transparent px-1.5 py-0 text-xs text-muted-foreground shadow-none hover:text-foreground"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {filterOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {showSubscription && subscription && (
              <SubscriptionToggle
                subscription={subscription}
                onToggle={onToggleSubscription}
              />
            )}
          </div>
        </div>
      </header>
      <div className="space-y-2">
        {/* Comment Input — rich text with @mention + bold/italic/list/code + preview */}
        {showCommentInput && composer}

        {/* A refusal with rows on screen (objectui#11195): the comments
            were readable and the activity was not, or the other way round.
            The rows stay, and the notice above them says which half the
            reader may not see. Without it the rows would read as the whole
            story. With no rows, the notice is the branch below instead. */}
        {filtered.length > 0 && readNotice}

        {/* Timeline.
            The loading branch comes FIRST because "still fetching" and "no
            activity" are different answers, and only one of them is true
            while the feed is in flight (objectui#3205). Until this branch
            existed the panel spent every fetch asserting the record had no
            activity, then contradicted itself when the rows arrived.
            `collapseWhenEmpty` does not suppress it: that flag is about the
            EMPTY state ("collapse when there are no items"), and during a
            fetch we do not yet know whether there are items.
            Note the guard is `filtered.length === 0`, not `loading` alone —
            a refresh or a "Load more" round-trip must not blank a feed that
            is already on screen (that would lose the reader's position, and
            "Load more" carries its own spinner). */}
        {loading && filtered.length === 0 ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="activity-loading"
            className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground"
          >
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>{t('detail.loading')}</span>
          </div>
        ) : readUnanswered && filtered.length === 0 ? (
          // objectui#11195: a REFUSED read is not an empty one. This branch
          // comes before the empty state because "you may not see this" and
          // "there is nothing here" are different answers, and only the first
          // is true when the server refused the read. The empty state's copy
          // is a claim about the record, and a refusal gives no evidence for
          // it. Only the i18n sentence is rendered: no status code, no server
          // message, no object name. objectstack#29188: a FAILED read (5xx,
          // network) is not an empty one either, for the same reason; it
          // says the read failed and offers a Retry.
          readNotice
        ) : filtered.length === 0 ? (
          collapseWhenEmpty ? null : (
            <DataEmptyState
              title={emptyLabel ?? t('detail.noActivity')}
              className="py-6"
            />
          )
        ) : (
          renderDays()
        )}

        {/* Load More */}
        {hasMore && (
          <div className="text-center pt-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleLoadMore}
              disabled={isLoadingMore}
              aria-label={t('detail.loadMore')}
              data-stream-load-more={isStream ? '' : undefined}
            >
              {isLoadingMore ? (
                <Loader2 className="h-4 w-4 animate-spin me-1" />
              ) : (
                <ChevronDown className="h-4 w-4 me-1" />
              )}
              {t('detail.loadMore')}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
};
