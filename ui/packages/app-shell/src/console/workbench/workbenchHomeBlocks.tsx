// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home's blocks: the registry the home (`workbench:home`) draws
 * its served page (`workbench_home`, `@objectstack/platform-objects/pages`)
 * through. Each block is one section of the home, registered here under the
 * component type the page names (`workbench:greeting`, `workbench:today`, …),
 * and drawn from ONE data context the home reads once
 * ({@link WorkbenchHomeData}): the tasks, the inbox and the launcher apps are
 * each asked once however many blocks read them.
 *
 * The registry is the workbench's own, not the SDUI component registry: a
 * block reads the home's shared reading rather than fetching for itself, so it
 * is drawn only inside the home. A type the registry does not know is not a
 * workbench block: it is a page component an enterprise added to its own home
 * (an announcement, a KPI, a link), which the home draws through the SDUI
 * renderer like any page's component (objectstack#39891).
 *
 * The arrangement is the page's ({@link workbenchHomeLayout}): its regions in
 * the order written, each region's blocks in the order written. One narrow-
 * screen arrangement is the console's: on a phone (below 768 px) the apps block
 * always draws, as a grid (objectstack#39886) under the greeting and the ask
 * box, and the workbench's menu block follows it (objectstack#46639).
 *
 * @module
 */

import type { ReactNode } from 'react';
import { cn } from '@object-ui/components';
import { approvalQueueState } from '../../views/approval-decision/approvalQueueAdvance.js';
import { inboxPagePath } from '../../views/inbox/inboxPageModel.js';
import { openInboxNotification } from '../../layout/openInboxNotification.js';
import { isApprovalsInboxLink } from '../../utils/appRoute.js';
import type { useHomeInbox } from '../../hooks/useHomeInbox.js';
import type { InfoRequestedOfMe } from '../../hooks/useInfoRequestedOfMe.js';
import { ConnectAssistantCard } from '../home/ConnectAssistantCard.js';
import { HomeGreeting } from '../home/HomeGreeting.js';
import type { HomeRecentRows } from '../home/useHomeRecentRows.js';
import {
  HomeActivity,
  HomeAnswersColumn,
  HomeApprovalsColumn,
  HomeContinue,
  HomeNotificationsColumn,
} from '../home/HomeRail.js';
import { WorkbenchAskSlot } from './WorkbenchAskSlot.js';
import { WorkbenchTaskColumn, type WorkbenchTasksReading } from './WorkbenchTaskColumn.js';
import { WorkbenchAppDock } from './WorkbenchAppDock.js';
import { WorkbenchStartWizard } from './WorkbenchStartWizard.js';

type TFn = (key: string, opts?: any) => string;
type HomeInbox = ReturnType<typeof useHomeInbox>;

/** The home's one reading, handed to every block. */
export interface WorkbenchHomeData {
  t: TFn;
  navigate: (to: string, options?: { state?: unknown }) => void;
  /** Below 768 px. */
  phone: boolean;
  /** The home's left menu lists the apps, so the page draws none (objectstack#46560). */
  appsInMenu: boolean;
  /** The greeting's summary line (`homeWorkSummary`), undefined while unread. */
  summary: string | undefined;
  /** The page's one `sys_task` read (objectstack#39873). */
  tasks: WorkbenchTasksReading;
  /** 「Customize home」, for the greeting's line to end with; absent where the home draws it on a line of its own. */
  customize?: ReactNode;
  /** The shell's expand-sidebar button, for the greeting's line to start with (objectstack#47411); absent where the home draws it above. */
  sidebarExpand?: ReactNode;
  /** The launcher's apps (`useLauncherApps`) and the routed app list. */
  launcherApps: readonly any[];
  routeApps: readonly any[];
  inbox: HomeInbox;
  /** Whether the 待审批 column is drawn (objectstack#40264). */
  approvalsShown: boolean;
  /** The person's own requests that wait for their answer (objectstack#47919). */
  answers: InfoRequestedOfMe;
  markNotificationRead: (id: string) => void | Promise<void>;
  hostAppSegment: string;
  approvalsHostSegment: string;
  approvalsInboxPath: string;
  recents: HomeRecentRows;
  draftsRow: ReactNode;
  noProductApp: boolean;
  setupPath: string;
}

/** A block: one section of the home, drawn from the home's reading. */
export type WorkbenchHomeBlock = (data: WorkbenchHomeData) => ReactNode;

function TodayBlock(data: WorkbenchHomeData): ReactNode {
  const { t, navigate, inbox, approvalsShown, hostAppSegment, approvalsHostSegment, approvalsInboxPath } = data;
  const answers = approvalsShown && data.answers.requests.length > 0 ? data.answers : null;
  const todayColumns = (approvalsShown ? 1 : 0) + (inbox.notificationsReadable ? 1 : 0);
  if (todayColumns === 0) return null;
  return (
    <section data-testid="workbench-today" aria-labelledby="workbench-today-title">
      <h2 id="workbench-today-title" className="mb-2 text-sm font-medium tracking-tight">
        {t('workbench.today.title', { defaultValue: 'Today' })}
      </h2>
      {answers && (
        <div className="mb-3">
          <HomeAnswersColumn
            requests={answers.requests}
            total={answers.total}
            onViewAll={() => navigate(`${approvalsInboxPath}?scope=submitted`)}
            onOpen={(r) => navigate(`${approvalsInboxPath}?request=${encodeURIComponent(r.id)}`)}
            t={t}
          />
        </div>
      )}
      <div
        className={cn(
          // Side by side, the columns stretch to one height, at least a header
          // and three rows (MY_WORK_ROWS), so the row keeps its size whether a
          // column is empty or full.
          'grid grid-cols-1 gap-3',
          todayColumns === 2 && '@xl:grid-cols-2 @xl:auto-rows-[minmax(10.125rem,auto)]',
        )}
      >
        {/* Approvals first, matching the workbench menu order (#39896). */}
        {approvalsShown && (
          <HomeApprovalsColumn
            pendingApprovals={inbox.pendingApprovals}
            pendingApprovalsCount={inbox.pendingApprovalsCount}
            pendingApprovalsStatus={inbox.pendingApprovalsStatus}
            onOpenApprovals={() => navigate(approvalsInboxPath)}
            onOpenApproval={(r) =>
              navigate(`${approvalsInboxPath}?request=${encodeURIComponent(r.id)}`, {
                state: approvalQueueState(
                  {
                    pathname: approvalsInboxPath,
                    label: t('approvalsInbox.title', { defaultValue: 'Approvals Inbox' }),
                  },
                  inbox.pendingApprovals.map((p) => p.id),
                ),
              })
            }
            t={t}
          />
        )}
        {inbox.notificationsReadable && (
          <HomeNotificationsColumn
            notifications={inbox.notifications}
            unreadTopicCount={inbox.unreadTopicCount}
            notificationsStatus={inbox.notificationsStatus}
            onOpenInbox={() => navigate(inboxPagePath(hostAppSegment))}
            // `action_url` is app-relative (ADR-0030 L5): the bell's own open
            // action marks it read, then hosts it in an app.
            onOpenNotification={(n) =>
              openInboxNotification(n, isApprovalsInboxLink(n.actionUrl) ? approvalsHostSegment : hostAppSegment, {
                markRead: data.markNotificationRead,
                goTo: (path) => navigate(path),
                openInbox: () => navigate(inboxPagePath(hostAppSegment)),
              })
            }
            t={t}
          />
        )}
      </div>
    </section>
  );
}

const BLOCKS: Readonly<Record<string, WorkbenchHomeBlock>> = {
  'workbench:greeting': ({ summary, customize, sidebarExpand, t }) =>
    customize || sidebarExpand ? (
      // The buttons take a line of their own once the greeting has less than
      // 14rem left beside them.
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-[1_1_14rem] items-start gap-2 [&>button]:mt-0.5">
          {sidebarExpand}
          <HomeGreeting summary={summary} t={t} />
        </div>
        {customize}
      </div>
    ) : (
      <HomeGreeting summary={summary} t={t} />
    ),
  'workbench:ask': ({ tasks }) => <WorkbenchAskSlot tasks={tasks} />,
  'workbench:apps': ({ launcherApps, routeApps, phone, appsInMenu }) =>
    appsInMenu ? null : (
      <WorkbenchAppDock launcherApps={launcherApps} routeApps={routeApps} layout={phone ? 'grid' : 'row'} />
    ),
  'workbench:today': TodayBlock,
  // Registered and not in the default page (objectstack#46560): a page that
  // names it gets the open tasks assigned to the person, and only then does the
  // home read them, for this card, the greeting and the ask slot's overdue chip.
  'workbench:tasks': ({ hostAppSegment, tasks }) => <WorkbenchTaskColumn appSegment={hostAppSegment} tasks={tasks} />,
  // With nothing to list yet, the section says what will show up in it
  // (objectstack#47340). Where the sidebar's Recent lists what was opened
  // (objectstack#39948) the home does not repeat it: that is between a phone
  // and the home's left menu, which has no Recent of its own (objectstack#46560).
  'workbench:recent': ({ phone, appsInMenu, recents, navigate, t }) =>
    phone || appsInMenu ? (
      <HomeContinue
        items={recents.items}
        onOpen={(href) => navigate(href)}
        t={t}
        labelOf={recents.labelOf}
        describe={recents.describe}
        paired={appsInMenu}
      />
    ) : null,
  'workbench:start': ({ noProductApp, setupPath }) => (
    <WorkbenchStartWizard noProductApp={noProductApp} setupPath={setupPath} />
  ),
  'workbench:drafts': ({ draftsRow }) => draftsRow,
  'workbench:activity': ({ inbox, navigate, hostAppSegment, appsInMenu, t }) => (
    <HomeActivity
      activity={inbox.activity}
      onViewAll={() => navigate(`/apps/${hostAppSegment}/sys_activity`)}
      t={t}
      paired={appsInMenu}
    />
  ),
  'workbench:connect-assistant': () => <ConnectAssistantCard className="rounded-lg sm:px-3" />,
};

/** The block registered under `type`, or undefined for a type the home does not know. */
export function workbenchHomeBlock(type: unknown): WorkbenchHomeBlock | undefined {
  return typeof type === 'string' && Object.prototype.hasOwnProperty.call(BLOCKS, type) ? BLOCKS[type] : undefined;
}

/** The block types the home draws. */
export const WORKBENCH_HOME_BLOCK_TYPES: readonly string[] = Object.freeze(Object.keys(BLOCKS));

/**
 * One block of a region, as the home draws it: the component's type, and its
 * `visibleWhen` when the page writes one (objectstack#39891).
 *
 * `visibleWhen` is the page component's one show predicate
 * (`PageComponentSchema`, ADR-0089). The home evaluates it against the
 * console's predicate scope (`current_user`, with its `positions`), so an
 * enterprise's override of `workbench_home` can give each position its own
 * arrangement — a block written `visibleWhen: "'sales_rep' in
 * current_user.positions"` draws for that position only. A predicate that
 * cannot be evaluated hides its block (fail closed, as `SchemaRenderer` does).
 */
export interface WorkbenchHomeBlockEntry {
  type: string;
  visibleWhen?: unknown;
  /**
   * The page component as the page writes it, for a type the workbench does
   * not register (objectstack#39891): an enterprise's own block — an
   * announcement (`element:text`), a KPI (`element:number`), a link
   * (`element:button`), any page component — which the home draws through the
   * SDUI renderer, its `visibleWhen` evaluated there. Absent on a workbench
   * block.
   */
  node?: Record<string, unknown>;
  /** The phone home's menu block (`HomeMenuBlock`), which no page names. */
  menu?: true;
}

/** One region of the served page, as the home draws it. */
export interface WorkbenchHomeRegion {
  name: string;
  /** The blocks, in drawing order. */
  blocks: WorkbenchHomeBlockEntry[];
}

const GREETING = 'workbench:greeting';
const ASK = 'workbench:ask';
const APPS = 'workbench:apps';

/** The menu block's entry: the phone home's own, never a type a page can name. */
const MENU_ENTRY: WorkbenchHomeBlockEntry = Object.freeze({ type: 'phone-home-menu', menu: true });

/**
 * The served page's regions and their blocks, in drawing order: the page's own
 * order, each block with the `visibleWhen` the page writes for it.
 *
 * A phone has no menu beside the page, so there the apps are the way into the
 * console (objectstack#46639): one apps block is always drawn, whatever the
 * page leaves out or gates, after the greeting and the ask box that open the
 * page's lead, with the menu block right under it.
 */
export function workbenchHomeLayout(page: unknown, phone: boolean): WorkbenchHomeRegion[] {
  const served = (page as { regions?: unknown } | null | undefined)?.regions;
  const regions = (Array.isArray(served) ? served : []).map((region: any): WorkbenchHomeRegion => {
    const blocks: WorkbenchHomeBlockEntry[] = (Array.isArray(region?.components) ? region.components : [])
      .filter((c: any) => typeof c?.type === 'string')
      .map((c: any): WorkbenchHomeBlockEntry => {
        if (!workbenchHomeBlock(c.type)) return { type: c.type, node: c };
        return c.visibleWhen === undefined ? { type: c.type } : { type: c.type, visibleWhen: c.visibleWhen };
      });
    return { name: String(region?.name ?? ''), blocks };
  });
  return phone ? withPhoneApps(regions) : regions;
}

function withPhoneApps(regions: WorkbenchHomeRegion[]): WorkbenchHomeRegion[] {
  const holds = (type: string) => regions.findIndex((region) => region.blocks.some((b) => b.type === type));
  // Beside the greeting; on a page without one, where the page has its apps, else first.
  const at = Math.max([GREETING, APPS].map(holds).find((index) => index >= 0) ?? 0, 0);
  const place = (blocks: readonly WorkbenchHomeBlockEntry[]) => {
    const greeting = blocks.findIndex((b) => b.type === GREETING);
    if (greeting < 0) return Math.max(blocks.findIndex((b) => b.type === APPS), 0);
    const rest = blocks.filter((b) => b.type !== APPS);
    const index = rest.findIndex((b) => b.type === GREETING) + 1;
    return rest[index]?.type === ASK ? index + 1 : index;
  };
  return (regions.length > 0 ? regions : [{ name: 'main', blocks: [] }]).map((region, index) => {
    const blocks = region.blocks.filter((b) => b.type !== APPS);
    if (index === at) blocks.splice(place(region.blocks), 0, { type: APPS }, MENU_ENTRY);
    return { ...region, blocks };
  });
}

/**
 * Whether the page always opens with the greeting, so 「Customize home」 may end
 * the greeting's line. A greeting the page leaves out, moves or gates would take
 * the way back into Studio with it.
 */
export function workbenchHomeOpensWithGreeting(page: unknown): boolean {
  const first = workbenchHomeLayout(page, false).flatMap((region) => region.blocks)[0];
  return first?.type === GREETING && first.visibleWhen === undefined;
}

/** Whether the page names the tasks block, so the home reads the person's tasks. */
export function workbenchHomeHasTasks(page: unknown): boolean {
  return workbenchHomeLayout(page, false).some((region) => region.blocks.some((b) => b.type === 'workbench:tasks'));
}

const ACTIVITY = 'workbench:activity';
const RECENT = 'workbench:recent';

/** What one line of a region holds: one block, or the activity feed and Recent side by side. */
export type WorkbenchHomeLine = readonly [WorkbenchHomeBlockEntry] | readonly [WorkbenchHomeBlockEntry, WorkbenchHomeBlockEntry];

/**
 * A region's blocks as lines. `paired` (the desktop home, objectstack#46560)
 * draws Recent on the right of the activity feed, in the feed's place, when the
 * page holds both in this region; every other block is a line of its own, in
 * the page's order. A page that leaves either out pairs nothing.
 */
export function workbenchHomeLines(blocks: readonly WorkbenchHomeBlockEntry[], paired: boolean): WorkbenchHomeLine[] {
  const activity = blocks.find((b) => b.type === ACTIVITY);
  const recent = blocks.find((b) => b.type === RECENT);
  if (!paired || !activity || !recent) return blocks.map((b) => [b] as const);
  return blocks.filter((b) => b !== recent).map((b) => (b === activity ? ([activity, recent] as const) : ([b] as const)));
}
