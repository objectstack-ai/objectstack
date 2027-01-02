/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * `record:activity` — unified activity feed (field changes, tasks, system
 * events, comments) scoped to the current record.
 *
 * ## Where the feed comes from (objectui#3165)
 *
 * Three sources, in precedence order:
 *
 *  1. `items` on the node — a host that already owns the feed passes it in,
 *     exactly as `record:history` takes `entries`;
 *  2. `DiscussionContext` — mounted by the page host (app-shell
 *     `RecordDetailView`) with the merged `sys_comment` + `sys_activity` feed
 *     AND the comment / reply / reaction handlers. When it is present the
 *     block presents the host's feed rather than fetching a second, poorer
 *     copy of it;
 *  3. SELF-FETCH from `sys_activity`, scoped to the bound record off
 *     `useRecordContext`. This is what makes the block drop-anywhere — inside
 *     a `page:tabs` on a hand-authored record page, with no host feeding it —
 *     and it mirrors the path `record:history` already has.
 *
 * Until #3165 there was no source at all: the renderer called
 * `useRecordContext()`, discarded the result and rendered
 * `<RecordActivityTimeline items={[]}>` with the empty array hard-coded, while
 * the registration declared eleven inputs that were all filters and
 * affordances over that permanently-empty feed. That is objectstack#4413's
 * shape — declared, published to `sdui.manifest.json`, inert at runtime — and
 * `apps/console/src/__tests__/record-block-record-reach.test.tsx` carried it in
 * its `NO_RECORD_REACH` ledger until this file grew a data path.
 *
 * ## Which declared inputs are live, and where
 *
 * READ side, live on every path (the filters themselves live in
 * `recordActivityFeed.ts`, where they can be asserted without a DOM):
 *   `types` · `limit` · `showCompleted` · `unifiedTimeline` · `filterMode` ·
 *   `showFilterToggle`
 *
 * WRITE side, live exactly when a host `DiscussionContext` supplies the
 * matching handler — the same standing `record:discussion` has, and the reason
 * the wiring below reads them off that context instead of inventing a private
 * one (this package has no access to the current user, so it cannot author a
 * `sys_comment` row on its own):
 *   `showCommentInput` (needs `onAddComment`, and a `types` that admits
 *   `comment`: objectstack#34371) · `enableThreading` (replies
 *   need `onAddReply`) · `enableReactions` (needs `onToggleReaction`) ·
 *   `enableMentions` (withholds the @-autocomplete suggestions when off)
 *
 * The author's Edit and Delete on their own comment (objectui#12268) need no
 * declared input: `sys_comment`'s `managedBy: 'platform'` already declares the
 * generic Edit / Delete affordances. They are live where the host supplies
 * `onEditComment` / `onDeleteComment`, on the rows it marks `authoredByViewer`.
 *
 * KNOWN GAP, stated at the registration site and in the docs so an author
 * reading the manifest meets it before writing it:
 *   `showSubscriptionToggle` — the bell needs a `RecordSubscription` and a
 *   persist handler, and the platform has no record-subscription backend to
 *   read or write one (no `sys_*` object for it exists). Declared because
 *   `@objectstack/spec` declares it; inert until that backend does.
 */

import React from 'react';
import { useRecordContext, useDiscussionContext } from '@object-ui/react';
import { useSafeTranslate } from '@object-ui/i18n';
import type { FeedItem, RecordActivityComponentProps } from '@object-ui/types';
import { RecordActivityTimeline, type FeedFilterMode } from '../RecordActivityTimeline';
import {
  activityRowToFeedItem,
  applyFeedConfig,
  mergeFeedItems,
  normalizeFilterMode,
  normalizeLimit,
  describeRefusedFeedLimit,
  isRefusedFeedRead,
  feedTypesAdmitComments,
  warnWithheldCommentComposer,
  IMPERSONATED_ACTOR_FALLBACK,
  AGENT_ACTOR_FALLBACK,
  AGENT_RUN_FALLBACK,
  type SysActivityRow,
} from './recordActivityFeed';
import { CONNECTED_APP_ACTOR_FALLBACK, CONNECTED_APP_FALLBACK } from './connectedAppActor';
import { useRecordAriaProps } from './recordComponentAria';
import { useDefaultRecordPage } from '../defaultRecordPage';
import {
  RecordCommentsInPanelContext,
  RecordFieldChangesContext,
  RecordFieldHistoryContext,
  RecordTimelineCountContext,
  RecordTimelinePanelContext,
  RecordTimelineTotalContext,
  RecordViewApprovalsContext,
  filterTimelineStream,
  mergeFieldHistoryIntoFeed,
  mergeTimelineStream,
  timelineTotalShown,
  timelineStreamFilters,
  type TimelineStreamFilter,
} from '../recordTimelineStream';

/**
 * Dev mode, in this package's established spelling for it — the build's
 * `NODE_ENV`, read per call — the guard `record-related-list.tsx` and
 * `record-path.tsx` put on their authoring diagnostics.
 */
const isDevBuild = (): boolean =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
    ?.NODE_ENV !== 'production';

const splitDesigner = (props: Record<string, any>) => {
  const { 'data-obj-id': id, 'data-obj-type': type, style, ...rest } = props || {};
  return { designer: { 'data-obj-id': id, 'data-obj-type': type, style }, rest };
};

/**
 * The name every author diagnostic from this block is addressed to. The shared
 * feed pipeline takes it as a required argument (objectui#9557), because
 * `record:chatter` / `record:discussion` run the same pipeline and must not be
 * reported under this name.
 */
const BLOCK_NAME = 'record:activity';

/**
 * The stream's chips while its comments are the comment panel's
 * (objectstack#36075 item 5): 全部 / 活动 / 讨论 go, 变更 stays
 * (objectstack#30074). It is offered where the record's field history is
 * shown, and pressed again it goes back to every entry.
 */
const PANEL_STREAM_FILTERS: readonly TimelineStreamFilter[] = ['changes'];
const NO_STREAM_FILTERS: readonly TimelineStreamFilter[] = [];

export interface RecordActivityRendererProps {
  schema?: RecordActivityComponentProps & {
    /** Host-supplied feed. When present the block presents it instead of
     *  fetching — the `record:history` `entries` convention. */
    items?: FeedItem[];
    /** Host-supplied loading flag, paired with `items`. */
    loading?: boolean;
    properties?: Record<string, any>;
    [k: string]: any;
  };
  className?: string;
  [k: string]: any;
}

export const RecordActivityRenderer: React.FC<RecordActivityRendererProps> = ({
  schema = {} as any,
  className,
  ...props
}) => {
  const { designer } = splitDesigner(props);
  /**
   * The block's authored `aria` bag, honoured through the family's ONE read
   * point (objectui#9556). Called here, with the other hooks, because every
   * renderer below it has early returns.
   *
   * ⛔ No `defaultRole`: with nothing authored this container stays the bare
   * `div` it has always been, so a page that never wrote `aria` renders
   * byte-identical DOM. An author who does write one gets a `region` to carry
   * it — see `recordComponentAria.ts` for why the attribute alone would reach
   * nobody.
   */
  const ariaProps = useRecordAriaProps(schema.aria);
  const ctx = useRecordContext();
  const discussion = useDiscussionContext();
  const tt = useSafeTranslate();

  // The spec bridge inlines `properties.*` onto the node but also preserves the
  // raw bag. Read from either location, same as `record:history`.
  const bag = (schema.properties ?? {}) as Record<string, any>;
  const read = (key: string) => (schema as any)[key] ?? bag[key];

  const authoredLimit = read('limit');
  const limit = normalizeLimit(authoredLimit);
  // [objectui#10145] The loud half of the row-cap refusal, on the channel
  // objectui#9925 uses: fired from an effect, never from render, and keyed on
  // the message — which spells the authored value and its type — so a
  // re-render with the same declaration says nothing a second time.
  const refusedLimitMessage = describeRefusedFeedLimit(BLOCK_NAME, authoredLimit);
  React.useEffect(() => {
    if (refusedLimitMessage) console.warn(refusedLimitMessage);
  }, [refusedLimitMessage]);
  const defaultFilterMode = normalizeFilterMode(read('filterMode'), BLOCK_NAME);
  const types = read('types');
  const showCompleted = read('showCompleted');
  const unifiedTimeline = read('unifiedTimeline');

  /** Only the declared inputs, normalized — never the whole node. */
  const config: RecordActivityComponentProps = {
    types,
    filterMode: defaultFilterMode,
    showFilterToggle: read('showFilterToggle'),
    limit,
    showCompleted,
    unifiedTimeline,
    showCommentInput: read('showCommentInput'),
    enableMentions: read('enableMentions'),
    enableReactions: read('enableReactions'),
    enableThreading: read('enableThreading'),
    showSubscriptionToggle: read('showSubscriptionToggle'),
  };

  // objectstack#34371 — a `types` allow-list that leaves out `comment` filters
  // every comment out of this block, the ones posted here included. Such a
  // block offers no composer and no Comments-only filter, and, where the
  // composer would have been offered, tells the author why once, in development.
  const commentsShown = feedTypesAdmitComments(types, BLOCK_NAME);
  const composerWithheld = !commentsShown && config.showCommentInput !== false;
  const nodeId: string | undefined = typeof schema.id === 'string' ? schema.id : undefined;
  const typesKey = JSON.stringify(types ?? null);
  React.useEffect(() => {
    if (composerWithheld && isDevBuild()) warnWithheldCommentComposer(BLOCK_NAME, nodeId, JSON.parse(typesKey));
  }, [composerWithheld, nodeId, typesKey]);

  const hostItems: FeedItem[] | undefined = Array.isArray(schema.items)
    ? (schema.items as FeedItem[])
    : Array.isArray(bag.items)
      ? (bag.items as FeedItem[])
      : undefined;
  const hostLoading: boolean | undefined = schema.loading ?? bag.loading;

  const objectName: string | undefined = ctx?.objectName;
  const recordId = ctx?.data?.id ?? ctx?.data?._id ?? ctx?.recordId;
  const dataSource = ctx?.dataSource;

  // Self-fetch only when nobody else owns the feed. A mounted DiscussionContext
  // has already merged `sys_comment` + `sys_activity` for this record; fetching
  // again would duplicate the round-trip and render a strictly poorer feed.
  const canSelfFetch =
    hostItems === undefined &&
    !discussion &&
    typeof dataSource?.find === 'function' &&
    !!objectName &&
    recordId != null;

  // Page window. Starts at `limit` and grows by `limit` per "Load more", so the
  // authored `limit` is a page size (the spec's wording) rather than a hard cap.
  //
  // The extra PAGES are the state, not the resulting size: re-authoring `limit`
  // then flows through without an effect that resets a second copy of it (and
  // without the cascading render that pattern costs).
  const [extraPages, setExtraPages] = React.useState(0);
  const pageSize = limit * (extraPages + 1);

  const [fetched, setFetched] = React.useState<FeedItem[] | null>(null);
  // Whether the server had rows beyond the window. Tracked separately from the
  // post-filter count because the filters run AFTER the fetch: a page whose
  // rows were all filtered out still has more rows behind it, and "Load more"
  // has to stay offered or the feed silently truncates.
  const [fetchedHasMore, setFetchedHasMore] = React.useState(false);
  const [selfLoading, setSelfLoading] = React.useState(false);
  // objectui#11195: the self-fetch was REFUSED (401 / 403, or a permission
  // envelope), as opposed to answered with zero rows. Kept beside `fetched`
  // rather than folded into it, because both answers leave `fetched` empty and
  // only this tells them apart.
  const [selfDenied, setSelfDenied] = React.useState(false);

  const systemActorLabel = tt('detail.systemActor', 'System');
  const impersonatedActorTemplate = tt('detail.impersonatedActor', IMPERSONATED_ACTOR_FALLBACK);
  const unknownUserLabel = tt('detail.unknownUser', 'Unknown');
  // An AI employee's write names the agent and the run (objectstack#41776).
  const agentActorTemplate = tt('detail.agentActor', AGENT_ACTOR_FALLBACK);
  const agentRunTemplate = tt('detail.agentRun', AGENT_RUN_FALLBACK);
  // A connected application's write names the application (objectstack#42850).
  const connectedAppActorTemplate = tt('detail.connectedAppActor', CONNECTED_APP_ACTOR_FALLBACK);
  const connectedAppLabel = tt('detail.connectedApp', CONNECTED_APP_FALLBACK);

  React.useEffect(() => {
    if (!canSelfFetch) return;
    let cancelled = false;
    setSelfLoading(true);
    Promise.resolve(
      dataSource.find('sys_activity', {
        $filter: { object_name: objectName, record_id: recordId },
        $orderby: { timestamp: 'desc' },
        // One row past the window so "Load more" can be offered honestly.
        $top: Math.max(1, pageSize) + 1,
        // The actor's record in place of its id, for a row with no
        // `actor_name` (objectui#12067). See `activityActorName`.
        $expand: ['actor_id'],
      }),
    )
      .then((res: any) => {
        if (cancelled) return;
        // `data` is the ONE rows member `QueryResult` (`@object-ui/types`)
        // declares. A `res?.records` arm sat behind it until objectui#6726 — a
        // below-the-adapter spelling (`ObjectStackAdapter.normalizeQueryResult`
        // maps the server/SDK `records` envelope to `data` before returning),
        // so no producer emits it at this `DataSource.find()` seam and the arm
        // was dead. Pinned by `record-activity.contractEnvelope-6726.test.tsx`.
        const raw: unknown = res?.data ?? [];
        const rows: SysActivityRow[] = Array.isArray(raw) ? (raw as SysActivityRow[]) : [];
        const mapped: FeedItem[] = [];
        for (const row of rows) {
          const item = activityRowToFeedItem(row, systemActorLabel, impersonatedActorTemplate, unknownUserLabel, {
            actor: agentActorTemplate,
            run: agentRunTemplate,
            app: connectedAppActorTemplate,
            unnamedApp: connectedAppLabel,
          });
          if (item) mapped.push(item);
        }
        setFetchedHasMore(rows.length > Math.max(1, pageSize));
        setFetched(mergeFeedItems(mapped));
        setSelfDenied(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setFetched([]);
        setFetchedHasMore(false);
        // A REFUSED read is not "no activity" (objectui#11195): the member
        // may not see this record's activity, and the panel says so. Every
        // other failure keeps the empty state. `sys_activity` is system-owned
        // and optional, so a 404 on a deployment without the audit plugin is
        // "no activity", not a refusal; a 5xx is a failure, and this panel has
        // no error state to show it in. The verdict is recorded, not retried:
        // nothing here re-issues the read, and no dependency of this effect
        // moves with it.
        setSelfDenied(isRefusedFeedRead(err));
      })
      .finally(() => {
        if (!cancelled) setSelfLoading(false);
      });
    return () => { cancelled = true; };
  }, [canSelfFetch, dataSource, objectName, recordId, pageSize, systemActorLabel, impersonatedActorTemplate, unknownUserLabel, agentActorTemplate, agentRunTemplate, connectedAppActorTemplate, connectedAppLabel]);

  // objectstack#27055, Target 3 — on the synthesized default record page this
  // block IS the 动态 stream: ONE stream of the discussion, the activity and
  // the field changes the host hands over (`RecordFieldChangesContext`). In
  // full (the 动态 tab) it is filtered by the chips 全部 / 活动 / 讨论 / 变更
  // and paged `limit` entries at a time; in the 动态 panel (objectstack#27524,
  // `RecordTimelinePanelContext`) it peeks: the newest few, no chips.
  const asStream = useDefaultRecordPage();
  const timelinePanel = React.useContext(RecordTimelinePanelContext);
  const asPeek = asStream && timelinePanel !== null;
  const peekEntries = timelinePanel?.entries ?? 0;
  const fieldChanges = React.useContext(RecordFieldChangesContext);
  const [chosenStreamFilter, setStreamFilter] = React.useState<TimelineStreamFilter>('all');
  const [streamPages, setStreamPages] = React.useState(1);
  // objectstack#30074 — no 变更 chip while the record's field history is not
  // shown; a chip that is not offered filters nothing. Nor while this block
  // un-mixes the field changes (`unifiedTimeline: false`): it shows none, so
  // its `changes_only` is not offered either (objectstack#33996).
  const fieldHistoryShown = React.useContext(RecordFieldHistoryContext) && unifiedTimeline !== false;
  // objectstack#36075 — the comments are the comment panel's: the stream
  // draws the system entries alone. Of its chips only 变更 is kept, the one
  // that is not about comments (objectstack#30074).
  const commentsInPanel = React.useContext(RecordCommentsInPanelContext) && asStream;
  // objectstack#46632 — an object with `enable.feeds: false` takes no comments,
  // so the stream has none to filter for.
  const discussionOffered = (ctx?.objectSchema as { enable?: { feeds?: unknown } } | undefined)?.enable?.feeds !== false;
  const streamFilters = commentsInPanel
    ? fieldHistoryShown
      ? PANEL_STREAM_FILTERS
      : NO_STREAM_FILTERS
    : timelineStreamFilters(fieldHistoryShown, discussionOffered);
  const streamFilter: TimelineStreamFilter = streamFilters.includes(chosenStreamFilter) ? chosenStreamFilter : 'all';

  const discussionItems = discussion?.items as FeedItem[] | undefined;
  const applied = React.useMemo(() => {
    const handed: FeedItem[] = hostItems ?? discussionItems ?? fetched ?? [];
    const sourceItems = commentsInPanel ? handed.filter((item) => item.type !== 'comment') : handed;
    if (!asStream) {
      // objectstack#33996 — off the default record page (an authored page)
      // the field changes the host hands over join the feed by the stream's
      // pairing, oldest first as this face reads.
      const feed = mergeFieldHistoryIntoFeed(sourceItems, fieldChanges);
      return { ...applyFeedConfig(feed, { types, showCompleted, unifiedTimeline }, pageSize, BLOCK_NAME), total: 0 };
    }
    // The chip filters the WHOLE stream before the page is cut, so 讨论 is
    // every comment, not the comments of the first page.
    const stream = filterTimelineStream(mergeTimelineStream(sourceItems, fieldChanges), asPeek ? 'all' : streamFilter);
    // Filtered only (no window): `applyFeedConfig` windows a chronological
    // feed from its tail, but the stream is newest first, so its window is the
    // HEAD — the newest entries, not the oldest.
    const all = applyFeedConfig(stream, { types, showCompleted, unifiedTimeline }, Number.MAX_SAFE_INTEGER, BLOCK_NAME);
    const total = all.items.length;
    if (asPeek) {
      // A reply sits under its comment in the tab; the peek names roots only.
      const held = new Set(all.items.map((item) => item.id));
      const roots = all.items.filter((item) => !item.parentId || !held.has(item.parentId));
      return { items: roots.slice(0, peekEntries), hasMore: false, total };
    }
    const shown = limit * streamPages;
    if (total <= shown) return { items: all.items, hasMore: false, total };
    return { items: all.items.slice(0, shown), hasMore: true, total };
  }, [hostItems, discussionItems, fetched, commentsInPanel, types, showCompleted, unifiedTimeline, pageSize, asStream, asPeek, peekEntries, fieldChanges, streamFilter, streamPages, limit]);
  const items = applied.items;
  const hasMore = applied.hasMore || (canSelfFetch && fetchedHasMore);

  const loading =
    hostLoading ?? discussion?.loading ?? (canSelfFetch && fetched === null ? true : selfLoading);

  // Which reads were refused (objectui#11195), from whichever source owns the
  // feed, in the same precedence as the rows: host `items` carry no refusal,
  // a mounted DiscussionContext answers for both of its reads, and the
  // self-fetch answers for its one `sys_activity` read.
  const activityDenied =
    hostItems !== undefined ? false : discussion ? !!discussion.activityDenied : canSelfFetch && selfDenied;
  // A refused or failed comment read is the comment panel's to say, not the stream's.
  const commentsDenied = hostItems === undefined && !commentsInPanel && !!discussion?.commentsDenied;
  // objectstack#29188: which of the host's reads FAILED (5xx, network). Only a
  // mounted DiscussionContext reports it; host `items` and the self-fetch
  // carry no failure verdict, as before.
  const activityFailed = hostItems === undefined && !!discussion?.activityFailed;
  const commentsFailed = hostItems === undefined && !commentsInPanel && !!discussion?.commentsFailed;

  // The timeline takes `filterMode` as a CONTROLLED prop, so the authored
  // `filterMode` becomes the initial state here and the dropdown stays usable —
  // passing it straight through would freeze the dropdown on the authored value.
  const [filterMode, setFilterMode] = React.useState<FeedFilterMode>(defaultFilterMode);
  React.useEffect(() => { setFilterMode(defaultFilterMode); }, [defaultFilterMode]);

  const handleLoadMore = React.useCallback(() => {
    if (asStream) setStreamPages((n) => n + 1);
    else setExtraPages((n) => n + 1);
  }, [asStream]);

  // The 动态 panel's count chip, and the 动态 tab's on the record page's tab
  // row: the whole stream's size, unknown while the feed loads or a read was
  // refused (a refused read is not "none"). The tab's full face reports it
  // while its 全部 chip is on; another chip's total is not the stream's.
  // objectstack#28737 — the whole stream's size is the host's count where it
  // has one (it holds only the newest activity then), else the rows' own.
  const countReporter = React.useContext(RecordTimelineCountContext);
  const hostTotal = React.useContext(RecordTimelineTotalContext);
  // objectstack#35723 — 「看审批」 on an approval entry, where the host can open the approvals.
  const viewApprovals = React.useContext(RecordViewApprovalsContext);
  // objectstack#48131 — no number while the host still reads the field changes.
  const totalReading = asStream && hostTotal === 'reading';
  const wholeTotal = asStream && typeof hostTotal === 'number'
    ? timelineTotalShown(hostTotal, hostItems ?? discussionItems ?? fetched, fieldChanges)
    : applied.total;
  const reportCount = asPeek ? timelinePanel?.onCount : asStream ? (countReporter ?? undefined) : undefined;
  const reportsWhole = asPeek || streamFilter === 'all';
  const streamCount = !loading && !totalReading && !activityDenied && !commentsDenied && !activityFailed && !commentsFailed ? wholeTotal : null;
  React.useEffect(() => {
    if (reportsWhole) reportCount?.(streamCount);
  }, [reportCount, reportsWhole, streamCount]);

  // Write path: whatever the host's DiscussionContext provides, nothing more.
  // `enableMentions: false` withholds the suggestion list, which is what turns
  // the composer's @-autocomplete off.
  const mentionsEnabled = config.enableMentions !== false;

  return (
    <div className={className} {...designer} {...ariaProps}>
      <RecordFieldHistoryContext.Provider value={fieldHistoryShown}>
      <RecordActivityTimeline
        items={items}
        config={config}
        // objectstack#48504 — with nothing to draw yet, a history still being
        // read is not "no activity".
        loading={loading || totalReading}
        filterMode={filterMode}
        onFilterChange={setFilterMode}
        hasMore={hasMore}
        onLoadMore={handleLoadMore}
        onAddComment={commentsInPanel ? undefined : (discussion?.onAddComment as any)}
        commentsShown={commentsShown && !commentsInPanel}
        onAddReply={discussion?.onAddReply as any}
        onToggleReaction={discussion?.onToggleReaction as any}
        // objectui#12268: the author's Edit and Delete on their own comment.
        // The host hands each over under the caller's grant and marks whose
        // rows are whose; this block decides neither.
        onEditComment={discussion?.onEditComment}
        onDeleteComment={discussion?.onDeleteComment}
        mentionSuggestions={mentionsEnabled ? (discussion?.mentionSuggestions as any) : undefined}
        onMentionSuggestionsWanted={mentionsEnabled ? discussion?.onMentionSuggestionsWanted : undefined}
        onUploadAttachments={discussion?.onUploadAttachments as any}
        activityDenied={activityDenied}
        commentsDenied={commentsDenied}
        activityFailed={activityFailed}
        commentsFailed={commentsFailed}
        onRetryFeed={hostItems === undefined ? discussion?.onRetryFeed : undefined}
        onViewApprovals={viewApprovals ?? undefined}
        {...(asPeek
          ? {
              variant: 'peek' as const,
              totalCount: wholeTotal,
              onViewAll: timelinePanel?.onViewAll,
            }
          : asStream
            ? {
                variant: 'stream' as const,
                streamFilter,
                streamFilters,
                onStreamFilterChange: (next: TimelineStreamFilter) => {
                  // A lone 变更 chip (the comments in the panel) has no 全部
                  // beside it: pressed again, it goes back to every entry.
                  setStreamFilter(commentsInPanel && next === streamFilter ? 'all' : next);
                  setStreamPages(1);
                },
                // The tab's number, or the chip's own; none while the tab names
                // none (objectstack#48524).
                totalCount: streamCount === null || streamFilter === 'all' ? streamCount : applied.total,
                titleLabel: tt('detail.timeline', 'Activity'),
              }
            : {})}
      />
      </RecordFieldHistoryContext.Provider>
    </div>
  );
};

export default RecordActivityRenderer;

/** The first `record:activity` node among `nodes`, or inside their children. */
function firstActivityNode(nodes: readonly unknown[]): Record<string, any> | undefined {
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const n = node as Record<string, any>;
    if (n.type === BLOCK_NAME) return n;
    const children = Array.isArray(n.children) ? n.children : Array.isArray(n.items) ? n.items : undefined;
    const inner = children ? firstActivityNode(children) : undefined;
    if (inner) return inner;
  }
  return undefined;
}

/**
 * The 动态 stream's size while no face of it is drawn (objectstack#27524, the
 * ride-along ruled at ③'s preview gate): a link that opens the record on
 * another tab draws neither the 动态 panel nor the 动态 tab's stream, and the
 * tab row still names the stream's count. It counts what the stream drawn by
 * {@link RecordActivityRenderer} would hold — the same sources, the same merge
 * with the field changes, the same `types` / `showCompleted` /
 * `unifiedTimeline` — reports it through `onCount` (`null` while the feed
 * loads, while the host still reads the field changes, while a read is
 * refused, or with no feed held by the host), and
 * draws nothing. It reads only what the host already holds: it never fetches.
 */
export function RecordTimelineCountProbe({
  nodes,
  onCount,
}: {
  nodes: readonly unknown[];
  onCount: (count: number | null) => void;
}) {
  const node = firstActivityNode(nodes);
  const discussion = useDiscussionContext();
  const fieldChanges = React.useContext(RecordFieldChangesContext);
  const hostTotal = React.useContext(RecordTimelineTotalContext);
  // objectstack#36075 — the stream it counts holds no comments while the
  // comment panel holds them, exactly as the drawn stream does.
  const commentsInPanel = React.useContext(RecordCommentsInPanelContext);
  const bag = (node?.properties ?? {}) as Record<string, any>;
  const read = (key: string) => node?.[key] ?? bag[key];
  const hostItems = Array.isArray(read('items')) ? (read('items') as FeedItem[]) : undefined;
  const loading: boolean = read('loading') ?? discussion?.loading ?? false;
  // objectstack#29188: a failed read leaves the count as unknown as a refused one.
  const denied = hostItems !== undefined
    ? false
    : !!discussion?.activityDenied ||
      !!discussion?.activityFailed ||
      (!commentsInPanel && (!!discussion?.commentsDenied || !!discussion?.commentsFailed));
  const heldItems = hostItems ?? (discussion?.items as FeedItem[] | undefined);
  const sourceItems = React.useMemo(
    () => (commentsInPanel && heldItems ? heldItems.filter((item) => item.type !== 'comment') : heldItems),
    [commentsInPanel, heldItems],
  );
  const types = read('types');
  const showCompleted = read('showCompleted');
  const unifiedTimeline = read('unifiedTimeline');
  const count = React.useMemo(() => {
    if (!node || !sourceItems || loading || denied || hostTotal === 'reading') return null;
    // objectstack#28737 — the host's count of the whole stream, where it has one.
    if (hostTotal !== null) return timelineTotalShown(hostTotal, sourceItems, fieldChanges);
    const stream = mergeTimelineStream(sourceItems, fieldChanges);
    return applyFeedConfig(stream, { types, showCompleted, unifiedTimeline }, Number.MAX_SAFE_INTEGER, BLOCK_NAME).items.length;
  }, [node, sourceItems, loading, denied, hostTotal, fieldChanges, types, showCompleted, unifiedTimeline]);
  React.useEffect(() => {
    onCount(count);
  }, [onCount, count]);
  return null;
}
