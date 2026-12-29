/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { cn, Button } from '@object-ui/components';
import { Activity, MessageSquare, PanelRightOpen, PanelRightClose, X } from 'lucide-react';
import type { RecordChatterComponentProps, FeedItem, RecordSubscription } from '@object-ui/types';
import { RecordActivityTimeline } from './RecordActivityTimeline';
import type { FeedFilterMode } from './RecordActivityTimeline';
import { useDetailTranslation } from './useDetailTranslation';
import { useRecordAriaProps } from './renderers/recordComponentAria';
import { RecordTimelinePanelContext, RecordViewApprovalsContext } from './recordTimelineStream';

/**
 * The inline timeline's face inside the record page's 动态 card
 * (`RecordTimelinePanel`). That card draws its body edge to edge, because the
 * peek face it expects pads its own rows; the timeline's panel face pads only
 * its top. Inside the card it takes the related panels' inset instead —
 * `px-3`, a `py-3` band, the card's own divider colour — merged over the
 * timeline's root classes, so the divider under the card head stays the one
 * border between the two. Outside the card (the 动态 tab, a page body) the
 * de-boxed face is unchanged.
 */
const IN_TIMELINE_CARD_FACE = 'border-border px-3 py-3';

export interface RecordChatterPanelProps {
  /** Chatter panel configuration from RecordChatterComponentProps */
  config?: RecordChatterComponentProps;
  /** Feed items to display in the embedded timeline */
  items: FeedItem[];
  /** Whether there are more items to load */
  hasMore?: boolean;
  /** Called when user wants to load more */
  onLoadMore?: () => void | Promise<void>;
  /** Loading state */
  loading?: boolean;
  /** Called when a comment is submitted */
  onAddComment?: (text: string) => void | Promise<void>;
  /**
   * Whether the feed can show a comment at all; forwarded to the timeline,
   * which withholds the composer and the Comments-only filter when `false`.
   * The caller that filters the items by `feed.types` decides it, through
   * `feedTypesAdmitComments` (objectstack#34525). Absent means `true`.
   */
  commentsShown?: boolean;
  /** Called when a reply is submitted */
  onAddReply?: (parentId: string | number, text: string) => void | Promise<void>;
  /** Called when user toggles a reaction */
  onToggleReaction?: (itemId: string | number, emoji: string) => void | Promise<void>;
  /** Edits a comment the viewer wrote; forwarded to the timeline (objectui#12268). */
  onEditComment?: (itemId: string | number, text: string) => void | Promise<void>;
  /** Deletes a comment the viewer wrote; forwarded to the timeline (objectui#12268). */
  onDeleteComment?: (itemId: string | number) => void | Promise<void>;
  /** Subscription state */
  subscription?: RecordSubscription;
  /** Called when user toggles subscription */
  onToggleSubscription?: (subscribed: boolean) => void | Promise<void>;
  /** Filter mode */
  filterMode?: FeedFilterMode;
  /** Called when filter changes */
  onFilterChange?: (mode: FeedFilterMode) => void;
  /** When true, auto-collapse panel when there are no feed items */
  collapseWhenEmpty?: boolean;
  /** Optional list of users (or any mentionable entities) the comment
   *  input can suggest after the user types `@`. */
  mentionSuggestions?: Array<{ id: string; label: string; avatarUrl?: string }>;
  /** Called on the comment input's focus, for the host to read {@link mentionSuggestions} (objectstack#28470). */
  onMentionSuggestionsWanted?: () => void;
  /** Optional uploader. When provided the composer renders an attachment
   *  panel; returned attachments are passed to `onAddComment`. */
  onUploadAttachments?: (files: FileList) => Promise<Array<{
    id: string;
    name: string;
    size: number;
    type: string;
    url?: string;
    thumbnailUrl?: string;
  }>>;
  /** The feed's activity read was refused; forwarded to the timeline, which
   *  shows a no-permission state for it (objectui#11195). */
  activityDenied?: boolean;
  /** The same, for the feed's comment read. */
  commentsDenied?: boolean;
  /** The feed's activity read failed (5xx, network); forwarded to the
   *  timeline, which shows a load-failure notice with a Retry for it
   *  (objectstack#29188). */
  activityFailed?: boolean;
  /** The same, for the feed's comment read. */
  commentsFailed?: boolean;
  /** Read the failed feed reads again; forwarded to the timeline's Retry. */
  onRetryFeed?: () => void;
  /**
   * The panel's heading, in place of 「讨论」, and its empty line, in place of
   * 「暂无评论」. The renderer names them when the panel holds no comments
   * (objectstack#36193: the comment panel holds them).
   */
  titleLabel?: string;
  emptyLabel?: string;
  className?: string;
}

/**
 * RecordChatterPanel — Side/inline/drawer panel for record discussions.
 *
 * Consumes RecordChatterComponentProps from the spec protocol.
 * Supports three positions: bottom (inline), right (sidebar), left (sidebar).
 * Can be collapsible/expandable.
 *
 * Embeds RecordActivityTimeline as the feed sub-component.
 */
export const RecordChatterPanel: React.FC<RecordChatterPanelProps> = ({
  config,
  items,
  hasMore,
  onLoadMore,
  loading,
  onAddComment,
  commentsShown,
  onAddReply,
  onToggleReaction,
  onEditComment,
  onDeleteComment,
  subscription,
  onToggleSubscription,
  filterMode,
  onFilterChange,
  collapseWhenEmpty = false,
  mentionSuggestions,
  onMentionSuggestionsWanted,
  onUploadAttachments,
  activityDenied,
  commentsDenied,
  activityFailed,
  commentsFailed,
  onRetryFeed,
  titleLabel,
  emptyLabel,
  className,
}) => {
  const position = config?.position ?? 'right';
  const width = config?.width ?? '360px';
  const collapsible = config?.collapsible ?? true;
  const defaultCollapsed = (collapseWhenEmpty && items.length === 0) || (config?.defaultCollapsed ?? false);

  const { t } = useDetailTranslation();
  const title = titleLabel ?? t('detail.discussion');
  // A heading named by the caller (动态, objectstack#36193) takes the stream's icon.
  const TitleIcon = titleLabel ? Activity : MessageSquare;
  const empty = emptyLabel ?? t('detail.noCommentsYet');
  const [collapsed, setCollapsed] = React.useState(defaultCollapsed);
  /**
   * The feed's own `aria` bag (objectui#11083). The spec declares `feed` as
   * the `record:activity` shape (`RecordActivityProps`), `aria` included, and
   * nothing read `feed.aria`, so a declared accessible name for the feed
   * reached no element. It is read the way `record:activity` reads its own
   * bag: through `useRecordAriaProps` (which maps it with the shared
   * `resolveInlineAriaProps`), onto a `div` around the timeline, as
   * `record-activity.tsx` puts its bag on the `div` around its timeline. The
   * block family's defaults come with it: no role while nothing is authored,
   * and `region` to carry an authored name.
   *
   * The `div` is always rendered, in both layouts, so the timeline (and a
   * half-typed comment in its composer) is never remounted when the bag
   * resolves differently. With nothing authored it carries no attribute.
   */
  const feedAria = useRecordAriaProps(config?.feed?.aria);
  const inTimelineCard = React.useContext(RecordTimelinePanelContext) !== null;
  // objectstack#35723 — 「看审批」 on an approval entry, where the host can open the approvals.
  const viewApprovals = React.useContext(RecordViewApprovalsContext) ?? undefined;

  // A refused or failed read leaves the count unknown, not zero (see the
  // timeline's header), so the collapsed toggle names the panel without one.
  const showLabel =
    activityDenied || commentsDenied || activityFailed || commentsFailed
      ? t('detail.openDiscussion')
      : t('detail.showDiscussion', { count: items.length });

  const isSidebar = position === 'right' || position === 'left';
  const isInline = position === 'bottom';

  // Sidebar mode
  if (isSidebar) {
    if (collapsed && collapsible) {
      return (
        <div
          className={cn(
            'flex items-start pt-4',
            position === 'right' ? 'border-s' : 'border-e',
            className,
          )}
        >
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 mx-1"
            onClick={() => setCollapsed(false)}
            aria-label={t('detail.openDiscussion')}
          >
            <PanelRightOpen className="h-4 w-4" />
          </Button>
        </div>
      );
    }

    return (
      <div
        className={cn(
          'flex flex-col overflow-hidden',
          position === 'right' ? 'border-s' : 'border-e',
          className,
        )}
        style={{ width, minWidth: width }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <div className="flex items-center gap-2">
            <TitleIcon className="h-4 w-4" />
            <span className="text-sm font-medium">{title}</span>
          </div>
          {collapsible && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => setCollapsed(true)}
              aria-label={t('detail.closeDiscussion')}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        {/* Embedded Timeline */}
        <div className="flex-1 overflow-y-auto">
          <div {...feedAria}>
            <RecordActivityTimeline
              items={items}
              config={config?.feed}
              hasMore={hasMore}
              onLoadMore={onLoadMore}
              loading={loading}
              onAddComment={onAddComment}
              commentsShown={commentsShown}
              onAddReply={onAddReply}
              onToggleReaction={onToggleReaction}
              onEditComment={onEditComment}
              onDeleteComment={onDeleteComment}
              onViewApprovals={viewApprovals}
              subscription={subscription}
              onToggleSubscription={onToggleSubscription}
              filterMode={filterMode}
              onFilterChange={onFilterChange}
              collapseWhenEmpty={collapseWhenEmpty}
              mentionSuggestions={mentionSuggestions}
              onMentionSuggestionsWanted={onMentionSuggestionsWanted}
              onUploadAttachments={onUploadAttachments}
              titleLabel={title}
              emptyLabel={empty}
              activityDenied={activityDenied}
              commentsDenied={commentsDenied}
              activityFailed={activityFailed}
              commentsFailed={commentsFailed}
              onRetryFeed={onRetryFeed}
              className="border-0 shadow-none"
            />
          </div>
        </div>
      </div>
    );
  }

  // Inline / bottom mode
  return (
    <div className={cn('', className)}>
      {collapsible && collapsed ? (
        <Button
          variant="ghost"
          className="w-full justify-start gap-2 text-muted-foreground"
          onClick={() => setCollapsed(false)}
          aria-label={showLabel}
        >
          <MessageSquare className="h-4 w-4" />
          <span>{showLabel}</span>
        </Button>
      ) : (
        <div>
          {collapsible && (
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2 text-sm font-medium">
                <TitleIcon className="h-4 w-4" />
                {title}
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setCollapsed(true)}
                aria-label={t('detail.hideDiscussion')}
              >
                <PanelRightClose className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
          <div {...feedAria}>
            <RecordActivityTimeline
              items={items}
              config={config?.feed}
              hasMore={hasMore}
              onLoadMore={onLoadMore}
              loading={loading}
              onAddComment={onAddComment}
              commentsShown={commentsShown}
              onAddReply={onAddReply}
              onToggleReaction={onToggleReaction}
              onEditComment={onEditComment}
              onDeleteComment={onDeleteComment}
              onViewApprovals={viewApprovals}
              subscription={subscription}
              onToggleSubscription={onToggleSubscription}
              filterMode={filterMode}
              onFilterChange={onFilterChange}
              collapseWhenEmpty={collapseWhenEmpty}
              mentionSuggestions={mentionSuggestions}
              onMentionSuggestionsWanted={onMentionSuggestionsWanted}
              onUploadAttachments={onUploadAttachments}
              titleLabel={title}
              emptyLabel={empty}
              activityDenied={activityDenied}
              commentsDenied={commentsDenied}
              activityFailed={activityFailed}
              commentsFailed={commentsFailed}
              onRetryFeed={onRetryFeed}
              className={inTimelineCard ? IN_TIMELINE_CARD_FACE : undefined}
            />
          </div>
        </div>
      )}
    </div>
  );
};
