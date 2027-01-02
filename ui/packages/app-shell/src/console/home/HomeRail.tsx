/**
 * HomeRail
 *
 * Dashboard cards for the Home work-dashboard:
 *   - HomeActionCenter — the "My work" section: approvals waiting on the
 *     user, unread notifications, and the pending-drafts row
 *     (`HomePendingDraftsRow`) — what needs the user (objectui#12602).
 *   - HomeContinue     — recent items, compact "pick up where you left off".
 *   - HomeActivity     — recent human activity feed (ambient context).
 *
 * Each renders a graceful empty state so a quiet workspace still looks
 * intentional rather than broken.
 *
 * @module
 */
import {
  ArrowRight, Bell, Check,
  FileText, Database, LayoutDashboard, File, List, CircleAlert, Rocket, Lock, MessageCircleQuestion,
} from 'lucide-react';
import { Link, useInRouterContext } from 'react-router-dom';
import { useDisplayLocale } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { Button, cn, NeutralIconTile, ObjectIconTile, Skeleton } from '@object-ui/components';
import type { ActivityFeedReading } from '../../hooks/sharedUserFeeds.js';
import type { HomeInboxStatus, HomeNotification, PendingApprovalRequest } from '../../hooks/useHomeInbox.js';
import type { RecentItem } from '../../hooks/useRecentItems.js';
import type { RecentItemLabelResolver } from '../../hooks/useRecentItemLabel.js';
import { ActivityObjectLabel } from '../../layout/ActivityObjectLabel.js';
import type { ActivityItem } from '../../layout/activityItemType.js';
import { GLANCE_TITLE_WIDTH, glanceTitle, RECORD_TITLE_SEPARATOR, useActivityLineParts } from '../../layout/activityLineText.js';
import { useMetadata } from '../../providers/MetadataProvider.js';
import { objectHostAppSegment, type ObjectHostApp } from '../../utils/objectHostApp.js';
import { timeAgo } from '../../utils/relativeTime.js';
import { getIcon } from '../../utils/getIcon.js';
import { readObjectsByName } from '../../hooks/useObjectPresence.js';

export type TFn = (key: string, opts?: any) => string;

/** Rows a My-work column lists — a preview; its pill carries the total. */
export const MY_WORK_ROWS = 3;

/** The section's count pills: 18 px, 11 px / 600 (objectui#12602). */
function CountPill({ count, primary, testId }: { count: number; primary?: boolean; testId?: string }) {
  return (
    <span
      data-testid={testId}
      className={cn(
        'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-xs font-medium tabular-nums',
        primary ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
      )}
    >
      {count}
    </span>
  );
}

/**
 * One 40 px row of a My-work column (44 px below `sm`, the touch target): a
 * 24 px icon tile, the one-line title with an ellipsis, and a 12 px muted time
 * at the right.
 */
export function WorkRow({
  icon: Icon,
  tileClass,
  label,
  meta,
  context,
  onClick,
  testId,
}: {
  icon: React.ComponentType<{ className?: string }>;
  tileClass: string;
  label: string;
  meta?: string;
  /**
   * A second fact about the row, such as who submitted a request
   * (objectstack#47919) and the organization it lives in when that is not the
   * active one (objectstack#34302). It takes its own line
   * under the label, and the row grows to hold it, so neither the label nor
   * the time is cut for it in a narrow column.
   */
  context?: string;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <li className={cn(context ? 'min-h-10 py-1' : 'h-10', 'border-t max-sm:h-auto')}>
      <button
        type="button"
        onClick={onClick}
        data-testid={testId}
        className="flex h-full w-full items-center gap-2.5 px-3 text-start text-sm transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none max-sm:min-h-11"
      >
        <span className={cn('inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md', tileClass)}>
          <Icon className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{label}</span>
          {context && <span className="block truncate text-xs text-muted-foreground">{context}</span>}
        </span>
        {meta && <span className="max-w-[50%] shrink-0 truncate text-xs text-muted-foreground">{meta}</span>}
      </button>
    </li>
  );
}

/**
 * What a read still in flight draws (objectstack#40086): grey bars in the
 * height of the line an empty or failed answer puts there, never a "Loading…"
 * line that flashes for a few frames between the page's first draw and the
 * answer.
 * The words stay the region's accessible name, so a screen reader still hears
 * that it is loading; nothing is drawn as text.
 */
function PendingRowSkeleton({ t, children }: { t: TFn; children: React.ReactNode }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t('common.loading', { defaultValue: 'Loading…' })}
      className="flex min-w-0 flex-1 items-center gap-2.5"
      data-testid="home-row-skeleton"
    >
      {children}
    </div>
  );
}

/**
 * A column's notice line: its empty line, or why it has no answer. "Nothing waiting" is an
 * ASSERTION about the source, so it is made only once the source has answered
 * (#4235): before that the column draws one skeleton row in the notice's own
 * 40 px (objectstack#40086), and after a failed read it says the read failed —
 * never the affirmative empty copy. Every state keeps the 40 px, so an empty
 * or failed answer lands without a shift; that is a {@link WorkRow}'s height on
 * desktop only, since below `sm` a row is 44 px (the touch target).
 */
function ColumnNotice({
  status,
  empty,
  t,
  testId,
}: {
  status: HomeInboxStatus;
  empty: string;
  t: TFn;
  testId: string;
}) {
  return (
    <div
      className="flex h-10 items-center gap-2 border-t px-3 text-xs text-muted-foreground"
      data-testid={testId}
      data-status={status}
    >
      {status === 'ready' ? (
        empty
      ) : status === 'error' ? (
        <>
          <CircleAlert className="h-4 w-4 text-amber-500" />
          {t('errors.unknown', { defaultValue: 'An unexpected error occurred.' })}
        </>
      ) : (
        <PendingRowSkeleton t={t}>
          <Skeleton className="h-6 w-6 shrink-0 rounded-md" />
          <Skeleton className="h-3.5 max-w-[12rem] flex-1" />
          <Skeleton className="h-3 w-10 shrink-0" />
        </PendingRowSkeleton>
      )}
    </div>
  );
}

/**
 * A column's rows and, where it owes one, its notice line.
 *
 * Rendered ALONGSIDE the rows, not only instead of them: when the source has
 * rows in hand and its next read failed, the column is showing a stale
 * answer, and saying so is the same honesty the empty case owes (#4225). The
 * empty line is gated on the TOTAL, not on the rows on show: an unread
 * message with no title cannot be listed, and the column must not call the
 * inbox empty while the bell badges it.
 */
export function ColumnBody({
  rows,
  total,
  status,
  empty,
  t,
  testId,
}: {
  rows: React.ReactNode[];
  total: number;
  status: HomeInboxStatus;
  empty: string;
  t: TFn;
  testId: string;
}) {
  const notice =
    status !== 'ready' || (rows.length === 0 && total === 0) ? (
      <ColumnNotice status={status} empty={empty} t={t} testId={testId} />
    ) : null;
  return (
    <>
      {rows.length > 0 && <ul>{rows}</ul>}
      {notice}
    </>
  );
}

/** A My-work column: an 8 px-radius card with a 40 px header and its rows. */
export function WorkColumn({
  title,
  count,
  primaryPill,
  onViewAll,
  t,
  testId,
  children,
}: {
  title: string;
  count: number;
  primaryPill?: boolean;
  onViewAll: () => void;
  t: TFn;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex h-full min-w-0 flex-col overflow-hidden rounded-lg border bg-card" data-testid={testId}>
      <div className="flex h-10 items-center justify-between gap-2 px-3 max-sm:h-11">
        <h3 className="inline-flex min-w-0 items-center gap-2 text-sm font-medium">
          <span className="truncate">{title}</span>
          {count > 0 && <CountPill count={count} primary={primaryPill} testId={`${testId}-count`} />}
        </h3>
        <button
          type="button"
          onClick={onViewAll}
          data-testid={`${testId}-view-all`}
          className="shrink-0 text-xs text-primary hover:underline focus-visible:underline focus-visible:outline-none max-sm:min-h-11 max-sm:min-w-11"
        >
          {t('home.myWork.viewAll', { defaultValue: 'View all' })}
        </button>
      </div>
      {children}
    </section>
  );
}

/**
 * The pending-drafts row of the My-work section (objectui#12602), in place of
 * the full-width banner that sat above the greeting: one 40 px row on the
 * soft primary tint — the count, the first draft names and their package, and
 * a 28 px "Publish" button that runs the publish the banner ran
 * (`usePublishAllDrafts`, handed in as `onPublish`).
 */
export function HomePendingDraftsRow({
  count,
  names,
  packageName,
  publishing,
  onPublish,
  t,
}: {
  count: number;
  /** The first draft names to list — the caller caps them. */
  names: string[];
  /**
   * The name of the package every listed draft belongs to, when they share
   * one: the name Studio shows for it, not its id (objectui#13136).
   */
  packageName?: string;
  publishing: boolean;
  onPublish: () => void;
  t: TFn;
}) {
  const joined = names.join(t('home.pendingDrafts.nameSeparator', { defaultValue: ', ' }));
  const detail = !joined
    ? undefined
    : packageName
      ? t('home.pendingDrafts.inPackage', {
          names: joined,
          package: packageName,
          defaultValue: '{{names}} waiting to publish in {{package}}',
        })
      : t('home.pendingDrafts.waiting', { names: joined, defaultValue: '{{names}} waiting to publish' });
  return (
    <div
      className="flex h-10 items-center gap-2.5 rounded-lg border border-primary/35 bg-primary/5 px-3 dark:bg-primary/10 max-sm:h-14"
      data-testid="home-pending-drafts"
    >
      <Rocket className="h-4 w-4 shrink-0 text-primary" aria-hidden />
      <p className="min-w-0 flex-1 truncate text-sm">
        <span className="font-medium">
          {t('home.pendingDrafts.title', { count, defaultValue: '{{count}} unpublished change(s)' })}
        </span>
        {detail && <span className="text-muted-foreground"> · {detail}</span>}
      </p>
      <Button
        size="sm"
        className="h-7 shrink-0 px-3 text-xs max-sm:h-11"
        onClick={onPublish}
        disabled={publishing}
        data-testid="pending-drafts-publish"
      >
        {publishing
          ? t('home.pendingDrafts.publishing', { defaultValue: 'Publishing…' })
          : t('home.pendingDrafts.cta', { defaultValue: 'Publish' })}
      </Button>
    </div>
  );
}

/**
 * Home's "My work" section (objectui#12602, section ③ of the four-part home):
 * a heading with the total and a link to the inbox, the pending-drafts row
 * when there is one, then one column per source — the approvals waiting on
 * the user first, then the unread notifications.
 *
 * ## Two columns, not three
 *
 * The design splits notifications into "Assigned to me" and "Reminders". An
 * inbox row cannot be sorted that way: `sys_inbox_message` carries a free-text
 * `topic` and a `severity`, and no declared kind that says an item was
 * assigned to the user, nor a due date that could read "overdue". So the
 * section ships the two-column form the card rules for that case — Approvals
 * and Notifications — rather than guessing a kind from a topic or a title.
 *
 * ## The numbers are the bell's
 *
 * The approvals pill is `pendingApprovalsCount`, the length of the one shared
 * approvals read the bell badges (objectui#4329); the notifications pill is
 * `unreadTopicCount`, the bell's own fold of the unread inbox. The heading's
 * total is their sum — the bell's badge. The rows are previews of those
 * totals: the first three of each.
 *
 * ## Who sees it
 *
 * A column is drawn only for a source the caller may read
 * (`pendingApprovalsReadable`, `notificationsReadable` — see `useHomeInbox`),
 * and the section renders nothing when the caller may read neither and has no
 * drafts row: no heading over an empty space, no links into pages that answer
 * `403`.
 */
export function HomeActionCenter({
  pendingApprovals,
  pendingApprovalsCount,
  pendingApprovalsStatus,
  pendingApprovalsReadable,
  notifications,
  unreadTopicCount,
  notificationsStatus,
  notificationsReadable,
  draftsRow,
  onOpenApprovals,
  onOpenApproval,
  onOpenInbox,
  onOpenNotification,
  t,
}: {
  /** The PREVIEW: the first approval requests, capped by `useHomeInbox`. */
  pendingApprovals: PendingApprovalRequest[];
  /** The TOTAL waiting — the bell's addend, not the preview's length. */
  pendingApprovalsCount: number;
  /** Whether the approvals read answered — the empty line waits for `ready`. */
  pendingApprovalsStatus: HomeInboxStatus;
  /** Whether the caller has an approvals inbox to read at all. */
  pendingApprovalsReadable: boolean;
  /** The PREVIEW: newest-first unread rows, one per title, capped by `useHomeInbox`. */
  notifications: HomeNotification[];
  /**
   * The TOTAL waiting in the inbox — every unread topic, not just the ones the
   * column has room for (#4329). Required, and separate from `notifications`,
   * so a call site cannot badge its preview's length by saying nothing.
   */
  unreadTopicCount: number;
  /**
   * Required, not optional-with-a-default: a call site that cannot say whether
   * its rows are an answer must not be able to reach the affirmative copy by
   * saying nothing.
   */
  notificationsStatus: HomeInboxStatus;
  /** Whether the caller may read the inbox at all. */
  notificationsReadable: boolean;
  /** The pending-drafts row, when there are drafts to publish. */
  draftsRow?: React.ReactNode;
  onOpenApprovals: () => void;
  onOpenApproval: (request: PendingApprovalRequest) => void;
  onOpenInbox: () => void;
  onOpenNotification: (n: HomeNotification) => void;
  t: TFn;
}) {
  if (!pendingApprovalsReadable && !notificationsReadable && !draftsRow) return null;
  // "How much needs you" — the bell's badge, the same two addends.
  const total =
    (pendingApprovalsReadable ? pendingApprovalsCount : 0) + (notificationsReadable ? unreadTopicCount : 0);
  const columns = (pendingApprovalsReadable ? 1 : 0) + (notificationsReadable ? 1 : 0);
  return (
    <section data-testid="home-my-work" aria-labelledby="home-my-work-title">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 id="home-my-work-title" className="inline-flex items-center gap-2 text-sm font-medium tracking-tight">
          {t('home.myWork.title', { defaultValue: 'My work' })}
          {total > 0 && <CountPill count={total} testId="home-my-work-count" />}
        </h2>
        {notificationsReadable && (
          <button
            type="button"
            onClick={onOpenInbox}
            data-testid="home-my-work-open-inbox"
            className="text-xs text-primary hover:underline focus-visible:underline focus-visible:outline-none max-sm:min-h-11 max-sm:min-w-11"
          >
            {t('home.myWork.openInbox', { defaultValue: 'Open inbox' })}
          </button>
        )}
      </div>
      {draftsRow && <div className={columns > 0 ? 'mb-2.5' : undefined}>{draftsRow}</div>}
      {columns > 0 && (
        <div className={cn('grid grid-cols-1 gap-3', columns === 2 && 'md:grid-cols-2')}>
          {pendingApprovalsReadable && (
            <HomeApprovalsColumn
              pendingApprovals={pendingApprovals}
              pendingApprovalsCount={pendingApprovalsCount}
              pendingApprovalsStatus={pendingApprovalsStatus}
              onOpenApprovals={onOpenApprovals}
              onOpenApproval={onOpenApproval}
              t={t}
            />
          )}
          {notificationsReadable && (
            <HomeNotificationsColumn
              notifications={notifications}
              unreadTopicCount={unreadTopicCount}
              notificationsStatus={notificationsStatus}
              onOpenInbox={onOpenInbox}
              onOpenNotification={onOpenNotification}
              t={t}
            />
          )}
        </div>
      )}
    </section>
  );
}

/**
 * The approvals column of "My work": the first requests waiting on the user,
 * its pill the bell's approvals addend. Drawn by the caller only for a
 * caller who has an approvals inbox to read (`pendingApprovalsReadable`).
 * Shared by `HomeActionCenter` and the workbench home's today section.
 */
export function HomeApprovalsColumn({
  pendingApprovals,
  pendingApprovalsCount,
  pendingApprovalsStatus,
  onOpenApprovals,
  onOpenApproval,
  t,
}: {
  pendingApprovals: PendingApprovalRequest[];
  pendingApprovalsCount: number;
  pendingApprovalsStatus: HomeInboxStatus;
  onOpenApprovals: () => void;
  onOpenApproval: (request: PendingApprovalRequest) => void;
  t: TFn;
}) {
  // Relative times read the DISPLAY locale, never the UI language
  // (objectui#10668), as the Marketplace's and Studio home's already do.
  const displayLocale = useDisplayLocale();
  return (
    <WorkColumn
      title={t('home.myWork.approvals', { defaultValue: 'Awaiting approval' })}
      count={pendingApprovalsCount}
      primaryPill
      onViewAll={onOpenApprovals}
      t={t}
      testId="home-my-work-approvals"
    >
      <ColumnBody
        rows={pendingApprovals.slice(0, MY_WORK_ROWS).map((r) => (
          <WorkRow
            key={r.id}
            icon={Check}
            tileClass="bg-primary/10 text-primary"
            label={approvalTitle(r)}
            meta={r.createdAt ? timeAgo(r.createdAt, displayLocale) : undefined}
            // Who asks, as the approvals inbox shows beside each request: two
            // records may carry one title (objectstack#47919).
            context={[r.submitterName, r.organizationName].filter(Boolean).join(' · ') || undefined}
            onClick={() => onOpenApproval(r)}
            testId="home-my-work-approval-row"
          />
        ))}
        total={pendingApprovalsCount}
        status={pendingApprovalsStatus}
        empty={t('home.myWork.approvalsEmpty', { defaultValue: 'Nothing waiting for your approval' })}
        t={t}
        testId="home-my-work-approvals-notice"
      />
    </WorkColumn>
  );
}

/**
 * The person's own approval requests that wait for their answer
 * (objectstack#47919): an approver asked for more information. Its time is when
 * the question was asked. Drawn by the caller only when there is one, above
 * the day's columns: the approval stands still until they reply.
 */
export function HomeAnswersColumn({
  requests,
  total,
  onViewAll,
  onOpen,
  t,
}: {
  requests: PendingApprovalRequest[];
  total: number;
  onViewAll: () => void;
  onOpen: (request: PendingApprovalRequest) => void;
  t: TFn;
}) {
  const displayLocale = useDisplayLocale();
  return (
    <WorkColumn
      title={t('home.myWork.answers', { defaultValue: 'Waiting for your answer' })}
      count={total}
      primaryPill
      onViewAll={onViewAll}
      t={t}
      testId="home-my-work-answers"
    >
      <ul>
        {requests.slice(0, MY_WORK_ROWS).map((r) => (
          <WorkRow
            key={r.id}
            icon={MessageCircleQuestion}
            tileClass="bg-primary/10 text-primary"
            label={approvalTitle(r)}
            meta={r.createdAt ? timeAgo(r.createdAt, displayLocale) : undefined}
            context={t('home.myWork.answersHint', { defaultValue: 'An approver asked for more information' })}
            onClick={() => onOpen(r)}
            testId="home-my-work-answer-row"
          />
        ))}
      </ul>
    </WorkColumn>
  );
}

/**
 * The notifications column of "My work": the newest unread rows, its pill
 * the bell's unread-topic count (#4329). Drawn by the caller only for a caller
 * who may read the inbox (`notificationsReadable`). Shared by
 * `HomeActionCenter` and the workbench home's today section.
 */
export function HomeNotificationsColumn({
  notifications,
  unreadTopicCount,
  notificationsStatus,
  onOpenInbox,
  onOpenNotification,
  t,
}: {
  notifications: HomeNotification[];
  unreadTopicCount: number;
  notificationsStatus: HomeInboxStatus;
  onOpenInbox: () => void;
  onOpenNotification: (n: HomeNotification) => void;
  t: TFn;
}) {
  const displayLocale = useDisplayLocale();
  return (
    <WorkColumn
      title={t('home.myWork.notifications', { defaultValue: 'Notifications' })}
      count={unreadTopicCount}
      onViewAll={onOpenInbox}
      t={t}
      testId="home-my-work-notifications"
    >
      <ColumnBody
        rows={notifications.slice(0, MY_WORK_ROWS).map((n) => (
          <WorkRow
            key={n.id}
            icon={Bell}
            tileClass="bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400"
            label={n.title}
            meta={n.createdAt ? timeAgo(n.createdAt, displayLocale) : undefined}
            onClick={() => onOpenNotification(n)}
            testId="home-my-work-notification-row"
          />
        ))}
        total={unreadTopicCount}
        status={notificationsStatus}
        empty={t('home.myWork.notificationsEmpty', { defaultValue: 'No unread notifications' })}
        t={t}
        testId="home-my-work-notifications-notice"
      />
    </WorkColumn>
  );
}

/**
 * An approval row's one line: the flow's label, then the record's name — the
 * service's display enrichment, as the Approvals inbox shows it. The flow's
 * machine name stands in only when the service resolved no label for it.
 */
function approvalTitle(r: PendingApprovalRequest): string {
  return [r.processLabel || r.processName, r.recordTitle].filter(Boolean).join(' · ');
}

/**
 * A Home section with its heading above the card rather than inside it — the
 * "Recently accessed" and "Activity feed" columns (objectui#12604): a 15 px /
 * 600 heading, 8 px above a bordered card.
 */
function HomeSection({
  title,
  testId,
  action,
  children,
}: {
  title: string;
  testId: string;
  /** A link drawn at the end of the heading line; the section then fills its cell's height. */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  if (action === undefined) {
    return (
      <section className="min-w-0" data-testid={testId}>
        <h2 className="mb-2 text-sm font-medium tracking-tight">{title}</h2>
        {children}
      </section>
    );
  }
  return (
    <section className="flex min-w-0 flex-col" data-testid={testId}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium tracking-tight">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** How many rows each of the two paired cards lists, so the two are as tall as each other. */
export const PAIRED_ROWS = 5;

/**
 * One row of the activity feed or of Recent where the two stand side by side
 * (objectstack#46560): a tile, one line of text and one muted line under it.
 * Both cards draw this row, so their rows line up across the gap.
 */
const PAIRED_ROW = 'flex h-14 w-full items-center gap-2.5 px-3 py-2 text-start text-sm leading-snug';

/**
 * The kind icon of a "Recently accessed" row (objectui#12604): a record draws
 * its object's icon (the {@link RecentItemContext.icon} the page resolved), and
 * every other kind draws its own.
 */
const RECENT_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  object: Database,
  view: List,
  record: FileText,
  dashboard: LayoutDashboard,
  page: File,
};

/**
 * What a "Recently accessed" row prints beside its title (objectui#12604),
 * resolved by the page that has the metadata — this module reads none (see
 * {@link HomeContinue}).
 */
export interface RecentItemContext {
  /**
   * The trail's first part: a record's object label ("Account"), or the
   * entry's kind ("Dashboard", "List view") for every other kind.
   */
  context: string;
  /** The label of the app the entry was opened in, or `undefined` when no app on Home is it. */
  app?: string;
  /** The row's object's icon (a Lucide name), or `undefined` to draw the kind's icon. */
  icon?: string;
  /**
   * The row's object's palette colour (`ObjectSchema.color`), drawn as the
   * object's tile (objectstack#35985).
   */
  color?: string;
  /**
   * The row is about an object (the object, one of its views or records) whose
   * metadata was read: it draws that object's tile; otherwise the neutral tile
   * with the kind's icon (objectstack#36141).
   */
  object?: boolean;
}

/**
 * Home's "Recently accessed" column (objectui#12604): up to six 40 px rows,
 * newest first, each a 24 px kind icon tile, the title, and a muted trail
 * "Account · HotCRM · 10 minutes ago" — the context, the app, and when it was
 * opened, in the DISPLAY locale (objectui#10668).
 *
 * `labelOf` is `useRecentItemLabel()` and `describe` is the page's trail
 * resolver, handed in like `t`: an entry stores identity, not text, so its
 * label is resolved on the render, in the current language (objectui#11678).
 * Taken as props so this module — which also holds the action center and the
 * activity card — does not itself load the metadata cache they read. The one
 * read it does make is the activity card's: `ActivityObjectLabel` reads the
 * cached object list, and only while an activity row is on screen
 * (objectui#12238).
 */
export function HomeContinue({
  items,
  onOpen,
  t,
  labelOf,
  describe,
  paired = false,
}: {
  /** Drawn beside the activity feed: its rows and height are the feed card's. */
  paired?: boolean;
  items: RecentItem[];
  onOpen: (href: string) => void;
  t: TFn;
  labelOf: RecentItemLabelResolver;
  describe: (item: RecentItem) => RecentItemContext;
}) {
  const displayLocale = useDisplayLocale();
  return (
    <HomeSection title={t('home.recentApps.title', { defaultValue: 'Recent' })} testId="home-recent" action={paired ? null : undefined}>
      {items.length === 0 ? (
        // Beside the feed it is the feed card's height, its line level with the feed's own empty line.
        <p
          className={cn(
            'rounded-lg border border-border bg-card px-3 text-xs text-muted-foreground',
            paired ? 'flex-1 py-2' : 'flex h-10 items-center',
          )}
        >
          {t('home.continueEmpty', { defaultValue: 'Records you open will show up here.' })}
        </p>
      ) : (
        <ul className={cn('overflow-hidden rounded-lg border border-border bg-card', paired && 'flex-1')}>
          {(paired ? items.slice(0, PAIRED_ROWS) : items).map((it) => {
            const { context, app, icon, color, object } = describe(it);
            const Icon = icon ? getIcon(icon) : RECENT_ICON[it.type] || FileText;
            const trail = [context, app, timeAgo(it.visitedAt, displayLocale)].filter(Boolean).join(' · ');
            return (
              <li key={it.id} className="border-t border-border first:border-t-0">
                <button
                  type="button"
                  onClick={() => onOpen(it.href)}
                  data-testid="home-recent-row"
                  data-recent-type={it.type}
                  className={cn(
                    'transition-colors hover:bg-muted/60',
                    paired ? PAIRED_ROW : 'flex h-10 w-full items-center gap-2.5 px-3 text-start text-sm max-sm:h-11',
                  )}
                >
                  {/* objectstack#36141 — the menu's rule: an object row is its
                      object's tile, every other row the neutral tile. */}
                  <span className="inline-flex shrink-0" data-testid="home-recent-icon" data-icon={icon ?? it.type}>
                    {object || icon ? (
                      <ObjectIconTile glyph={Icon} color={color} size="md" />
                    ) : (
                      <NeutralIconTile glyph={Icon} size="md" />
                    )}
                  </span>
                  <span className={cn('min-w-0 flex-1', !paired && 'truncate')}>
                    {paired ? <span className="block truncate">{labelOf(it)}</span> : labelOf(it)}
                    {paired && (
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground" data-testid="home-recent-trail">
                        {trail}
                      </span>
                    )}
                  </span>
                  {!paired && (
                    <span className="shrink-0 text-xs text-muted-foreground" data-testid="home-recent-trail">
                      {trail}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </HomeSection>
  );
}

/**
 * Home's activity card. Takes the feed's whole reading, not its rows
 * (objectui#12081): "No recent activity" is an ASSERTION about the feed, made
 * only once it has answered — the rule `HomeActionCenter` above applies to
 * the inbox (#4235). The rows alone could not tell a refused `sys_activity`
 * read from an empty feed, so every non-admin was told there was none.
 *
 * Renders nothing for a caller who may not read `sys_activity`
 * (`readable: false`): no card, no empty claim, and no drill into a list page
 * that answers them `403`. `HomePage` drops the column with it.
 *
 * A row names its object through `ActivityObjectLabel`, the component the
 * bell's Activity tab renders for the same row (objectui#12238): the label in
 * the reader's language, the API name only when none resolves.
 *
 * A read the server REFUSED anyway (a grant the client believed, or no loaded
 * grant to ask) says so with a lock and a permission sentence (objectui#12843),
 * not the generic failure: the feed marks the refusal with the record activity
 * panel's verdict (`isRefusedFeedRead`, objectui#11195). The sentence is the
 * neutral `layout.activityFeed.accessDenied`, the one the bell's Activity tab
 * shows for the same refusal (objectui#12859); the record panel's
 * `detail.activityAccessDenied` names "this record", and Home has none. Every
 * other failure keeps the generic copy.
 *
 * Laid out as Home's section ④ (objectui#12604): the heading above a card whose
 * rows run edge to edge like the other Home cards (12 px side padding, a rule
 * between rows); each row the actor (13 px / 500), the verb and target muted,
 * and a 12 px line of time and object; "View all activity →" the last, 40 px row.
 */
/**
 * One row's line of Home's activity card: the actor, then what happened, at
 * most three lines tall with the whole text as the line's title.
 *
 * What happened is `useActivityLineParts` (`layout/activityLineText.tsx`), the
 * one reading Home, the bell's Activity tab and the `ActivityFeed` panel share
 * (objectstack#40112, objectstack#40137): a field change worded as the record
 * page's 动态 tab words it, an empty side as the pack's word for empty and a
 * rich-content side as plain text cut to a glance; otherwise the server's
 * sentence. Drawn as text either way: nothing stored is ever rendered as
 * markup here. A line that does not name its record names it first, by its
 * title (objectstack#44765), which leads to the record.
 */
function HomeActivityLine({ item, oneLine = false }: { item: ActivityItem; oneLine?: boolean }) {
  const { title, what } = useActivityLineParts(item);
  const whole = title ? `${title}${RECORD_TITLE_SEPARATOR}${what}` : what;
  return (
    <p className={oneLine ? 'truncate' : 'line-clamp-3 whitespace-pre-line break-words'} title={`${item.user} ${whole}`} data-testid="home-activity-line">
      <span className="font-medium">{item.user}</span>{' '}
      <span className="text-muted-foreground" data-testid="home-activity-what">
        {title && (
          <>
            <HomeActivityRecordTitle item={item} title={glanceTitle(title, GLANCE_TITLE_WIDTH)} />
            {RECORD_TITLE_SEPARATOR}
          </>
        )}
        {what}
      </span>
    </p>
  );
}

/**
 * The record's title, a link to the record where this reader can open it: an
 * app they have lists the object and they may read it. The feed serves a row
 * only to a reader who may read its record; a deleted record has no page. The
 * link wears this page's link colour; a title that leads nowhere keeps the
 * colour of the text around it, so neither reads as part of the actor's name.
 */
function HomeActivityRecordTitle({ item, title }: { item: ActivityItem; title: string }) {
  const { apps } = useMetadata();
  const perms = usePermissions();
  const inRouter = useInRouterContext();
  const host = objectHostAppSegment(apps as readonly ObjectHostApp[] | undefined, item.objectName, undefined, { orSetup: false });
  const readable = !perms.isLoaded || perms.can(item.objectName, 'read');
  if (!inRouter || !host || !readable || !item.recordId || item.type === 'delete') {
    return <span data-testid="home-activity-record">{title}</span>;
  }
  return (
    <Link
      to={`/apps/${host}/${item.objectName}/record/${encodeURIComponent(item.recordId)}`}
      className="text-primary hover:underline focus-visible:underline focus-visible:outline-none"
      data-testid="home-activity-record"
    >
      {title}
    </Link>
  );
}

/** The tile of the object an activity row is about, as the menu draws that object. */
function ActivityObjectTile({ objectName }: { objectName: string }) {
  const metadata = useMetadata();
  const objects = readObjectsByName(metadata, [objectName]) as Array<{ name?: unknown; icon?: unknown; color?: unknown } | null | undefined>;
  const def = objects.find((o) => o?.name === objectName);
  const icon = typeof def?.icon === 'string' && def.icon !== '' ? def.icon : undefined;
  return (
    <span className="inline-flex shrink-0" data-testid="home-activity-icon" data-icon={icon}>
      <ObjectIconTile glyph={icon ? getIcon(icon) : Database} color={typeof def?.color === 'string' ? def.color : undefined} size="md" />
    </span>
  );
}

export function HomeActivity({
  activity,
  onViewAll,
  t,
  paired = false,
}: {
  activity: ActivityFeedReading;
  onViewAll: () => void;
  t: TFn;
  /** Drawn beside Recent: its rows are Recent's, and 「View all」 is on the heading line. */
  paired?: boolean;
}) {
  // The display locale, as `HomeActionCenter` above (objectui#10668).
  const displayLocale = useDisplayLocale();
  if (!activity.readable) return null;
  const items = activity.value;
  const viewAll = (
    <button
      type="button"
      onClick={onViewAll}
      className={cn(
        'inline-flex items-center gap-1 text-xs text-primary hover:underline',
        paired ? '-my-1 py-1' : 'h-10 max-sm:min-h-11',
      )}
      data-testid="home-activity-view-all"
    >
      {t('layout.activityFeed.viewAll', { defaultValue: 'View all activity' })}
      <ArrowRight className="h-3 w-3" />
    </button>
  );
  return (
    <HomeSection
      title={t('sidebar.activityFeed', { defaultValue: 'Activity feed' })}
      testId="home-activity"
      action={paired ? viewAll : undefined}
    >
      <div className={cn('overflow-hidden rounded-lg border border-border bg-card', paired && 'flex-1')}>
        {/* Beside the list, not only in place of it, as on the action centre. */}
        {activity.status !== 'ready' && (
          <div
            className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground"
            data-testid="home-activity-unanswered"
            data-status={activity.status}
          >
            {activity.status === 'error' && activity.refused ? (
              <span className="flex items-center gap-2" data-testid="home-activity-access-denied">
                <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                {t('layout.activityFeed.accessDenied', {
                  defaultValue: "You don't have permission to view activity.",
                })}
              </span>
            ) : activity.status === 'error' ? (
              <>
                <CircleAlert className="h-4 w-4 text-amber-500" />
                {t('errors.unknown', { defaultValue: 'An unexpected error occurred.' })}
              </>
            ) : (
              // One bar in the line's own 16 px (objectstack#40086): the line
              // stays the 32 px an empty or failed answer takes, so a feed that
              // answers empty does not pull the cards below it up.
              <PendingRowSkeleton t={t}>
                <div className="flex h-4 min-w-0 flex-1 items-center">
                  <Skeleton className="h-3 w-2/3" />
                </div>
              </PendingRowSkeleton>
            )}
          </div>
        )}
        {items.length === 0 ? (
          activity.status === 'ready' && (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              {t('layout.activityFeed.empty', { defaultValue: 'No recent activity' })}
            </p>
          )
        ) : paired ? (
          <ul>
            {items.slice(0, PAIRED_ROWS).map((a) => (
              <li key={a.id} className="border-t border-border first:border-t-0" data-testid="home-activity-row">
                <div className={PAIRED_ROW}>
                  <ActivityObjectTile objectName={a.objectName} />
                  <div className="min-w-0 flex-1">
                    <HomeActivityLine item={a} oneLine />
                    <div className="mt-0.5 truncate text-xs text-muted-foreground">
                      <ActivityObjectLabel objectName={a.objectName} /> · {timeAgo(a.timestamp, displayLocale)}
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <ul>
            {items.slice(0, 5).map((a) => (
              <li key={a.id} className="border-t border-border px-3 py-2 text-sm leading-snug first:border-t-0" data-testid="home-activity-row">
                <HomeActivityLine item={a} />
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {timeAgo(a.timestamp, displayLocale)} · <ActivityObjectLabel objectName={a.objectName} />
                </div>
              </li>
            ))}
          </ul>
        )}
        {!paired && <div className="border-t border-border px-3">{viewAll}</div>}
      </div>
    </HomeSection>
  );
}
